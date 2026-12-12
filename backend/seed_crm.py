"""
seed_crm.py - populate the `customer_crm` datapack with the synthetic AeroFlask CRM.

Seeds 30 fictional customers in three behavioral cohorts (10 each), one compact
memory per cohort plus one decision-trace message per cohort:

    high_ltv_vips         3+ orders, AOV $75+, responds to limited-edition drops
    first_time_explorers  1 order in the last 30 days, AOV $38, needs proof and education
    churned_at_risk       1-2 orders, 65-120 days since last purchase, price-sensitive

All data is synthetic. Run from the backend folder (needs backend/.env):

    python seed_crm.py --dry-run     # print what would be written; no network, no API key needed
    python seed_crm.py               # seed customer_crm
    python seed_crm.py --force       # seed again even if the cohorts already exist

Do not edit the memory text format: SegmentationAgent parses the "JSON:" payload
and the "(Cohort X, 10 customers; traits)" header.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

try:
    from dotenv import load_dotenv

    # Same as load_dotenv(dotenv_path=".env") when run from backend/, but also works from the repo root.
    load_dotenv(dotenv_path=Path(__file__).with_name(".env"))
except ImportError:
    print("note: python-dotenv is not installed; using the existing environment only.", file=sys.stderr)

from meko_client import MekoAuthError, MekoError, MekoHub, ScopedMekoClient  # noqa: E402

COHORTS = ("high_ltv_vips", "first_time_explorers", "churned_at_risk")

COHORT_META = {
    "high_ltv_vips": ("A", "3+ past orders, AOV $75+, high email/Instagram engagement, responds to limited-edition drops"),
    "first_time_explorers": ("B", "1 past order in last 30 days, AOV $38, browsed accessories, needs social proof and hydration/durability education"),
    "churned_at_risk": ("C", "1-2 past orders, 65-120 days since last purchase, price-sensitive, responds to bundle/win-back urgency"),
}

P = "AeroFlask Pro 24oz"
# (name, orders_count, lifetime_value_usd, days_since_last_order, preferred_channel, last_product_bought)
_ROWS: dict[str, list[tuple[str, int, float, int, str, str]]] = {
    "high_ltv_vips": [
        ("Maya Whitfield", 5, 412.50, 9, "Instagram", f"{P} Terracotta Limited Edition"),
        ("Daniel Okafor", 4, 336.00, 14, "Email", f"{P} Obsidian + Tumbler Lid Bundle"),
        ("Priya Nair", 6, 521.40, 5, "Instagram", f"{P} Sunset Drop Limited Edition"),
        ("Lucas Brandt", 3, 247.50, 21, "Email", f"{P} Obsidian"),
        ("Sofia Marchetti", 7, 604.80, 3, "Instagram", f"{P} Terracotta Duo Set Limited Edition"),
        ("Ethan Cho", 3, 238.00, 30, "Email", f"{P} + Carry Sling"),
        ("Aaliyah Brooks", 4, 318.00, 11, "Instagram", f"{P} Terracotta"),
        ("Marcus Lindqvist", 5, 440.00, 7, "Email", f"{P} Midnight Drop Limited Edition"),
        ("Hana Takahashi", 3, 261.00, 18, "Instagram", f"{P} Obsidian + Straw Lid"),
        ("Omar Haddad", 6, 498.00, 12, "Email", f"{P} Terracotta Duo Set Limited Edition"),
    ],
    "first_time_explorers": [
        ("Chloe Bennett", 1, 38.00, 4, "Instagram", f"{P} Obsidian"),
        ("Rohan Mehta", 1, 38.00, 6, "Facebook", f"{P} Terracotta"),
        ("Isabella Rossi", 1, 38.00, 11, "Instagram", f"{P} Terracotta"),
        ("Noah Fischer", 1, 38.00, 15, "Email", f"{P} Obsidian"),
        ("Zara Ahmed", 1, 38.00, 2, "Instagram", f"{P} Obsidian"),
        ("Tyler Nguyen", 1, 38.00, 19, "Facebook", f"{P} Terracotta"),
        ("Emma Kowalski", 1, 38.00, 8, "Email", f"{P} Obsidian"),
        ("Diego Alvarez", 1, 38.00, 23, "Instagram", f"{P} Terracotta"),
        ("Grace Sullivan", 1, 38.00, 27, "Facebook", f"{P} Obsidian"),
        ("Arjun Kapoor", 1, 38.00, 13, "Instagram", f"{P} Terracotta"),
    ],
    "churned_at_risk": [
        ("Brian Walsh", 1, 38.00, 72, "Email", f"{P} Obsidian"),
        ("Natalie Dubois", 2, 60.00, 88, "Facebook", f"{P} Terracotta + Straw Lid"),
        ("Kevin Patel", 1, 38.00, 101, "Email", f"{P} Obsidian"),
        ("Lauren Meyers", 2, 57.50, 67, "Instagram", f"{P} Terracotta + Cleaning Brush Set"),
        ("Jamal Robinson", 1, 38.00, 115, "Facebook", f"{P} Terracotta"),
        ("Olivia Grant", 2, 63.00, 94, "Email", f"{P} Obsidian + Silicone Boot"),
        ("Samuel Idowu", 1, 38.00, 120, "Facebook", f"{P} Obsidian"),
        ("Mei Lin Zhao", 2, 60.00, 79, "Instagram", f"{P} Terracotta + Straw Lid"),
        ("Victor Santos", 1, 38.00, 65, "Email", f"{P} Terracotta"),
        ("Hannah Oakes", 2, 58.00, 108, "Facebook", f"{P} Obsidian + Carry Sling"),
    ],
}


def build_records() -> dict[str, list[dict[str, Any]]]:
    out: dict[str, list[dict[str, Any]]] = {}
    for cohort in COHORTS:
        tag = COHORT_META[cohort][0]
        out[cohort] = [
            {
                "customer_id": f"CUST-{tag}{i:02d}", "name": n, "cohort": cohort, "orders_count": o,
                "lifetime_value_usd": ltv, "days_since_last_order": d, "preferred_channel": ch,
                "last_product_bought": prod,
            }
            for i, (n, o, ltv, d, ch, prod) in enumerate(_ROWS[cohort], start=1)
        ]
    return out


def validate(records: dict[str, list[dict[str, Any]]]) -> None:
    """Fail loudly if an edit breaks a cohort definition."""
    for cohort, rows in records.items():
        assert len(rows) == 10, f"{cohort}: expected 10 customers, got {len(rows)}"
        assert len({r["customer_id"] for r in rows}) == 10, f"{cohort}: duplicate customer_id"
        for r in rows:
            aov = r["lifetime_value_usd"] / r["orders_count"]
            if cohort == "high_ltv_vips":
                assert r["orders_count"] >= 3 and aov >= 75, f"{r['customer_id']}: not a VIP"
                assert r["preferred_channel"] in ("Instagram", "Email"), r["customer_id"]
            elif cohort == "first_time_explorers":
                assert r["orders_count"] == 1 and r["days_since_last_order"] <= 30, f"{r['customer_id']}: not a first-timer"
                assert r["lifetime_value_usd"] == 38.0, r["customer_id"]
            else:
                assert r["orders_count"] in (1, 2) and 65 <= r["days_since_last_order"] <= 120, f"{r['customer_id']}: not churned"
            assert r["preferred_channel"] in ("Instagram", "Facebook", "Email"), r["customer_id"]


def cohort_text(cohort: str, rows: list[dict[str, Any]]) -> str:
    tag, traits = COHORT_META[cohort]
    payload = json.dumps(rows, separators=(",", ":"))
    return f"Synthetic AeroFlask CRM, cohort {cohort} (Cohort {tag}, {len(rows)} customers; {traits}). JSON: {payload}"


def count_cohort_records(texts: list[str]) -> dict[str, int]:
    """Count customer records per cohort found in search results."""
    counts = {c: 0 for c in COHORTS}
    for text in texts:
        idx = text.find("JSON:")
        start = text.find("[", idx) if idx >= 0 else -1
        if start < 0:
            continue
        try:
            data, _ = json.JSONDecoder().raw_decode(text[start:])
        except ValueError:
            continue
        for rec in data:
            if isinstance(rec, dict) and rec.get("cohort") in counts:
                counts[rec["cohort"]] += 1
    return counts


def existing_cohorts(crm: ScopedMekoClient, conv: str) -> dict[str, int]:
    res = crm.context_search(conv, "customer cohorts: high_ltv_vips, first_time_explorers, churned_at_risk", limit=8)
    return count_cohort_records(res.texts())


def seed(crm: ScopedMekoClient, force: bool = False, verify: bool = True) -> int:
    records = build_records()
    validate(records)
    conv = crm.create_conversation("Seed customer_crm: synthetic AeroFlask CRM")
    already = {} if force else {c: n for c, n in existing_cohorts(crm, conv).items() if n >= 10}

    for cohort in COHORTS:
        if cohort in already:
            print(f"  SKIP  {cohort}: already has {already[cohort]} records (use --force to add again)")
            continue
        ids = crm.memory_add(conv, text=cohort_text(cohort, records[cohort]),
                             metadata={"source": "seed_crm.py", "cohort": cohort, "synthetic": True})
        crm.add_message(
            conv,
            input=f"Seed cohort {cohort} into customer_crm",
            output=f"Stored {len(records[cohort])} synthetic profiles as one memory ({', '.join(ids) or 'no id returned'}).",
            plan=["Validate cohort rules", "memory_add one compact JSON memory", "Log this trace"],
            reasoning="Synthetic data only; one memory per cohort keeps retrieval cohort-shaped.",
            metadata={"script": "seed_crm.py"},
        )
        print(f"  OK    {cohort}: stored 10 profiles" + ("" if ids else "  (warning: Meko returned no memory id)"))

    if not verify:
        return 0
    found = existing_cohorts(crm, conv)
    ok = all(found[c] >= 10 for c in COHORTS)
    print("\nVerification (semantic search over customer_crm):")
    for c in COHORTS:
        print(f"  {c:<22} {found[c]:>2} records readable")
    if not ok:
        print("\nSome cohorts were not returned yet. Search is semantic and can lag right after writes. "
              "Re-run `python seed_crm.py` in a minute to re-check; it skips cohorts that already exist.")
    return 0 if ok else 2


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Seed the synthetic AeroFlask CRM into customer_crm.")
    ap.add_argument("--dry-run", action="store_true", help="print what would be written; make no Meko calls")
    ap.add_argument("--force", action="store_true", help="seed even if the cohorts already exist (creates duplicates)")
    ap.add_argument("--no-verify", action="store_true", help="skip the read-back check")
    args = ap.parse_args(argv)

    records = build_records()
    validate(records)

    if args.dry_run:
        print("DRY RUN: no Meko calls will be made.\n")
        for cohort in COHORTS:
            text = cohort_text(cohort, records[cohort])
            sample = records[cohort][0]
            print(f"{cohort}: {len(records[cohort])} customers, {len(text)} chars. First record: {json.dumps(sample)}")
        return 0

    try:
        hub = MekoHub.from_env()
        print(f"Seeding customer_crm (datapack ...{hub.customer_crm.datapack_id[-6:]}) as agent '{hub.customer_crm.agent_id}'")
        return seed(hub.customer_crm, force=args.force, verify=not args.no_verify)
    except MekoAuthError as exc:
        print(f"\nAuth failed: {exc}\nCheck MEKO_API_KEY in backend/.env.", file=sys.stderr)
    except MekoError as exc:
        print(f"\nMeko error: {exc}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
