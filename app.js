const EVENTS = [
  { label: "Event Name", file: "data/template/template.json" },
  { label: "Test Event", file: "data/test-event/test-event.json" },
  { label: "Evo Singapore 2027", file: "data/evo-singapore-2027/evo-singapore-2027.json" },
  { label: "Evo Brazil 2027", file: "data/evo-brazil-2027/evo-brazil-2027.json" },
  { label: "Capcom Cup 13", file: "data/capcom-cup-13/capcom-cup-13.json" },
  { label: "Evo Japan 2027", file: "data/evo-japan-2027/evo-japan-2027.json" },
  { label: "Frosty Faustings XVII", file: "data/frosty-faustings-xvii/frosty-faustings-xvii.json" },
  { label: "Genesis X3", file: "data/genesis-x3/genesis-x3.json" },
  { label: "Frosty Faustings XIX", file: "data/frosty-faustings-xix/frosty-faustings-xix.json" },
  { label: "Genesis X4", file: "data/genesis-x4/genesis-x4.json" },
  { label: "CEO 2027", file: "data/ceo-2027/ceo-2027.json" },
];

const ADDITIONAL_TIMEZONES = [
  { name: "US Pacific (CA)", iana: "America/Los_Angeles" },
  { name: "US Central (TX)", iana: "America/Chicago" },
  { name: "US Eastern (NY)", iana: "America/New_York" },
  { name: "BRT/ART", iana: "America/Sao_Paulo" },
  { name: "UTC (UK/IRL/POR)", iana: "UTC" },
  { name: "CET (ESP/FRA/GER/ITA)", iana: "Europe/Paris" },
  { name: "Japan/Korea", iana: "Asia/Tokyo" },
  { name: "AUS East. (Syd./Melb.)", iana: "Australia/Sydney" },
  { name: "New Zealand", iana: "Pacific/Auckland" },
];

const SLOT_MS = 30 * 60 * 1000;

// Width of the sticky label column. Set in style.css so it can shrink on phones.
const LABEL_WIDTH = "var(--label-width)";

let currentEventData = null;
let currentDayIndex = 0;
let gameIcons = new Map(); // normalized game name → icon path, from games.json
const GENERIC_ICON = "img/generic.svg"; // for games without a logo
let playheadInterval = null;

// ── Formatting helpers ──────────────────────────────────────────────

function formatDate(isoDate) {
  // isoDate is "YYYY-MM-DD" – parse as local date
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function formatTime(isoString, timeZone) {
  try {
    const dt = new Date(isoString);
    if (isNaN(dt.getTime())) return isoString;
    const formatter = new Intl.DateTimeFormat("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
      timeZone,
    });
    let formatted = formatter.format(dt).toLowerCase();
    // Strip ":00" for on-the-hour times → "10:00 AM" → "10am"
    formatted = formatted.replace(":00", "").replace(/\s/g, "");
    return formatted;
  } catch (e) {
    console.error("formatTime error:", e, isoString, timeZone);
    return isoString;
  }
}

function formatUtcOffset(isoString, timeZone) {
  try {
    const dt = new Date(isoString);
    if (isNaN(dt.getTime())) return "";
    // Try shortOffset first (modern browsers), fall back to manual calculation
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        timeZoneName: "shortOffset",
      }).formatToParts(dt);
      const tzPart = parts.find((p) => p.type === "timeZoneName");
      if (tzPart) {
        return tzPart.value.replace("GMT", "UTC ").replace("UTC  ", "UTC ").trim();
      }
    } catch (_) {
      // shortOffset not supported – compute manually
      const utcStr = dt.toLocaleString("en-US", { timeZone: "UTC" });
      const tzStr = dt.toLocaleString("en-US", { timeZone });
      const diffMs = new Date(tzStr) - new Date(utcStr);
      const diffHrs = Math.round(diffMs / 3600000);
      if (diffHrs === 0) return "UTC";
      return `UTC ${diffHrs > 0 ? "+" : ""}${diffHrs}`;
    }
    return "";
  } catch (e) {
    console.error("formatUtcOffset error:", e);
    return "";
  }
}

function formatWeekday(isoString, timeZone) {
  return new Date(isoString).toLocaleDateString("en-US", { weekday: "short", timeZone });
}

function tzDisplayName(iana) {
  // "America/Chicago" → "US Central", etc. – use lookup first, fall back to IANA
  const match = ADDITIONAL_TIMEZONES.find((tz) => tz.iana === iana);
  return match ? match.name : iana.replace(/_/g, " ");
}

