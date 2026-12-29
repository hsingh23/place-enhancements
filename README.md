# Free Chicagoland Concerts place cache

This repository turns the current listings at [Free Chicagoland Concerts](https://freechicagolandconcerts.com/) into a public JSON cache of Google-place metadata and driving estimates from `420 South Clinton Street, Chicago, IL 60607`.

Each `venues` entry in `data/venue-cache.json` contains the source venue name/address, Google public name, formatted address, latitude/longitude, Google Place ID, driving distance, driving duration, Google Maps link, and the concert rows currently using that venue. `cities` provides the same estimate for a city-level destination. The cache keeps recent live Google traffic samples in weekday/weekend and midday/evening groups, producing a duration range and a leave-by estimate for each concert start time.

## Refresh locally

```sh
npm run refresh
npm run check
```

The refresh reads `GOOGLE_PLACES_API_KEY` only from the environment. The key is never written to the JSON, userscript, or repository. It uses Places API (New) for canonical venue details and Routes API for driving distance and time.

A venue that Google has no place or driving route for is left out of the cache, and the refresh names it. `npm test` needs no key and sends nothing.

## Publish updates

The source site blocks requests from GitHub-hosted runners, so refresh from a local machine that has `GOOGLE_PLACES_API_KEY` available:

```sh
npm run refresh && npm run check
git add data/venue-cache.json && git commit -m "chore: refresh venue cache" && git push
```

Run this near Chicago midday and evening on both weekdays and weekends to build the corresponding live-traffic samples. Install `tampermonkey/free-chicagoland-concerts-drive-times.user.js` in Tampermonkey after the repository is pushed.

The userscript downloads the raw GitHub JSON each time the source site loads, so a newly committed JSON cache appears on reload without reinstalling the userscript.
