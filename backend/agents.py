"""
agents.py - four governed agents for ContextCon Challenge 04 ("Campaigns That Know the Customer").

Governance model
----------------
Each agent receives exactly ONE scoped Meko client (never the hub), so it is
structurally unable to touch the other datapack:

    SegmentationAgent -> customer_crm only  (reads raw profiles, emits anonymized briefs)
    CreativeAgent     -> brand_kit only     (brand rules + promoted learnings)
    ChannelAgent      -> brand_kit only
    AnalystAgent      -> brand_kit only     (writes learnings, promotes them)

Customer-level data never leaves SegmentationAgent: downstream agents only see
aggregate segment briefs, which are checked for IDs, names, emails and phones.

Campaign loop
-------------
    Cycle 1: Segmentation -> Creative -> Channel   (baseline)
    Analyst: evaluate SIMULATED metrics -> memory_add + memory_promote into brand_kit
    Cycle 2: Segmentation -> Creative -> Channel   (retrieves the promoted learnings from Meko)

LLM use
-------
Copywriting uses local Ollama (OLLAMA_MODEL, default llama3.2). Every draft is
checked against the brand rules retrieved from Meko; a draft that fails any check,
or any Ollama failure, falls back to deterministic copy. Offers, CTAs and visual
direction are rule-driven and never left to the model.

The campaign metrics are simulated (clearly flagged `simulated: true`).
"""
from __future__ import annotations

import json
import logging
import os
import random
import re
import statistics
import threading
import time
from collections import Counter
from dataclasses import asdict, dataclass, field
from typing import Any, Optional

import requests

from meko_client import MekoError, MekoHub, Scope, ScopedMekoClient, ScopeError, SearchResult
from meko_client import _PII_PATTERNS

log = logging.getLogger("agents")

COHORTS = ("high_ltv_vips", "first_time_explorers", "churned_at_risk")
LEARNING_MARKER = "ContextCon Cycle 1 Learning"

# --------------------------------------------------------------------------- #
# Brand rules (parsed from what Meko returns; defaults only fill gaps, and say so)
# --------------------------------------------------------------------------- #
_DEFAULTS = dict(
    banned=["cheap", "miracle", "guaranteed cure"],
    max_pct=15,
    ctas=["Shop Now", "Claim Early Access", "Upgrade Your Carry"],
    headline=(4, 6),
    voice="crisp, energetic, modern, benefit-first, zero fluff",
    cold=36, hot=18, price=38,
)


@dataclass
class BrandRules:
    banned_phrases: list[str]
    max_winback_discount_pct: int
    approved_ctas: list[str]
    headline_words: tuple[int, int]
    voice: str
    cold_hours: int
    hot_hours: int
    price_usd: int
    source: str = "defaults"           # meko | meko+defaults | defaults
    missing: list[str] = field(default_factory=list)

    @classmethod
    def from_texts(cls, texts: list[str]) -> "BrandRules":
        blob = "\n".join(texts)
        quoted = r'["\u201c]([^"\u201d]+)["\u201d]'
        missing: list[str] = []

        m = re.search(r"never use the words (.*?) in any copy", blob, re.S | re.I)
        banned = re.findall(quoted, m.group(1)) if m else []
        if not banned:
            missing.append("banned phrases")

        m = re.search(r"approved CTA buttons are (.*?)\.\s", blob + " ", re.S | re.I)
        ctas = re.findall(quoted, m.group(1)) if m else []
        if not ctas:
            missing.append("approved CTAs")

        m = re.search(r"maximum discount allowed for win-back campaigns is (\d+)\s*(?:percent|%)", blob, re.I)
        pct = int(m.group(1)) if m else None
        if pct is None:
            missing.append("win-back discount cap")

        m = re.search(r"(\d+)\s*to\s*(\d+)\s*words", blob, re.I)
        headline = (int(m.group(1)), int(m.group(2))) if m else None
        if headline is None:
            missing.append("headline length")

        m = re.search(r"Brand Voice:\s*([^.]+)\.", blob, re.I)
        voice = m.group(1).strip() if m else None
        if voice is None:
            missing.append("brand voice")

        facts = re.search(r"cold for (\d+) hours and hot for (\d+) hours", blob, re.I)
        price = re.search(r"Price:\s*\$(\d+)", blob, re.I)
        if not facts:
            missing.append("product performance facts")

        total = 6
        source = "meko" if not missing else ("defaults" if len(missing) >= total else "meko+defaults")
        return cls(
            banned_phrases=banned or _DEFAULTS["banned"],
            max_winback_discount_pct=pct if pct is not None else _DEFAULTS["max_pct"],
            approved_ctas=ctas or _DEFAULTS["ctas"],
            headline_words=headline or _DEFAULTS["headline"],
            voice=voice or _DEFAULTS["voice"],
            cold_hours=int(facts.group(1)) if facts else _DEFAULTS["cold"],
            hot_hours=int(facts.group(2)) if facts else _DEFAULTS["hot"],
            price_usd=int(price.group(1)) if price else _DEFAULTS["price"],
            source=source,
            missing=missing,
        )


@dataclass
class Offer:
    type: str                   # early_access | none | winback_pct | bundle_pct
    pct: Optional[int]
    label: str


def make_offer(kind: str, pct: Optional[int] = None) -> Offer:
    if kind == "winback_pct" and pct:
        return Offer(kind, pct, f"{pct}% win-back discount")
    if kind == "bundle_pct" and pct:
        return Offer(kind, pct, f"{pct}% bundle discount")
    if kind == "early_access":
        return Offer(kind, None, "Early access perk (no discount)")
    return Offer("none", None, "No discount")