function getDateInTz(isoString, timeZone) {
  const dt = new Date(isoString);
  const parts = dt.toLocaleDateString("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return parts; // returns YYYY-MM-DD, sortable and comparable
}

// Start of each half-hour column from the day's start to its end
function generateTimeSlots(startTime, endTime) {
  const slots = [];
  const end = new Date(endTime).getTime();
  for (let time = new Date(startTime).getTime(); time < end; time += SLOT_MS) {
    slots.push(new Date(time).toISOString());
  }
  return slots;
}

function getDayTimeSlots(day) {
  if (day.timeSlots) return day.timeSlots;
  return generateTimeSlots(day.startTime, day.endTime);
}

// Start and end of the grid in epoch ms. The last slot is a full 30 minutes wide.
function getGridRange(timeSlots) {
  const start = new Date(timeSlots[0]).getTime();
  return { start, end: start + timeSlots.length * SLOT_MS };
}

// Group slots into one column per hour of the given timezone. This must not
// depend on the viewer's timezone, which may be offset by a half hour.
function getTimeColumns(timeSlots, timeZone) {
  const formatter = new Intl.DateTimeFormat("en-US", { minute: "numeric", timeZone });
  const minutes = timeSlots.map((iso) => parseInt(formatter.format(new Date(iso)), 10));
  const columns = [];
  for (let i = 0; i < timeSlots.length; i++) {
    const span = minutes[i] < 30 && minutes[i + 1] >= 30 ? 2 : 1;
    columns.push({ iso: timeSlots[i], span });
    i += span - 1;
  }
  return columns;
}

// ── Event dates and status ──────────────────────────────────────────

// A day can be listed with only its date until its stream schedule is out
function hasSchedule(day) {
  return Boolean(day.startTime && day.endTime && day.streams && day.streams.length);
}

// Midnight at the start of a "YYYY-MM-DD" date in the given timezone, in epoch ms
function getMidnight(isoDate, timeZone) {
  const utcMidnight = Date.parse(`${isoDate}T00:00:00Z`);
  // The "sv" locale formats as "YYYY-MM-DD HH:MM:SS"
  const offsetAt = (ms) =>
    Date.parse(new Date(ms).toLocaleString("sv", { timeZone }).replace(" ", "T") + "Z") - ms;
  return utcMidnight - offsetAt(utcMidnight - offsetAt(utcMidnight));
}

// Start and end of a day in epoch ms: its stream times, or the whole date without them
function getDayRange(day, timeZone) {
  if (hasSchedule(day)) {
    return { start: new Date(day.startTime).getTime(), end: new Date(day.endTime).getTime() };
  }
  const nextDate = new Date(Date.parse(`${day.date}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
  return { start: getMidnight(day.date, timeZone), end: getMidnight(nextDate, timeZone) };
}

function getEventRange(data) {
  const { days, timezone } = data;
  return {
    start: getDayRange(days[0], timezone).start,
    end: getDayRange(days[days.length - 1], timezone).end,
  };
}

function getEventStatus({ start, end }) {
  const now = Date.now();
  if (now < start) return "upcoming";
  return now <= end ? "current" : "ended";
}

function formatDateRange(days) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    month: "short", day: "numeric", year: "numeric", timeZone: "UTC",
  });
  return formatter.formatRange(new Date(days[0].date), new Date(days[days.length - 1].date));
}

// ── Game logos ──────────────────────────────────────────────────────

// Ignore case, accents, spaces and punctuation, so "Marvel Tōkon" matches
// "marvel tokon". validate_events.py does the same.
function normalizeGameName(name) {
  return name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
}

async function loadGameIcons() {
  try {
    const games = await (await fetch("games.json")).json();
    games.forEach(({ name, aliases = [], icon }) => {
      if (icon) [name, ...aliases].forEach((n) => gameIcons.set(normalizeGameName(n), icon));
    });
  } catch (err) {
    console.error("Failed to load game logos:", err); // the schedule works without them
  }
}

function getGameIcon(evt) {
  return evt.icon || gameIcons.get(normalizeGameName(evt.game)) || GENERIC_ICON;
}

// ── Test event ──────────────────────────────────────────────────────

// Opening /?test=on lists the test event in this browser until /?test=off
function readTestMode() {
  const url = new URL(location.href);
  const param = url.searchParams.get("test");
  if (param !== null) {
    // Take it out of the address, so it isn't passed on in copied links
    url.searchParams.delete("test");
    history.replaceState(history.state, "", url);
  }
  try {
    if (param === "on") localStorage.setItem("testMode", "on");
    if (param === "off") localStorage.removeItem("testMode");
    return localStorage.getItem("testMode") === "on";
  } catch {
    return param === "on"; // storage can be blocked
  }
}

// Move an event's times so that its first day started about two hours ago
function shiftToNow(data) {
  const target = Math.floor(Date.now() / SLOT_MS) * SLOT_MS - 4 * SLOT_MS;
  const offset = target - new Date(data.days[0].startTime).getTime();
  const shift = (iso) => new Date(new Date(iso).getTime() + offset).toISOString();
  const firstDate = Date.parse(data.days[0].date);
  const newFirstDate = Date.parse(getDateInTz(new Date(target).toISOString(), data.timezone));

  data.days.forEach((day) => {
    day.date = new Date(Date.parse(day.date) - firstDate + newFirstDate).toISOString().slice(0, 10);
    if (!hasSchedule(day)) return;
    day.startTime = shift(day.startTime);
    day.endTime = shift(day.endTime);
    day.streams.forEach((stream) => stream.events.forEach((evt) => {
      evt.start = shift(evt.start);
      evt.end = shift(evt.end);
    }));
  });
  return data;
}

async function fetchEvent(file) {
  const res = await fetch(file);
  const data = await res.json();
  return data.alwaysLive ? shiftToNow(data) : data;
}

// ── Shareable links ─────────────────────────────────────────────────

// An event's folder name is its id in links: ?event=genesis-x3&day=2
function getEventId(file) {
  return file.split("/")[1];
}

// Zero-based day from the link, or null when it is missing or out of range
function getLinkedDay(days) {
  const day = Number(new URLSearchParams(location.search).get("day"));
  return Number.isInteger(day) && day >= 1 && day <= days.length ? day - 1 : null;
}

// Keep the address matching the page, so it can be copied from the browser at
// any time. autoEvent and autoDay record what the site picked rather than the
// viewer: browsers keep this state when reloading, so a reload can pick again
// and move on to the current event or day. A copied link doesn't include it.
function updateAddress(file, dayIndex, { autoEvent = false, autoDay = false } = {}) {
  const url = new URL(location.href);
  url.searchParams.set("event", getEventId(file));
  url.searchParams.set("day", dayIndex + 1);
  history.replaceState({ autoEvent, autoDay }, "", url);
}

// ── Init & loading ──────────────────────────────────────────────────

async function init() {
  const eventSelect = document.getElementById("eventSelect");
  const daySelect = document.getElementById("scheduleSelect");

  // Fetch all event JSONs to sort them and pick the default. Events that fail to
  // load are left out rather than breaking the rest of the site.
  const testMode = readTestMode();
  const iconsLoaded = loadGameIcons();
  const allEventMeta = await Promise.all(
    EVENTS.map(async (e) => {
      try {
        const data = await fetchEvent(e.file);
        const range = getEventRange(data);
        const isTest = data.alwaysLive === true;
        return {
          ...e, ...range, isTest,
          status: getEventStatus(range),
          weight: data.weight || 0,
          hidden: isTest ? !testMode : data.hidden === true,
        };
      } catch (err) {
        console.error("Failed to load event:", e.file, err);
        return null;
      }
    })
  );

  await iconsLoaded;

  const eventMeta = allEventMeta.filter((e) => e && !e.hidden);
  if (eventMeta.length === 0) {
    showLoadError();
    return;
  }

  // Current and upcoming events first, soonest at the top, then past events
  // with the most recent at the top
  const test = eventMeta.filter((e) => e.isTest);
  const past = eventMeta.filter((e) => !e.isTest && e.status === "ended").sort((a, b) => b.end - a.end);
  const currentAndUpcoming = eventMeta.filter((e) => !e.isTest && e.status !== "ended").sort((a, b) => a.start - b.start);
  [["Current and upcoming", currentAndUpcoming], ["Past", past], ["Testing", test]].forEach(([label, events]) => {
    if (events.length === 0) return;
    const group = document.createElement("optgroup");
    group.label = label;
    events.forEach((e) => {
      const opt = document.createElement("option");
      opt.value = e.file;
      opt.textContent = e.label;
      group.appendChild(opt);
    });
    eventSelect.appendChild(group);
  });

  // Open the event in the link, else the current event with the highest weight,
  // else the next one, else the most recent one. Never the test event, unless
  // it's in the link.
  const { autoEvent, autoDay } = history.state || {};
  const linkedId = new URLSearchParams(location.search).get("event");
  const linkedEvent = !autoEvent && eventMeta.find((e) => getEventId(e.file) === linkedId);
  const [topCurrent] = currentAndUpcoming
    .filter((e) => e.status === "current")
    .sort((a, b) => b.weight - a.weight);
  const defaultEvent = linkedEvent || topCurrent || currentAndUpcoming[0] || past[0] || test[0];

  eventSelect.value = defaultEvent.file;

  eventSelect.addEventListener("change", () => {
    loadEvent(eventSelect.value);
  });
  daySelect.addEventListener("change", () => {
    currentDayIndex = parseInt(daySelect.value, 10);
    updateAddress(eventSelect.value, currentDayIndex);
    renderDay(currentDayIndex);
  });

  // The day in a link only applies to the event in that link
  await loadEvent(defaultEvent.file, {
    autoEvent: !linkedEvent,
    useLinkedDay: Boolean(linkedEvent) && !autoDay,
  });
}

async function loadEvent(file, { autoEvent = false, useLinkedDay = false } = {}) {
  try {
    currentEventData = await fetchEvent(file);
    populateDaySelect(currentEventData.days);

    // Default to the current day based on event schedule times (not user's local date).
    // Show the last day whose endTime hasn't passed yet, so viewers in later
    // timezones still see the current day's events until they actually finish.
    const now = Date.now();
    const days = currentEventData.days;
    let dayIdx = 0;
    for (let i = 0; i < days.length; i++) {
      const { start, end } = getDayRange(days[i], currentEventData.timezone);
      if (now >= start) dayIdx = i;
      if (now < end) {
        dayIdx = i;
        break;
      }
    }
    const linkedDay = useLinkedDay ? getLinkedDay(days) : null;
    currentDayIndex = linkedDay !== null ? linkedDay : dayIdx;
    updateAddress(file, currentDayIndex, { autoEvent, autoDay: linkedDay === null });

    const daySelect = document.getElementById("scheduleSelect");
    daySelect.value = currentDayIndex;
    renderDay(currentDayIndex);
  } catch (err) {
    console.error("Failed to load schedule:", err);
    showLoadError();
  }
}

function showLoadError() {
  document.getElementById("gridWrapper").innerHTML =
    '<p style="padding:24px;text-align:center;color:#f66;">Failed to load schedule data.</p>';
}

function populateDaySelect(days) {
  const daySelect = document.getElementById("scheduleSelect");
  daySelect.innerHTML = "";
  days.forEach((day, i) => {
    const opt = document.createElement("option");
    opt.value = i;
    opt.textContent = formatDate(day.date);
    daySelect.appendChild(opt);
  });
}

// ── Rendering ───────────────────────────────────────────────────────

function renderDay(dayIndex) {
  const day = currentEventData.days[dayIndex];
  const tz = currentEventData.timezone;
  const displayTz = getUserTimezone() || tz;

  document.getElementById("eventTitle").textContent =
    currentEventData.eventName || "Tournament Schedule";
  document.title = currentEventData.eventName
    ? `${currentEventData.eventName} Schedule`
    : "Tournament Schedule";

  const logoEl = document.getElementById("eventLogo");
  if (currentEventData.logo) {
    logoEl.innerHTML = `<img src="${currentEventData.logo}" alt="">`;
  } else {
    logoEl.innerHTML = "";
  }

  renderStatus(currentEventData);
  document.getElementById("dayTitle").textContent = formatDate(day.date);
  document.getElementById("siteFooter").textContent =
    currentEventData.footerText || "";

  renderLiveStrip(day, displayTz);
  document.getElementById("scheduleContainer").classList.toggle("no-schedule", !hasSchedule(day));
  if (!hasSchedule(day)) {
    renderNoSchedule(currentEventData);
    return;
  }
  renderGrid(day, displayTz);
  renderTimezones(day, tz, displayTz);
  scrollToNow();
}

const STATUS_LABELS = { upcoming: "Upcoming", current: "In progress", ended: "Ended" };

function renderStatus(data) {
  const status = getEventStatus(getEventRange(data));
  const badge = document.getElementById("eventStatus");
  badge.textContent = STATUS_LABELS[status];
  badge.className = `event-status ${status}`;
  document.getElementById("eventDates").textContent = formatDateRange(data.days);
}

function renderNoSchedule(data) {
  clearInterval(playheadInterval);
  hideTooltip();
  document.getElementById("timezoneSection").innerHTML = "";

  const wrapper = document.getElementById("gridWrapper");
  wrapper.innerHTML = "";
  const message = document.createElement("p");
  message.textContent = getEventStatus(getEventRange(data)) === "ended"
    ? "There is no stream schedule for this day."
    : "The stream schedule for this day isn't out yet.";
  wrapper.appendChild(message);

  if (data.website) {
    const link = document.createElement("a");
    link.href = data.website;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = `Visit the ${data.eventName} website`;
    wrapper.appendChild(link);
  }
}

// On screens too narrow for the full grid, bring the current time into view.
function scrollToNow() {
  const container = document.getElementById("scheduleContainer");
  const playhead = container.querySelector(".playhead");
  if (!playhead) {
    container.scrollLeft = 0;
    return;
  }
  const labelWidth = container.querySelector(".label-cell").offsetWidth;
  const visibleWidth = container.clientWidth - labelWidth;
  container.scrollLeft = playhead.offsetLeft - labelWidth - visibleWidth / 4;
}

function getPlatform(stream) {
  return (stream.platform || "").replace(/\/+$/, "");
}

function getStreamUrl(stream) {
  const platform = getPlatform(stream);
  return platform && stream.name ? `https://${platform}/${stream.name}` : null;
}

function renderGrid(data, displayTz) {
  const wrapper = document.getElementById("gridWrapper");
  wrapper.innerHTML = "";
  hideTooltip();

  const timeSlots = getDayTimeSlots(data);
  const { streams } = data;
  const totalSlots = timeSlots.length;
  const gridCols = `${LABEL_WIDTH} repeat(${totalSlots}, minmax(0, 1fr))`;

  const tzLabel = `${getUserTimezone() ? "Your" : "Event"} Time (${tzDisplayName(displayTz)})`;
  const utcOffset = formatUtcOffset(timeSlots[0], displayTz);

  // Time header row
  const headerRow = document.createElement("div");
  headerRow.className = "time-header-row";
  headerRow.style.gridTemplateColumns = gridCols;

  const labelCell = document.createElement("div");
  labelCell.className = "label-cell";
  labelCell.innerHTML = `
    <div>
      <div class="tz-primary">${tzLabel}</div>
      <div class="tz-secondary">${utcOffset}</div>
    </div>`;
  headerRow.appendChild(labelCell);

  // In the viewer's timezone the grid can cover other dates than the event's day.
  // Name the weekday in every column, as any of them can be scrolled out of view.
  const showWeekdays = timeSlots.some((iso) => getDateInTz(iso, displayTz) !== data.date);

  getTimeColumns(timeSlots, displayTz).forEach(({ iso, span }) => {
    const cell = document.createElement("div");
    cell.className = span === 1 ? "time-cell half-width" : "time-cell";
    cell.style.gridColumn = `span ${span}`;
    cell.textContent = formatTime(iso, displayTz);
    if (showWeekdays) {
      const weekday = document.createElement("span");
      weekday.className = "time-weekday";
      weekday.textContent = formatWeekday(iso, displayTz);
      cell.prepend(weekday);
    }
    headerRow.appendChild(cell);
  });
  wrapper.appendChild(headerRow);

  // Stream rows
  streams.forEach((stream) => {
    const row = document.createElement("div");
    row.className = "stream-row";
    row.style.gridTemplateColumns = `${LABEL_WIDTH} minmax(0, 1fr)`;

    const platform = getPlatform(stream);
    const streamUrl = getStreamUrl(stream);

    const label = document.createElement("div");
    label.className = "stream-label";
    // Determine stream icon: use stream.logo, fall back to platform default
    let streamIconHtml;
    if (stream.logo) {
      streamIconHtml = `<img class="stream-icon" src="${stream.logo}" alt="">`;
    } else if (platform.includes("twitch.tv")) {
      streamIconHtml = `<img class="stream-icon" src="img/twitch.png" alt="">`;
    } else if (platform.includes("youtube.com")) {
      streamIconHtml = `<img class="stream-icon" src="img/youtube.png" alt="">`;
    } else {
      streamIconHtml = `<div class="stream-icon">IMG</div>`;
    }

    if (streamUrl) {
      label.innerHTML = `
        <a class="stream-link" href="${streamUrl}" target="_blank" rel="noopener noreferrer">
          ${streamIconHtml}
          <div class="stream-info">
            <span class="stream-platform external">${platform}/</span>
            <span class="stream-name">${breakableName(stream.name)}</span>
          </div>
        </a>`;
    } else {
      label.innerHTML = `
        ${streamIconHtml}
        <div class="stream-info">
          <span class="stream-platform">${platform || ""}</span>
          <span class="stream-name">${breakableName(stream.name)}</span>
        </div>`;
    }
    row.appendChild(label);

    const track = document.createElement("div");
    track.className = "events-track";
    track.style.position = "relative";

    stream.events.forEach((evt) => {
      const block = createEventBlock(evt, timeSlots, displayTz, data.date);
      if (block) track.appendChild(block);
    });

    row.appendChild(track);
    wrapper.appendChild(row);
  });

  // Playhead — vertical line showing the current time
  updatePlayhead(wrapper, timeSlots);
  if (playheadInterval) clearInterval(playheadInterval);
  playheadInterval = setInterval(() => {
    updatePlayhead(wrapper, timeSlots);
    renderLiveStrip(data, displayTz);
  }, 60000);
}

function updatePlayhead(wrapper, timeSlots) {
  // Remove any existing playhead
  const existing = wrapper.querySelector(".playhead");
  if (existing) existing.remove();

  if (!timeSlots.length) return;

  // Only show if "now" is within the grid's time range
  const now = Date.now();
  const { start, end } = getGridRange(timeSlots);
  if (now < start || now > end) return;

  const playhead = document.createElement("div");
  playhead.className = "playhead";
  // Position within the time-slots area (after the label column)
  const frac = (now - start) / (end - start);
  playhead.style.left = `calc(${LABEL_WIDTH} + (100% - ${LABEL_WIDTH}) * ${frac})`;

  wrapper.appendChild(playhead);
}

// "TampaNeverSleeps" → allow line breaks between the words, for narrow screens
function breakableName(name) {
  return (name || "").replace(/([a-z])(?=[A-Z])|_/g, "$&<wbr>");
}

function createEventBlock(evt, timeSlots, displayTz, eventDate) {
  const grid = getGridRange(timeSlots);
  // Clip events that run past either edge of the grid
  const start = Math.max(new Date(evt.start).getTime(), grid.start);
  const end = Math.min(new Date(evt.end).getTime(), grid.end);

  // Also catches unparseable times, which compare as NaN
  if (!(end > start)) {
    console.warn("Event not shown, check its start and end times:", evt);
    return null;
  }

  const gridLength = grid.end - grid.start;
  const leftPct = ((start - grid.start) / gridLength) * 100;
  const widthPct = ((end - start) / gridLength) * 100;

  const block = document.createElement("div");
  block.className = "event-block";
  block.style.left = `${leftPct}%`;
  block.style.width = `${widthPct}%`;
  block.style.background = evt.color || "#888";

  const isOtherDate = getDateInTz(evt.start, displayTz) !== eventDate;
  const weekday = isOtherDate ? `${formatWeekday(evt.start, displayTz)} ` : "";
  const time = `${weekday}${formatTime(evt.start, displayTz)} - ${formatTime(evt.end, displayTz)}`;

  block.innerHTML = `
    <div class="event-content">
      <img class="event-game-icon" src="${getGameIcon(evt)}" alt="">
      <div class="event-text">
        <div class="event-title-text">${evt.game}</div>
        <div class="event-phase">${evt.phase || ""}</div>
      </div>
    </div>`;

  // Focusable so the details can be reached by keyboard and by tapping
  block.tabIndex = 0;
  block.setAttribute("role", "group");
  block.setAttribute("aria-label", [evt.game, evt.phase, time].filter(Boolean).join(", "));

  const show = () => showTooltip(block, evt, time);
  block.addEventListener("mouseenter", show);
  block.addEventListener("mouseleave", hideTooltip);
  block.addEventListener("focus", show);
  block.addEventListener("blur", hideTooltip);
  block.addEventListener("click", show);

  return block;
}

// ── Live strip ──────────────────────────────────────────────────────

// What each stream is showing now and next, while the day is running. "Live"
// comes from the schedule, not from the streaming platform.
function getLiveStreams(day) {
  const now = Date.now();
  if (!hasSchedule(day) || now < new Date(day.startTime) || now >= new Date(day.endTime)) return [];

  const streams = day.streams.map((stream) => {
    const events = [...stream.events].sort((a, b) => new Date(a.start) - new Date(b.start));
    return {
      stream,
      live: events.find((e) => now >= new Date(e.start) && now < new Date(e.end)),
      next: events.find((e) => now < new Date(e.start)),
    };
  });
  // Live streams first, and leave out streams that are done for the day
  return [...streams.filter((s) => s.live), ...streams.filter((s) => !s.live && s.next)];
}

function renderLiveStrip(day, displayTz) {
  const strip = document.getElementById("liveStrip");
  const streams = getLiveStreams(day);

  // This runs every minute. Only rebuild the cards when something changed, so
  // viewers don't lose their place while swiping or using the keyboard.
  const key = JSON.stringify([displayTz, streams]);
  if (strip.dataset.key !== key) {
    strip.dataset.key = key;
    strip.replaceChildren(...streams.map((s) => createLiveCard(s, displayTz)));
    strip.scrollLeft = 0;
    strip.hidden = streams.length === 0;
  }

  strip.querySelectorAll(".live-progress").forEach((bar, i) => {
    const { live } = streams[i]; // live streams come first
    const start = new Date(live.start);
    const percent = ((Date.now() - start) / (new Date(live.end) - start)) * 100;
    bar.firstElementChild.style.width = `${percent}%`;
  });
}

function createLiveCard({ stream, live, next }, displayTz) {
  const evt = live || next;
  const url = getStreamUrl(stream);
  const card = document.createElement(url ? "a" : "div");
  card.className = live ? "live-card is-live" : "live-card";
  if (url) {
    card.href = url;
    card.target = "_blank";
    card.rel = "noopener noreferrer";
  }

  const add = (parent, className, text = "") => {
    const child = document.createElement("div");
    child.className = className;
    child.textContent = text;
    parent.appendChild(child);
    return child;
  };

  const head = add(card, "live-head");
  add(head, "live-badge", live ? "Live" : "Up next");
  add(head, "live-stream", stream.name);
  if (url) add(head, "live-watch external", live ? "Watch" : "Channel");

  const game = add(card, "live-game");
  const img = document.createElement("img");
  img.src = getGameIcon(evt);
  img.alt = "";
  game.appendChild(img);
  const text = add(game, "live-text");
  add(text, "live-title", evt.game);
  add(text, "live-phase", evt.phase);

  if (!live) {
    add(card, "live-next", `Starts ${formatTime(next.start, displayTz)}`);
    return card;
  }
  add(add(card, "live-progress"), "live-progress-fill");
  add(card, "live-next", next
    ? `Next ${formatTime(next.start, displayTz)}: ${[next.game, next.phase].filter(Boolean).join(", ")}`
    : `Last event, ends ${formatTime(live.end, displayTz)}`);
  return card;
}

// ── Tooltip ─────────────────────────────────────────────────────────

// One tooltip lives outside the grid so that neither the event blocks nor the
// scrolling container can clip it.
function showTooltip(block, evt, time) {
  const tooltip = document.getElementById("tooltip");
  tooltip.querySelector(".tooltip-game").textContent = evt.game;
  tooltip.querySelector(".tooltip-phase").textContent = evt.phase || "";
  tooltip.querySelector(".tooltip-time").textContent = time;
  tooltip.hidden = false;

  const margin = 8;
  const gap = 6;
  const rect = block.getBoundingClientRect();
  const labelRight = block.parentElement.previousElementSibling.getBoundingClientRect().right;

  // Center on the part of the block that is on screen
  const visibleLeft = Math.max(rect.left, labelRight);
  const visibleRight = Math.min(rect.right, document.documentElement.clientWidth);
  const maxLeft = document.documentElement.clientWidth - tooltip.offsetWidth - margin;
  const left = (visibleLeft + visibleRight - tooltip.offsetWidth) / 2;
  tooltip.style.left = `${Math.max(margin, Math.min(left, maxLeft))}px`;

  // Above the block, or below it when there is no room
  const above = rect.top - tooltip.offsetHeight - gap;
  tooltip.style.top = `${above >= margin ? above : rect.bottom + gap}px`;
}

function hideTooltip() {
  document.getElementById("tooltip").hidden = true;
}

// Capture catches scrolling of the grid container as well as the page
document.addEventListener("scroll", hideTooltip, { capture: true, passive: true });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") hideTooltip();
});

// ── Timezone section (computed from ISO data) ───────────────────────

function getUserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch (_) {
    return null;
  }
}

