// Cloudflare Pages Function for the home page. Apps that show link previews
// don't run app.js, so for links like /?event=genesis-x3&day=2 this puts the
// event's name, dates and logo into the page's meta tags.

const DATE_FORMAT = { month: "long", day: "numeric", timeZone: "UTC" };

export async function onRequestGet({ request, env, next }) {
  const url = new URL(request.url);
  const eventId = url.searchParams.get("event");
  if (!eventId || !/^[a-z0-9-]+$/i.test(eventId)) return next();

  const [response, preview] = await Promise.all([next(), getPreview(env, url, eventId)]);
  if (!preview) return response;

  const { title, description, logo } = preview;
  const setContent = (value) => ({
    element(el) { el.setAttribute("content", value); },
  });

  return new HTMLRewriter()
    .on("title", { element(el) { el.setInnerContent(title); } })
    .on('meta[name="description"]', setContent(description))
    .on('meta[property="og:description"]', setContent(description))
    .on('meta[property="og:title"]', {
      element(el) {
        el.setAttribute("content", title);
        if (logo) {
          el.after(`<meta property="og:image" content="${escapeAttribute(logo)}">`, { html: true });
        }
      },
    })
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
      description: hasSchedule
        ? `Stream schedule for ${dates}, shown in your time zone.`
        : `${dates}. The stream schedule isn't out yet.`,
      logo: logo && new URL(logo, url.origin).href,
    };
  } catch {
    return null;
  }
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
