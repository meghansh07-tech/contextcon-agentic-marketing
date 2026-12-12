# AeroFlask Campaign Studio

**Governed, self-learning marketing agents built on Meko.** A four-agent campaign pipeline for ContextCon Challenge 04, *Campaigns That Know the Customer*. Customer data and brand knowledge live in two separate Meko datapacks, no agent can cross that boundary, and what the campaign learns in Cycle 1 is written back to Meko and retrieved by Cycle 2.

Repository: <https://github.com/meghansh07-tech/contextcon-agentic-marketing>

---

## What it does

AeroFlask is a fictional D2C insulated-drinkware brand. The studio takes a synthetic CRM of 30 customers in three behavioral cohorts and runs a two-cycle campaign loop:

1. **Cycle 1** segments the customers, writes brand-compliant creative per segment, and plans channels.
2. The **Analyst** scores Cycle 1 (simulated metrics), turns the results into structured learnings, and writes them to Meko.
3. **Cycle 2** retrieves those learnings from Meko and adapts copy, offer, CTA and channel mix. The UI shows exactly what changed and why.

| Cohort | Who they are | Cycle 1 plan | What Cycle 2 learns (example run) |
|---|---|---|---|
| `high_ltv_vips` | 3+ orders, AOV $75+, respond to limited drops | Early access, no discount | ROAS well above the scale threshold: scale it, lead with Instagram, keep the exclusivity offer (still no discount) |
| `first_time_explorers` | 1 order in 30 days, AOV $38, browsed accessories | Benefit-led intro, "Shop Now" | Clicks but weak conversion: add proof and durability education, lead with Facebook |
| `churned_at_risk` | 1-2 orders, 65-120 days since last purchase | 15% win-back discount | Flat discount eats margin and Facebook loses money: smaller bundle offer, Email only |

## Governance: scoped datapack isolation

The core idea is that "which agent may see which data" is enforced in code, not by prompt instructions.

| Agent | Datapack | Can read | Can write |
|---|---|---|---|
| `SegmentationAgent` | `customer_crm` only | Raw synthetic profiles | Its own decision trace |
| `CreativeAgent` | `brand_kit` only | Brand rules, promoted learnings, anonymized segment briefs | Its own decision trace |
| `ChannelAgent` | `brand_kit` only | Brand rules, promoted learnings, anonymized segment briefs | Its own decision trace |
| `AnalystAgent` | `brand_kit` only | Brand rules | Learnings (`memory_add` + `memory_promote`), decision trace |

How the boundary is enforced:

- **One scoped client per agent.** Each agent is constructed with exactly one `ScopedMekoClient`. It never receives the hub, so it has no handle on the other datapack.
- **The datapack ID is injected, not passed.** The scoped client adds its own `datapack_id` to every call and raises `ScopeError` if a caller tries to supply one.
- **Conversation ownership.** A client only accepts conversation IDs it created itself.
- **Leak guard and the `Leaks Blocked` counter.** Search results tagged with a different datapack are dropped before any agent sees them and counted. The header badge in the UI shows that count (it should stay at `0`).
- **Anonymized hand-off.** `SegmentationAgent` outputs aggregate segment briefs only: sizes, averages, channel mix, top products. A check rejects any brief that contains a `CUST-` ID, email, phone number, or a customer name.
- **Write guard on `brand_kit`.** The client refuses to store any memory that looks like customer data (IDs, emails, phone numbers) in `brand_kit`.
- **Brand compliance on every draft.** Copy is checked against the rules retrieved from Meko: banned phrases, headline length, approved CTAs, the win-back discount cap, no discounts for VIPs, no exclamation spam. A draft that fails is replaced by deterministic copy.
- **Audit trail.** Every Meko call (`conversation_create`, `context_search`, `memory_add`, `memory_promote`, `conversation_add_message`, `memory_get_all`) is logged with datapack, status and latency, and streamed live to the dashboard.

## Architecture

