# schedule.frameone.net

A tournament schedule viewer for fighting game events. Displays multi-day, multi-stream schedules in a visual grid with timezone conversion for viewers worldwide.

## Adding a New Event

1. Create a new folder for your event under `/data`, using only lowercase letters, numbers and hyphens (e.g. `genesis-x3`). In it, create a JSON file with the same name as the folder (e.g. `data/genesis-x3/genesis-x3.json`) with your event data. The name is used in links to your event. See the fields below for reference.

   If the stream schedule isn't out yet, you can list the event with only its dates. See [Listing an Event Early](#listing-an-event-early).

2. Open a pull request with your changes. The `validate-json` workflow checks for missing fields, wrong times, overlapping events and missing images, and shows any problems on the pull request. To run the same check yourself (Python 3.11 or later):

   ```bash
   python3 .github/scripts/validate_events.py
   ```

3. Wait for your PR to be reviewed and merged. Once merged, your event will be available on the site.

## Linking to an Event

| Link | Opens |
|------|-------|
| `https://schedule.frameone.net/` | The current or next event |
| `https://schedule.frameone.net/?event=genesis-x3` | That event, on its current day |
| `https://schedule.frameone.net/?event=genesis-x3&day=2` | The second day of that event |

The `event` value is the name of the event's folder. The address in the browser always matches the event and day you are viewing, so you can copy it from there. For a bookmark that always opens the current event, use the address without anything after the `/`.

