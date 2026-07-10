// ==UserScript==
// @name         Free Chicagoland Concerts: drive times
// @namespace    https://github.com/hsingh23/place-enhancements
// @version      1.0.0
// @description  Adds cached driving distance and time from 420 S Clinton St to concert listings.
// @match        https://freechicagolandconcerts.com/
// @grant        GM_xmlhttpRequest
// @connect      raw.githubusercontent.com
// ==/UserScript==

(() => {
  "use strict";
  const CACHE_URL = "https://raw.githubusercontent.com/hsingh23/place-enhancements/main/data/venue-cache.json";

  const clean = (value) => value.replace(/\s+/g, " ").trim();
  const keyFor = (name, address, city, state) => [name, address, city, state].join(" ").toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  GM_xmlhttpRequest({
    method: "GET",
    url: `${CACHE_URL}?v=${Date.now()}`,
    onload: ({ responseText }) => {
      const cache = JSON.parse(responseText);
      for (const row of document.querySelectorAll("#performancelist tbody tr")) {
        const cells = [...row.querySelectorAll("td")].map((cell) => clean(cell.textContent));
        if (cells.length < 6) continue;
        const venue = cache.venues?.[keyFor(cells[2], cells[3], cells[4], cells[5])];
        if (!venue?.driving) continue;
        const cell = document.createElement("td");
        const link = document.createElement("a");
        link.href = venue.driving.mapsUrl;
        link.target = "_blank";
        link.rel = "noreferrer";
        const timing = venue.concerts.find((concert) => concert.band === cells[0] && concert.dateTime === cells[1])?.timing;
        const estimate = timing && venue.driving.estimates?.[timing.dayType]?.[timing.timeOfDay];
        const range = estimate?.durationRangeText || venue.driving.durationText;
        link.textContent = `${venue.driving.distanceMiles} mi, ${range}`;
        if (timing?.arriveByLocal) {
          const latest = estimate?.durationSecondsMax || venue.driving.durationSeconds;
          const leaveBy = new Date(new Date(timing.arriveByLocal).getTime() - latest * 1000)
            .toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
          link.title = `Arrive by ${new Date(timing.arriveByLocal).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}; leave by about ${leaveBy}.`;
        }
        cell.append(link);
        row.append(cell);
      }
      const header = document.querySelector("#performancelist thead tr");
      if (header) { const cell = document.createElement("th"); cell.textContent = "Drive from Clinton"; header.append(cell); }
    }
  });
})();