```mermaid
flowchart LR
    subgraph CRM["customer_crm datapack (synthetic profiles)"]
        P[("30 profiles<br/>3 cohorts")]
    end

    subgraph BK["brand_kit datapack (rules + learnings)"]
        R[("Brand rules<br/>voice, CTAs, banned phrases, offer caps")]
        L[("Promoted learnings<br/>one per cohort")]
    end

    P -->|"raw reads (only this agent)"| SEG["SegmentationAgent"]
    SEG ==>|"anonymized segment briefs only"| CRE["CreativeAgent"]
    SEG ==>|"anonymized segment briefs only"| CHA["ChannelAgent"]
    R -->|"retrieve()"| CRE
    R -->|"retrieve()"| CHA
    CRE --> C1["Cycle 1 campaign<br/>copy, offer, visuals, channels"]
    CHA --> C1
    C1 -->|"simulated metrics: CTR, CVR, ROAS"| ANA["AnalystAgent"]
    ANA -->|"memory_add + memory_promote"| L
    L -.->|"Cycle 2 retrieval"| CRE
    L -.->|"Cycle 2 retrieval"| CHA
    CRE -.-> C2["Cycle 2 adapted campaign"]
    CHA -.-> C2
    C1 --> DIFF["Self-learning diff<br/>Cycle 1 vs Cycle 2"]
    C2 --> DIFF

    classDef crm fill:#083344,stroke:#22d3ee,color:#e0f2fe
    classDef bk fill:#2e1065,stroke:#a78bfa,color:#ede9fe
    class P crm
    class R,L bk
```

Solid arrows are Cycle 1, dashed arrows are the Cycle 2 retrieval path. The thick arrows are the only place customer-derived information crosses the boundary, and what crosses is aggregate and anonymized.

**How the Analyst learns.** The decision rules are deliberately transparent, so the diff is explainable:

- ROAS at or above 4: **scale** the winning channel and keep the angle.
- Strong CTR (2.5% or more) but conversion under 2%: **fix conversion** with proof and education, and a CTA aimed at accessories.
- ROAS under 3 on a discount offer: **fix offer economics** with a smaller bundle offer and urgency.
- Any channel under 1.0 ROAS is dropped.

Each cohort gets one structured learning (a readable sentence plus a JSON payload), written with `memory_add` and shared with `memory_promote`. Cycle 2 retrieves the latest learning per cohort, falling back to the promoted-memories list if knowledge-base search has not indexed them yet.

## Tech stack

- **Backend:** FastAPI, a small custom MCP Streamable HTTP client (`backend/meko_client.py`), Python 3.10+
- **Memory and governance layer:** Meko (two datapacks, memory, promotion, conversations)
- **Local LLM:** Ollama running `llama3.2`. It drafts headline and body only; offers, CTAs, channels and visual direction are rule-driven. Optional, with a deterministic fallback.
- **Frontend:** React, Vite, Tailwind CSS, lucide-react

## Setup on Windows (PowerShell)

