import {
  corridorStopsHyderabadSrikakulam,
  isHyderabadSrikakulamCorridor,
} from '../data/corridors/hyderabad-srikakulam.js';
import { snapPointToPolyline } from './route-timeline-polyline.js';
import { fetchDrivingRoute } from './vehicle-tracking.service.js';

export type RouteTimelineStopDto = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  position: number;
  distance_km: number;
  est_time_label: string;
  status: 'on_schedule' | 'delayed' | 'upcoming' | 'passed';
  status_text: string;
};

export type RouteTimelineResultDto = {
  source_label: string;
  destination_label: string;
  total_distance_km: number;
  total_duration_min: number | null;
  provider: 'google' | 'osrm';
  polyline: { lat: number; lng: number }[];
  stops: RouteTimelineStopDto[];
};

type LatLng = { lat: number; lng: number };

const SKIP_STEP = /^(unnamed|unclassified|residential|service|track|path|footway|steps)$/i;

function shorten(label: string, max = 32) {
  const first = label.split(',')[0]?.trim() ?? label;
  return first.length <= max ? first : `${first.slice(0, max - 1)}…`;
}

async function geocodeNominatim(q: string): Promise<LatLng | null> {
  const params = new URLSearchParams({
    q: q.includes('India') ? q : `${q}, India`,
    format: 'json',
    limit: '1',
    countrycodes: 'in',
  });
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
    headers: { 'Accept-Language': 'en', 'User-Agent': 'AmberSpirits-RouteTimeline/1.0' },
  });
  if (!res.ok) return null;
  const data = (await res.json()) as { lat: string; lon: string }[];
  if (!data[0]) return null;
  return { lat: Number(data[0].lat), lng: Number(data[0].lon) };
}