function buildTzRow(tz, timeSlots, displayTz, eventDayName, gridCols, isEventRow) {
  const row = document.createElement("div");
  row.className = "tz-row" + (isEventRow ? " event-tz-row" : "");
  row.style.gridTemplateColumns = gridCols;

  const utcOffset = formatUtcOffset(timeSlots[0], tz.iana);

  const label = document.createElement("div");
  label.className = "tz-label";
  label.innerHTML = `
    <span class="tz-label-name">${tz.name}</span>
    <span class="tz-label-offset">${utcOffset}</span>`;
  row.appendChild(label);

  // Find the first slot index that falls on the NEXT day (after the event day)
  let firstNextDayIdx = -1;
  timeSlots.forEach((iso, i) => {
    const cellDay = getDateInTz(iso, tz.iana);
    if (cellDay > eventDayName && firstNextDayIdx === -1) {
      firstNextDayIdx = i;
    }
  });

  // Apply a background gradient on the row if there's a next-day transition
  // Use background-image instead of background to avoid overriding event-tz-row background-color
  if (firstNextDayIdx > 0) {
    const totalSlots = timeSlots.length;
    const transitionSlot = firstNextDayIdx;
    const pctStart = ((transitionSlot - 0.5) / totalSlots) * 100;
    const pctEnd = ((transitionSlot + 0.5) / totalSlots) * 100;
    row.style.backgroundImage = `linear-gradient(to right, transparent ${pctStart}%, rgba(91, 192, 235, 0.08) ${pctEnd}%)`;
    row.style.backgroundPosition = `${LABEL_WIDTH} 0`;
    row.style.backgroundSize = `calc(100% - ${LABEL_WIDTH}) 100%`;
    row.style.backgroundRepeat = "no-repeat";
  } else if (firstNextDayIdx === 0) {
    // All slots are next day
    row.style.backgroundImage = `linear-gradient(to right, rgba(91, 192, 235, 0.08), rgba(91, 192, 235, 0.08))`;
    row.style.backgroundPosition = `${LABEL_WIDTH} 0`;
    row.style.backgroundSize = `calc(100% - ${LABEL_WIDTH}) 100%`;
    row.style.backgroundRepeat = "no-repeat";
  }

  // Same columns as the main grid, so the times line up
  getTimeColumns(timeSlots, displayTz).forEach(({ iso, span }) => {
    const cell = document.createElement("div");
    cell.className = span === 1 ? "tz-time-cell half-width" : "tz-time-cell";
    cell.style.gridColumn = `span ${span}`;
    const date = getDateInTz(iso, tz.iana);
    if (date > eventDayName) cell.classList.add("next-day-cell");
    if (date < eventDayName) cell.classList.add("previous-day-cell");
    cell.textContent = formatTime(iso, tz.iana);
    row.appendChild(cell);
  });

  return row;
}

