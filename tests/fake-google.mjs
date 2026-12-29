// Loaded before the refresh script in the tests: answers for the concert site and for Google, so nothing leaves this computer.
const json = (value) => new Response(JSON.stringify(value), { headers: { "Content-Type": "application/json" } });
const concerts = JSON.parse(process.env.TEST_CONCERTS);

globalThis.fetch = async (url, options) => {
  const body = options?.body ? JSON.parse(options.body) : null;
  if (url === "https://freechicagolandconcerts.com/") {
    return new Response(`<table>${concerts.map((cells) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`).join("")}</table>`);
  }
  if (url.startsWith("https://places.googleapis.com/")) {
    if (body.textQuery.includes("Nowhere")) return json({});
    return json({ places: [{ id: "id 1", displayName: { text: "Bill & Bob's" }, formattedAddress: body.textQuery, location: { latitude: 41.6, longitude: -87.9 } }] });
  }
  if (url.startsWith("https://routes.googleapis.com/")) {
    if (body.destination.address.includes("Island")) return json({});
    return json({ routes: [{ duration: `${process.env.TEST_SECONDS || 1800}s`, staticDuration: "1500s", distanceMeters: 20000 }] });
  }
  throw new Error(`Unexpected request: ${url}`);
};
