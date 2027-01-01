#!/usr/bin/env python3
"""Check every event file in data/, and the game library in games.json. Run from the repository root:

    python3 .github/scripts/validate_events.py
"""

import json
import re
import sys
import unicodedata
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo

PLATFORMS = {"twitch.tv", "youtube.com"}

# Field name -> (type, required). A day may have only a date until its schedule is out.
EVENT_FIELDS = {
    "eventName": (str, True),
    "logo": (str, False),
    "hidden": (bool, False),
    "alwaysLive": (bool, False),
    "weight": (int, False),
    "footerText": (str, False),
    "website": (str, False),
    "timezone": (str, True),
    "days": (list, True),
}
DAY_FIELDS = {
    "date": (str, True),
    "startTime": (str, False),
    "endTime": (str, False),
    "streams": (list, False),
}
STREAM_FIELDS = {
    "name": (str, True),
    "platform": (str, True),
    "logo": (str, False),
    "events": (list, True),
}
GAME_FIELDS = {
    "game": (str, True),
    "icon": (str, False),
    "phase": (str, True),
    "start": (str, True),
    "end": (str, True),
    "color": (str, True),
}
LIBRARY_FIELDS = {
    "name": (str, True),
    "icon": (str, False),
    "aliases": (list, False),
}
MAY_BE_EMPTY = {"phase", "footerText"}


class Checker:
    def __init__(self, path):
        self.path = path
        self.errors = []
        self.warnings = []
        self.timezone = None

    def error(self, where, message):
        self.errors.append(f"{where}: {message}" if where else message)

    def fields(self, where, item, spec):
        """Check names and types. Returns False if the item can't be checked further."""
        if not isinstance(item, dict):
            self.error(where, "should be an object in { }")
            return False
        ok = True
        for name, (kind, required) in spec.items():
            if name not in item:
                if required:
                    self.error(where, f'"{name}" is missing')
                    ok = False
                continue
            value = item[name]
            # True is an int in Python, but not a valid weight
            if not isinstance(value, kind) or (kind is int and isinstance(value, bool)):
                self.error(where, f'"{name}" has the wrong type of value: {value!r}')
                ok = False
            elif value in ("", []) and name not in MAY_BE_EMPTY:
                self.error(where, f'"{name}" is empty')
                ok = False
        for name in item.keys() - spec.keys():
            self.warnings.append(f'{where or "event"}: unknown field "{name}" is ignored')
        return ok

    def image(self, where, name, item):
        path = item.get(name)
        if isinstance(path, str) and path and not Path(path).is_file():
            self.error(where, f'"{name}" image not found: {path}')

    def time(self, where, name, value):
        try:
            parsed = datetime.fromisoformat(value)
        except ValueError:
            self.error(where, f'"{name}" is not a valid time: {value}')
            return None
        if parsed.tzinfo is None:
            self.error(where, f'"{name}" needs a UTC offset, such as -05:00: {value}')
            return None
        if self.timezone:
            expected = parsed.astimezone(self.timezone)
            if parsed.utcoffset() != expected.utcoffset():
                offset = expected.isoformat()[-6:]
                self.error(where, f'"{name}" should use the offset {offset} for {self.timezone.key}: {value}')
                return None  # comparing it with other times would only add misleading errors
        return parsed

    def time_range(self, where, item, start_name, end_name):
        start = self.time(where, start_name, item[start_name])
        end = self.time(where, end_name, item[end_name])
        if not start or not end:
            return None
        if end <= start:
            self.error(where, f'"{end_name}" must be after "{start_name}"')
            return None
        return start, end

    def event(self, data):
        ok = self.fields("", data, EVENT_FIELDS)
        if not isinstance(data, dict):
            return
        self.image("", "logo", data)
        website = data.get("website")
        if isinstance(website, str) and not website.startswith("https://"):
            self.error("", f'"website" must start with https://: {website}')
        if isinstance(data.get("timezone"), str):
            try:
                self.timezone = ZoneInfo(data["timezone"])
            except (KeyError, ValueError, OSError):
                self.error("", f'"timezone" is not a known time zone: {data["timezone"]}')
        if not ok:
            return
        previous = None
        for number, day in enumerate(data["days"], 1):
            previous = self.day(f"day {number}", day, previous) or previous

    def day(self, where, day, previous):
        if not self.fields(where, day, DAY_FIELDS):
            return None
        try:
            day_date = date.fromisoformat(day["date"])
            if day["date"] != day_date.isoformat():
                raise ValueError
        except ValueError:
            self.error(where, f'"date" must be a real date written as YYYY-MM-DD: {day["date"]}')
            return None
        where = f"{where} ({day_date})"
        if previous and day_date <= previous:
            self.error(where, "days must be in date order, with no repeats")

        schedule = [name for name in ("startTime", "endTime", "streams") if name in day]
        if not schedule:
            return day_date
        if len(schedule) < 3:
            self.error(where, '"startTime", "endTime" and "streams" go together: add all three, or none until the schedule is out')
            return day_date

        hours = self.time_range(where, day, "startTime", "endTime")
        if hours and hours[0].date() != day_date:
            self.error(where, f'"startTime" is on a different date: {day["startTime"]}')
        for number, stream in enumerate(day["streams"], 1):
            self.stream(f"{where}, stream {number}", stream, hours)
        return day_date

    def stream(self, where, stream, hours):
        if isinstance(stream, dict) and stream.get("name"):
            where = f'{where} ({stream["name"]})'
        ok = self.fields(where, stream, STREAM_FIELDS)
        if isinstance(stream, dict):
            self.image(where, "logo", stream)
        if not ok:
            return
        if stream["platform"] not in PLATFORMS:
            self.error(where, f'"platform" must be one of {", ".join(sorted(PLATFORMS))}: {stream["platform"]}')

        slots = []
        for number, game in enumerate(stream["events"], 1):
            slot = self.game(f"{where}, event {number}", game, hours)
            if slot:
                slots.append((*slot, f'{game["game"]} {game["phase"]}'.strip()))
        slots.sort(key=lambda slot: slot[0])
        for (_, end, name), (start, _, next_name) in zip(slots, slots[1:]):
            if start < end:
                self.error(where, f'"{next_name}" starts at {start:%H:%M}, before "{name}" ends at {end:%H:%M}')

    def game(self, where, game, hours):
        if isinstance(game, dict) and game.get("game"):
            where = f'{where} ({game["game"]})'
        ok = self.fields(where, game, GAME_FIELDS)
        if isinstance(game, dict):
            self.image(where, "icon", game)
        if not ok:
            return None
        if not re.fullmatch(r"#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})", game["color"]):
            self.error(where, f'"color" must be a hex color, such as #7bc67e: {game["color"]}')
        slot = self.time_range(where, game, "start", "end")
        if slot and hours and (slot[0] < hours[0] or slot[1] > hours[1]):
            self.error(where, "runs outside the day's startTime and endTime")
        return slot