# --------------------------------------------------------------------------- #
# Cohort playbook (strategy defaults; Cycle 2 overrides come from Meko learnings)
# --------------------------------------------------------------------------- #
PLAYBOOK: dict[str, dict[str, Any]] = {
    "high_ltv_vips": dict(
        label="High-LTV VIPs", angle="limited_drop", offer="early_access", cta="Claim Early Access",
        scene="dark_minimalist", finish="matte Obsidian",
        channel_order=["Instagram", "Email", "Facebook"],
        tie_reason="limited drops need visual impact first, so Instagram leads and Email confirms",
    ),
    "first_time_explorers": dict(
        label="First-Time Explorers", angle="benefit_intro", offer="none", cta="Shop Now",
        scene="warm_sunset", finish="Terracotta",
        channel_order=["Instagram", "Facebook", "Email"],
        tie_reason="discovery shoppers respond to social feeds before owned channels",
    ),
    "churned_at_risk": dict(
        label="Churned / At-Risk", angle="winback_flat", offer="winback_pct", cta="Shop Now",
        scene="dark_minimalist", finish="Terracotta",
        channel_order=["Email", "Facebook", "Instagram"],
        tie_reason="win-back urgency is cheapest on owned Email, with Facebook as paid retargeting",
    ),
}

FORMATS = {
    "Instagram": "Story + Reel, 9:16, headline overlay, CTA sticker",
    "Facebook": "Feed image or carousel, 4:5, proof-first copy",
    "Email": "Hero image + single CTA button, plain-text fallback",
}
WINDOWS = {
    "Instagram": "Evenings 19:00-21:00 local",
    "Facebook": "Lunch 12:00-13:30 or evenings 20:00-22:00 local",
    "Email": "Tue/Thu 10:00 local",
}


# --------------------------------------------------------------------------- #
# Data shapes
# --------------------------------------------------------------------------- #
@dataclass
class SegmentBrief:
    cohort: str
    label: str
    size: int
    traits: str
    avg_orders: float
    avg_ltv_usd: float
    avg_order_value_usd: float
    avg_days_since_last_order: float
    days_since_last_order_range: list[int]
    channel_mix: dict[str, int]          # percent
    top_products: list[str]


@dataclass
class CreativeAsset:
    cohort: str
    label: str
    angle: str
    headline: str
    body: str
    cta: str
    offer: dict[str, Any]
    visual_direction: dict[str, Any]
    copy_source: str
    compliance: list[dict[str, Any]]
    proof_slot: Optional[str] = None
    notes: list[str] = field(default_factory=list)


@dataclass
class ChannelPlan:
    cohort: str
    label: str
    primary: str
    secondary: Optional[str]
    budget_split: dict[str, int]
    formats: dict[str, str]
    send_windows: dict[str, str]
    rationale: list[str]


@dataclass
class Learning:
    cohort: str
    run: str
    verdict: str
    winning_channel: str
    drop_channel: Optional[str]
    copy_angle: str
    offer: dict[str, Any]
    cta: str
    finding: str
    evidence: dict[str, Any]


# --------------------------------------------------------------------------- #
# Ollama (optional)
# --------------------------------------------------------------------------- #
class OllamaClient:
    def __init__(self, host: str, model: str, enabled: bool = True, timeout: float = 60.0):
        self.host = host.rstrip("/")
        self.model = model
        self.enabled = enabled
        self.timeout = timeout
        self._status: Optional[dict[str, Any]] = None
        self._checked_at = 0.0
        self._lock = threading.Lock()

    @classmethod
    def from_env(cls) -> "OllamaClient":
        return cls(
            host=os.getenv("OLLAMA_HOST", "http://localhost:11434"),
            model=os.getenv("OLLAMA_MODEL", "llama3.2"),
            enabled=os.getenv("OLLAMA_ENABLED", "true").lower() not in ("0", "false", "no"),
        )

    def status(self, max_age: float = 15.0) -> dict[str, Any]:
        with self._lock:
            if self._status and time.time() - self._checked_at < max_age:
                return self._status
            self._status = self._probe()
            self._checked_at = time.time()
            return self._status

    def _probe(self) -> dict[str, Any]:
        base = {"model": self.model, "host": self.host}
        if not self.enabled:
            return {**base, "available": False, "reason": "disabled via OLLAMA_ENABLED"}
        try:
            r = requests.get(f"{self.host}/api/tags", timeout=1.5)
            r.raise_for_status()
            names = [m.get("name", "") for m in r.json().get("models", [])]
        except (requests.RequestException, ValueError):
            return {**base, "available": False, "reason": "Ollama is not running"}
        if any(n == self.model or n.startswith(self.model + ":") for n in names):
            return {**base, "available": True, "reason": "ready"}
        return {**base, "available": False, "reason": f"model not pulled (run: ollama pull {self.model})"}

    def available(self) -> bool:
        return bool(self.status()["available"])

    def generate_json(self, system: str, user: str) -> Optional[dict[str, Any]]:
        try:
            r = requests.post(
                f"{self.host}/api/chat",
                json={"model": self.model, "stream": False, "format": "json",
                      "options": {"temperature": 0.4},
                      "messages": [{"role": "system", "content": system},
                                   {"role": "user", "content": user}]},
                timeout=self.timeout,
            )
            r.raise_for_status()
            data = json.loads(r.json()["message"]["content"])
            return data if isinstance(data, dict) else None
        except (requests.RequestException, ValueError, KeyError) as exc:
            log.warning("Ollama call failed, using deterministic copy: %s", exc)
            with self._lock:  # re-probe on next status() call
                self._checked_at = 0.0
            return None


