"""
meko_client.py - scoped Meko MCP client for ContextCon Challenge 04 (AeroFlask).

What this gives you
-------------------
* A tiny MCP "Streamable HTTP" transport for https://mcp.mekodata.ai/mcp
  (JSON-RPC over POST, handles JSON or SSE replies and the Mcp-Session-Id header).
* Two *scoped* clients, one per datapack:
      hub.brand_kit      -> brand rules, product sheet, approved campaign learnings
      hub.customer_crm   -> synthetic customer profiles and cohorts
  Each scoped client injects its own datapack_id on every call and refuses to
  accept a different one, so an agent holding the brand_kit client cannot read
  or write customer_crm by accident (and vice versa).
* Audit logging of every tool call (conversation_create, context_search,
  memory_add, memory_promote, conversation_add_message, memory_get_all) in
  memory (for the Gradio UI), via `logging`, and optionally to a JSONL file.

Setup
-----
    pip install requests python-dotenv

.env (all optional except the key):
    MEKO_API_KEY=...            # bearer token for the Meko MCP server (see note below)
    MEKO_MCP_URL=https://mcp.mekodata.ai/mcp
    MEKO_BRAND_KIT_ID=<your brand_kit datapack id>        # required
    MEKO_CUSTOMER_CRM_ID=<your customer_crm datapack id>  # required
    MEKO_AGENT_ID=claude_ai     # see note below
    MEKO_LOG_FILE=meko_calls.jsonl

Two assumptions to check against your Meko account:
  1. AUTH: the Meko connector uses authenticated access. This client sends
     `Authorization: Bearer $MEKO_API_KEY`. If Meko issues credentials another
     way (OAuth only, a different header), change `McpHttpTransport._headers`.
  2. AGENT ID: the seed data was written with agent_id "claude_ai". memory_search
     is cross-agent, but context_search says it "scopes" memory lookups by
     agent_id, so the default here matches the seed. If you use another id and
     searches come back empty, that is the first thing to check.

Smoke test (creates one small conversation record per datapack):
    python meko_client.py --smoke
"""
from __future__ import annotations

import json
import logging
import os
import re
import sys
import threading
import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Optional

import requests

try:  # optional
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:  # pragma: no cover
    pass

logger = logging.getLogger("meko")

DEFAULT_MCP_URL = "https://mcp.mekodata.ai/mcp"
# Datapack ids are deliberately NOT defaulted: set them in backend/.env.
DEFAULT_BRAND_KIT_ID = ""
DEFAULT_CUSTOMER_CRM_ID = ""
DEFAULT_AGENT_ID = "claude_ai"


# --------------------------------------------------------------------------- #
# Errors
# --------------------------------------------------------------------------- #
class MekoError(RuntimeError):
    """Any failure talking to Meko (transport, JSON-RPC, or a tool-level error)."""


class MekoAuthError(MekoError):
    """401/403 from the Meko MCP endpoint."""


class ScopeError(MekoError):
    """An operation would cross a datapack boundary or leak data across it."""


class _SessionExpired(Exception):
    pass


# --------------------------------------------------------------------------- #
# Call log
# --------------------------------------------------------------------------- #
@dataclass
class CallRecord:
    ts: str
    scope: str
    tool: str
    args: dict[str, Any]
    ok: bool
    ms: int
    error: str = ""
    summary: str = ""


class CallLog:
    """Thread-safe record of every Meko tool call, for the UI and for audit."""

    def __init__(self, file_path: Optional[str] = None, max_rows: int = 500):
        self._rows: list[CallRecord] = []
        self._lock = threading.Lock()
        self._file_path = file_path
        self._max_rows = max_rows

    def record(self, rec: CallRecord) -> None:
        level = logging.INFO if rec.ok else logging.WARNING
        logger.log(level, "[%s] %s %s (%d ms) %s", rec.scope, rec.tool, "ok" if rec.ok else "FAILED",
                   rec.ms, rec.error or rec.summary)
        with self._lock:
            self._rows.append(rec)
            if len(self._rows) > self._max_rows:
                del self._rows[: len(self._rows) - self._max_rows]
            if self._file_path:
                try:
                    with open(self._file_path, "a", encoding="utf-8") as fh:
                        fh.write(json.dumps(rec.__dict__, default=str) + "\n")
                except OSError as exc:  # logging must never break the app
                    logger.warning("could not write %s: %s", self._file_path, exc)

    def rows(self) -> list[dict[str, Any]]:
        with self._lock:
            return [r.__dict__.copy() for r in self._rows]

    def table(self) -> list[list[Any]]:
        """Rows shaped for gr.Dataframe: [time, scope, tool, status, ms, detail]."""
        with self._lock:
            return [[r.ts, r.scope, r.tool, "ok" if r.ok else "error", r.ms, r.error or r.summary]
                    for r in self._rows]

    def clear(self) -> None:
        with self._lock:
            self._rows.clear()


