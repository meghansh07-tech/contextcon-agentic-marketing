# Demo and pitch: AeroFlask Campaign Studio

Repository: <https://github.com/meghansh07-tech/contextcon-agentic-marketing>

**One line:** four agents on two Meko datapacks, where the data boundaries are enforced in code, and what Cycle 1 learns is written to Meko and retrieved by Cycle 2.

## 1. 60-second live demo script

### Before you record (3 minutes)

- Backend and frontend running; `python seed_brand_kit.py` and `python seed_crm.py` already done.
- Ollama running with `llama3.2` (the header badge should read `Ollama · llama3.2`).
- Do one full dry run first. Meko calls take real time, so Cycle 1 may take several seconds. If it is slow on the day, run Cycle 1 once before you record and start from the Cycle 1 tab; Analyze and Cycle 2 are quick enough to do live. The "Live Meko activity" strip on the Overview is good screen time while a step runs.
- Headlines can differ between runs when Ollama writes them. The offers, CTAs and channel changes are rule-driven and stay the same.
- Say "simulated metrics" out loud. It is true, and it protects your credibility.
- The top-right button always shows the next step (`Next: Run Cycle 1`, then `Next: Analyze & learn`, then `Next: Run Cycle 2`), so you never have to scroll back to the pipeline.

### The 60 seconds

| Time | Do this | Say this |
|---|---|---|
| 0:00 - 0:10 | Click the **Governance & Isolation** pill. Point at the two datapacks, the boundary box and the **Leaks Blocked** badge. | "AeroFlask Campaign Studio: four agents, two governed Meko datapacks. Customer data and brand rules never mix, and that's enforced in code. This counter shows leaks blocked: zero." |
| 0:10 - 0:22 | Click **Next: Run Cycle 1**. On the Cycle 1 tab, click the **churned_at_risk** cohort pill so the other cards fade. | "Cycle 1 segments the CRM and passes on anonymized briefs only: no IDs, no names, no contact details. Creative and Channel build copy and plans from rules retrieved from Meko." |
| 0:22 - 0:40 | Click **Next: Analyze & learn**, then the **What-if rule simulator** tab. Click **Margin Squeeze**, then the **No discount** pill, then **Real · churned_at_risk**. | "The Analyst scores simulated results with plain rules. In a margin squeeze, a flat discount drags ROAS under target. Turn the discount off and the rule stops firing. Load the real data and you get exactly the verdict the Analyst wrote to Meko." |
| 0:40 - 0:55 | Click **Next: Run Cycle 2**. Point at the "Learning retrieved from Meko" line and the Cycle 1 vs Cycle 2 table for the churned segment. | "Cycle 2 retrieves that learning from Meko. The fifteen percent win-back becomes a ten percent bundle, on Email only. Every change shows its reason." |
| 0:55 - 1:00 | Click the **Audit Stream** pill. | "And every Meko call is in the audit stream, with latency." |

About 135 spoken words. If you run long, drop the "Real data" sentence first.

### If you have an extra 15 seconds

- Click **All Cohorts**, then **first_time_explorers** to show Cycle 2 leading with Facebook and swapping to proof and education copy.
- Open the **Governance & Isolation** guards list and read out two of them: "a call that tries to set its own datapack ID raises a scope error" and "briefs containing IDs, names, emails or phone numbers are rejected".

## 2. What the controls in the UI show

| Control | What it demonstrates |
|---|---|
| **Leaks Blocked** badge and Guards in force | Isolation is code, with live counters, not a prompt instruction |
| **Cohort focus pills** (`All Cohorts`, `high_ltv_vips`, `first_time_explorers`, `churned_at_risk`) | Filters campaign cards, metrics and diffs; dims the rest |
| **View pills** (Overview, Governance & Isolation, Cycle 1 assets, Analytics & learning, Cycle 2 self-learning, Audit Stream) | Quick-jump around the studio |
| **What-if presets** (`High ROAS Scale`, `Low CVR Fix`, `Margin Squeeze`, `Dead Channel Drop`, `Steady Hold`) and **`Real · <cohort>`** pills | The Analyst's four rules, explained and testable in the browser. It uses the backend's thresholds, makes no API calls and writes nothing to Meko |

## 3. Likely questions, honest answers

- **Is the data real?** No. The 30 customers are synthetic and the campaign metrics are simulated from a fixed scenario table, so the demo is repeatable. The architecture, the Meko reads and writes, and the governance checks are real.
- **Is it actually learning?** It adapts from stored results using transparent rules (scale, fix conversion, fix offer economics, drop losing channels). That is a design choice: the diff is explainable. It is not model training. The what-if simulator exists so you can see the rules for yourself.
- **What stops customer data reaching the creative agents?** Structure first: each agent holds one scoped client and never the hub. On top of that, the client injects the datapack ID itself, drops results tagged with the wrong datapack, and the segment brief is checked for IDs, names, emails and phone numbers before it is passed on.
- **Why a local LLM?** The copy stays on the machine, and the app still works without it: Ollama drafts only headline and body, every draft is validated against brand rules from Meko, and a failure falls back to deterministic copy.
- **Does the what-if simulator call the backend?** No. It is a browser-side mirror of the Analyst's rules, checked against the backend's real output for all three cohorts.

## 4. LinkedIn post

> I built **AeroFlask Campaign Studio** for ContextCon Challenge 04, "Campaigns That Know the Customer": four agents, two Meko datapacks, and a campaign loop that learns.
>
> The part I care most about: the data boundaries live in code, not in prompts.
>
> 🔒 Each agent gets a client for exactly one datapack, so the creative agents never touch customer records.
> 🧼 Only anonymized segment briefs cross over, checked for IDs, names, emails and phone numbers first. A live "Leaks Blocked" counter keeps score.
> 🔁 Cycle 1 results become structured learnings, written to Meko and promoted. Cycle 2 retrieves them and adapts copy, offers and channels, with a diff of every change and why.
>
> Also: llama3.2 on Ollama drafts copy locally, validated against brand rules from Meko; a what-if simulator lets you stress-test the Analyst's rules; and every MCP call streams into a live latency log.
>
> To be upfront: the customer data is synthetic and the metrics are simulated. The architecture and memory layer are the real part.
>
> Code: https://github.com/meghansh07-tech/contextcon-agentic-marketing
> Demo: [add your demo video link]
>
> #AgenticAI #MCP #Meko #Ollama #FastAPI #React #ContextCon

**Before posting:** replace the demo link placeholder, and attach one screenshot. The Cycle 2 diff tab or the Governance & Isolation view both work well as the image.

## 5. Submission summary (about 80 words)

AeroFlask Campaign Studio is a four-agent campaign pipeline where governance is enforced in code. Customer data lives in one Meko datapack and brand knowledge in another; each agent is given a client for exactly one, and only anonymized segment briefs cross between them. Cycle 1 produces segment-specific copy, offers and channel plans. An Analyst turns simulated results into structured learnings, writes them to Meko and promotes them. Cycle 2 retrieves those learnings and adapts, with a visible diff of every change and why.