# --------------------------------------------------------------------------- #
# Copy: deterministic templates + validation
# --------------------------------------------------------------------------- #
def deterministic_copy(cohort: str, angle: str, offer: Offer, rules: BrandRules) -> tuple[str, str, Optional[str]]:
    c, h, pct = rules.cold_hours, rules.hot_hours, offer.pct
    table: dict[tuple[str, str], tuple[str, str, Optional[str]]] = {
        ("high_ltv_vips", "limited_drop"): (
            "First Access. Limited Obsidian Drop.",
            f"You get it before anyone else. The AeroFlask Pro 24oz keeps drinks cold for {c} hours and hot for {h}, "
            "sealed by a leak-proof magnetic lid. Early access, no waiting.", None),
        ("high_ltv_vips", "early_access_scale"): (
            "Your Early Access Is Live",
            f"Members move first. Choose matte Obsidian or Terracotta and lock it in before public release. "
            f"{c} hours cold. {h} hours hot.", None),
        ("first_time_explorers", "benefit_intro"): (
            f"Cold {c} Hours. Hot {h}.",
            f"One bottle, all day. Vacuum insulation keeps drinks cold for {c} hours and hot for {h}, "
            "and the leak-proof magnetic lid keeps your bag dry.", None),
        ("first_time_explorers", "education_and_proof"): (
            "Fill Once. Cold All Day.",
            f"Vacuum insulation keeps drinks cold for {c} hours and hot for {h}, so one morning fill covers your day. "
            "Leak-proof magnetic lid, matte finish. See what verified owners say, then upgrade your carry.",
            "Add one or two verified customer reviews here before launch (none are invented)."),
        ("churned_at_risk", "winback_flat"): (
            f"Come Back. Save {pct}% Today.",
            f"Your AeroFlask Pro 24oz is ready when you are: cold for {c} hours, hot for {h}, leak-proof. "
            f"Take {pct}% off your next order this week.", None),
        ("churned_at_risk", "bundle_urgency"): (
            f"Bundle Up. Save {pct}% Now.",
            f"Pair the Pro 24oz with a straw lid and save {pct}% on the bundle. "
            f"Cold for {c} hours, hot for {h}, leak-proof. Offer ends this week.", None),
    }
    key = (cohort, angle)
    if key not in table:
        key = (cohort, PLAYBOOK[cohort]["angle"])
    return table[key]


def compliance_report(headline: str, body: str, cta: str, offer: Offer, rules: BrandRules) -> list[dict[str, Any]]:
    text = f"{headline} {body}"
    lo, hi = rules.headline_words
    cap = rules.max_winback_discount_pct
    pcts = {int(x) for x in re.findall(r"(\d+)\s*(?:%|percent)", text, re.I)}
    allowed = {offer.pct} if offer.pct else set()
    discount_words = re.search(r"discount|coupon|\bsale\b|promo|\d\s*%\s*off", text, re.I)
    checks = [
        (f"Headline is {lo}-{hi} words", lo <= len(headline.split()) <= hi),
        ("No banned phrases", not any(b.lower() in text.lower() for b in rules.banned_phrases)),
        ("No exclamation spam", text.count("!") <= 1),
        ("CTA is on the approved list", cta.lower() in {x.lower() for x in rules.approved_ctas}),
        (f"Discount within the {cap}% cap", all(p <= cap for p in pcts)),
        ("Percentages match the approved offer", pcts <= allowed),
        ("No discount language without a discount offer", bool(offer.pct) or not discount_words),
        ("No customer identifiers", not any(p.search(text) for p in _PII_PATTERNS)),
        ("Body is ad-length (<= 300 chars)", 0 < len(body) <= 300),
    ]
    return [{"rule": name, "ok": ok} for name, ok in checks]


def visual_direction(cohort: str, angle: str, cta: str, headline: str) -> dict[str, Any]:
    pb = PLAYBOOK[cohort]
    finish = pb["finish"]
    if pb["scene"] == "warm_sunset":
        scene = (f"Warm sunset scene: golden-hour backlight, high-contrast studio fill, {finish} bottle on a "
                 "rooftop or trail ledge, long shadows, glowing rim highlights on the metal.")
        palette = "Burnt orange, deep amber, charcoal"
    else:
        scene = (f"Sleek dark minimalist set: matte black backdrop, one hard key light with a thin rim light, "
                 f"{finish} bottle centered on a low plinth, condensation beads on the steel.")
        palette = "Near-black, graphite, terracotta accent" if finish == "Terracotta" else "Near-black, graphite, cool white"
    props = ["AeroFlask Pro 24oz"]
    if angle == "bundle_urgency":
        props.append("straw lid (bundle shot)")
    if angle == "education_and_proof":
        props.append("callout: 36h cold / 18h hot")
    return {
        "scene": "warm sunset" if pb["scene"] == "warm_sunset" else "dark minimalist",
        "lighting": "High-contrast studio lighting",
        "description": scene,
        "palette": palette,
        "props": props,
        "headline_overlay": headline,
        "cta_button": cta,
    }


# --------------------------------------------------------------------------- #
# Strategy (rule-driven; Cycle 2 reads Meko learnings)
# --------------------------------------------------------------------------- #
def strategy_for(cohort: str, rules: BrandRules, learning: Optional[Learning]) -> tuple[str, Offer, str, list[str]]:
    pb = PLAYBOOK[cohort]
    cap = rules.max_winback_discount_pct
    angle, kind = pb["angle"], pb["offer"]
    pct: Optional[int] = cap if kind == "winback_pct" else None
    cta = pb["cta"]
    notes: list[str] = []

    if learning:
        angle = learning.copy_angle or angle
        kind = learning.offer.get("type", kind)
        pct = learning.offer.get("pct", pct)
        cta = learning.cta or cta
        notes.append(f"Adapted from Cycle 1 learning ({learning.verdict}): {learning.finding}")

    if cohort == "high_ltv_vips" and kind in ("winback_pct", "bundle_pct"):
        kind, pct = "early_access", None
        notes.append("Governance: VIPs receive exclusivity, not discounts.")
    if kind in ("winback_pct", "bundle_pct"):
        pct = min(int(pct or 0), cap)
        if pct <= 0:
            kind, pct = "none", None
        elif pct == cap and (learning is None or learning.offer.get("pct", 0) > cap):
            notes.append(f"Discount held at the {cap}% win-back cap.")

    approved = {c.lower(): c for c in rules.approved_ctas}
    cta = approved.get(cta.lower()) or rules.approved_ctas[0]
    return angle, make_offer(kind, pct), cta, notes