# --------------------------------------------------------------------------- #
# Transport: MCP over Streamable HTTP
# --------------------------------------------------------------------------- #
class McpHttpTransport:
    PROTOCOL_VERSION = "2025-03-26"

    def __init__(self, url: str, token: Optional[str] = None, timeout: float = 30.0, max_retries: int = 2):
        self.url = url
        self._token = token
        self.timeout = timeout
        self.max_retries = max_retries
        self._http = requests.Session()
        self._session_id: Optional[str] = None
        self._initialized = False
        self._next_id = 1
        self._lock = threading.RLock()

    # -- public ------------------------------------------------------------ #
    def call_tool(self, name: str, arguments: dict[str, Any]) -> Any:
        with self._lock:
            self._ensure_session()
            try:
                result = self._rpc("tools/call", {"name": name, "arguments": arguments})
            except _SessionExpired:
                self._reset()
                self._ensure_session()
                result = self._rpc("tools/call", {"name": name, "arguments": arguments})
            return self._parse_tool_result(name, result or {})

    # -- internals --------------------------------------------------------- #
    def _headers(self) -> dict[str, str]:
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if self._token:
            headers["Authorization"] = f"Bearer {self._token}"
        if self._session_id:
            headers["Mcp-Session-Id"] = self._session_id
        if self._initialized:
            headers["MCP-Protocol-Version"] = self.PROTOCOL_VERSION
        return headers

    def _reset(self) -> None:
        self._session_id = None
        self._initialized = False

    def _ensure_session(self) -> None:
        if self._initialized:
            return
        self._rpc("initialize", {
            "protocolVersion": self.PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {"name": "contextcon-agentic-marketing", "version": "0.1.0"},
        })
        self._initialized = True
        self._rpc("notifications/initialized", None, notify=True)

    def _rpc(self, method: str, params: Optional[dict], notify: bool = False) -> Any:
        payload: dict[str, Any] = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            payload["params"] = params
        rid = None
        if not notify:
            rid = self._next_id
            self._next_id += 1
            payload["id"] = rid

        last_exc: Optional[Exception] = None
        for attempt in range(self.max_retries + 1):
            try:
                resp = self._http.post(self.url, json=payload, headers=self._headers(),
                                       timeout=self.timeout, stream=True)
            except requests.ConnectionError as exc:  # never reached the server: safe to retry
                last_exc = exc
                time.sleep(0.5 * (2 ** attempt))
                continue
            except requests.Timeout as exc:  # may have executed: do NOT retry writes
                raise MekoError(f"timed out calling {method}: {exc}") from exc

            with resp:
                if resp.status_code in (401, 403):
                    raise MekoAuthError(
                        f"Meko rejected the credentials (HTTP {resp.status_code}). "
                        "Check MEKO_API_KEY and how your account issues MCP access."
                    )
                if resp.status_code == 404 and self._session_id and method != "initialize":
                    raise _SessionExpired()
                if resp.status_code >= 400:
                    raise MekoError(f"HTTP {resp.status_code} from Meko: {resp.text[:300]}")
                if method == "initialize":
                    self._session_id = resp.headers.get("Mcp-Session-Id") or self._session_id
                if notify:
                    return None
                return self._read_response(resp, rid)

        raise MekoError(f"could not reach {self.url}: {last_exc}")

    @staticmethod
    def _unwrap(message: dict[str, Any]) -> Any:
        if "error" in message:
            err = message["error"] or {}
            raise MekoError(f"JSON-RPC error {err.get('code')}: {err.get('message')}")
        return message.get("result")

    def _read_response(self, resp: requests.Response, rid: Optional[int]) -> Any:
        if "text/event-stream" in resp.headers.get("Content-Type", ""):
            for line in resp.iter_lines(decode_unicode=True):
                if not line or not line.startswith("data:"):
                    continue
                data = line[5:].strip()
                if not data:
                    continue
                try:
                    message = json.loads(data)
                except json.JSONDecodeError:
                    continue
                if isinstance(message, dict) and message.get("id") == rid:
                    return self._unwrap(message)
            raise MekoError("event stream ended without a response")
        try:
            return self._unwrap(resp.json())
        except ValueError as exc:
            raise MekoError(f"non-JSON reply from Meko: {resp.text[:200]}") from exc

    @staticmethod
    def _parse_tool_result(name: str, result: dict[str, Any]) -> Any:
        blocks = result.get("content") or []
        text = "\n".join(b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text")
        if result.get("isError"):
            raise MekoError(f"{name} failed: {text[:300]}")
        parsed: Any = result.get("structuredContent")
        if parsed is None:
            try:
                parsed = json.loads(text) if text else {}
            except json.JSONDecodeError:
                parsed = {"text": text}
        if isinstance(parsed, dict) and set(parsed) == {"result"}:
            parsed = parsed["result"]
        if isinstance(parsed, dict) and parsed.get("error"):
            raise MekoError(f"{name}: {parsed['error']} {parsed.get('detail', '')}".strip())
        return parsed


# --------------------------------------------------------------------------- #
# Result types
# --------------------------------------------------------------------------- #
@dataclass
class Snippet:
    text: str
    source: str  # memory | knowledge_base | promoted | conversation
    score: Optional[float] = None
    id: Optional[str] = None


@dataclass
class SearchResult:
    scope: str
    query: str
    snippets: list[Snippet] = field(default_factory=list)
    match_quality: Optional[str] = None
    used_promoted_fallback: bool = False
    raw: Any = None

    def texts(self) -> list[str]:
        return [s.text for s in self.snippets if s.text]


def _text_of(item: Any) -> str:
    if isinstance(item, str):
        return item
    if isinstance(item, dict):
        for key in ("content", "text", "chunk", "document", "memory", "data", "output"):
            if isinstance(item.get(key), str) and item[key]:
                return item[key]
        return json.dumps(item, default=str)
    return str(item)


# --------------------------------------------------------------------------- #
# Scoped client
# --------------------------------------------------------------------------- #
class Scope(str, Enum):
    BRAND_KIT = "brand_kit"
    CUSTOMER_CRM = "customer_crm"


# Brand-kit memories must never carry customer data.
_PII_PATTERNS = [
    re.compile(r"\bCUST-[A-Z0-9]+\b"),
    re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"),
    re.compile(r"\+?\d[\d\s().-]{8,}\d"),
]


class ScopedMekoClient:
    """All calls are pinned to one datapack. The datapack id cannot be overridden per call."""

    def __init__(self, scope: Scope, datapack_id: str, transport: McpHttpTransport,
                 log: CallLog, agent_id: str = DEFAULT_AGENT_ID):
        self.scope = scope
        self.datapack_id = datapack_id
        self.agent_id = agent_id
        self._transport = transport
        self._log = log
        self._conversations: set[str] = set()
        self.leaks_blocked = 0

    # -- low level --------------------------------------------------------- #
    def _call(self, tool: str, summary: str = "", **args: Any) -> Any:
        if "datapack_id" in args:
            raise ScopeError(f"{self.scope.value} client does not accept a datapack_id argument")
        args = {k: v for k, v in args.items() if v is not None}
        args["datapack_id"] = self.datapack_id
        args.setdefault("agent_id", self.agent_id)

        started = time.perf_counter()
        try:
            out = self._transport.call_tool(tool, args)
        except Exception as exc:
            self._record(tool, args, started, ok=False, error=str(exc))
            raise
        self._record(tool, args, started, ok=True, summary=summary)
        return out

    def _record(self, tool: str, args: dict[str, Any], started: float, ok: bool,
                error: str = "", summary: str = "") -> None:
        shown: dict[str, Any] = {}
        for key, value in args.items():
            if key in ("datapack_id", "agent_id"):
                continue
            if isinstance(value, str):
                shown[key] = value if len(value) <= 120 else value[:117] + "..."
            elif isinstance(value, list):
                shown[key] = f"[{len(value)} items]"
            else:
                shown[key] = value
        self._log.record(CallRecord(
            ts=time.strftime("%H:%M:%S"), scope=self.scope.value, tool=tool, args=shown,
            ok=ok, ms=int((time.perf_counter() - started) * 1000), error=error, summary=summary,
        ))

    def _own(self, conversation_id: str) -> str:
        if conversation_id not in self._conversations:
            raise ScopeError(
                f"conversation {conversation_id} was not created by the {self.scope.value} client; "
                "create one with create_conversation() or adopt_conversation() first"
            )
        return conversation_id

    # -- conversations ----------------------------------------------------- #
    def create_conversation(self, title: str, metadata: Optional[dict] = None,
                            session_id: Optional[str] = None) -> str:
        out = self._call(
            "conversation_create", summary=title,
            title=title, session_id=session_id,
            metadata=json.dumps(metadata) if metadata else None,
        )
        conv_id = out.get("id") if isinstance(out, dict) else None
        if not conv_id:
            raise MekoError(f"conversation_create returned no id: {out!r}")
        self._conversations.add(conv_id)
        return conv_id

    def adopt_conversation(self, conversation_id: str) -> str:
        """Explicitly resume a conversation that was created for THIS datapack."""
        self._conversations.add(conversation_id)
        return conversation_id

    def add_message(self, conversation_id: str, input: str, output: str,
                    plan: Optional[list[str]] = None, reasoning: Optional[str] = None,
                    metadata: Optional[dict] = None) -> Any:
        return self._call(
            "conversation_add_message", summary=input[:80],
            conversation_id=self._own(conversation_id), input=input, output=output,
            plan=plan, reasoning=reasoning,
            metadata=json.dumps(metadata) if metadata else None,
        )

    # -- retrieval --------------------------------------------------------- #
    def context_search(self, conversation_id: str, query: str, limit: int = 5,
                       force_source: str = "auto") -> SearchResult:
        raw = self._call(
            "context_search", summary=query[:80],
            conversation_id=self._own(conversation_id), query=query, limit=limit,
            force_source=force_source,
        )
        return self._normalize(query, raw)

    def list_promoted(self, conversation_id: str, page_size: int = 20) -> list[Snippet]:
        raw = self._call(
            "memory_get_all", summary="promoted memories",
            conversation_id=self._own(conversation_id), promoted=True, page_size=page_size,
        )
        rows = raw.get("promoted_memories", []) if isinstance(raw, dict) else []
        return [Snippet(text=r.get("data", ""), source="promoted", id=r.get("id")) for r in rows]

    def retrieve(self, conversation_id: str, query: str, limit: int = 5,
                 promoted_fallback: bool = True) -> SearchResult:
        """context_search, plus promoted memories when the knowledge base returns nothing.

        Promotion moves a memory into the knowledge base and evicts it from the
        private memory store, so right after promoting, KB indexing may lag.
        """
        result = self.context_search(conversation_id, query, limit=limit)
        if promoted_fallback and not any(s.source == "knowledge_base" for s in result.snippets):
            try:
                seen = {s.id for s in result.snippets if s.id}
                extra = [s for s in self.list_promoted(conversation_id) if s.id not in seen]
            except MekoError as exc:
                logger.warning("promoted fallback failed: %s", exc)
                extra = []
            if extra:
                result.snippets.extend(extra)
                result.used_promoted_fallback = True
        return result

    def _normalize(self, query: str, raw: Any) -> SearchResult:
        results = (raw or {}).get("results", raw) if isinstance(raw, dict) else {}
        out = SearchResult(scope=self.scope.value, query=query, raw=raw,
                           match_quality=(raw or {}).get("match_quality") if isinstance(raw, dict) else None)
        for item in results.get("memory") or []:
            owner = (item.get("metadata") or {}).get("meko_datapack_id")
            if owner and owner != self.datapack_id:  # leak guard
                self.leaks_blocked += 1
                logger.error("blocked a %s result that belongs to datapack %s", self.scope.value, owner)
                continue
            out.snippets.append(Snippet(_text_of(item), "memory", item.get("score"), item.get("id")))
        kb = results.get("knowledge_base") or []
        if isinstance(kb, dict):
            kb = kb.get("results") or kb.get("chunks") or []
        for item in kb:
            out.snippets.append(Snippet(_text_of(item), "knowledge_base",
                                        item.get("score") if isinstance(item, dict) else None,
                                        item.get("id") if isinstance(item, dict) else None))
        conv = results.get("conversation") or []
        if isinstance(conv, dict):
            conv = [conv]
        for item in conv:
            out.snippets.append(Snippet(_text_of(item), "conversation"))
        return out

    # -- writes ------------------------------------------------------------ #
    def memory_add(self, conversation_id: str, text: str, metadata: Optional[dict] = None) -> list[str]:
        if self.scope is Scope.BRAND_KIT:
            for pattern in _PII_PATTERNS:
                if pattern.search(text):
                    raise ScopeError("refusing to write customer-looking data (ID/email/phone) into brand_kit")
        out = self._call(
            "memory_add", summary=text[:80],
            conversation_id=self._own(conversation_id), text=text,
            metadata=json.dumps(metadata) if metadata else None,
        )
        return [r.get("id") for r in (out.get("results") or []) if isinstance(r, dict) and r.get("id")]

    def memory_promote(self, conversation_id: str, memory_ids: list[str]) -> Any:
        """One-way: moves memories into the shared knowledge base. Needs owner/maintainer role."""
        if not memory_ids:
            return {}
        return self._call(
            "memory_promote", summary=f"{len(memory_ids)} memories",
            conversation_id=self._own(conversation_id), memory_ids=list(memory_ids),
        )


# --------------------------------------------------------------------------- #
# Hub
# --------------------------------------------------------------------------- #
@dataclass
class MekoHub:
    brand_kit: ScopedMekoClient
    customer_crm: ScopedMekoClient
    log: CallLog

    @classmethod
    def from_env(cls, agent_id: Optional[str] = None) -> "MekoHub":
        url = os.getenv("MEKO_MCP_URL", DEFAULT_MCP_URL)
        transport = McpHttpTransport(url, token=os.getenv("MEKO_API_KEY"))
        log = CallLog(file_path=os.getenv("MEKO_LOG_FILE"))
        agent = agent_id or os.getenv("MEKO_AGENT_ID", DEFAULT_AGENT_ID)
        brand_id = os.getenv("MEKO_BRAND_KIT_ID", DEFAULT_BRAND_KIT_ID)
        crm_id = os.getenv("MEKO_CUSTOMER_CRM_ID", DEFAULT_CUSTOMER_CRM_ID)
        if not brand_id or not crm_id:
            raise MekoError("Set MEKO_BRAND_KIT_ID and MEKO_CUSTOMER_CRM_ID in backend/.env (copy .env.example).")
        if brand_id == crm_id:
            raise ScopeError("brand_kit and customer_crm must be different datapacks")
        return cls(
            brand_kit=ScopedMekoClient(Scope.BRAND_KIT, brand_id, transport, log, agent),
            customer_crm=ScopedMekoClient(Scope.CUSTOMER_CRM, crm_id, transport, log, agent),
            log=log,
        )

    def scope(self, scope: Scope) -> ScopedMekoClient:
        return self.brand_kit if scope is Scope.BRAND_KIT else self.customer_crm


# --------------------------------------------------------------------------- #
# Smoke test
# --------------------------------------------------------------------------- #
def _smoke() -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    hub = MekoHub.from_env()
    try:
        brand_conv = hub.brand_kit.create_conversation("smoke test: brand_kit")
        crm_conv = hub.customer_crm.create_conversation("smoke test: customer_crm")
        brand = hub.brand_kit.retrieve(brand_conv, "AeroFlask banned phrases and discount limits")
        crm = hub.customer_crm.context_search(crm_conv, "customer cohorts", limit=3)
        hub.brand_kit.add_message(brand_conv, "smoke test", f"{len(brand.snippets)} brand snippets")
    except MekoError as exc:
        print(f"FAILED: {exc}")
        return 1
    print(f"brand_kit: {len(brand.snippets)} snippets (promoted fallback: {brand.used_promoted_fallback})")
    print(f"customer_crm: {len(crm.snippets)} snippets")
    print(f"cross-datapack results blocked: {hub.brand_kit.leaks_blocked + hub.customer_crm.leaks_blocked}")
    return 0


if __name__ == "__main__":
    sys.exit(_smoke() if "--smoke" in sys.argv else print(__doc__) or 0)
