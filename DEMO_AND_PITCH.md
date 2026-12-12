# Demo and pitch: AeroFlask Campaign Studio

Repository: <https://github.com/meghansh07-tech/contextcon-agentic-marketing>

## 1. Submission summary (about 80 words)

AeroFlask Campaign Studio is a four-agent campaign pipeline where governance is enforced in code. Customer data lives in one Meko datapack and brand knowledge in another; each agent is given a client for exactly one, and only anonymized segment briefs cross between them. Cycle 1 produces segment-specific copy, offers and channel plans. An Analyst turns simulated results into structured learnings, writes them to Meko and promotes them. Cycle 2 retrieves those learnings and adapts, with a visible diff of every change and why.

## 2. 60-second live demo script

**Before you record (2 minutes):**

- Backend and frontend running; `python seed_brand_kit.py` and `python seed_crm.py` already done.
- Ollama running with `llama3.2` (the header badge should say `Ollama · llama3.2`).
- Do one full dry run first. Meko calls take real time, so the first Cycle 1 may take several seconds. If it is slow on the day, run Cycle 1 beforehand and start the recording on the Cycle 1 tab, or cut the wait in editing. The audit log at the bottom is good screen time while a step runs.
- Headlines can differ from run to run when Ollama writes them. The offer, CTA and channel changes are rule-driven and stay the same.
- Say "simulated metrics" out loud. It is true, and it protects your credibility.

| Time | On screen | Say |
|---|---|---|
| 0:00 - 0:10 | Top of the page: **Governed Datapack Isolation** panel and the **Leaks Blocked** badge | "This is AeroFlask Campaign Studio: four agents on two governed Meko datapacks. Customer data and brand rules never mix, and this badge counts any cross-datapack leak the client blocks. Zero." |
| 0:10 - 0:25 | Click **Run Cycle 1**, then the **Cycle 1 assets** tab. Point at an anonymized segment card, then a campaign card and its brand-check list | "Segmentation reads the CRM and passes on anonymized briefs only: no IDs, no names. Creative and Channel build copy, offers and channel plans from brand rules retrieved from Meko, and every draft is checked against them." |
| 0:25 - 0:40 | Click **Analyze & learn**, open **Analytics & learning**. Point at the simulated banner, the ROAS column, then the three learning cards | "The Analyst scores simulated results. VIPs scale on Instagram. Explorers click but don't convert. The 15 percent win-back discount is eating margin. Each finding is written to Meko and promoted." |
| 0:40 - 0:55 | Click **Run Cycle 2**, open **Cycle 2 self-learning**. Point at the highlighted rows in each diff | "Cycle 2 retrieves those learnings. Explorers now lead with Facebook and proof. Win-back becomes a 10 percent bundle on Email only. VIPs stay discount-free and scale Instagram. Every change shows its reason." |
| 0:55 - 1:00 | Scroll to **Live Meko MCP Audit & Latency** | "And every Meko call is in the audit log, with latency. Governed memory, closed loop." |

About 145 spoken words. If you run long, cut the VIP sentence in the Cycle 2 line first.

## 3. Likely questions, honest answers

- **Is the data real?** No. The 30 customers are synthetic, and the campaign metrics are simulated from a fixed scenario table so the demo is repeatable. The architecture, the Meko reads and writes, and the governance checks are real.
- **Is it actually learning?** It adapts from stored results using transparent rules (scale, fix conversion, fix offer economics, drop losing channels). That is a design choice: the diff is explainable and deterministic. It is not model training.
- **What stops customer data reaching the creative agents?** Structure first: each agent holds one scoped client and never the hub. On top of that, the client injects the datapack ID itself, drops results tagged with the wrong datapack (the `Leaks Blocked` count), and the segment brief is checked for IDs, names, emails and phone numbers before it is passed on.
- **Why a local LLM?** Customer-adjacent copy generation stays on the machine, and it still works offline: Ollama drafts only headline and body, every draft is validated against the brand rules, and a failure falls back to deterministic copy.
- **What happens if Ollama is down?** The UI says so and uses deterministic copy; nothing else changes.

## 4. LinkedIn post

> I just built **AeroFlask Campaign Studio** for ContextCon Challenge 04, "Campaigns That Know the Customer": a four-agent marketing pipeline where the data boundaries are enforced in code, not in a prompt.
>
> What's under the hood:
>
> 🔒 **Governed memory.** Customer data and brand knowledge live in two separate Meko datapacks. Each agent is handed a client for exactly one of them, so the creative agents never touch customer records. Only anonymized segment briefs cross the line, and a "Leaks Blocked" counter keeps score.
>
> 🔁 **A closed loop.** Cycle 1 plans copy, offers and channels per segment. An Analyst agent turns the results into structured learnings, writes them back to Meko and promotes them. Cycle 2 retrieves those learnings and adapts, and the UI shows a diff of every change and the reason behind it.
>
> 🖥️ **Local inference.** Copy is drafted by llama3.2 on Ollama and validated against brand rules (banned phrases, discount caps, headline length) pulled from Meko. If a draft fails a check, or Ollama is down, deterministic copy takes over.
>
> 📡 **Auditable by default.** Every MCP call to Meko streams into a live audit log with latency.
>
> Built with FastAPI, a custom MCP Streamable HTTP client, React, Vite and Tailwind. To be upfront: the customer data is synthetic and the campaign metrics are simulated for the demo. The architecture and the memory layer are the real part.
>
> Demo: [add your demo video link]
> Code: https://github.com/meghansh07-tech/contextcon-agentic-marketing
>
> #AgenticAI #MCP #Meko #Ollama #FastAPI #React #GenAI #ContextCon

**Before posting:** replace the demo link placeholder, and attach a screenshot of the Cycle 2 diff tab or the isolation panel (either works well as the image).