# --------------------------------------------------------------------------- #
# Meko helpers shared by brand_kit agents
# --------------------------------------------------------------------------- #
def parse_learning(text: str) -> Optional[Learning]:
    if LEARNING_MARKER not in text or "JSON:" not in text:
        return None
    start = text.find("{", text.find("JSON:"))
    if start < 0:
        return None
    try:
        data, _ = json.JSONDecoder().raw_decode(text[start:])
        return Learning(
            cohort=data["cohort"], run=str(data["run"]), verdict=data["verdict"],
            winning_channel=data["winning_channel"], drop_channel=data.get("drop_channel"),
            copy_angle=data["copy_angle"], offer=data.get("offer") or {}, cta=data.get("cta", ""),
            finding=data.get("finding", ""), evidence=data.get("evidence") or {},
        )
    except (ValueError, KeyError, TypeError):
        return None


def _latest_per_cohort(items: list[Learning]) -> dict[str, Learning]:
    out: dict[str, Learning] = {}
    for item in items:
        try:
            newer = item.cohort not in out or int(item.run, 16) > int(out[item.cohort].run, 16)
        except ValueError:
            newer = item.cohort not in out
        if newer:
            out[item.cohort] = item
    return out


class CycleContext:
    """Per-cycle state: one Meko conversation per datapack, warnings, cached learnings."""

    def __init__(self, cycle: int):
        self.cycle = cycle
        self.warnings: list[str] = []
        self._conversations: dict[str, str] = {}
        self.learnings: Optional[dict[str, Learning]] = None
        self.learning_source: Optional[str] = None

    def conv(self, client: ScopedMekoClient) -> str:
        key = client.scope.value
        if key not in self._conversations:
            self._conversations[key] = client.create_conversation(f"Cycle {self.cycle}: {key}")
        return self._conversations[key]


class BaseAgent:
    name = "Agent"
    SCOPE: Scope

    def __init__(self, hub: MekoHub):
        # Only the one scoped client this agent is entitled to; the hub is deliberately not kept.
        self.client: ScopedMekoClient = hub.scope(self.SCOPE)

    def _trace(self, ctx: CycleContext, input_text: str, output_text: str,
               plan: list[str], reasoning: str) -> bool:
        try:
            self.client.add_message(ctx.conv(self.client), input=f"[{self.name}] {input_text}",
                                    output=output_text, plan=plan, reasoning=reasoning,
                                    metadata={"agent": self.name, "cycle": ctx.cycle})
            return True
        except MekoError as exc:
            ctx.warnings.append(f"{self.name}: trace not logged ({exc})")
            return False

    def _rules(self, ctx: CycleContext) -> BrandRules:
        res = self.client.retrieve(
            ctx.conv(self.client),
            "AeroFlask brand voice, visual rules, banned phrases, approved CTAs, offer rules, product sheet",
            limit=8)
        rules = BrandRules.from_texts(res.texts())
        if rules.missing:
            ctx.warnings.append(f"{self.name}: brand rules incomplete from Meko, defaults used for {rules.missing}")
        return rules

    def _learnings(self, ctx: CycleContext) -> dict[str, Learning]:
        if ctx.learnings is not None:
            return ctx.learnings
        conv = ctx.conv(self.client)
        res = self.client.retrieve(conv, "ContextCon Cycle 1 learning verdict winning channel copy angle offer", limit=8)
        found = [l for l in (parse_learning(s.text) for s in res.snippets) if l]
        source = "promoted fallback" if res.used_promoted_fallback else "knowledge base search"
        if not found:  # KB may return other chunks, or still be indexing
            found = [l for l in (parse_learning(s.text) for s in self.client.list_promoted(conv, page_size=50)) if l]
            source = "promoted memories list"
        ctx.learnings = _latest_per_cohort(found)
        ctx.learning_source = source if ctx.learnings else None
        if not ctx.learnings:
            ctx.warnings.append("No Cycle 1 learnings found in brand_kit; Cycle 2 repeats the baseline.")
        return ctx.learnings


