"""
seed_brand_kit.py - write the AeroFlask brand rules into the `brand_kit` datapack.

Without these, the agents still run but fall back to built-in default rules and the UI
shows an amber "defaults" badge. Run from the backend folder (needs backend/.env):

    python seed_brand_kit.py --dry-run   # print the five rule memories; no network
    python seed_brand_kit.py             # add them (skips rules that already exist)
    python seed_brand_kit.py --promote   # also promote them to shared knowledge (one-way, needs owner/maintainer)

The wording matters: agents.py parses the banned phrases, approved CTAs, discount cap,
headline length, voice and product facts out of these sentences.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

try:
    from dotenv import load_dotenv

    load_dotenv(dotenv_path=Path(__file__).with_name(".env"))
except ImportError:
    print("note: python-dotenv is not installed; using the existing environment only.", file=sys.stderr)

from meko_client import MekoAuthError, MekoError, MekoHub, ScopedMekoClient  # noqa: E402

# (label, phrase that identifies an existing copy of the rule, text)
RULES: list[tuple[str, str, str]] = [
    ("Product Sheet", "Brand Kit - Product Sheet",
     "AeroFlask Brand Kit - Product Sheet. AeroFlask is a D2C insulated drinkware brand. Hero product: AeroFlask Pro 24oz "
     "Vacuum-Insulated Stainless Steel Bottle. Price: $38. Performance: keeps drinks cold for 36 hours and hot for 18 hours. "
     "Features: leak-proof magnetic lid. Finishes: matte Obsidian and Terracotta."),
    ("Brand Voice", "AeroFlask Brand Voice:",
     "AeroFlask Brand Voice: crisp, energetic, modern, benefit-first, zero fluff. "
     "Copy leads with the customer benefit and cuts filler words."),
    ("Visual Rules", "AeroFlask Visual Rules",
     'AeroFlask Visual Rules for ad creative: high-contrast studio lighting; scenes are either warm sunset or sleek dark '
     'minimalist; headlines are short and punchy, 4 to 6 words; approved CTA buttons are "Shop Now", "Claim Early Access", '
     'and "Upgrade Your Carry".'),
    ("Banned Phrases", "Compliance and Banned Phrases",
     'AeroFlask Compliance and Banned Phrases: never use the words "cheap", "miracle", or "guaranteed cure" in any copy. '
     "Never use exclamation-mark spam (no stacked or repeated exclamation marks)."),
    ("Offer Rules", "AeroFlask Offer Rules:",
     "AeroFlask Offer Rules: the maximum discount allowed for win-back campaigns is 15 percent. VIP customers should receive "
     "exclusivity and early-access perks rather than heavy discounts."),
]


def seed(brand: ScopedMekoClient, promote: bool = False, force: bool = False) -> int:
    conv = brand.create_conversation("Seed brand_kit: AeroFlask brand rules")
    present = "" if force else "\n".join(
        brand.retrieve(conv, "AeroFlask brand voice, visual rules, banned phrases, offer rules, product sheet", limit=10).texts())
    ids: list[str] = []
    for label, detect, text in RULES:
        if detect in present:
            print(f"  SKIP  {label}: already in brand_kit (use --force to add again)")
            continue
        ids += brand.memory_add(conv, text=text, metadata={"source": "seed_brand_kit.py", "rule": label})
        print(f"  OK    {label}")
    brand.add_message(conv, input="Seed AeroFlask brand rules into brand_kit",
                      output=f"Added {len(ids)} rule memories.", plan=["memory_add one memory per rule"],
                      reasoning="Rules are plain sentences so retrieval and parsing stay predictable.")
    if promote and ids:
        brand.memory_promote(conv, ids)
        print(f"  Promoted {len(ids)} rules to shared knowledge.")
    elif promote:
        print("  Nothing new to promote.")
    return 0


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Seed AeroFlask brand rules into brand_kit.")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--promote", action="store_true", help="promote the new memories (one-way)")
    ap.add_argument("--force", action="store_true", help="add even if the rules already exist")
    args = ap.parse_args(argv)
    if args.dry_run:
        print("DRY RUN: no Meko calls will be made.\n")
        for label, _, text in RULES:
            print(f"[{label}] {text}\n")
        return 0
    try:
        hub = MekoHub.from_env()
        print(f"Seeding brand_kit (datapack ...{hub.brand_kit.datapack_id[-6:]}) as agent '{hub.brand_kit.agent_id}'")
        return seed(hub.brand_kit, promote=args.promote, force=args.force)
    except MekoAuthError as exc:
        print(f"\nAuth failed: {exc}\nCheck MEKO_API_KEY in backend/.env.", file=sys.stderr)
    except MekoError as exc:
        print(f"\nMeko error: {exc}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
