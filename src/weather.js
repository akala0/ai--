/**
 * Weather context — uses OpenWeather API.
 * Cached for 30 minutes. Returns a short string for the DJ system prompt.
 */

import { getPref } from './state.js';

const API_KEY = process.env.OPENWEATHER_API_KEY;
const BASE = 'https://api.openweathermap.org/data/2.5/weather';

let cache = null;
let cacheExpiry = 0;
const TTL = 30 * 60 * 1000;

function getLocation() {
  return getPref('user.location', '').trim() || 'Beijing';
}

export async function getWeatherContext() {
  if (cache && Date.now() < cacheExpiry) return cache;
  if (!API_KEY) return null;

  const location = getLocation();
  if (!location) return null;

  try {
    const url = `${BASE}?q=${encodeURIComponent(location)}&appid=${API_KEY}&units=metric`;
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const data = await res.json();

    const temp = data.main?.temp;
    const feels = data.main?.feels_like;
    const desc = data.weather?.[0]?.description ?? '';
    const city = data.name ?? location;
    const wind = data.wind?.speed;

    const parts = [`${desc} in ${city}, ${Math.round(temp)}°C (feels like ${Math.round(feels)}°C)`];
    if (wind != null) parts.push(`wind ${wind} m/s`);

    cache = parts.join(', ');
    cacheExpiry = Date.now() + TTL;
    return cache;
  } catch (err) {
    console.warn('[Weather] OpenWeather fetch failed:', err.message);
    return null;
  }
}

export function clearWeatherCache() { cache = null; cacheExpiry = 0; }
