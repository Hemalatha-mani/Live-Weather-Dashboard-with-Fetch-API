# Skyline – Live Weather Dashboard

Real-time temperature, weather icons and a 5-day forecast for any city.
Built with plain HTML, CSS and JavaScript (no frameworks, no build step, **no API key**).

## Run it
Open `index.html` in a browser with an internet connection.
(If your browser blocks geolocation on `file://`, run `python3 -m http.server` in this folder and visit http://localhost:8000.)

## Data source
[Open-Meteo](https://open-meteo.com) – free for non-commercial use.
- Geocoding API: city name -> coordinates
- Forecast API: current conditions + daily forecast

## Files
- `index.html`   – page shell (search form, unit toggle, empty results container)
- `css/style.css` – glass-style UI, condition-based themes, skeleton loaders, responsive layout
- `js/app.js`    – fetch layer, validation, DOM rendering, state

## What it demonstrates
- `fetch` with `async/await`, `try/catch/finally`, `AbortController` timeouts
- Chained requests (geocode, then weather) and ignoring stale responses
- Dynamic DOM injection with `createElement` / `textContent` (safe against injected markup)
- Input validation (empty, too short, numbers only, invalid characters) with `aria-invalid` + `role="alert"`
- Error states: city not found, offline, timeout, service error (with retry)
- Loading skeletons, °C/°F toggle without re-fetching, recent searches in `localStorage`
- Page theme changes with weather and time of day
