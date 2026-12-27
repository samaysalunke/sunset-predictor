# Sunset Predictor

Predict *how* tonight’s sunset or tomorrow’s sunrise will visually unfold—whether the sun reaches the horizon, whether clouds ignite with afterglow, and the exact minutes worth being outside.

**Live demo:** https://samaysalunke.github.io/sunset-predictor/

## How it works

Instead of relying on local total cloud cover alone, Sunset Predictor models real atmospheric ray geometry in your browser with zero backend or API keys:

1. **Exact solar geometry (`src/solar.ts`)** — Computes solar elevation, azimuth, golden hour, horizon touch, twilight, and civil dusk/dawn locally using NOAA solar equations.
2. **240 km light-corridor sampling (`src/weather.ts`)** — Batches both the westward sunset corridor and eastward sunrise corridor (`0, 25, 60, 110, 170, 240 km`) in a single Open-Meteo Forecast + CAMS Air Quality round-trip, using Photon / OpenStreetMap (with Open-Meteo fallback) for place search.
3. **Curved-earth ray marching (`src/model.ts`)** — Marches refracted light rays over an effective `7/6 R⊕` curved Earth through low (`0.5–2.2 km`), mid (`3–5.5 km`), and high (`7.5–10.5 km`) cloud decks to evaluate horizon visibility, haze attenuation, post-sunset / pre-sunrise cloud burn, and a 10-run forecast sensitivity ensemble.
4. **Live WebGL2 sky renderer & spatial proof (`src/render.ts`, `src/CorridorMap.tsx`, `src/Corridor.tsx`)** — Renders the exact `SkyState` with domain-warped FBM clouds, Mie scattering, ACES tone mapping, and Fresnel sea reflection alongside a 240 km dark-tile corridor map, azimuth compass, and curved-earth cloud cross-section.

## Features

- **Automatic current-time tracking:** Opens on the live sky right now and tracks whichever sunrise or sunset comes next.
- **Interactive time slider:** Scrub continuously from **Now** into golden hour, horizon touch, peak afterglow, and blue hour, or step through the next 7 days of sunrises and sunsets.
- **Quality score & sky palette:** 0–100 score, confidence across 10 perturbed forecast runs, and a 5-swatch predicted sky palette.
- **Shareable location links:** Share direct URLs (`?lat=...&lon=...&name=...`) for any spot on Earth.
- **Zero keys, static hosting:** Runs 100% client-side and deploys automatically to GitHub Pages.

## Local development

```bash
npm install
npm run dev      # start local dev server
npm test         # run unit tests (Vitest)
npm run build    # type-check and build production bundle
```

## Data & attribution

- Weather & air quality: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) & CAMS
- Place search: [Photon](https://photon.komoot.io/) / [OpenStreetMap](https://www.openstreetmap.org/copyright) (ODbL)
- Corridor map tiles: CARTO / OpenStreetMap