# --------------------------------------------------------------------------- #
# 1. Segmentation (customer_crm only)
# --------------------------------------------------------------------------- #
class SegmentationAgent(BaseAgent):
    name = "SegmentationAgent"
    SCOPE = Scope.CUSTOMER_CRM

    @staticmethod
    def _records(text: str) -> list[dict[str, Any]]:
        idx = text.find("JSON:")
        start = text.find("[", idx) if idx >= 0 else -1
        if start < 0:
            return []
        try:
            data, _ = json.JSONDecoder().raw_decode(text[start:])
        except ValueError:
            return []
        return [r for r in data if isinstance(r, dict) and r.get("cohort")]

    @staticmethod
    def _traits(text: str) -> str:
        m = re.search(r"\(([^)]*)\)", text.split("JSON:")[0])
        if not m:
            return ""
        inner = m.group(1)
        return inner.split(";", 1)[1].strip() if ";" in inner else inner.strip()

    def run(self, ctx: CycleContext) -> list[SegmentBrief]:
        conv = ctx.conv(self.client)
        rows: dict[str, dict[str, dict]] = {c: {} for c in COHORTS}
        traits: dict[str, str] = {}

        def ingest(res: SearchResult) -> None:
            for snip in res.snippets:
                for rec in self._records(snip.text):
                    cohort = rec["cohort"]
                    if cohort in rows:
                        rows[cohort][str(rec.get("customer_id") or id(rec))] = rec
                        traits.setdefault(cohort, self._traits(snip.text))

        ingest(self.client.context_search(conv, "customer cohorts: high_ltv_vips, first_time_explorers, churned_at_risk", limit=6))
        for cohort in COHORTS:
            if not rows[cohort]:
                ingest(self.client.context_search(conv, f"cohort {cohort} customers", limit=3))
            if not rows[cohort]:
                ctx.warnings.append(f"SegmentationAgent: no records found for {cohort}")

        briefs: list[SegmentBrief] = []
        for cohort in COHORTS:
            recs = list(rows[cohort].values())
            if not recs:
                continue
            days = [int(r["days_since_last_order"]) for r in recs]
            orders = sum(int(r["orders_count"]) for r in recs)
            ltv = sum(float(r["lifetime_value_usd"]) for r in recs)
            chans = Counter(r["preferred_channel"] for r in recs)
            products = Counter(r["last_product_bought"] for r in recs)
            brief = SegmentBrief(
                cohort=cohort, label=PLAYBOOK[cohort]["label"], size=len(recs), traits=traits.get(cohort, ""),
                avg_orders=round(orders / len(recs), 1), avg_ltv_usd=round(ltv / len(recs), 2),
                avg_order_value_usd=round(ltv / orders, 2) if orders else 0.0,
                avg_days_since_last_order=round(statistics.mean(days), 1),
                days_since_last_order_range=[min(days), max(days)],
                channel_mix={ch: round(100 * n / len(recs)) for ch, n in chans.most_common()},
                top_products=[p for p, _ in products.most_common(3)],
            )
            self._assert_anonymous(brief, recs)
            briefs.append(brief)

        summary = "; ".join(f"{b.cohort} n={b.size}" for b in briefs)
        self._trace(ctx, "Build anonymized segment briefs from customer_crm",
                    f"{len(briefs)} segments: {summary}. Identifiers dropped, aggregates only.",
                    ["Search customer_crm for cohort records", "Aggregate per cohort",
                     "Drop IDs, names and contact data", "Hand briefs to CreativeAgent"],
                    "Downstream agents get audience shape, never individuals.")
        return briefs

    @staticmethod
    def _assert_anonymous(brief: SegmentBrief, recs: list[dict]) -> None:
        dumped = json.dumps(asdict(brief))
        names = {str(r.get("name", "")).strip() for r in recs if r.get("name")}
        if any(p.search(dumped) for p in _PII_PATTERNS) or any(n and n in dumped for n in names):
            raise ScopeError("segment brief contained customer identifiers; refusing to pass it downstream")


# --------------------------------------------------------------------------- #
# 2. Creative (brand_kit only)
# --------------------------------------------------------------------------- #
class CreativeAgent(BaseAgent):
    name = "CreativeAgent"
    SCOPE = Scope.BRAND_KIT

    def __init__(self, hub: MekoHub, llm: Optional[OllamaClient] = None):
        super().__init__(hub)
        self.llm = llm

    def run(self, ctx: CycleContext, segments: list[SegmentBrief]) -> tuple[list[CreativeAsset], BrandRules]:
        rules = self._rules(ctx)
        learnings = self._learnings(ctx) if ctx.cycle > 1 else {}
        assets: list[CreativeAsset] = []
        for seg in segments:
            learning = learnings.get(seg.cohort)
            angle, offer, cta, notes = strategy_for(seg.cohort, rules, learning)
            headline, body, proof, source = self._write(seg, angle, offer, rules, notes)
            assets.append(CreativeAsset(
                cohort=seg.cohort, label=seg.label, angle=angle, headline=headline, body=body, cta=cta,
                offer=asdict(offer), visual_direction=visual_direction(seg.cohort, angle, cta, headline),
                copy_source=source, compliance=compliance_report(headline, body, cta, offer, rules),
                proof_slot=proof, notes=notes))
        self._trace(ctx, f"Write Cycle {ctx.cycle} creative for {len(segments)} segments",
                    "; ".join(f"{a.cohort}: '{a.headline}' / {a.cta} / {a.offer['label']} ({a.copy_source})" for a in assets),
                    ["Retrieve brand rules from brand_kit", "Pick angle, offer and CTA by rule",
                     "Draft copy and validate against brand rules", "Attach visual direction"],
                    f"Brand rules source: {rules.source}. Offers and CTAs are rule-driven; the model only drafts wording.")
        return assets, rules

    def _write(self, seg: SegmentBrief, angle: str, offer: Offer, rules: BrandRules,
               notes: list[str]) -> tuple[str, str, Optional[str], str]:
        det_headline, det_body, proof = deterministic_copy(seg.cohort, angle, offer, rules)
        if not (self.llm and self.llm.available()):
            reason = self.llm.status()["reason"] if self.llm else "no LLM configured"
            return det_headline, det_body, proof, f"deterministic ({reason})"

        lo, hi = rules.headline_words
        system = (
            f"You write ad copy for AeroFlask, a D2C insulated bottle brand. Voice: {rules.voice}. "
            f"Headline: {lo} to {hi} words, no exclamation marks. Never use: {', '.join(rules.banned_phrases)}. "
            f"Product facts: AeroFlask Pro 24oz, ${rules.price_usd}, cold {rules.cold_hours}h, hot {rules.hot_hours}h, "
            "leak-proof magnetic lid, matte Obsidian and Terracotta. Do not invent reviews, stats or awards. "
            'Reply as JSON: {"headline": string, "body": string}. Body under 40 words.')
        offer_line = {
            "early_access": "Offer: early access only. Do not mention discounts, prices off or percentages.",
            "none": "Offer: none. Do not mention discounts or percentages.",
        }.get(offer.type, f"Offer: exactly {offer.pct}% off. Use that number and no other percentage.")
        user = (f"Segment: {seg.label} ({seg.traits}). Preferred channels: {seg.channel_mix}. "
                f"Angle: {angle}. {offer_line}")
        draft = self.llm.generate_json(system, user)
        if not draft or not isinstance(draft.get("headline"), str) or not isinstance(draft.get("body"), str):
            return det_headline, det_body, proof, "deterministic (Ollama returned no usable draft)"
        headline, body = draft["headline"].strip(), draft["body"].strip()
        cta = PLAYBOOK[seg.cohort]["cta"]
        failed = [c["rule"] for c in compliance_report(headline, body, cta, offer, rules) if not c["ok"]]
        if failed:
            notes.append(f"Ollama draft rejected ({'; '.join(failed)}); deterministic copy used.")
            return det_headline, det_body, proof, "deterministic (Ollama draft failed brand checks)"
        return headline, body, proof, f"ollama:{self.llm.model}"


