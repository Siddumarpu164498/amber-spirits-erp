type LatLng = { lat: number; lng: number };

const R = 6_371_000;

export function haversineM(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function cumulativeDistances(line: LatLng[]): number[] {
  const cum = [0];
  for (let i = 1; i < line.length; i++) {
    cum.push(cum[i - 1]! + haversineM(line[i - 1]!, line[i]!));
  }
  return cum;
}

/** Snap a point to the driving polyline; returns fraction 0–1 and distance from start (km). */
export function snapPointToPolyline(
  point: LatLng,
  line: LatLng[],
): { position: number; distanceKm: number; offRouteKm: number } {
  if (line.length < 2) {
    return { position: 0, distanceKm: 0, offRouteKm: haversineM(point, line[0] ?? point) / 1000 };
  }
  const cum = cumulativeDistances(line);
  const totalM = cum[cum.length - 1]! || 1;

  let bestOff = Infinity;
  let bestAlong = 0;

  for (let i = 0; i < line.length - 1; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const segLen = cum[i + 1]! - cum[i]!;
    if (segLen < 1) continue;

    const t = clamp(projectOnSegment(point, a, b), 0, 1);
    const proj = {
      lat: a.lat + t * (b.lat - a.lat),
      lng: a.lng + t * (b.lng - a.lng),
    };
    const off = haversineM(point, proj);
    const along = cum[i]! + t * segLen;
    if (off < bestOff) {
      bestOff = off;
      bestAlong = along;
    }
  }

  return {
    position: Math.min(0.999, bestAlong / totalM),
    distanceKm: bestAlong / 1000,
    offRouteKm: bestOff / 1000,
  };
}

function clamp(n: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, n));
}

/** Local equirectangular projection for short segments. */
function projectOnSegment(p: LatLng, a: LatLng, b: LatLng): number {
  const lat0 = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  const ax = a.lng * Math.cos(lat0);
  const ay = a.lat;
  const bx = b.lng * Math.cos(lat0);
  const by = b.lat;
  const px = p.lng * Math.cos(lat0);
  const py = p.lat;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-12) return 0;
  return ((px - ax) * dx + (py - ay) * dy) / len2;
}