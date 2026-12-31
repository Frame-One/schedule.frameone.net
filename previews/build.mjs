// Draws a picture of each day's schedule for link previews, and lists them in
// images/index.json for functions/index.js. build.sh runs this on Cloudflare.
// Discord shows the pictures about 400 to 550 pixels wide, so this has its own
// layout with large text instead of using a screenshot of the page.
import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const out = `${root}previews/images/`;
const W = 1200;
GlobalFonts.registerFromPath(root + "previews/OpenSans-ExtraBold.ttf", "Wide");
GlobalFonts.registerFromPath(root + "previews/OpenSans-CondensedBold.ttf", "Cond");
const games = JSON.parse(readFileSync(root + "games.json"));
// Same as normalizeGameName in app.js
const norm = (n) => n.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
const lib = new Map();
for (const g of games) for (const n of [g.name, ...(g.aliases || [])]) lib.set(norm(n), g);
const imgs = new Map();
const image = async (p) => { if (!p) return null; if (!imgs.has(p)) imgs.set(p, await loadImage(root + p).catch(() => null)); return imgs.get(p); };
const ZONES = { "America/Los_Angeles": "US Pacific", "America/Chicago": "US Central", "America/New_York": "US Eastern" };
function blockColor({ color = "" }) {
  if (/^#[0-9a-f]{3}$/i.test(color)) return color.replace(/[0-9a-f]/gi, "$&$&");
  return /^#[0-9a-f]{6}$/i.test(color) ? color : "#888888";
}
const hasSchedule = (day) => Boolean(day.startTime && day.endTime && day.streams && day.streams.length);
const zoneName = (tz) => `${ZONES[tz] || tz.split("/").pop().replace(/_/g, " ")} time`;
const formatDay = (date) => new Date(date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const formatRange = (days) => new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" })
  .formatRange(new Date(days[0].date), new Date(days[days.length - 1].date));

// "Top 8" and "Round 1" stay on one line
const words = (s) => s.replace(/ (?=\d)/g, "\u00a0").split(" ");

// All ways to break text into at most n lines
function breaks(text, n) {
  const w = words(text);
  if (n === 1 || w.length === 1) return [[text]];
  const out = [[text]];
  for (let i = 1; i < w.length; i++)
    for (const rest of breaks(w.slice(i).join(" "), n - 1)) if (rest.length < n) out.push([w.slice(0, i).join(" "), ...rest]);
  return out;
}

// A day without a schedule gets a picture with the dates of the whole event
async function draw(event, day) {
  const tz = event.timezone, scheduled = hasSchedule(day);
  // Days with many streams get a taller picture, so their rows stay readable
  const H = scheduled && day.streams.length > 6 ? 760 : 630;
  const c = createCanvas(W, H), x = c.getContext("2d");
  const finish = async () => ({ png: await c.encode("png"), width: W, height: H });
  const font = (s, f = "Cond") => { x.font = `${s}px ${f}`; };
  const width = (t, s, f) => { font(s, f); return x.measureText(t).width; };
  const text = (t, px, py, s, color, align = "left", f = "Cond") => { font(s, f); x.fillStyle = color; x.textAlign = align; x.textBaseline = "alphabetic"; x.fillText(t, px, py + s * 0.36); };
  const contain = (im, bx, by, bw, bh) => { const k = Math.min(bw / im.width, bh / im.height); x.drawImage(im, bx + (bw - im.width * k) / 2, by + (bh - im.height * k) / 2, im.width * k, im.height * k); };

  x.fillStyle = "#1a1a2e"; x.fillRect(0, 0, W, H);
  // Header: event and date on the left, time zone on the right
  const HEAD = 92;
  x.fillStyle = "#16213e"; x.fillRect(0, 0, W, HEAD); x.fillStyle = "#0f3460"; x.fillRect(0, HEAD - 3, W, 3);
  const logo = await image(event.logo);
  let hx = 16;
  if (logo) { const lw = Math.min(150, 70 * logo.width / logo.height); contain(logo, hx, 10, lw, 70); hx += lw + 16; }
  const date = scheduled ? formatDay(day.date) : formatRange(event.days);
  const offset = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" }).formatToParts(new Date(scheduled ? day.startTime : `${day.date}T12:00:00Z`)).find((p) => p.type === "timeZoneName").value.replace("GMT", "UTC").replace("-", "−");
    const zl = zoneName(tz), zw = scheduled ? Math.max(width(zl, 32), width(offset, 26)) + 32 : 0;
  let ts = 40; while (width(event.eventName.toUpperCase(), ts, "Wide") > W - hx - zw - 40) ts--;
  text(event.eventName.toUpperCase(), hx, 27, ts, "#fff", "left", "Wide");
  text(date, hx, 66, 32, "#79d7f7");
  if (!scheduled) return pending();
  x.fillStyle = "#79d7f7"; x.beginPath(); x.roundRect(W - zw - 14, 9, zw, 70, 8); x.fill();
  text(zl, W - 14 - zw / 2, 28, 32, "#000", "center"); text(offset, W - 14 - zw / 2, 61, 26, "#000", "center");

  // Hours
  const t0 = +new Date(day.startTime), t1 = +new Date(day.endTime), L = 158, AX = 40;
  const X = (t) => L + (Math.min(Math.max(t, t0), t1) - t0) / (t1 - t0) * (W - L);
  x.fillStyle = "#2c3e6b"; x.fillRect(0, HEAD, W, AX);
  const top = HEAD + AX, rh = (H - top) / day.streams.length;
  const minute = (t) => +new Intl.DateTimeFormat("en-US", { minute: "numeric", timeZone: tz }).format(t);
  x.fillStyle = "#222"; x.fillRect(L, top, W - L, H - top);
  // On very long days, smaller hours and then only every second one
  const hourWidth = (W - L) / ((t1 - t0) / 3600000);
  const hourSize = Math.min(27, 27 * (hourWidth - 10) / width("12pm", 27));
  const every = hourSize < 20 ? 2 : 1;
  let hours = 0;
  // Start on a quarter hour, as some time zones are offset by 30 or 45 minutes
  for (let t = Math.ceil(t0 / 900000) * 900000; t < t1; t += 900000) {
    if (minute(t) !== 0) continue;
    x.fillStyle = "rgba(255,255,255,0.18)"; x.fillRect(X(t) - 1, HEAD, 2, H - HEAD);
    const l = new Intl.DateTimeFormat("en-US", { hour: "numeric", timeZone: tz }).format(t).toLowerCase().replace(/\s/g, "");
    if (hours++ % every === 0 && X(t) + 6 + width(l, 20) < W) text(l, X(t) + 6, HEAD + AX / 2, every === 2 ? 27 : hourSize, "#fff");
  }

  for (const [i, s] of day.streams.entries()) {
    const y = top + i * rh;
    x.fillStyle = "#1a1a2e"; x.fillRect(0, y, L, rh);
    x.fillStyle = "#444"; x.fillRect(0, y - 1, W, 2); x.fillRect(L - 2, y, 2, rh);
    // Stream name, on two lines if it's long
    const parts = (s.name || "").replace(/([a-z])(?=[A-Z])|_/g, "$& ").split(" ");
    let best = { size: 0 };
    for (let k = 1; k <= parts.length; k++) {
      const ls = [parts.slice(0, k).join(""), parts.slice(k).join("")].filter(Boolean);
      let size = Math.min(30, (rh - 4) / ls.length / 1.0);
      while (ls.some((l) => width(l, size) > L - 18)) size -= 0.5;
      const wide = Math.max(...ls.map((l) => width(l, 20)));
      const score = Math.min(size, 26) - wide / 1000 + (ls.length === 1 ? 2 : 0);
      if (!(score <= best.score)) best = { size, ls, score };
    }
    best.ls.forEach((l, j) => text(l, 8, y + rh / 2 + (j - (best.ls.length - 1) / 2) * best.size, best.size, "#fff"));

    let prev = null;
    for (const evt of s.events) {
      // Open Sans has no arrow
      const e = { ...evt, phase: (evt.phase || "").replace(/\s*→\s*/g, " to ") };
      const a = +new Date(e.start), b = +new Date(e.end);
      if (!(Math.min(b, t1) > Math.max(a, t0))) continue;
      const g = lib.get(norm(e.game)), key = g ? g.name : norm(e.game);
      const again = prev && prev.key === key && prev.b === a;
      prev = { key, b };
      const bx = X(a) + 1.5, bw = X(b) - X(a) - 3, by = y + 3, bh = rh - 6;
      x.fillStyle = blockColor(e); x.beginPath(); x.roundRect(bx, by, bw, bh, 5); x.fill();
      const im = await image(e.icon || (g && g.icon));
      block({ x: bx, y: by, w: bw, h: bh }, e, g, im, again);
    }
  }

  function pending() {
    text("Stream schedule coming soon", W / 2, HEAD + (H - HEAD) / 2 - 30, 64, "#fff", "center");
    if (event.website) text(new URL(event.website).hostname.replace("www.", ""), W / 2, HEAD + (H - HEAD) / 2 + 45, 44, "#79d7f7", "center");
    return finish();
  }

  // Tries layouts of logo, name and phase, and keeps the most readable one that fits
  function block(b, e, g, im, again) {
    const names = [...new Map([e.game, ...(g ? [g.name, ...(g.aliases || [])] : [])].map((n) => [norm(n), n])).values()];
    const maxLines = Math.max(1, Math.floor(b.h / 20));
    const phases = e.phase ? breaks(e.phase, Math.min(3, maxLines)) : [[]];
    let best = { score: -1e9 };
    const names2 = names.map((n) => ({ n, cost: n === e.game ? 0 : n.length < 4 ? 3 : 1.5 }));
    names2.push({ n: null, cost: (im ? 8 : 40) - (again ? 6.5 : 0) });
    for (const mode of im ? ["left", "top", "none"] : ["none"]) for (const { n, cost } of names2) {
      const nameLines = n ? breaks(n, Math.min(3, maxLines)) : [[]];
      for (const nl of nameLines) for (const [pi, pl] of [...phases, []].entries()) {
        const drop = e.phase && pi === phases.length ? 14 : 0;
        const variants = [[...nl.map((t) => [t, 1]), ...pl.map((t) => [t, 0])]];
        if (nl.length === 1 && pl.length === 1) variants.push([[nl[0] + "  " + pl[0], 1]]);
        for (const lines of variants) {
          if (mode === "none" && (!lines.length || (!n && !again))) continue; // always say which game it is
          for (let size = 36; size >= 17; size -= 1) {
            const lh = size * 1.02, th = lines.length * lh;
            const tw = Math.max(0, ...lines.map(([t]) => width(t, size)));
            let iw = 0, ih = 0;
            if (mode === "left") { ih = b.h - 6; iw = Math.min(im.width * ih / im.height, lines.length ? Math.max(64, b.w * 0.32) : b.w - 6, 170); ih = Math.min(ih, iw * im.height / im.width); }
            if (mode === "top") { ih = b.h - 6 - th; iw = Math.min(b.w - 6, ih * im.width / im.height); ih = Math.min(ih, iw * im.height / im.width); }
            const fits = mode === "left" ? iw + (lines.length ? 6 : 0) + tw <= b.w - 8 && th <= b.h : tw <= b.w - 6 && th + ih <= b.h - (mode === "top" ? 3 : 0);
            if (!fits || (mode !== "none" && (ih < 22 || iw < 30))) continue;
            const area = mode === "none" ? 0 : Math.min(5, Math.sqrt(iw * ih) / 14);
            const score = Math.min(size, 32) + area - cost - drop - (mode === "none" && im ? (again ? 3 : 8) : 0) - lines.length * 1.2 - (tw > 0 ? (tw - Math.min(...lines.map(([t]) => width(t, size)))) / 60 : 0);
            if (score > best.score) best = { score, mode, lines, size, lh, th, tw, iw, ih };
            break;
          }
        }
      }
    }
    // White text on dark blocks
    const [r, gg, bb] = [1, 3, 5].map((k) => parseInt(blockColor(e).slice(k, k + 2), 16));
    const dark = (r * 299 + gg * 587 + bb * 114) / 1000 < 95;
    const col = (name) => (dark ? "#fff" : name ? "#000" : "rgba(0,0,0,0.78)");
    if (!best.lines) {
      // Too narrow for a line of text, so turn it on its side if there is room
      const t = [e.game, e.phase].filter(Boolean).join("  ");
      const size = Math.min(30, b.w * 0.8, 30 * (b.h - 10) / width(t, 30));
      if (size < 17) return;
      x.save(); x.translate(b.x + b.w / 2, b.y + b.h / 2); x.rotate(-Math.PI / 2);
      text(t, 0, 0, size, col(true), "center");
      x.restore();
      return;
    }
    const { mode, lines, lh, th, tw, iw, ih, size } = best;
    let cx = b.x + b.w / 2, ty = b.y + b.h / 2;
    if (mode === "left") {
      const full = iw + (lines.length ? 6 : 0) + tw, sx = b.x + (b.w - full) / 2;
      x.drawImage(im, sx, b.y + (b.h - ih) / 2, iw, ih); cx = sx + iw + 6 + tw / 2;
    } else if (mode === "top") {
      const sy = b.y + (b.h - ih - th) / 2;
      x.drawImage(im, cx - iw / 2, sy, iw, ih); ty = sy + ih + th / 2;
    }
    lines.forEach(([t, name], j) => text(t, cx, ty + (j - (lines.length - 1) / 2) * lh, size, col(name), "center"));
  }
  return finish();
}

// Midnight at the start of a date in a time zone. Same as getMidnight in app.js.
function getMidnight(isoDate, timeZone) {
  const utcMidnight = Date.parse(`${isoDate}T00:00:00Z`);
  const offsetAt = (ms) => Date.parse(new Date(ms).toLocaleString("sv", { timeZone }).replace(" ", "T") + "Z") - ms;
  return utcMidnight - offsetAt(utcMidnight - offsetAt(utcMidnight));
}

function getDayRange(day, tz) {
  if (hasSchedule(day)) return { start: Date.parse(day.startTime), end: Date.parse(day.endTime) };
  const nextDate = new Date(Date.parse(`${day.date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return { start: getMidnight(day.date, tz), end: getMidnight(nextDate, tz) };
}

async function buildEvent(id) {
  const event = JSON.parse(readFileSync(`${root}data/${id}/${id}.json`));
  if (event.hidden) return null;
  const days = [];
  for (const day of event.days) {
    const { png, width, height } = await draw(event, day);
    // The name changes with the picture, because Discord caches it by address
    const hash = createHash("sha256").update(png).digest("hex").slice(0, 10);
    const file = `${id}-${hash}.png`;
    writeFileSync(out + file, png);
    const alt = hasSchedule(day)
      ? `${event.eventName} stream schedule for ${formatDay(day.date)}, in ${zoneName(event.timezone)}`
      : `${event.eventName}, ${formatRange(event.days)}. Stream schedule coming soon.`;
    days.push({ ...getDayRange(day, event.timezone), image: `/previews/images/${file}`, width, height, alt, zone: hasSchedule(day) ? zoneName(event.timezone) : null });
  }
  // The site only opens on events listed in app.js
  return { weight: event.weight || 0, listed: listed.includes(`data/${id}/${id}.json`), days };
}

const listed = readFileSync(`${root}app.js`, "utf8").match(/data\/[\w-]+\/[\w-]+\.json/g) || [];
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const index = {};
for (const id of readdirSync(`${root}data`)) {
  if (!existsSync(`${root}data/${id}/${id}.json`)) continue;
  try {
    const event = await buildEvent(id);
    if (event) index[id] = event;
  } catch (err) {
    console.error(`No preview images for ${id}:`, err); // its links keep the logo
  }
}
writeFileSync(`${out}index.json`, JSON.stringify(index));
console.log(`Preview images made for: ${Object.keys(index).join(", ")}`);
