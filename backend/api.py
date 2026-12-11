"""
api.py - FastAPI server for the AeroFlask governed-campaign dashboard.

Run from the backend folder:
    pip install fastapi uvicorn requests python-dotenv
    uvicorn api:app --reload --port 8000

Endpoints (all under /api):
    GET  /status             datapack ids, leaks blocked, pipeline state, Ollama state, live Meko audit log
    POST /run-cycle-1        Segmentation -> Creative -> Channel (baseline)
    POST /analyze-and-learn  AnalystAgent evaluates SIMULATED Cycle 1 metrics, writes + promotes learnings
    POST /run-cycle-2        same pipeline, now retrieving the Cycle 1 learnings from Meko, plus a diff

Env (.env): MEKO_API_KEY, MEKO_MCP_URL, MEKO_BRAND_KIT_ID, MEKO_CUSTOMER_CRM_ID, MEKO_AGENT_ID,
            OLLAMA_MODEL (default llama3.2), OLLAMA_HOST, OLLAMA_ENABLED, CORS_ORIGINS
"""
from __future__ import annotations

import logging
import os

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

try:
    from dotenv import load_dotenv

    load_dotenv()
except ImportError:  # optional
    pass

from agents import (AnalystAgent, CampaignOrchestrator, ChannelAgent, CreativeAgent, OllamaClient,
                    SegmentationAgent)
from meko_client import DEFAULT_MCP_URL, MekoAuthError, MekoError, MekoHub, ScopeError

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")

hub = MekoHub.from_env()
llm = OllamaClient.from_env()
orchestrator = CampaignOrchestrator(hub, llm)

app = FastAPI(title="AeroFlask Governed Campaign API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:5173").split(",") if o.strip()],
    allow_methods=["*"],
    allow_headers=["*"],
)


# --------------------------------------------------------------------------- #
# Errors -> clear JSON the UI can show
# --------------------------------------------------------------------------- #
@app.exception_handler(MekoAuthError)
async def _auth_error(_: Request, exc: MekoAuthError) -> JSONResponse:
    return JSONResponse(status_code=401, content={"error": "meko_auth", "detail": str(exc)})


@app.exception_handler(ScopeError)
async def _scope_error(_: Request, exc: ScopeError) -> JSONResponse:
    return JSONResponse(status_code=403, content={"error": "scope_violation", "detail": str(exc)})


@app.exception_handler(MekoError)
async def _meko_error(_: Request, exc: MekoError) -> JSONResponse:
    return JSONResponse(status_code=502, content={"error": "meko_unavailable", "detail": str(exc)})


@app.exception_handler(LookupError)
async def _order_error(_: Request, exc: LookupError) -> JSONResponse:
    return JSONResponse(status_code=409, content={"error": "wrong_order", "detail": str(exc.args[0] if exc.args else exc)})


# --------------------------------------------------------------------------- #
# Endpoints (plain `def`: FastAPI runs them in a worker thread, so blocking Meko calls are fine)
# --------------------------------------------------------------------------- #
@app.get("/api/status")
def status(limit: int = 200) -> dict:
    rows = hub.log.rows()
    ok_ms = [r["ms"] for r in rows if r["ok"]]
    agents = {a.name: a.SCOPE.value for a in (SegmentationAgent, CreativeAgent, ChannelAgent, AnalystAgent)}
    return {
        "datapacks": {
            "brand_kit": {
                "id": hub.brand_kit.datapack_id,
                "agents": [n for n, s in agents.items() if s == "brand_kit"],
                "leaks_blocked": hub.brand_kit.leaks_blocked,
            },
            "customer_crm": {
                "id": hub.customer_crm.datapack_id,
                "agents": [n for n, s in agents.items() if s == "customer_crm"],
                "leaks_blocked": hub.customer_crm.leaks_blocked,
            },
        },
        "leaks_blocked": hub.brand_kit.leaks_blocked + hub.customer_crm.leaks_blocked,
        "agent_access": agents,
        "pipeline": orchestrator.pipeline(),
        "ollama": llm.status(),
        "meko": {"url": os.getenv("MEKO_MCP_URL", DEFAULT_MCP_URL),
                 "api_key_configured": bool(os.getenv("MEKO_API_KEY")),
                 "agent_id": hub.brand_kit.agent_id},
        "audit_summary": {
            "calls": len(rows),
            "errors": sum(1 for r in rows if not r["ok"]),
            "avg_ms": round(sum(ok_ms) / len(ok_ms)) if ok_ms else 0,
            "max_ms": max(ok_ms) if ok_ms else 0,
        },
        "audit": list(reversed(rows))[:limit],   # newest first
    }


@app.post("/api/run-cycle-1")
def run_cycle_1() -> dict:
    return orchestrator.run_cycle_1()


@app.post("/api/analyze-and-learn")
def analyze_and_learn() -> dict:
    return orchestrator.analyze_and_learn()


@app.post("/api/run-cycle-2")
def run_cycle_2() -> dict:
    return orchestrator.run_cycle_2()
