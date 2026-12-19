/** Major towns / cities along NH65 Hyderabad → Srikakulam (operations reference). */
export const HYDERABAD_SRIKAKULAM_STOPS = [
  'Hyderabad',
  'Choutuppal',
  'Narketpally',
  'Suryapet',
  'Kodad',
  'Nandigama',
  'Vijayawada',
  'Eluru',
  'Rajahmundry',
  'Tuni',
  'Anakapalle',
  'Visakhapatnam',
  'Vizianagaram',
  'Srikakulam',
] as const;

function normPlace(label: string) {
  return label
    .toLowerCase()
    .split(',')[0]!
    .replace(/[^a-z]/g, '');
}

/** True when the pair is Hyderabad ↔ Srikakulam (either direction). */
export function isHyderabadSrikakulamCorridor(source: string, destination: string): boolean {
  const a = normPlace(source);
  const b = normPlace(destination);
  const isHyd = (x: string) => x.includes('hyderabad');
  const isSk = (x: string) => x.includes('srikakulam');
  return (isHyd(a) && isSk(b)) || (isHyd(b) && isSk(a));
}

export function corridorStopsHyderabadSrikakulam(source: string, _destination: string): readonly string[] {
  const a = normPlace(source);
  const isHydToSk = a.includes('hyderabad');
  return isHydToSk ? HYDERABAD_SRIKAKULAM_STOPS : [...HYDERABAD_SRIKAKULAM_STOPS].reverse();
}