# --------------------------------------------------------------------------- #
# 3. Channel (brand_kit only)
# --------------------------------------------------------------------------- #
class ChannelAgent(BaseAgent):
    name = "ChannelAgent"
    SCOPE = Scope.BRAND_KIT

    def run(self, ctx: CycleContext, segments: list[SegmentBrief]) -> list[ChannelPlan]:
        rules = self._rules(ctx)
        learnings = self._learnings(ctx) if ctx.cycle > 1 else {}
        plans: list[ChannelPlan] = []
        for seg in segments:
            pb = PLAYBOOK[seg.cohort]
            order: list[str] = pb["channel_order"]
            mix = {ch: seg.channel_mix.get(ch, 0) for ch in order}
            ranked = sorted(mix, key=lambda ch: (-mix[ch], order.index(ch)))
            primary, secondary = ranked[0], ranked[1]
            split = {primary: 70, secondary: 30}
            why = [f"Preferred-channel mix across {seg.size} anonymized profiles: "
                   + ", ".join(f"{ch} {mix[ch]}%" for ch in ranked) + "."]
            if mix[ranked[0]] == mix[ranked[1]]:
                why.append(f"{ranked[0]} and {ranked[1]} tie, so the playbook decides: {pb['tie_reason']}.")

            learning = learnings.get(seg.cohort)
            if learning:
                win, drop = learning.winning_channel, learning.drop_channel
                if win in mix:
                    primary = win
                # Cycle 2 only uses channels that were actually tested in Cycle 1, minus any that lost money.
                tested = [ch for ch in ranked[:2] if ch != primary and ch != drop]
                secondary = tested[0] if tested else None
                if secondary is None:
                    split = {primary: 100}
                elif learning.verdict == "scale":
                    split = {primary: 80, secondary: 20}
                else:
                    split = {primary: 70, secondary: 30}
                why.append(f"Cycle 1 evidence ({learning.verdict}): {learning.finding}")
                if drop:
                    why.append(f"Dropping {drop}: it lost money in Cycle 1, so budget goes to proven channels only.")

            chosen = [primary] + ([secondary] if secondary else [])
            windows = {ch: WINDOWS[ch] for ch in chosen}
            if seg.cohort == "high_ltv_vips" and "Email" in windows:
                windows["Email"] = "Thu 10:00 local, 24h before public release"
            why.append(f"Formats follow the brand visual rules from brand_kit (source: {rules.source}): "
                       "high-contrast scenes, short headline overlay, approved CTA button.")
            why.append("Send windows are planning assumptions: the CRM holds no engagement-timestamp data.")
            plans.append(ChannelPlan(seg.cohort, seg.label, primary, secondary, split,
                                     {ch: FORMATS[ch] for ch in chosen}, windows, why))

        self._trace(ctx, f"Plan Cycle {ctx.cycle} channels",
                    "; ".join(f"{p.cohort}: {p.primary}" + (f" + {p.secondary}" if p.secondary else "") for p in plans),
                    ["Rank channels by segment preference", "Resolve ties by playbook",
                     "Apply Cycle 1 learnings if present", "Assign formats and send windows"],
                    "Every channel choice carries its rationale; windows are assumptions, not measurements.")
        return plans


# --------------------------------------------------------------------------- #
# 4. Analyst (brand_kit only): simulated metrics -> learnings -> Meko
# --------------------------------------------------------------------------- #
# (cohort, channel) -> baseline scenario. SIMULATED numbers that tell a plausible story.
_SCENARIOS: dict[tuple[str, str], dict[str, float]] = {
    ("high_ltv_vips", "Instagram"): dict(imp=40000, ctr=.072, cvr=.105, aov=86.0, roas=8.1),
    ("high_ltv_vips", "Email"): dict(imp=30000, ctr=.054, cvr=.098, aov=84.0, roas=7.0),
    ("first_time_explorers", "Instagram"): dict(imp=60000, ctr=.031, cvr=.012, aov=38.0, roas=1.3),
    ("first_time_explorers", "Facebook"): dict(imp=45000, ctr=.018, cvr=.019, aov=38.0, roas=1.7),
    ("churned_at_risk", "Email"): dict(imp=25000, ctr=.041, cvr=.030, aov=38.0, roas=2.4),
    ("churned_at_risk", "Facebook"): dict(imp=35000, ctr=.022, cvr=.011, aov=38.0, roas=0.9),
}
_GENERIC = dict(imp=20000, ctr=.025, cvr=.020, aov=38.0, roas=1.8)
SCALE_ROAS, MIN_CTR, LOW_CVR, TARGET_ROAS, FLOOR_ROAS = 4.0, 0.025, 0.02, 3.0, 1.0


