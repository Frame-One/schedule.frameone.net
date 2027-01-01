// Lists the event files in data/ for app.js, which can't see folders itself:
//
//   node previews/make-index.mjs
//
// Cloudflare runs this on each deploy, through build.sh.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const files = readdirSync(`${root}data`)
  .map((id) => `data/${id}/${id}.json`)
  .filter((file) => existsSync(root + file));

// At least one has to work, or the site would have nothing to show
const usable = files.filter((file) => {
  try {
    return JSON.parse(readFileSync(root + file)).days.length > 0;
  } catch (err) {
    console.error(`${file} can't be read:`, err.message);
    return false;
  }
});
if (usable.length === 0) throw new Error("No usable event files in data/");

writeFileSync(`${root}event-list.json`, JSON.stringify(usable, null, 2) + "\n");
console.log(`Listed ${usable.length} events`);
