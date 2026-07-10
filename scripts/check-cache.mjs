import { readFile } from "node:fs/promises";

const cache = JSON.parse(await readFile(new URL("../data/venue-cache.json", import.meta.url), "utf8"));
if (cache.schemaVersion !== 1 || !cache.origin?.input || !Object.keys(cache.venues || {}).length || !Object.keys(cache.cities || {}).length) throw new Error("Invalid venue cache structure.");
for (const [key, venue] of Object.entries(cache.venues)) {
  if (!key || !venue.source?.name || !venue.place?.location || !venue.driving?.durationSeconds || !venue.driving?.distanceMeters) {
    throw new Error(`Incomplete cache entry: ${key}`);
  }
}
console.log(`Validated ${Object.keys(cache.venues).length} venue cache entries.`);