Prerequisites: Python 3.10+, Node.js 20+, Git, [Ollama](https://ollama.com/download), and a Meko account with two datapacks named `brand_kit` and `customer_crm` (copy their IDs).

### 1. Clone

```powershell
git clone https://github.com/meghansh07-tech/contextcon-agentic-marketing.git
cd contextcon-agentic-marketing
```

### 2. Start Ollama with `llama3.2` (optional but recommended)

```powershell
ollama pull llama3.2
# Ollama usually runs in the background after install. Check:
Invoke-RestMethod http://localhost:11434/api/tags
# If that fails, start it in its own window:
ollama serve
```

Skip this step and the app still works: it falls back to deterministic copy and the header badge shows "Ollama off".

### 3. Backend environment

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
# If activation is blocked: Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
pip install fastapi "uvicorn[standard]" requests python-dotenv

Copy-Item .env.example .env
notepad .env
```

Fill in `MEKO_API_KEY`, `MEKO_CUSTOMER_CRM_ID` and `MEKO_BRAND_KIT_ID`. `.env` is git-ignored; never commit it.

### 4. Seed the datapacks

```powershell
# Preview first; makes no network calls
python seed_crm.py --dry-run

# Brand rules into brand_kit (without them the agents fall back to built-in default rules and the UI says so)
python seed_brand_kit.py

# 30 synthetic customers into customer_crm
python seed_crm.py
```

Both scripts skip data that already exists, so they are safe to re-run. `seed_crm.py` ends with a read-back check that shows 10 readable records per cohort. All customers are fictional.

### 5. Run the API

```powershell
uvicorn api:app --reload --port 8000
```

Check it:

```powershell
Invoke-RestMethod http://localhost:8000/api/status | Select-Object leaks_blocked, pipeline
```

### 6. Run the frontend (second terminal)

```powershell
cd frontend
npm install
npm run dev
```

Open <http://localhost:5173>. The frontend talks to `http://localhost:8000`; set `VITE_API_URL` to change that.

### 7. Use it

1. **Run Cycle 1** and open the *Cycle 1 assets* tab.
2. **Analyze & learn** and open *Analytics & learning*.
3. **Run Cycle 2** and open *Cycle 2 self-learning* to see the diff.

The *Live Meko MCP Audit & Latency* table at the bottom fills in as each step runs.

## Configuration

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `MEKO_API_KEY` | yes | none | Meko access token, sent as a Bearer token |
| `MEKO_CUSTOMER_CRM_ID` | yes | none | `customer_crm` datapack ID |
| `MEKO_BRAND_KIT_ID` | yes | none | `brand_kit` datapack ID (must differ from the CRM ID) |
| `MEKO_MCP_URL` | no | `https://mcp.mekodata.ai/mcp` | Meko MCP endpoint |
| `MEKO_AGENT_ID` | no | `claude_ai` | Agent identity for Meko writes; keep it constant between seeding and running |
| `MEKO_LOG_FILE` | no | off | Also write the audit log to this JSONL file |
| `OLLAMA_HOST` | no | `http://localhost:11434` | Ollama base URL |
| `OLLAMA_MODEL` | no | `llama3.2` | Model used to draft copy |
| `OLLAMA_ENABLED` | no | `true` | Set `false` to skip Ollama |
| `CORS_ORIGINS` | no | `http://localhost:5173` | Allowed browser origins |

## API

| Method | Path | What it does |
|---|---|---|
| `GET` | `/api/status` | Datapack IDs, `leaks_blocked`, pipeline state, Ollama state, audit summary and the live audit log |
| `POST` | `/api/run-cycle-1` | Segmentation, then Creative, then Channel |
| `POST` | `/api/analyze-and-learn` | Analyst scores simulated Cycle 1 metrics, writes and promotes learnings |
| `POST` | `/api/run-cycle-2` | Same pipeline with Cycle 1 learnings retrieved from Meko, plus a per-cohort diff |

Errors come back as JSON with `error` and `detail` (`meko_auth` 401, `scope_violation` 403, `wrong_order` 409, `meko_unavailable` 502).

## Project structure

```
contextcon-agentic-marketing/
├── backend/
│   ├── api.py              FastAPI app and endpoints
│   ├── agents.py           the four agents, strategy rules, orchestrator
│   ├── meko_client.py      MCP Streamable HTTP client with datapack scoping and audit log
│   ├── seed_crm.py         seeds the synthetic CRM into customer_crm
│   ├── seed_brand_kit.py   seeds the brand rules into brand_kit
│   └── .env.example
├── frontend/               React + Vite + Tailwind dashboard (src/App.jsx)
├── docs/
│   └── DEMO_AND_PITCH.md   60-second demo script and LinkedIn post
└── README.md
```

## Troubleshooting

| Symptom | Fix |
|---|---|
| Header shows "Backend offline" | Start the API: `uvicorn api:app --reload --port 8000` from `backend/` with the venv active |
| Server exits with "Set MEKO_BRAND_KIT_ID and MEKO_CUSTOMER_CRM_ID" | Create `backend/.env` from `.env.example` and fill in the IDs |
| 401 "Meko rejected the credentials" | Check `MEKO_API_KEY` |
| "Defaults only" or "Partly defaults" badge on the brand rules | `brand_kit` is missing some or all rules: run `python seed_brand_kit.py` |
| Segments missing, or "no records found" warnings | Run `python seed_crm.py`, and check `MEKO_AGENT_ID` is the same one used when seeding |
| Cycle 2 shows "0 learnings retrieved" | Run *Analyze & learn* first; if it is still empty, Meko may still be indexing the promoted memories, so wait a minute and re-run Cycle 2 |
| "Ollama off" badge | Run `ollama pull llama3.2`, confirm `Invoke-RestMethod http://localhost:11434/api/tags`, or ignore it: deterministic copy is used |
| Port already in use | Stop the other process or change the port (and `VITE_API_URL` / `CORS_ORIGINS` to match) |
| Results vanished after a restart | The backend keeps results in memory; run Cycle 1 again (learnings already in Meko are kept) |

## Limitations

Stated plainly, so nothing here is oversold:

- **The campaign metrics are simulated.** CTR, conversion rate and ROAS come from a fixed scenario table with small seeded jitter, flagged `simulated: true` in the API and shown as such in the UI. There is no real ad-platform data.
- **The learning is rule-based, not model training.** That makes the Cycle 2 diff deterministic and explainable.
- **The leak guard checks memory results.** It drops any returned memory whose datapack tag does not match; the structural isolation (one scoped client per agent) is the primary control.
- **Send windows are planning assumptions.** The CRM has no engagement-timestamp data, and the rationale says so.
- **Social proof is a placeholder.** Cycle 2 copy for explorers leaves a slot for verified reviews rather than inventing any.
- **State is in memory.** Restarting the API clears the local results (not what is stored in Meko).
- **All customer data is synthetic.**
