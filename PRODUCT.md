# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Vite + React + TypeScript web app in `sunset-predictor/`, deployable statically with zero backend or API keys required.

## Users

People checking evening sky conditions from their current location (or any searched city/spot) shortly before heading outdoors to watch or photograph the sunset, and checking upcoming days to pick the best evening.

## Product Purpose

Predict *how* a sunset will visually unfold rather than reducing it to a generic score or timestamp. Specifically classify and illustrate horizon-level sun visibility versus post-sunset color dynamics—such as no sun to horizon, hazy fade, horizon slot break, clean sun to horizon, and sun to horizon with post-sunset cloud afterglow—alongside a phase-by-phase timeline (pre-sunset, horizon touch, post-sunset afterglow, blue hour) for tonight and a multi-day outlook.

## Positioning

Instead of judging sunsets from local total cloud cover alone, the app computes the exact solar sunset azimuth for the user's coordinates and date, samples multi-layer clouds (low, mid, high), visibility, humidity, precipitation, and aerosols both overhead and along multiple distances down the incoming sunset light corridor (up to ~240 km toward the setting sun) using keyless Open-Meteo APIs, and translates atmospheric ray geometry into plain-language visual verdicts, phase-by-phase sky renders, and a transparent explanation of *why* the sky will behave that way.

## Operating Context

- Checked quickly on desktop or mobile browser in the afternoon/early evening before walking or driving out, or earlier in the week to plan an outing.
- Uses live browser geolocation ("Use my location") and fast place/city/coordinate search.
- Needs clear, scannable answers first (will the sun reach the horizon? will post-sunset colors ignite? when is peak burn?) with atmospheric proof (light-corridor cross-section, cloud-layer altitudes, haze/humidity) available on inspection.

## Capabilities and Constraints

- **Live keyless data:** Open-Meteo Forecast API (low/mid/high cloud cover, total cloud cover, visibility, relative humidity, precipitation probability, weather code, temperature), Open-Meteo Air Quality API (aerosol optical depth, PM2.5, dust), and Open-Meteo Geocoding API—no API keys or paid subscriptions.
- **Astronomical engine:** Exact local calculation of solar sunset time, golden hour, civil twilight, blue hour, sunset azimuth bearing, and minute-by-minute solar elevation angle.
- **Sunset-azimuth ray sampling:** Samples atmospheric columns at the observer's location plus multiple points along the sunset azimuth (e.g., 0 km, 45 km, 120 km, 220 km) to separate local overhead cloud canvas from horizon-blocking decks and distant post-sunset underlighting gaps.
- **Concrete visual outcomes:** Explicitly predicts and explains outcomes including Sun to Horizon + Post-Sunset Afterglow, Clean Sun to Horizon (Clear Gradient), Hidden Sun + Overhead Afterglow, Horizon Slot Flash, Hazy / Muted Fade, Overcast / No Sun to Horizon, and Clearing Break.
- **Phase-by-phase timeline:** Interactive timeline spanning pre-sunset golden hour, horizon touch, early afterglow, peak high-cloud burn, and twilight fade with visual sky preview and phase notes.
- **Multi-day outlook:** Tonight plus a 5–7 day forecast comparing expected sunset character and peak color windows.
- **Resilience & honesty:** Graceful handling when geolocation is denied or network calls fail, plus clear notes that predictions model an unobstructed sea-level horizon (local buildings, hills, or coastal terrain can obscure the final degrees).

## Evidence on Hand

- Live atmospheric and air-quality forecasts fetched directly from Open-Meteo public endpoints.
- Deterministic astronomical calculations for solar position and sunset azimuth.
- No fabricated user testimonials, historical accuracy percentages, or commercial claims.

## Product Principles

1. **Describe the sky, not just a number:** Lead with concrete visual outcomes (horizon contact, post-sunset afterglow, color palette, timing) over opaque scores.
2. **Physics over guesswork:** Ground every prediction in actual sunset-azimuth ray geometry—distinguishing low horizon blockers from high/mid afterglow canvases.
3. **Timing is the product:** Make exact minutes relative to sunset (e.g., horizon touch at 18:14, peak post-sunset burn 18:28–18:40) effortless to read at a glance.
4. **Honest visibility into why:** Let curious users inspect the light corridor and cloud layers behind the verdict without cluttering the quick-check answer.
5. **Zero-friction lookup:** Instant location detection or city search with no sign-up, keys, or setup steps.