def simulate_metrics(cycle1: dict[str, Any]) -> list[dict[str, Any]]:
    offers = {a["cohort"]: a["offer"] for a in cycle1["creative"]}
    rows: list[dict[str, Any]] = []
    for plan in cycle1["channels"]:
        for role, ch in (("primary", plan["primary"]), ("secondary", plan["secondary"])):
            if not ch:
                continue
            base = dict(_SCENARIOS.get((plan["cohort"], ch), _GENERIC))
            rng = random.Random(f"cycle1:{plan['cohort']}:{ch}")        # deterministic jitter
            ctr = base["ctr"] * (1 + rng.uniform(-.03, .03))
            cvr = base["cvr"] * (1 + rng.uniform(-.03, .03))
            roas = base["roas"] * (1 + rng.uniform(-.03, .03))
            pct = offers[plan["cohort"]].get("pct") or 0
            net_aov = base["aov"] * (1 - pct / 100)
            clicks = round(base["imp"] * ctr)
            conversions = max(1, round(clicks * cvr))
            revenue = conversions * net_aov
            spend = revenue / roas
            rows.append({
                "cohort": plan["cohort"], "channel": ch, "role": role, "simulated": True,
                "impressions": int(base["imp"]), "clicks": clicks, "conversions": conversions,
                "spend_usd": round(spend, 2), "revenue_usd": round(revenue, 2),
                "ctr": round(clicks / base["imp"], 4), "cvr": round(conversions / clicks, 4),
                "roas": round(revenue / spend, 2),
            })
    return rows


def evaluate(cohort: str, rows: list[dict[str, Any]], offer: dict[str, Any], run: str) -> Learning:
    best = max(rows, key=lambda r: r["roas"])
    primary = next((r for r in rows if r["role"] == "primary"), rows[0])
    others = [r for r in rows if r is not best]
    weak = [r["channel"] for r in rows if r["roas"] < FLOOR_ROAS]
    evidence = {"channels": [{k: r[k] for k in ("channel", "ctr", "cvr", "roas")} for r in rows], "simulated": True}
    pct = lambda x: f"{x * 100:.1f}%"

    if best["roas"] >= SCALE_ROAS:
        vs = f" versus {others[0]['roas']} on {others[0]['channel']}" if others else ""
        angle = PLAYBOOK[cohort]["angle"]
        return Learning(cohort, run, "scale", best["channel"], weak[0] if weak else None,
                        "early_access_scale" if angle == "limited_drop" else angle,
                        {"type": offer["type"], "pct": offer.get("pct")}, PLAYBOOK[cohort]["cta"],
                        f"{best['channel']} led at ROAS {best['roas']}{vs}; the current angle and offer convert at {pct(best['cvr'])}. Scale it.",
                        evidence)
    if primary["ctr"] >= MIN_CTR and primary["cvr"] < LOW_CVR:
        return Learning(cohort, run, "fix_conversion", best["channel"], weak[0] if weak else None,
                        "education_and_proof", {"type": "none", "pct": None}, "Upgrade Your Carry",
                        f"{primary['channel']} earned clicks (CTR {pct(primary['ctr'])}) but little conversion ({pct(primary['cvr'])}); "
                        f"{best['channel']} returned ROAS {best['roas']}. Shoppers need proof and durability education after the click.",
                        evidence)
    if best["roas"] < TARGET_ROAS and offer["type"] == "winback_pct":
        pct_now = int(offer.get("pct") or 0)
        return Learning(cohort, run, "fix_offer_economics", best["channel"], weak[0] if weak else None,
                        "bundle_urgency", {"type": "bundle_pct", "pct": max(5, pct_now - 5)}, "Upgrade Your Carry",
                        f"{best['channel']} led (ROAS {best['roas']}) but a flat {pct_now}% discount compresses margin"
                        + (f", and {weak[0]} lost money" if weak else "") + ". Test a smaller bundle offer with urgency.",
                        evidence)
    return Learning(cohort, run, "hold", best["channel"], weak[0] if weak else None,
                    PLAYBOOK[cohort]["angle"], {"type": offer["type"], "pct": offer.get("pct")},
                    PLAYBOOK[cohort]["cta"], f"No clear winner; hold the plan (best ROAS {best['roas']} on {best['channel']}).",
                    evidence)


def learning_text(l: Learning) -> str:
    payload = asdict(l)
    return (f"{LEARNING_MARKER} [{l.cohort}] (run {l.run}): {l.finding} "
            f"Recommendation: verdict {l.verdict}, lead with {l.winning_channel}"
            + (f", drop {l.drop_channel}" if l.drop_channel else "")
            + f", angle {l.copy_angle}, CTA {l.cta}. JSON: " + json.dumps(payload, separators=(",", ":")))


class AnalystAgent(BaseAgent):
    name = "AnalystAgent"
    SCOPE = Scope.BRAND_KIT

    def run(self, ctx: CycleContext, cycle1: dict[str, Any]) -> dict[str, Any]:
        conv = ctx.conv(self.client)
        metrics = simulate_metrics(cycle1)
        run = format(int(time.time()), "x")
        offers = {a["cohort"]: a["offer"] for a in cycle1["creative"]}
        learnings = [evaluate(c, [m for m in metrics if m["cohort"] == c], offers[c], run)
                     for c in COHORTS if any(m["cohort"] == c for m in metrics)]

        memory_ids: list[str] = []
        for l in learnings:
            memory_ids += self.client.memory_add(conv, learning_text(l), metadata={"cycle": 1, "cohort": l.cohort})
        promoted: Any = None
        promotion_error: Optional[str] = None
        try:
            promoted = self.client.memory_promote(conv, memory_ids)
        except MekoError as exc:
            promotion_error = str(exc)
            ctx.warnings.append(f"AnalystAgent: learnings written but NOT promoted ({exc})")

        self._trace(ctx, "Evaluate Cycle 1 (simulated) metrics and write learnings",
                    "; ".join(f"{l.cohort}: {l.verdict} -> {l.winning_channel}" for l in learnings)
                    + ("" if not promotion_error else " [promotion failed]"),
                    ["Simulate Cycle 1 metrics from the executed plan", "Apply ROAS/CTR/CVR decision rules",
                     "memory_add one structured learning per cohort", "memory_promote them to shared knowledge"],
                    f"Rules: ROAS >= {SCALE_ROAS} scale; high CTR + CVR < {LOW_CVR * 100:.0f}% fix conversion; "
                    f"ROAS < {TARGET_ROAS} on a discount fix offer economics.")
        return {
            "metrics": metrics, "learnings": [asdict(l) for l in learnings], "run": run,
            "memory_ids": memory_ids,
            "promoted_ids": (promoted or {}).get("inserted_ids", []) if isinstance(promoted, dict) else [],
            "promoted": promotion_error is None, "promotion_error": promotion_error,
            "simulated": True,
            "thresholds": {"scale_roas": SCALE_ROAS, "min_ctr": MIN_CTR, "low_cvr": LOW_CVR,
                           "target_roas": TARGET_ROAS, "floor_roas": FLOOR_ROAS},
        }


