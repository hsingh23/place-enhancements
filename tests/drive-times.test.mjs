import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import vm from "node:vm";

const root = fileURLToPath(new URL("..", import.meta.url));
const run = promisify(execFile);
const PARK = ["The Band", "Fri 7/10/26 7:00 PM", "Park", "1 Main St", "Lemont", "IL", ""];
let dir;

// The scripts read and write data/ next to themselves, so each test runs its own copy.
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "venue-cache-"));
  await cp(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
});
afterEach(() => rm(dir, { recursive: true }));

const cacheFile = () => join(dir, "data", "venue-cache.json");
async function refresh(concerts, env = {}) {
  await run(process.execPath, ["--import", new URL("fake-google.mjs", import.meta.url).href, join(dir, "scripts", "refresh-venue-cache.mjs")], {
    env: { PATH: process.env.PATH, GOOGLE_PLACES_API_KEY: "test", TEST_CONCERTS: JSON.stringify(concerts), ...env }
  });
  return JSON.parse(await readFile(cacheFile(), "utf8"));
}
const check = () => run(process.execPath, [join(dir, "scripts", "check-cache.mjs")]);

test("start times carry the Chicago offset for their own date", async () => {
  const winter = [...PARK.slice(0, 1), "Wed 12/30/26 7:00 PM", ...PARK.slice(2)];
  const { venues } = await refresh([PARK, winter]);
  assert.deepEqual(venues["park-1-main-st-lemont-il"].concerts.map(({ timing }) => timing), [
    { arriveByLocal: "2026-07-10T19:00:00-05:00", dayType: "weekday", timeOfDay: "evening" },
    { arriveByLocal: "2026-12-30T19:00:00-06:00", dayType: "weekday", timeOfDay: "evening" }
  ]);
});

test("a venue without a place or a route is left out, and the rest can be published", async () => {
  const { venues } = await refresh([PARK, ["B", PARK[1], "Nowhere Hall", "", "Lemont", "IL", ""], ["C", PARK[1], "Island Stage", "", "Lemont", "IL", ""]]);
  assert.deepEqual(Object.keys(venues), ["park-1-main-st-lemont-il"]);
  await check();
});

test("a venue that loses its route keeps the drive it had", async () => {
  await refresh([PARK]);
  const cache = JSON.parse(await readFile(cacheFile(), "utf8"));
  cache.venues["park-1-main-st-lemont-il"].place.formattedAddress = "Island";
  await writeFile(cacheFile(), JSON.stringify(cache));
  const { venues } = await refresh([PARK]);
  assert.deepEqual(venues["park-1-main-st-lemont-il"].driving, cache.venues["park-1-main-st-lemont-il"].driving);
});

test("ranges are shown once when both ends round to the same minute", async () => {
  await refresh([PARK]);
  const cache = JSON.parse(await readFile(cacheFile(), "utf8"));
  const { driving } = cache.venues["park-1-main-st-lemont-il"];
  const [now] = driving.samples;
  driving.samples = [{ ...now, id: "earlier", durationSeconds: 1810 }];
  await writeFile(cacheFile(), JSON.stringify(cache));
  const range = async (seconds) => (await refresh([PARK], { TEST_SECONDS: seconds })).venues["park-1-main-st-lemont-il"].driving.estimates[now.dayType][now.timeOfDay].durationRangeText;
  assert.equal(await range("1800"), "30 min");
  assert.equal(await range("3900"), "30 min-1 hr 5 min");
});

test("place links have the search text Google requires", async () => {
  const url = new URL((await refresh([PARK])).venues["park-1-main-st-lemont-il"].place.mapsUrl);
  assert.equal(url.searchParams.get("query"), "Bill & Bob's, Park, 1 Main St, Lemont, IL");
  assert.equal(url.searchParams.get("query_place_id"), "id 1");
});

test("a damaged cache stops the refresh and is not overwritten", async () => {
  await refresh([PARK]);
  await writeFile(cacheFile(), "<<<<<<< HEAD");
  await assert.rejects(refresh([PARK]), /JSON/);
  assert.equal(await readFile(cacheFile(), "utf8"), "<<<<<<< HEAD");
});

test("the userscript finds the venue and shows Chicago times wherever the browser is", async () => {
  const cache = await refresh([PARK.with(1, "Wed 12/30/26 7:00 PM")]);
  const added = [];
  const element = () => ({ children: [], append(child) { this.children.push(child); } });
  const row = { querySelectorAll: () => PARK.with(1, "Wed 12/30/26 7:00 PM").map((textContent) => ({ textContent })), append: (cell) => added.push(cell.children[0]) };
  const script = await readFile(join(root, "tampermonkey", "free-chicagoland-concerts-drive-times.user.js"), "utf8");
  vm.runInNewContext(script, {
    document: { querySelectorAll: () => [row], querySelector: () => null, createElement: element },
    GM_xmlhttpRequest: ({ onload }) => onload({ responseText: JSON.stringify(cache) })
  });
  assert.equal(added[0].textContent, "12.4 mi, 30 min");
  assert.match(added[0].title.replace(/\s/g, " "), /^Arrive by 7:00 PM; leave by about 6:30 PM\.$/);
});
