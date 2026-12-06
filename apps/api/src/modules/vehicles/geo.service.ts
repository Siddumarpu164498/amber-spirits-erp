import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';

/**
 * Place search, reverse geocoding and road routing for fleet trips.
 *
 * Calls go through the API (never from the browser) so provider URLs live in configuration, the
 * Content-Security-Policy stays strict, and results are cached. Defaults use OpenStreetMap's
 * Nominatim and the public OSRM server; point GEOCODER_URL / ROUTING_URL at your own or a paid
 * instance for heavy use.
 */

export interface Place {
  label: string;
  short: string;
  lat: number;
  lng: number;
}

export interface RoadRoute {
  distance_km: number;
  duration_min: number;
  geometry: [number, number][];
  provider: string;
}

const TIMEOUT_MS = 8000;
const MAX_ROUTE_POINTS = 400;

// --- Small TTL cache -------------------------------------------------------
const cache = new Map<string, { at: number; value: unknown }>();
const CACHE_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 1000;

function cached<T>(key: string): T | undefined {
  const hit = cache.get(key);
  if (!hit) return undefined;
  if (Date.now() - hit.at > CACHE_MS) {
    cache.delete(key);
    return undefined;
  }
  return hit.value as T;
}

function remember<T>(key: string, value: T) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(key, { at: Date.now(), value });
  return value;
}

// --- Nominatim asks for at most one request per second ---------------------
let geocoderQueue: Promise<unknown> = Promise.resolve();
let lastGeocoderCall = 0;

function throttledGeocoder<T>(task: () => Promise<T>): Promise<T> {
  const run = geocoderQueue.then(async () => {
    const wait = lastGeocoderCall + env.GEOCODER_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastGeocoderCall = Date.now();
    return task();
  });
  geocoderQueue = run.catch(() => undefined);
  return run;
}

async function fetchJson(url: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'User-Agent': env.GEO_USER_AGENT, Accept: 'application/json', 'Accept-Language': 'en' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new AppError(503, 'The map service is not reachable right now. Try again in a moment.', 'MAP_SERVICE_UNAVAILABLE');
  }
  if (!response.ok) {
    throw new AppError(503, `The map service answered ${response.status}. Try again in a moment.`, 'MAP_SERVICE_UNAVAILABLE');
  }
  return response.json();
}

interface NominatimItem {
  display_name?: string;
  name?: string;
  lat?: string;
  lon?: string;
  address?: Record<string, string>;
}

function toPlace(item: NominatimItem): Place | null {
  const lat = Number(item.lat);
  const lng = Number(item.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !item.display_name) return null;
  const a = item.address ?? {};
  const locality = a.city ?? a.town ?? a.village ?? a.suburb ?? a.county ?? a.state_district;
  const head = item.name || a.road || a.neighbourhood || locality || item.display_name.split(',')[0]!;
  const short = [head, locality && locality !== head ? locality : null, a.state].filter(Boolean).join(', ');
  return { label: item.display_name, short: short || item.display_name, lat: round6(lat), lng: round6(lng) };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export async function searchPlaces(text: string, near?: { lat: number; lng: number }): Promise<Place[]> {
  const q = text.trim();
  if (q.length < 3) return [];
  const key = `s:${q.toLowerCase()}:${near ? `${near.lat.toFixed(1)},${near.lng.toFixed(1)}` : ''}`;
  const hit = cached<Place[]>(key);
  if (hit) return hit;

  const params = new URLSearchParams({ q, format: 'jsonv2', addressdetails: '1', limit: '6' });
  if (env.GEO_COUNTRY_CODES) params.set('countrycodes', env.GEO_COUNTRY_CODES);
  if (near) {
    // Prefer results around the user's area without excluding the rest.
    const d = 1.5;
    params.set('viewbox', `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`);
  }
  const data = await throttledGeocoder(() => fetchJson(`${env.GEOCODER_URL.replace(/\/$/, '')}/search?${params}`));
  const places = (Array.isArray(data) ? data : []).map((item) => toPlace(item as NominatimItem)).filter((p): p is Place => p !== null);
  return remember(key, places);
}

export async function reversePlace(lat: number, lng: number): Promise<Place | null> {
  const key = `r:${lat.toFixed(5)},${lng.toFixed(5)}`;
  const hit = cached<Place | null>(key);
  if (hit !== undefined) return hit;
  const params = new URLSearchParams({ lat: String(lat), lon: String(lng), format: 'jsonv2', addressdetails: '1', zoom: '17' });
  const data = await throttledGeocoder(() => fetchJson(`${env.GEOCODER_URL.replace(/\/$/, '')}/reverse?${params}`));
  const place = data && typeof data === 'object' && !('error' in data) ? toPlace(data as NominatimItem) : null;
  return remember(key, place ? { ...place, lat: round6(lat), lng: round6(lng) } : null);
}

/** Keeps the path's shape while capping the number of points sent to browsers. */
function thin(points: [number, number][]) {
  if (points.length <= MAX_ROUTE_POINTS) return points;
  const step = (points.length - 1) / (MAX_ROUTE_POINTS - 1);
  return Array.from({ length: MAX_ROUTE_POINTS }, (_, i) => points[Math.round(i * step)]!);
}

export async function roadRoute(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<RoadRoute> {
  const key = `rt:${from.lat.toFixed(5)},${from.lng.toFixed(5)}>${to.lat.toFixed(5)},${to.lng.toFixed(5)}`;
  const hit = cached<RoadRoute>(key);
  if (hit) return hit;
  const coords = `${from.lng},${from.lat};${to.lng},${to.lat}`;
  const url = `${env.ROUTING_URL.replace(/\/$/, '')}/route/v1/${env.ROUTING_PROFILE}/${coords}?overview=full&geometries=geojson`;
  const data = (await fetchJson(url)) as { code?: string; routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[] };
  const best = data.routes?.[0];
  if (data.code !== 'Ok' || !best) {
    throw new AppError(422, 'No road route was found between these two places.', 'NO_ROUTE');
  }
  const geometry = thin((best.geometry?.coordinates ?? []).map(([lng, lat]) => [round6(lat), round6(lng)] as [number, number]));
  return remember(key, {
    distance_km: Math.round(best.distance / 100) / 10,
    duration_min: Math.max(1, Math.round(best.duration / 60)),
    geometry,
    provider: 'osrm',
  });
}