When a link to an event is posted on Discord or social media, `functions/index.js` (a Cloudflare Pages Function) adds the event's name, dates and a picture of that day's schedule to the preview. See [Link Preview Images](#link-preview-images).

## Test Event

To see how the site looks while an event is running, open https://schedule.frameone.net/?test=on. This adds a **Test Event** that is always running to the event dropdown, in your browser only. Open https://schedule.frameone.net/?test=off to hide it again.

Its schedule is in `data/test-event/test-event.json`. The times there are moved to the present when the page loads, because of `"alwaysLive": true`. Don't use that on a real event.

## Listing an Event Early

Until the stream schedule is out, give each day only a `date`. The site shows the event as upcoming, with a link to its website:

```json
{
  "eventName": "Event Name",
  "website": "https://example.com",
  "timezone": "America/New_York",
  "days": [
    { "date": "2027-01-01" },
    { "date": "2027-01-02" }
  ]
}
```

Add `startTime`, `endTime` and `streams` to each day as its schedule is announced.

## Game Logos

`games.json` is the library of fighting games and their logos.

An event gets its logo automatically when its `game` matches a name or alias in the library. Case, accents, spaces and punctuation don't matter, so `SF6`, `Street Fighter 6` and `street fighter 6` all work.

To add a game, put its logo in `img` and add a line to `games.json`:

```json
{"name": "Street Fighter 6", "icon": "img/sf6.png", "aliases": ["SF6"]}
```

Leave out `icon` if you don't have a logo yet. Games without a logo, or that aren't in the library, get a generic icon.

Logos should be PNGs with a transparent background, cropped to the edges of the logo, and at most 256 pixels wide and 128 pixels high. Logos are the property of their publishers and are used here only to identify each game.

## Tracking Tournaments

A scheduled Claude session looks for new tournament dates and stream schedules every day, and opens a pull request when it finds one. Compare it with the picture linked in the pull request before merging, as most schedules are read from pictures.

- `tracking/events.json`: the tournaments to follow. Add one here to track it.
- `tracking/INSTRUCTIONS.md`: what the session does.
- `tracking/seen.json`: images it has already looked at.

## Updating the Site

Changes reach visitors the next time they load the page. Browsers keep `app.js` and `style.css` for up to four hours, so `previews/build.sh` adds a version to their addresses in `index.html` on each deploy, such as `app.js?v=1a2b3c4d5e`. It changes when the file does, so there is nothing to update by hand. Event files are always loaded fresh.

Each deploy also lists the events in `data/` for the site, in `event-list.json`, so a new event only needs its own folder. If that fails, the deploy stops and the current site stays up.

To view the site on your own computer (Node.js 22 or later), make the list and start a web server, then open http://localhost:8000:

```bash
node previews/make-index.mjs
```

```bash
python3 -m http.server
```

## Link Preview Images

Cloudflare draws the pictures each time it deploys the site, so there is nothing to do when a schedule changes. The Pages project's build command runs `previews/build.sh`, which runs `previews/build.mjs`. If that fails, the site still deploys and link previews show the event's logo.

Times are in the event's time zone. Where a game's full name doesn't fit, the picture uses a shorter `aliases` name from `games.json`.

Discord keeps showing the old picture in messages that are already posted. Post the link again to show a changed schedule.

To make the pictures yourself (Node.js 22 or later), run this and look in `previews/images`:

```bash
sh previews/build.sh
```

## JSON Structure

```json
{
  "eventName": "Event Name",
  "logo": "data/your-event-name/logo.png",
  "hidden": false,
  "weight": 0,
  "footerText": "EXAMPLE.COM/SCHEDULE",
  "timezone": "America/New_York",
  "days": [
    {
      "date": "2025-01-01",
      "startTime": "2025-01-01T10:00:00-05:00",
      "endTime": "2025-01-01T22:00:00-05:00",
      "streams": [
        {
          "name": "StreamName",
          "platform": "twitch.tv",
          "logo": "img/stream-logo.png",
          "events": [
            {
              "game": "Game Title",
              "icon": "img/game-icon.png",
              "phase": "Pools",
              "start": "2025-01-01T10:00:00-05:00",
              "end": "2025-01-01T18:00:00-05:00",
              "color": "#7bc67e"
            }
          ]
        }
      ]
    }
  ]
}
```

### Top-Level Fields

| Field | Required | Description |
|-------|----------|-------------|
| `eventName` | Yes | Display name for the event |
| `logo` | No | Path to the event logo shown in the header |
| `hidden` | No | Set to `true` to hide the event from the dropdown |
| `weight` | No | Tie-breaker for default selection when multiple events overlap (higher = priority) |
| `footerText` | No | Text displayed in the footer |
| `website` | No | Link to the event's website, shown for days without a stream schedule |
| `timezone` | Yes | IANA timezone identifier for the event (e.g. `America/Chicago`) |

### Day Fields

| Field | Required | Description |
|-------|----------|-------------|
| `date` | Yes | Date in `YYYY-MM-DD` format |
| `startTime` | With schedule | Day start time in ISO 8601 with UTC offset |
| `endTime` | With schedule | Day end time in ISO 8601 with UTC offset |
| `streams` | With schedule | Array of stream objects |

### Stream Fields

| Field | Required | Description |
|-------|----------|-------------|
| `name` | Yes | Stream channel name |
| `platform` | Yes | `twitch.tv` or `youtube.com` |
| `logo` | No | Custom stream icon. Defaults to platform icon if not set |
| `events` | Yes | Array of event objects |

### Event Fields

| Field | Required | Description |
|-------|----------|-------------|
| `game` | Yes | Game title |
| `icon` | No | Path to a logo image. Only needed for games that aren't in the [game library](#game-logos) |
| `phase` | Yes | Tournament phase (e.g. `Pools`, `Top 8`, `Grand Finals`) |
| `start` | Yes | Start time in ISO 8601 with UTC offset |
| `end` | Yes | End time in ISO 8601 with UTC offset |
| `color` | Yes | Hex color for the event block |

### Notes

- All times must include the UTC offset matching the event timezone (e.g. `-05:00` for EST, `-06:00` for CST)
- The grid is drawn in half-hour steps, but events can start and end at any minute (e.g. `T13:15:00`)
- `endTime` can extend past midnight into the next day (e.g. `2025-01-25T00:00:00-06:00` for a Friday schedule ending at midnight)
- Stream logos go in the `img` folder and should be around 64x64 pixels
- While an event is running, the site shows what each stream has live and next, based on these times. If an event runs late, update its times to keep this accurate