function renderTimezones(data, eventTz, displayTz) {
  const section = document.getElementById("timezoneSection");
  section.innerHTML = "";

  const timeSlots = getDayTimeSlots(data);
  if (!timeSlots || timeSlots.length === 0) return;

  const totalSlots = timeSlots.length;
  const gridCols = `${LABEL_WIDTH} repeat(${totalSlots}, minmax(0, 1fr))`;

  const eventDayName = getDateInTz(timeSlots[0], eventTz);

  // The main grid already shows the viewer's timezone, and the event's comes first
  const otherZones = ADDITIONAL_TIMEZONES.filter(
    (tz) => tz.iana !== eventTz && tz.iana !== displayTz
  );

  const title = document.createElement("div");
  title.className = "tz-divider-title";
  section.appendChild(title);

  const grid = document.createElement("div");
  grid.className = "tz-grid";

  const eventZone = { name: `Event Time (${tzDisplayName(eventTz)})`, iana: eventTz };
  grid.appendChild(buildTzRow(eventZone, timeSlots, displayTz, eventDayName, gridCols, true));

  // Remaining timezones
  otherZones.forEach((tz) => {
    grid.appendChild(buildTzRow(tz, timeSlots, displayTz, eventDayName, gridCols, false));
  });

  section.appendChild(grid);

  const key = [["previous-day-cell", "Yellow means previous day"], ["next-day-cell", "Blue means next day"]]
    .filter(([name]) => grid.querySelector(`.${name}`))
    .map(([, text]) => text)
    .join(", ");
  const heading = document.createElement("span");
  heading.textContent = `Additional Time Zones${key ? ` (${key})` : ""}`;
  title.appendChild(heading);
}

document.addEventListener("DOMContentLoaded", init);
