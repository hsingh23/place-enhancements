import { mkdir, readFile, writeFile } from "node:fs/promises";

const SOURCE_URL = "https://freechicagolandconcerts.com/";
const ORIGIN = process.env.ORIGIN_ADDRESS || "420 South Clinton Street, Chicago, IL 60607";
const API_KEY = process.env.GOOGLE_PLACES_API_KEY;
const CACHE_FILE = new URL("../data/venue-cache.json", import.meta.url);
const FORCE = process.env.FORCE_REFRESH === "1";
const CONCURRENCY = Number(process.env.CONCURRENCY || 4);

if (!API_KEY) throw new Error("GOOGLE_PLACES_API_KEY is required and is intentionally never committed.");

function clean(value) {
  return value.replace(/&nbsp;/gi, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

function venueKey({ name, address, city, state }) {
  return [name, address, city, state]
    .join(" ")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function parseConcerts(html) {
  const rows = [...html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const venues = new Map();
  for (const [, row] of rows) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((match) => clean(match[1]));
    if (cells.length < 6) continue;
    const [band, dateTime, name, address, city, state, cover = ""] = cells;
    if (!name || !city || !state) continue;
    const source = { name, address, city, state, query: [name, address, city, state].filter(Boolean).join(", ") };
    const key = venueKey(source);
    const entry = venues.get(key) || { key, source, concerts: [] };
    entry.concerts.push({ band, dateTime, cover, timing: concertTiming(dateTime) });
    venues.set(key, entry);
  }
  return [...venues.values()];
}

function concertTiming(dateTime) {
  const match = dateTime.match(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat)\s+(\d{1,2})\/(\d{1,2})\/(\d{2})\s+(\d{1,2}):(\d{2})\s+(AM|PM)$/);
  if (!match) return null;
  const [, weekday, month, day, year, hour, minute, meridiem] = match;
  const hour24 = (Number(hour) % 12) + (meridiem === "PM" ? 12 : 0);
  const local = `20${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}T${String(hour24).padStart(2, "0")}:${minute}:00`;
  return {
    arriveByLocal: `${local}${chicagoOffset(new Date(`${local}-06:00`))}`,
    dayType: ["Sat", "Sun"].includes(weekday) ? "weekend" : "weekday",
    timeOfDay: hour24 >= 15 ? "evening" : "midday"
  };
}

function chicagoOffset(date) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", timeZoneName: "longOffset" }).formatToParts(date);
  return parts.find((part) => part.type === "timeZoneName").value.replace("GMT", "");
}

async function request(url, options) {
  const response = await fetch(url, options);
  const payload = await response.json();
  if (!response.ok) throw new Error(`${response.status} ${payload.error?.message || "Google request failed"}`);
  return payload;
}

async function findPlace(query) {
  const payload = await request("https://places.googleapis.com/v1/places:searchText", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": API_KEY,
      "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location"
    },
    body: JSON.stringify({ textQuery: query })
  });
  const place = payload.places?.[0];
  if (!place) return null;
  return {
    id: place.id,
    publicName: place.displayName?.text || "",
    formattedAddress: place.formattedAddress || "",
    location: place.location ? { lat: place.location.latitude, lng: place.location.longitude } : null
  };
}

function placeUrl({ id, publicName, formattedAddress }) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${publicName}, ${formattedAddress}`)}&query_place_id=${encodeURIComponent(id)}`;
}

async function drivingRoute(destination) {
  const payload = await request("https://routes.googleapis.com/directions/v2:computeRoutes", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": API_KEY,
      "X-Goog-FieldMask": "routes.duration,routes.staticDuration,routes.distanceMeters"
    },
    body: JSON.stringify({
      origin: { address: ORIGIN },
      destination: { address: destination },
      travelMode: "DRIVE",
      routingPreference: "TRAFFIC_AWARE"
    })
  });
  const route = payload.routes?.[0];
  if (!route) return null;
  const seconds = Number.parseInt(route.duration, 10);
  return {
    distanceMeters: route.distanceMeters,
    distanceMiles: Number((route.distanceMeters / 1609.344).toFixed(1)),
    durationSeconds: seconds,
    durationText: formatDuration(seconds),
    staticDurationSeconds: Number.parseInt(route.staticDuration || route.duration, 10),
    mapsUrl: `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(ORIGIN)}&destination=${encodeURIComponent(destination)}&travelmode=driving`
  };
}

