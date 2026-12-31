// Cloudflare Pages Function for the home page. Apps that show link previews
// don't run app.js, so for links like /?event=genesis-x3&day=2 this puts the
// event's name, dates and a picture of its schedule into the page's meta tags.
// The pictures are made by previews/build.mjs. Without them, the logo is used.

const DATE_FORMAT = { month: "long", day: "numeric", timeZone: "UTC" };

export async function onRequestGet({ request, env, next }) {
  const url = new URL(request.url);
  const eventId = url.searchParams.get("event");
  const hasEvent = /^[a-z0-9-]+$/i.test(eventId || "");

  const [response, preview, images] = await Promise.all([
    next(),
    hasEvent ? getPreview(env, url, eventId) : null,
    getImages(env, url),
  ]);
  // Links without an event show the picture of the event the site opens on
  const image = preview || !hasEvent ? findImage(images, preview && eventId, url.searchParams.get("day")) : null;
  if (!preview && !image) return response;

  const setContent = (value) => ({
    element(el) { el.setAttribute("content", value); },
  });

  const rewriter = new HTMLRewriter();
  const imageTags = image
    ? metaTag("og:image", new URL(image.image, url.origin).href)
      + metaTag("og:image:width", image.width)
      + metaTag("og:image:height", image.height)
      + metaTag("og:image:alt", image.alt)
    : preview.logo ? metaTag("og:image", preview.logo) : "";
  rewriter.on('meta[property="og:title"]', {
    element(el) { el.after(imageTags, { html: true }); },
  });
  if (image) rewriter.on('meta[name="twitter:card"]', setContent("summary_large_image"));
  // The picture is in the event's time zone, but the site shows the viewer's own
  const zoneNote = image && image.zone && `Image is in ${image.zone}. Open the link for your time zone.`;
  if (!preview) {
    if (zoneNote) {
      rewriter.on('meta[property="og:description"]', setContent(`Stream schedules for fighting game tournaments. ${zoneNote}`));
    }
    return rewriter.transform(response);
  }

  const { title } = preview;
  const description = zoneNote ? `Stream schedule for ${preview.dates}. ${zoneNote}` : preview.description;
  return rewriter
    .on("title", { element(el) { el.setInnerContent(title); } })
    .on('meta[name="description"]', setContent(description))
    .on('meta[property="og:description"]', setContent(description))
    .on('meta[property="og:title"]', setContent(title))
    .transform(response);
}

// Returns null if the event is missing, hidden or has bad data. The page then
// loads as normal with the general preview.
async function getPreview(env, url, eventId) {
  try {
    const res = await env.ASSETS.fetch(new URL(`/data/${eventId}/${eventId}.json`, url));
    const { eventName, days, logo, hidden } = await res.json();
    if (hidden || !eventName) return null;

    const day = days[Number(url.searchParams.get("day")) - 1];
    const dates = day ? formatDay(day.date) : formatRange(days);
    const hasSchedule = (day ? [day] : days).some((d) => d.streams && d.streams.length);
    return {
      title: `${eventName} Schedule`,
      dates,
      description: hasSchedule
        ? `Stream schedule for ${dates}, shown in your time zone.`
        : `${dates}. The stream schedule isn't out yet.`,
      logo: logo && new URL(logo, url.origin).href,
    };
  } catch {
    return null;
  }
}

// Returns null if the pictures weren't made
async function getImages(env, url) {
  try {
    return await (await env.ASSETS.fetch(new URL("/previews/images/index.json", url))).json();
  } catch {
    return null;
  }
}

// The picture for the day in the link, else for the day the site opens on.
// This picks the event and day the same way as init and loadEvent in app.js.
function findImage(images, eventId, linkedDay) {
  try {
    const now = Date.now();
    const event = eventId ? images[eventId] : getDefaultEvent(Object.values(images), now);
    const { days } = event;
    return (eventId && days[Number(linkedDay) - 1])
      || days.find((day) => now < day.end)
      || days[days.length - 1];
  } catch {
    return null;
  }
}

function getDefaultEvent(images, now) {
  const events = images
    .filter((e) => e.listed)
    .map((e) => ({ ...e, start: e.days[0].start, end: e.days[e.days.length - 1].end }));
  const notEnded = events.filter((e) => now <= e.end).sort((a, b) => a.start - b.start);
  const [current] = notEnded.filter((e) => now >= e.start).sort((a, b) => b.weight - a.weight);
  return current || notEnded[0] || events.sort((a, b) => b.end - a.end)[0];
}

function metaTag(property, value) {
  return `<meta property="${property}" content="${escapeAttribute(String(value))}">`;
}

function formatDay(date) {
  return new Date(date).toLocaleDateString("en-US", { weekday: "long", year: "numeric", ...DATE_FORMAT });
}

function formatRange(days) {
  return new Intl.DateTimeFormat("en-US", { year: "numeric", ...DATE_FORMAT })
    .formatRange(new Date(days[0].date), new Date(days[days.length - 1].date));
}

function escapeAttribute(value) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
}