async function fetchOsrmDetailed(origin: LatLng, destination: LatLng) {
  const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${destination.lng},${destination.lat}?overview=full&steps=true&geometries=geojson`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const json = (await res.json()) as {
    routes?: {
      distance: number;
      duration: number;
      geometry?: { coordinates?: [number, number][] };
      legs?: { steps?: { name?: string; distance?: number; maneuver?: { location?: [number, number] } }[] }[];
    }[];
  };
  return json.routes?.[0] ?? null;
}

function buildStopsFromOsrm(
  route: NonNullable<Awaited<ReturnType<typeof fetchOsrmDetailed>>>,
  sourceLabel: string,
  destLabel: string,
  source: LatLng,
  dest: LatLng,
): { stops: Omit<RouteTimelineStopDto, 'est_time_label' | 'status' | 'status_text'>[]; totalM: number; durationS: number } {
  const totalM = route.distance ?? 0;
  const durationS = route.duration ?? 0;
  let walked = 0;
  const raw: { name: string; lat: number; lng: number; position: number; distance_km: number }[] = [];

  for (const step of route.legs?.[0]?.steps ?? []) {
    const name = step.name?.trim() ?? '';
    const loc = step.maneuver?.location;
    const dist = step.distance ?? 0;
    walked += dist;
    if (!loc || dist < 500) continue;
    if (!name || name === '-' || SKIP_STEP.test(name)) continue;
    raw.push({
      name: shorten(name),
      lat: loc[1]!,
      lng: loc[0]!,
      position: totalM > 0 ? Math.min(0.98, walked / totalM) : 0,
      distance_km: walked / 1000,
    });
  }

  const deduped: typeof raw = [];
  for (const item of raw) {
    const last = deduped[deduped.length - 1];
    if (last && last.name === item.name && Math.abs(last.position - item.position) < 0.035) continue;
    deduped.push(item);
  }

  let picked = deduped;
  if (picked.length > 14) {
    const step = Math.ceil(picked.length / 14);
    picked = picked.filter((_, i) => i % step === 0);
  }

  const stops = [
    {
      id: 'src',
      name: shorten(sourceLabel),
      lat: source.lat,
      lng: source.lng,
      position: 0,
      distance_km: 0,
    },
    ...picked.map((p, i) => ({
      id: `via-${i}`,
      name: p.name,
      lat: p.lat,
      lng: p.lng,
      position: p.position,
      distance_km: p.distance_km,
    })),
    {
      id: 'dst',
      name: shorten(destLabel),
      lat: dest.lat,
      lng: dest.lng,
      position: 1,
      distance_km: totalM / 1000,
    },
  ];

  return { stops, totalM, durationS };
}

async function buildStopsFromNamedCorridor(
  placeNames: readonly string[],
  polyline: LatLng[],
  totalM: number,
): Promise<Omit<RouteTimelineStopDto, 'est_time_label' | 'status' | 'status_text'>[]> {
  const line = polyline.length > 1 ? polyline : [];
  const rows: {
    name: string;
    lat: number;
    lng: number;
    position: number;
    distance_km: number;
  }[] = [];

  for (let i = 0; i < placeNames.length; i++) {
    const name = placeNames[i]!;
    const geo =
      (await geocodeNominatim(name)) ??
      (await geocodeNominatim(`${name}, Telangana, India`)) ??
      (await geocodeNominatim(`${name}, Andhra Pradesh, India`));

    const fallbackPosition = placeNames.length > 1 ? i / (placeNames.length - 1) : 0;
    const fallbackIdx = Math.min(line.length - 1, Math.round(fallbackPosition * (line.length - 1)));
    const fallbackPt = line[fallbackIdx] ?? line[0] ?? { lat: 17.4, lng: 78.5 };

    if (!geo || line.length < 2) {
      rows.push({
        name,
        lat: geo?.lat ?? fallbackPt.lat,
        lng: geo?.lng ?? fallbackPt.lng,
        position: Math.min(1, fallbackPosition),
        distance_km: (totalM / 1000) * fallbackPosition,
      });
      continue;
    }
    const snap = snapPointToPolyline(geo, line);
    rows.push({
      name,
      lat: geo.lat,
      lng: geo.lng,
      position: snap.position,
      distance_km: snap.distanceKm,
    });
  }

  const sorted = [...rows].sort((a, b) => a.position - b.position);

  const deduped: typeof sorted = [];
  for (const row of sorted) {
    const last = deduped[deduped.length - 1];
    if (last && last.name === row.name) continue;
    if (last && Math.abs(last.position - row.position) < 0.02) continue;
    deduped.push(row);
  }

  return deduped.map((r, i) => ({
    id: i === 0 ? 'src' : i === deduped.length - 1 ? 'dst' : `via-${i}`,
    name: r.name,
    lat: r.lat,
    lng: r.lng,
    position: r.position,
    distance_km: r.distance_km,
  }));
}

function enrichStopTimes(
  stops: Omit<RouteTimelineStopDto, 'est_time_label' | 'status' | 'status_text'>[],
  durationS: number,
): RouteTimelineStopDto[] {
  const start = Date.now();
  return stops.map((s, index) => {
    const frac = s.position;
    const etaMs = start + (durationS > 0 ? durationS * 1000 * frac : 0);
    const est = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(new Date(etaMs));
    const km = Math.round(s.distance_km);
    const status: RouteTimelineStopDto['status'] = index === 0 ? 'passed' : 'upcoming';
    return {
      ...s,
      est_time_label: est,
      status,
      status_text:
        index === 0
          ? `Start • ${km} km`
          : `Est. ${est} • On schedule • ${km} km`,
    };
  });
}

export async function resolveRouteTimeline(
  sourceQuery: string,
  destinationQuery: string,
): Promise<RouteTimelineResultDto> {
  const sourceLabel = sourceQuery.trim();
  const destLabel = destinationQuery.trim();
  if (!sourceLabel || !destLabel) {
    throw new Error('Source and destination are required.');
  }

  const source = await geocodeNominatim(sourceLabel);
  const dest = await geocodeNominatim(destLabel);
  if (!source) throw new Error(`Could not find “${sourceLabel}”. Try a city name with state.`);
  if (!dest) throw new Error(`Could not find “${destLabel}”. Try a city name with state.`);

  const osrm = await fetchOsrmDetailed(source, dest);
  if (osrm) {
    const coords = osrm.geometry?.coordinates ?? [];
    const polyline = coords.map(([lng, lat]) => ({ lat, lng }));
    const totalM = osrm.distance ?? 0;
    const durationS = osrm.duration ?? 0;

    let baseStops: Omit<RouteTimelineStopDto, 'est_time_label' | 'status' | 'status_text'>[];

    if (isHyderabadSrikakulamCorridor(sourceLabel, destLabel)) {
      const names = corridorStopsHyderabadSrikakulam(sourceLabel, destLabel);
      baseStops = await buildStopsFromNamedCorridor(names, polyline, totalM);
    } else {
      baseStops = buildStopsFromOsrm(osrm, sourceLabel, destLabel, source, dest).stops;
    }

    return {
      source_label: shorten(sourceLabel),
      destination_label: shorten(destLabel),
      total_distance_km: Math.round((totalM / 1000) * 10) / 10,
      total_duration_min: durationS ? Math.round(durationS / 60) : null,
      provider: 'osrm',
      polyline,
      stops: enrichStopTimes(baseStops, durationS),
    };
  }

  const driving = await fetchDrivingRoute(source, dest);
  if (!driving) throw new Error('No driving route found between these locations.');

  const totalM = driving.distance_m;
  const durationS = driving.duration_s ?? 0;
  const n = driving.points.length;
  const mid = driving.points.slice(1, -1).filter((_, i, arr) => {
    if (arr.length <= 12) return true;
    const step = Math.ceil(arr.length / 12);
    return i % step === 0;
  });

  const stops = [
    {
      id: 'src',
      name: shorten(sourceLabel),
      lat: source.lat,
      lng: source.lng,
      position: 0,
      distance_km: 0,
    },
    ...mid.map((p, i) => ({
      id: `via-${i}`,
      name: `Waypoint ${i + 1}`,
      lat: p.lat,
      lng: p.lng,
      position: n > 1 ? (i + 1) / n : 0.5,
      distance_km: (totalM / 1000) * ((i + 1) / n),
    })),
    {
      id: 'dst',
      name: shorten(destLabel),
      lat: dest.lat,
      lng: dest.lng,
      position: 1,
      distance_km: totalM / 1000,
    },
  ];

  return {
    source_label: shorten(sourceLabel),
    destination_label: shorten(destLabel),
    total_distance_km: Math.round((totalM / 1000) * 10) / 10,
    total_duration_min: durationS ? Math.round(durationS / 60) : null,
    provider: driving.provider,
    polyline: driving.points,
    stops: enrichStopTimes(stops, durationS),
  };
}