function formatDuration(seconds) {
  const minutes = Math.round(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} hr ${minutes % 60} min` : `${minutes} min`;
}

function chicagoNow() {
  const values = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Chicago", weekday: "short", hour: "numeric", hour12: false,
    year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date()).reduce((result, part) => ({ ...result, [part.type]: part.value }), {});
  return {
    id: `${values.year}-${values.month}-${values.day}`,
    dayType: ["Sat", "Sun"].includes(values.weekday) ? "weekend" : "weekday",
    timeOfDay: Number(values.hour) >= 15 ? "evening" : "midday"
  };
}

function addTrafficSample(previousDriving, currentRoute, sample) {
  const samples = (previousDriving?.samples || []).filter((item) => item.id !== `${sample.id}-${sample.dayType}-${sample.timeOfDay}`);
  samples.push({
    id: `${sample.id}-${sample.dayType}-${sample.timeOfDay}`,
    dayType: sample.dayType,
    timeOfDay: sample.timeOfDay,
    durationSeconds: currentRoute.durationSeconds,
    observedAt: new Date().toISOString()
  });
  const retained = samples.slice(-24);
  const estimates = {};
  for (const dayType of ["weekday", "weekend"]) {
    estimates[dayType] = {};
    for (const timeOfDay of ["midday", "evening"]) {
      const matching = retained.filter((item) => item.dayType === dayType && item.timeOfDay === timeOfDay).map((item) => item.durationSeconds);
      if (!matching.length) continue;
      const min = Math.min(...matching);
      const max = Math.max(...matching);
      const [shortest, longest] = [formatDuration(min), formatDuration(max)];
      estimates[dayType][timeOfDay] = {
        sampleCount: matching.length,
        durationSecondsMin: min,
        durationSecondsMax: max,
        durationRangeText: shortest === longest ? shortest : `${shortest}-${longest}`
      };
    }
  }
  return { ...currentRoute, samples: retained, estimates };
}

function cityItems(concerts) {
  return [...new Map(concerts.map(({ source }) => {
    const city = { name: source.city, state: source.state, query: `${source.city}, ${source.state}` };
    return [venueKey(city), city];
  })).entries()].map(([key, source]) => ({ key, source }));
}

async function readCache() {
  try {
    return JSON.parse(await readFile(CACHE_FILE, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return { venues: {} };
    throw error;
  }
}

async function measure(source, cached, sample) {
  const place = cached?.place && !FORCE ? cached.place : await findPlace(source.query);
  const route = place && await drivingRoute(place.formattedAddress || source.query);
  const driving = route ? addTrafficSample(cached?.driving, route, sample) : cached?.driving;
  if (!place || !driving) {
    console.warn(`Left out, Google has no ${place ? "driving route" : "place"} for: ${source.query}`);
    return null;
  }
  return { source, place: { ...place, mapsUrl: placeUrl(place) }, driving, updatedAt: new Date().toISOString() };
}

async function main() {
  const sourceResponse = await fetch(SOURCE_URL, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; FreeChicagolandConcertsCache/1.0)" }
  });
  const html = await sourceResponse.text();
  if (!sourceResponse.ok) throw new Error(`Source request failed: ${sourceResponse.status}`);
  const concerts = parseConcerts(html);
  if (!concerts.length) throw new Error("No concert rows were found on the source page.");
  const previous = await readCache();
  const venues = {};
  const cities = {};
  const sample = chicagoNow();
  let cursor = 0;

  async function worker() {
    while (cursor < concerts.length) {
      const item = concerts[cursor++];
      const cached = previous.venues?.[item.key];
      console.log(`${cached?.place && !FORCE ? "Routing" : "Looking up"}: ${item.source.name}`);
      const venue = await measure(item.source, cached, sample);
      if (venue) venues[item.key] = { ...venue, concerts: item.concerts };
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  for (const item of cityItems(concerts)) {
    const city = await measure(item.source, previous.cities?.[item.key], sample);
    if (city) cities[item.key] = city;
  }
  const output = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    source: { url: SOURCE_URL, fetchedAt: new Date().toISOString() },
    origin: { input: ORIGIN },
    trafficProfiles: { timezone: "America/Chicago", observation: sample, notes: "Ranges are based on recent live Google traffic observations for the matching weekday/weekend and midday/evening category." },
    venues,
    cities
  };
  await mkdir(new URL("../data/", import.meta.url), { recursive: true });
  await writeFile(CACHE_FILE, `${JSON.stringify(output, null, 2)}\n`);
  console.log(`Wrote ${Object.keys(venues).length} venues and ${Object.keys(cities).length} cities to ${CACHE_FILE.pathname}`);
}

main().catch((error) => { console.error(error.stack || error.message); process.exit(1); });
