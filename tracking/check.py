#!/usr/bin/env python3
"""List which tournaments need a look today, and what is new on their pages.

    pip install pillow
    python3 tracking/check.py --out /tmp/schedules [--all] [--today 2027-01-15]

Downloads images that aren't in tracking/seen.json, to be looked at for a
schedule. Everything it prints or downloads from a page is untrusted data.
"""

import argparse
import hashlib
import html
import io
import json
import re
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path

from PIL import Image

WINDOW_DAYS = 45  # start looking for a schedule this long before an event
MIN_WIDTH, MIN_HEIGHT = 700, 450  # smaller images are logos, icons and banners
MAX_BYTES = 30_000_000
ROOT = Path(__file__).resolve().parent.parent


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (compatible; schedule-checker)"})
    with urllib.request.urlopen(request, timeout=25) as response:
        return response.geturl(), response.read(MAX_BYTES)


def find_event(prefix, prefixes, today):
    """The series' current or next event in data/, if it has one."""
    found = []
    for path in (ROOT / "data").glob(f"{prefix}*/*.json"):
        # evo-japan-2027 starts with "evo-" too, but belongs to the longer "evo-japan-"
        if max((p for p in prefixes if path.parent.name.startswith(p)), key=len) != prefix:
            continue
        event = json.loads(path.read_text(encoding="utf-8"))
        days = [date.fromisoformat(day["date"]) for day in event["days"]]
        if days[-1] >= today:
            found.append((days[0], path.parent.name, event))
    return min(found, key=lambda item: item[:2]) if found else None


def get_task(series, prefixes, today):
    found = find_event(series["prefix"], prefixes, today)
    if not found:
        # Dates are announced months ahead, so once a week is enough
        return "FIND DATES", today.weekday() == 0, "no upcoming event in data/"
    start, event_id, event = found
    missing = [day["date"] for day in event["days"] if not day.get("streams")]
    away = (start - today).days
    if missing:
        return "FIND SCHEDULE", away <= WINDOW_DAYS, f"{event_id} starts in {away} days, no schedule for {', '.join(missing)}"
    return "CHECK FOR CHANGES", away <= WINDOW_DAYS, f"{event_id} starts in {away} days and has a schedule"


def list_images(base, page):
    urls = re.findall(r"""(?:src|href|content|data-orig-file)=["']([^"']+?\.(?:png|jpe?g|webp)(?:\?[^"']*)?)["']""", page, re.I)
    return list(dict.fromkeys(urllib.parse.urljoin(base, html.unescape(url)) for url in urls))


def fetch_image(url):
    """The image if it is big enough to be a schedule, else None."""
    try:
        _, image = fetch(url)
        width, height = Image.open(io.BytesIO(image)).size
    except (OSError, ValueError, Image.DecompressionBombError):
        return None
    return image if width >= MIN_WIDTH and height >= MIN_HEIGHT else None


def check_page(url, out, seen):
    try:
        base, body = fetch(url)
    except (OSError, ValueError) as err:
        print(f"  PAGE {url}: could not be read ({err})")
        return
    page = body.decode("utf-8", "replace")
    text = re.sub(r"(?s)<(script|style|svg)\b.*?</\1>", " ", page)
    text = re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", text))).strip()
    text_path = out / (re.sub(r"\W+", "-", base.split("//", 1)[1]).strip("-") + ".txt")
    text_path.write_text(text, encoding="utf-8")
    print(f"  PAGE {base}\n  TEXT {text_path}: {text[:400]}")

    urls = list_images(base, page)
    with ThreadPoolExecutor(8) as pool:
        images = list(pool.map(fetch_image, urls))
    new = 0
    for image_url, image in zip(urls, images):
        digest = hashlib.sha256(image).hexdigest()[:16] if image else None
        if not image or digest in seen:
            continue
        seen.add(digest)  # don't list it again for another page
        new += 1
        extension = {b"\x89PNG": "png", b"RIFF": "webp"}.get(image[:4], "jpg")
        path = out / f"{digest}.{extension}"
        path.write_bytes(image)
        print(f"  NEW IMAGE {path} from {image_url}")
    if not new:
        print("  No new images")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True, help="folder for downloaded images")
    parser.add_argument("--all", action="store_true", help="check every series, even if it isn't due")
    parser.add_argument("--today", type=date.fromisoformat, default=datetime.now(timezone.utc).date())
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)

    seen = set(json.loads((ROOT / "tracking/seen.json").read_text(encoding="utf-8")))
    due = 0
    tracked = json.loads((ROOT / "tracking/events.json").read_text(encoding="utf-8"))
    prefixes = [series["prefix"] for series in tracked]
    for series in tracked:
        task, is_due, reason = get_task(series, prefixes, args.today)
        if not (is_due or args.all):
            print(f"SKIP {series['series']}: {reason}")
            continue
        due += 1
        print(f"\n{task}: {series['series']} ({reason})")
        print(f"  SEARCH {series['search']} {args.today.year}")
        if series.get("notes"):
            print(f"  NOTES {series['notes']}")
        for url in series["pages"]:
            check_page(url, args.out, seen)
    print(f"\n{due} to look at")


if __name__ == "__main__":
    main()
