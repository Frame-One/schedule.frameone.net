#!/usr/bin/env python3
"""Turn a typed-out schedule into an event file in data/.

    python3 tracking/make_event.py evo-2026 schedule.txt

Times are in the event's own timezone, in 24-hour form. An end time at or
before the start is on the next day. If the event file exists, its other
fields and stream logos are kept. A new event is added to the list in app.js.

    name: Evo 2026
    timezone: America/Los_Angeles
    website: https://evo.gg/schedule
    footer: EVO.GG/SCHEDULE
    weight: 10

    day: 2026-06-26 10:00-22:00
    stream: twitch.tv/evo
    10:00-22:00 | Evo 2026 Showcase |
    stream: twitch.tv/evo2
    11:00-21:00 | Street Fighter 6 | Pools Round 1

    day: 2026-06-27
"""

import json
import re
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

# Light enough for the site's black text. Each game keeps one color.
COLORS = [
    "#ef8a8a", "#7ec8e3", "#8fd694", "#f6c667", "#c3a6e8", "#f4a3c7", "#9fb8f0",
    "#e8e07a", "#7fd6c2", "#f0ab78", "#c9d3dd", "#b6d97a", "#dcb8a0", "#a8dff0",
]
FIELDS = {"name": "eventName", "timezone": "timezone", "website": "website", "footer": "footerText"}
ROOT = Path(__file__).resolve().parent.parent


def fail(number, message):
    sys.exit(f"Line {number}: {message}")


def parse_range(number, text, day, day_start=None):
    match = re.fullmatch(r"(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})", text.strip())
    if not match:
        fail(number, f"expected a time range such as 11:00-21:00: {text}")
    h1, m1, h2, m2 = map(int, match.groups())
    midnight = datetime(day.year, day.month, day.day)
    start = midnight + timedelta(hours=h1, minutes=m1)
    end = midnight + timedelta(hours=h2, minutes=m2)
    if day_start and start < day_start:  # after midnight, still the same event day
        start += timedelta(days=1)
        end += timedelta(days=1)
    if end <= start:
        end += timedelta(days=1)
    return start, end


def parse(text):
    event, days, colors = {}, [], {}
    zone = day = stream = day_start = None
    for number, line in enumerate(text.splitlines(), 1):
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        key, _, value = line.partition(":")
        value = value.strip()
        iso = lambda time: time.replace(tzinfo=zone).isoformat()
        if key in FIELDS:
            event[FIELDS[key]] = value
            if key == "timezone":
                zone = ZoneInfo(value)
        elif key == "weight":
            event["weight"] = int(value)
        elif key == "day":
            if not zone:
                fail(number, "give the timezone before the first day")
            day_text, _, hours = value.partition(" ")
            current = date.fromisoformat(day_text)
            day, stream = {"date": day_text}, None
            if hours:
                day_start, day_end = parse_range(number, hours, current)
                day.update(startTime=iso(day_start), endTime=iso(day_end), streams=[])
            days.append(day)
        elif key == "stream":
            if not day or "streams" not in day:
                fail(number, "a stream needs a day with hours before it")
            platform, _, name = value.partition("/")
            stream = {"name": name, "platform": platform, "events": []}
            day["streams"].append(stream)
        else:
            parts = [part.strip() for part in line.split("|")]
            if len(parts) != 3 or stream is None:
                fail(number, f"expected '11:00-21:00 | Game | Phase' under a stream: {line}")
            start, end = parse_range(number, parts[0], current, day_start)
            color = colors.setdefault(parts[1], COLORS[len(colors) % len(COLORS)])
            stream["events"].append({"game": parts[1], "phase": parts[2], "start": iso(start), "end": iso(end), "color": color})
    return {**event, "days": days}


def add_to_site(event_id, name):
    """List the event in app.js, where the site looks for events."""
    path = ROOT / "app.js"
    app = path.read_text(encoding="utf-8")
    file = f"data/{event_id}/{event_id}.json"
    if f'"{file}"' in app:
        return
    entry = f"  {{ label: {json.dumps(name, ensure_ascii=False)}, file: \"{file}\" }},\n"
    updated = re.sub(r"(const EVENTS = \[\n.*?)(\];)", lambda m: m[1] + entry + m[2], app, count=1, flags=re.S)
    path.write_text(updated, encoding="utf-8")
    print("Added to the list in app.js")


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    event_id = sys.argv[1]
    event = parse(Path(sys.argv[2]).read_text(encoding="utf-8"))
    path = ROOT / "data" / event_id / f"{event_id}.json"
    if path.exists():
        old = json.loads(path.read_text(encoding="utf-8"))
        logos = {s["name"].lower(): s["logo"] for d in old["days"] for s in d.get("streams", []) if "logo" in s}
        for stream in (s for d in event["days"] for s in d.get("streams", [])):
            if stream["name"].lower() in logos:
                stream["logo"] = logos[stream["name"].lower()]
        event = {**old, **event}
    event["days"] = event.pop("days")  # keep it last
    path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(event, indent=2, ensure_ascii=False)
    # One line for each game and each day without a schedule
    text = re.sub(r"\{\s+(\"(?:game|date)\": [^{}\[\]]*?)\s+\}", lambda m: "{ " + re.sub(r"\s*\n\s*", " ", m[1]) + " }", text)
    path.write_text(text + "\n", encoding="utf-8")
    print(f"Wrote {path.relative_to(ROOT)}")
    add_to_site(event_id, event["eventName"])


if __name__ == "__main__":
    main()
