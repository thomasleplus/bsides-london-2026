#!/usr/bin/env python3
"""Build data/sessions.json from the pretalx schedule export saved into raw/.

Input (gitignored, downloaded manually, see README):
  raw/schedule.json - https://pretalx.com/bsides-london-2026/schedule/export/schedule.json

Output (committed): data/sessions.json - public schedule data only, no personal info.
"""

import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "raw"
OUT = ROOT / "data" / "sessions.json"

# Left out of the app: the Guest Village is not on the venue map and has no description.
IGNORED_ROOMS = {"Guest Village"}

# Sessions at least this long are all-day activities (villages), listed apart from the timeline.
ALL_DAY_MINUTES = 6 * 60

# Floors of the official venue map (https://bsides.london/s/Map.pdf), in its page order. Each room
# is listed with the label it carries on the map when that differs from its schedule name.
FLOORS = [
    {
        "id": "ground",
        "name": "Ground Floor",
        "about": "Registration, information desk, coffee, sponsor hall and lunch.",
        "rooms": [("Lock Picking Village", "Bristol Lock Sport")],
    },
    {
        "id": "mezzanine",
        "name": "Mezzanine Floor",
        "about": "Villages, including Bio-Hacking, OWASP and Ukrainian Support, which have no schedule entry.",
        "rooms": [
            ("Car Hacking Village", ""),
            ("InfoSec Battlebots", "InfoSec Battle Bots"),
            ("Malware Village", ""),
            ("OT Village", ""),
            ("Quantum Village", ""),
            ("RF Village", ""),
        ],
    },
    {
        "id": "first",
        "name": "First Floor",
        "about": "Main and Rookie talk tracks, registration, workshop registration, cloakroom, bar and smoking area.",
        "rooms": [
            ("FVT Track", "FVT"),
            ("Clappy Monkey Track", "Clappy Monkey"),
            ("Track 3", "Track Three"),
            ("Rookie Track 1", "Rookie Track One"),
            ("Rookie Track 2", "Rookie Track Two"),
        ],
    },
    {
        "id": "second",
        "name": "Second Floor",
        "about": "Workshops. The rooms also carry their hotel names.",
        "rooms": [
            ("Workshop Room 1", "Workshop 1 · St Julien"),
            ("Workshop Room 2", "Workshop 2 · Mouton Cadet"),
            ("Workshop Room 3", "Workshop 3 · Fronsac"),
            ("Workshop Room 4", "Workshop 4 · Lalande"),
            ("Workshop Room 5", "Workshop 5 · Talbot"),
        ],
    },
]


def inline(text):
    """Escape a line and apply **bold** and `code`, the only inline Markdown pretalx abstracts use."""
    text = html.escape(text, quote=False)
    text = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", text)
    return re.sub(r"`([^`]+)`", r"<code>\1</code>", text)


LIST_ITEM = {"ul": re.compile(r"\s*[-*]\s+(.*)"), "ol": re.compile(r"\s*\d+[.)]\s+(.*)")}


def markdown(text):
    """Turn the small Markdown subset of pretalx abstracts into the app's allowlisted HTML tags."""
    out = []
    for block in re.split(r"\n\s*\n", (text or "").replace("\r\n", "\n").strip()):
        runs = []  # [tag, [lines]]: consecutive paragraph lines or list items
        for line in filter(str.strip, block.split("\n")):
            tag, content = "p", line.strip()
            for name, pattern in LIST_ITEM.items():
                if m := pattern.fullmatch(line):
                    tag, content = name, m.group(1)
            if runs and runs[-1][0] == tag:
                runs[-1][1].append(content)
            else:
                runs.append([tag, [content]])
        for tag, lines in runs:
            if tag == "p":
                out.append(f"<p>{'<br>'.join(map(inline, lines))}</p>")
            else:
                out.append(f"<{tag}>{''.join(f'<li>{inline(x)}</li>' for x in lines)}</{tag}>")
    return "".join(out)


def minutes(duration):
    hours, mins = duration.split(":")
    return int(hours) * 60 + int(mins)


def kind_of(event):
    if minutes(event["duration"]) >= ALL_DAY_MINUTES:
        return "all-day"
    if event["type"].startswith("Workshop"):
        return "workshop"
    if event["type"].startswith("Rookie"):
        return "rookie"
    return "talk"


def main():
    feed = json.loads((RAW / "schedule.json").read_text(encoding="utf-8"))
    conference = feed["schedule"]["conference"]
    events = [
        e
        for day in conference["days"]
        for room in day["rooms"].values()
        for e in room
        if e["room"] not in IGNORED_ROOMS
    ]

    sessions = []
    for e in events:
        title = e["title"].strip()
        abstract = (e["abstract"] or "").strip()
        details = (e["description"] or "").strip()
        sessions.append(
            {
                "id": e["code"],
                "kind": kind_of(e),
                "title": title,
                "start": e["date"],
                "end": e["end"],
                "room": e["room"],
                "tracks": [e["track"]] if e["track"] else [],
                # Villages list themselves as their own speaker.
                "speakers": [
                    {"name": p["public_name"].strip(), "url": p["url"]}
                    for p in e["persons"]
                    if p["public_name"].strip() != title
                ],
                # Placeholders such as "Opening Talk" only repeat the title, and the description often
                # repeats the abstract.
                "description": markdown(abstract) if abstract != title else "",
                "details": markdown(details) if details not in (abstract, title) else "",
                "url": e["url"],
            }
        )
    sessions.sort(key=lambda x: (x["start"], x["room"]))

    floors = [
        {
            "id": f["id"],
            "name": f["name"],
            "about": f["about"],
            "plan": f"data/floor-{f['id']}.webp",
            "rooms": [{"room": room, "sign": sign} for room, sign in f["rooms"]],
        }
        for f in FLOORS
    ]

    OUT.parent.mkdir(exist_ok=True)
    OUT.write_text(
        json.dumps(
            {
                "event": conference["title"],
                "timezone": "Europe/London",
                "floors": floors,
                "sessions": sessions,
            },
            ensure_ascii=False,
            indent=1,
        )
        + "\n",
        encoding="utf-8",
    )

    counts = {}
    for x in sessions:
        counts[x["kind"]] = counts.get(x["kind"], 0) + 1
    print(f"wrote {OUT.relative_to(ROOT)}: {len(sessions)} entries {counts}")
    mapped = {room for f in FLOORS for room, _ in f["rooms"]}
    missing = sorted({x["room"] for x in sessions} - mapped)
    if missing:
        print(f"rooms not on the floor plan: {', '.join(missing)}")


if __name__ == "__main__":
    main()