def check_file(path, app_js):
    checker = Checker(path)
    if len(path.parts) != 3:
        checker.error("", "event files must be directly inside their own folder: data/your-event/your-event.json")
        return checker
    if path.stem != path.parent.name:
        checker.error("", f"rename this file to {path.parent.name}.json, to match its folder")
    if not re.fullmatch(r"[a-z0-9-]+", path.parent.name):
        checker.error("", "the folder name can only use lowercase letters, numbers and hyphens")
    if f'"{path.as_posix()}"' not in app_js:
        checker.warnings.append("not in the EVENTS list in app.js yet, so it won't appear on the site")
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, UnicodeDecodeError) as err:
        checker.error("", f"not valid JSON: {err}")
    else:
        checker.event(data)
    return checker


def normalize_game_name(name):
    """Same as normalizeGameName in app.js"""
    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKD", name).lower())


def check_games(path):
    checker = Checker(path)
    try:
        games = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError, UnicodeDecodeError) as err:
        checker.error("", f"not valid JSON: {err}")
        return checker
    if not isinstance(games, list):
        checker.error("", "should be a list in [ ]")
        return checker
    seen = {}
    for number, game in enumerate(games, 1):
        where = f"game {number}"
        if isinstance(game, dict) and game.get("name"):
            where = f'{where} ({game["name"]})'
        if not checker.fields(where, game, LIBRARY_FIELDS):
            continue
        checker.image(where, "icon", game)
        for name in [game["name"], *game.get("aliases", [])]:
            key = normalize_game_name(name) if isinstance(name, str) else ""
            if not key:
                checker.error(where, f"not a usable name: {name!r}")
            elif key in seen:
                checker.error(where, f'"{name}" is already used by {seen[key]}')
            else:
                seen[key] = where
    return checker


def annotate(level, path, message):
    # GitHub shows these on the pull request. %, CR and LF need escaping there.
    message = message.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    print(f"::{level} file={path.as_posix()}::{message}")


def main():
    app_js = Path("app.js").read_text(encoding="utf-8")
    paths = sorted(Path("data").rglob("*.json"))
    checkers = [check_games(Path("games.json"))] + [check_file(path, app_js) for path in paths]
    failed = 0
    for checker in checkers:
        path = checker.path
        print(f'{"FAIL" if checker.errors else "OK  "} {path.as_posix()}')
        for message in checker.errors:
            annotate("error", path, message)
        for message in checker.warnings:
            annotate("warning", path, message)
        failed += bool(checker.errors)
    print(f"\n{len(checkers)} files checked, {failed} with errors")
    return 1 if failed or not paths else 0


if __name__ == "__main__":
    sys.exit(main())
