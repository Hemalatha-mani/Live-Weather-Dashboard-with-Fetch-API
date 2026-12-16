/* Skyline – live weather dashboard
 * Data: Open-Meteo (https://open-meteo.com) – free, no API key.
 *   1) Geocoding API  : city name -> latitude/longitude
 *   2) Forecast API   : coordinates -> current conditions + 5-day forecast
 */
(function () {
  'use strict';

  /* ---------------- Config & DOM refs ---------------- */
  const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
  const WEATHER_URL = 'https://api.open-meteo.com/v1/forecast';
  const TIMEOUT_MS = 10000;
  const MAX_RECENT = 5;

  const form = document.getElementById('search-form');
  const input = document.getElementById('city-input');
  const submitBtn = form.querySelector('button[type="submit"]');
  const locateBtn = document.getElementById('locate-btn');
  const formError = document.getElementById('form-error');
  const results = document.getElementById('results');
  const recentBox = document.getElementById('recent');
  const unitButtons = document.querySelectorAll('.unit__btn');

  // App state. Weather is always stored in °C / km/h and converted when rendering.
  const state = { unit: 'C', place: null, weather: null, matches: [] };
  let requestId = 0; // used to ignore stale responses

  /* ---------------- WMO weather code -> label, icon, theme ---------------- */
  function describe(code, isDay) {
    if (code === 0)  return { label: 'Clear sky', icon: isDay ? '☀️' : '🌙', theme: isDay ? 'clear-day' : 'clear-night' };
    if (code === 1)  return { label: 'Mainly clear', icon: isDay ? '🌤️' : '🌙', theme: isDay ? 'clear-day' : 'clear-night' };
    if (code === 2)  return { label: 'Partly cloudy', icon: isDay ? '⛅' : '☁️', theme: 'cloudy' };
    if (code === 3)  return { label: 'Overcast', icon: '☁️', theme: 'cloudy' };
    if (code === 45 || code === 48) return { label: 'Fog', icon: '🌫️', theme: 'fog' };
    if (code >= 51 && code <= 57)   return { label: 'Drizzle', icon: '🌦️', theme: 'rain' };
    if (code >= 61 && code <= 67)   return { label: 'Rain', icon: '🌧️', theme: 'rain' };
    if (code >= 71 && code <= 77)   return { label: 'Snow', icon: '❄️', theme: 'snow' };
    if (code >= 80 && code <= 82)   return { label: 'Rain showers', icon: '🌧️', theme: 'rain' };
    if (code === 85 || code === 86) return { label: 'Snow showers', icon: '🌨️', theme: 'snow' };
    if (code >= 95)                 return { label: 'Thunderstorm', icon: '⛈️', theme: 'storm' };
    return { label: 'Unknown', icon: '🌡️', theme: 'cloudy' };
  }

  /* ---------------- Small helpers ---------------- */
  // Build elements without innerHTML so API data can never inject markup.
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function toUnit(c) {
    return Math.round(state.unit === 'F' ? c * 9 / 5 + 32 : c);
  }

  function windUnit(kmh) {
    return state.unit === 'F' ? Math.round(kmh * 0.621371) + ' mph' : Math.round(kmh) + ' km/h';
  }

  // "2026-12-16" -> local Date (avoids the UTC off-by-one bug of new Date(string))
  function parseDay(str) {
    const [y, m, d] = str.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function placeLabel(p) {
    return [p.name, p.admin1, p.country].filter(Boolean).filter(function (v, i, a) { return a.indexOf(v) === i; }).join(', ');
  }

  /* ---------------- Fetch layer (async/await) ---------------- */
  class AppError extends Error {
    constructor(kind, message) { super(message); this.kind = kind; }
  }

  async function fetchJSON(url) {
    const controller = new AbortController();
    const timer = setTimeout(function () { controller.abort(); }, TIMEOUT_MS);
    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) throw new AppError('http', 'The weather service returned an error (' + res.status + ').');
      return await res.json();
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err.name === 'AbortError') throw new AppError('timeout', 'The request took too long. Check your connection and try again.');
      throw new AppError('network', 'Could not reach the weather service. Check your internet connection.');
    } finally {
      clearTimeout(timer);
    }
  }

  async function geocode(name) {
    const url = GEO_URL + '?name=' + encodeURIComponent(name) + '&count=5&language=en&format=json';
    const data = await fetchJSON(url);
    if (!data.results || data.results.length === 0) {
      throw new AppError('notfound', 'No city found for “' + name + '”. Check the spelling or try a nearby larger city.');
    }
    return data.results;
  }

  async function getWeather(lat, lon) {
    const params = new URLSearchParams({
      latitude: lat,
      longitude: lon,
      current: 'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m',
      daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
      timezone: 'auto',
      forecast_days: '5'
    });
    return fetchJSON(WEATHER_URL + '?' + params.toString());
  }

  /* ---------------- Validation ---------------- */
  // Returns an error message, or '' if the value is valid.
  function validateCity(value) {
    const v = value.trim();
    if (!v) return 'Enter a city name to search.';
    if (v.length < 2) return 'City names need at least 2 characters.';
    if (/^\d+$/.test(v)) return 'Enter a city name, not a number.';
    // Letters (any language), spaces, apostrophes, hyphens, periods, commas
    if (!/^[\p{L}\s.,'’\-]+$/u.test(v)) return 'Use letters only. Numbers and symbols are not allowed.';
    return '';
  }

  function showFormError(msg) {
    formError.textContent = msg;
    formError.hidden = !msg;
    input.setAttribute('aria-invalid', msg ? 'true' : 'false');
  }

  /* ---------------- Rendering (dynamic DOM injection) ---------------- */
  function renderLoading() {
    results.replaceChildren();
    const panel = el('div', 'panel');
    panel.setAttribute('aria-busy', 'true');
    panel.append(
      el('div', 'skeleton sk-line'),
      el('div', 'skeleton sk-temp'),
      el('div', 'skeleton sk-line')
    );
    const row = el('div', 'sk-row');
    for (let i = 0; i < 5; i++) row.append(el('div', 'skeleton sk-day'));
    panel.append(row);
    results.append(panel);
  }

  function renderError(err) {
    results.replaceChildren();
    const icons = { notfound: '🔍', network: '📡', timeout: '⏳', http: '⚠️' };
    const titles = { notfound: 'City not found', network: 'You appear to be offline', timeout: 'Request timed out', http: 'Service problem' };

    const box = el('div', 'panel state');
    box.append(
      el('p', 'state__icon', icons[err.kind] || '⚠️'),
      el('h2', 'state__title', titles[err.kind] || 'Something went wrong'),
      el('p', 'state__text', err.message)
    );

    if (err.kind !== 'notfound' && state.place) {
      const retry = el('button', 'btn btn--primary', 'Try again');
      retry.type = 'button';
      retry.addEventListener('click', function () { loadPlace(state.place, state.matches); });
      box.append(retry);
    }
    results.append(box);
  }

  function renderWeather() {
    const { place, weather } = state;
    const cur = weather.current;
    const info = describe(cur.weather_code, cur.is_day === 1);
    document.body.dataset.theme = info.theme;

    results.replaceChildren();
    const panel = el('div', 'panel');

    /* Current conditions */
    const current = el('div', 'current');
    const left = el('div');
    left.append(el('h2', 'current__place', placeLabel(place)));
    left.append(el('p', 'current__date', new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })));

    const temp = el('p', 'current__temp', String(toUnit(cur.temperature_2m)));
    temp.append(el('sup', '', '°' + state.unit));
    left.append(temp);
    left.append(el('p', 'current__cond', info.label));

    const icon = el('div', 'current__icon', info.icon);
    icon.setAttribute('role', 'img');
    icon.setAttribute('aria-label', info.label);
    current.append(left, icon);
    panel.append(current);

    /* Stats */
    const stats = el('div', 'stats');
    [
      ['Feels like', toUnit(cur.apparent_temperature) + '°' + state.unit],
      ['Humidity', Math.round(cur.relative_humidity_2m) + '%'],
      ['Wind', windUnit(cur.wind_speed_10m)]
    ].forEach(function (pair) {
      const s = el('div', 'stat');
      s.append(el('p', 'stat__label', pair[0]), el('p', 'stat__value', pair[1]));
      stats.append(s);
    });
    panel.append(stats);

    /* Other matches for the same search term */
    if (state.matches.length > 1) {
      const row = el('div', 'matches');
      row.append(el('span', '', 'Other matches:'));
      state.matches.forEach(function (m) {
        if (m.id === place.id) return;
        const chip = el('button', 'chip', placeLabel(m));
        chip.type = 'button';
        chip.addEventListener('click', function () { loadPlace(m, state.matches); });
        row.append(chip);
      });
      panel.append(row);
    }

    /* 5-day forecast */
    panel.append(el('h3', 'forecast-title', '5-day forecast'));
    const grid = el('div', 'forecast');
    const d = weather.daily;
    d.time.forEach(function (dateStr, i) {
      const date = parseDay(dateStr);
      const dInfo = describe(d.weather_code[i], true);
      const card = el('div', 'day');
      const label = i === 0 ? 'Today' : date.toLocaleDateString(undefined, { weekday: 'short' });
      const icon = el('div', 'day__icon', dInfo.icon);
      icon.setAttribute('role', 'img');
      icon.setAttribute('aria-label', dInfo.label);

      const temps = el('p', 'day__temps', toUnit(d.temperature_2m_max[i]) + '°');
      temps.append(el('span', '', toUnit(d.temperature_2m_min[i]) + '°'));

      const rainVal = d.precipitation_probability_max[i];
      card.append(
        el('p', 'day__name', label),
        el('p', 'day__date', date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })),
        icon,
        temps,
        el('p', 'day__rain', rainVal == null ? '' : '💧 ' + rainVal + '%')
      );
      grid.append(card);
    });
    panel.append(grid);

    results.append(panel);
  }

  /* ---------------- Recent searches (localStorage) ---------------- */
  function readRecent() {
    try { return JSON.parse(localStorage.getItem('skyline-recent') || '[]'); }
    catch (e) { return []; }
  }

  function saveRecent(place) {
    const list = readRecent().filter(function (p) { return p.id !== place.id; });
    list.unshift({ id: place.id, name: place.name, admin1: place.admin1, country: place.country, latitude: place.latitude, longitude: place.longitude });
    try { localStorage.setItem('skyline-recent', JSON.stringify(list.slice(0, MAX_RECENT))); } catch (e) { /* storage unavailable */ }
    renderRecent();
  }

  function renderRecent() {
    recentBox.replaceChildren();
    readRecent().forEach(function (p) {
      const chip = el('button', 'chip', p.name);
      chip.type = 'button';
      chip.title = placeLabel(p);
      chip.addEventListener('click', function () { loadPlace(p, []); });
      recentBox.append(chip);
    });
  }

  /* ---------------- Controller ---------------- */
  function setBusy(busy) {
    submitBtn.disabled = busy;
    locateBtn.disabled = busy;
    submitBtn.textContent = busy ? 'Loading…' : 'Search';
  }

  async function loadPlace(place, matches) {
    const myId = ++requestId;
    state.place = place;
    state.matches = matches || [];
    setBusy(true);
    renderLoading();
    try {
      const weather = await getWeather(place.latitude, place.longitude);
      if (myId !== requestId) return; // a newer search replaced this one
      state.weather = weather;
      renderWeather();
      if (place.id) saveRecent(place);
    } catch (err) {
      if (myId !== requestId) return;
      renderError(err);
    } finally {
      if (myId === requestId) setBusy(false);
    }
  }

  async function searchCity(name) {
    const myId = ++requestId;
    setBusy(true);
    renderLoading();
    try {
      const matches = await geocode(name);
      if (myId !== requestId) return;
      requestId--;               // hand the "latest request" slot to loadPlace
      await loadPlace(matches[0], matches);
    } catch (err) {
      if (myId !== requestId) return;
      state.place = null;
      renderError(err);
      setBusy(false);
    }
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    const message = validateCity(input.value);
    showFormError(message);
    if (message) { input.focus(); return; }
    searchCity(input.value.trim());
  });

  input.addEventListener('input', function () {
    if (!formError.hidden) showFormError('');
  });

  locateBtn.addEventListener('click', function () {
    if (!('geolocation' in navigator)) {
      showFormError('Your browser does not support location lookup. Search for a city instead.');
      return;
    }
    showFormError('');
    setBusy(true);
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        loadPlace({ name: 'Your location', latitude: pos.coords.latitude, longitude: pos.coords.longitude }, []);
      },
      function (err) {
        setBusy(false);
        showFormError(err.code === 1
          ? 'Location permission was denied. Search for a city instead.'
          : 'Could not get your location. Search for a city instead.');
      },
      { timeout: 8000 }
    );
  });

  unitButtons.forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.unit = btn.dataset.unit;
      unitButtons.forEach(function (b) {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-pressed', String(active));
      });
      if (state.weather) renderWeather(); // re-render from stored °C values, no new request
    });
  });

  /* ---------------- Init ---------------- */
  renderRecent();
  const last = readRecent()[0];
  if (last) loadPlace(last, []);
  else searchCity('Chennai');
})();