# --------------------------------------------------------------------------- #
# Cycle diff + orchestrator
# --------------------------------------------------------------------------- #
def diff_cycles(c1: dict[str, Any], c2: dict[str, Any], learnings: dict[str, dict]) -> list[dict[str, Any]]:
    def by_cohort(items: list[dict]) -> dict[str, dict]:
        return {i["cohort"]: i for i in items}
    a1, a2 = by_cohort(c1["creative"]), by_cohort(c2["creative"])
    p1, p2 = by_cohort(c1["channels"]), by_cohort(c2["channels"])
    out = []
    for cohort in COHORTS:
        if cohort not in a1 or cohort not in a2:
            continue
        l = learnings.get(cohort)
        reason = l["finding"] if l else "No learning retrieved for this segment."
        fields = [
            ("Headline", a1[cohort]["headline"], a2[cohort]["headline"]),
            ("Body copy", a1[cohort]["body"], a2[cohort]["body"]),
            ("CTA", a1[cohort]["cta"], a2[cohort]["cta"]),
            ("Offer", a1[cohort]["offer"]["label"], a2[cohort]["offer"]["label"]),
            ("Visual props", ", ".join(a1[cohort]["visual_direction"]["props"]),
             ", ".join(a2[cohort]["visual_direction"]["props"])),
            ("Primary channel", p1[cohort]["primary"], p2[cohort]["primary"]),
            ("Secondary channel", p1[cohort]["secondary"] or "none", p2[cohort]["secondary"] or "none"),
            ("Budget split", " / ".join(f"{k} {v}%" for k, v in p1[cohort]["budget_split"].items()),
             " / ".join(f"{k} {v}%" for k, v in p2[cohort]["budget_split"].items())),
        ]
        changes = [{"field": f, "before": b, "after": a, "reason": reason} for f, b, a in fields if b != a]
        out.append({"cohort": cohort, "label": PLAYBOOK[cohort]["label"],
                    "verdict": l["verdict"] if l else None, "changed": bool(changes), "changes": changes,
                    "learning": l})
    return out


class CampaignOrchestrator:
    """Runs the agents in order and holds the in-memory results the API serves."""

    def __init__(self, hub: MekoHub, llm: Optional[OllamaClient] = None):
        self.hub, self.llm = hub, llm
        self.cycle1: Optional[dict[str, Any]] = None
        self.analysis: Optional[dict[str, Any]] = None
        self.cycle2: Optional[dict[str, Any]] = None
        self.lock = threading.RLock()

    def pipeline(self) -> dict[str, bool]:
        return {"cycle1": self.cycle1 is not None,
                "learned": bool(self.analysis and self.analysis["promoted"]),
                "cycle2": self.cycle2 is not None}

    def _run_cycle(self, cycle: int) -> dict[str, Any]:
        ctx = CycleContext(cycle)
        stats: list[dict[str, Any]] = []

        def timed(agent: BaseAgent, fn, *args):
            t0 = time.perf_counter()
            try:
                return fn(*args)
            finally:
                stats.append({"agent": agent.name, "scope": agent.SCOPE.value,
                              "ms": int((time.perf_counter() - t0) * 1000)})

        seg_agent = SegmentationAgent(self.hub)
        channel_agent = ChannelAgent(self.hub)
        creative_agent = CreativeAgent(self.hub, self.llm)

        segments = timed(seg_agent, seg_agent.run, ctx)
        assets, rules = timed(creative_agent, creative_agent.run, ctx, segments)
        plans = timed(channel_agent, channel_agent.run, ctx, segments)
        return {
            "cycle": cycle,
            "segments": [asdict(s) for s in segments],
            "creative": [asdict(a) for a in assets],
            "channels": [asdict(p) for p in plans],
            "brand_rules": {**asdict(rules), "headline_words": list(rules.headline_words)},
            "learnings_used": [asdict(l) for l in (ctx.learnings or {}).values()],
            "learning_source": ctx.learning_source,
            "agents": stats,
            "warnings": ctx.warnings,
            "llm": self.llm.status() if self.llm else {"available": False, "reason": "no LLM configured"},
        }

    def run_cycle_1(self) -> dict[str, Any]:
        with self.lock:
            self.cycle1 = self._run_cycle(1)
            self.analysis = None
            self.cycle2 = None
            return self.cycle1

    def analyze_and_learn(self) -> dict[str, Any]:
        with self.lock:
            if not self.cycle1:
                raise LookupError("Run Cycle 1 first.")
            ctx = CycleContext(1)
            agent = AnalystAgent(self.hub)
            t0 = time.perf_counter()
            result = agent.run(ctx, self.cycle1)
            result["agents"] = [{"agent": agent.name, "scope": agent.SCOPE.value,
                                 "ms": int((time.perf_counter() - t0) * 1000)}]
            result["warnings"] = ctx.warnings
            self.analysis = result
            self.cycle2 = None
            return result

    def run_cycle_2(self) -> dict[str, Any]:
        with self.lock:
            if not self.cycle1:
                raise LookupError("Run Cycle 1 first.")
            result = self._run_cycle(2)
            result["diff"] = diff_cycles(self.cycle1, result, {l["cohort"]: l for l in result["learnings_used"]})
            self.cycle2 = result
            return result
