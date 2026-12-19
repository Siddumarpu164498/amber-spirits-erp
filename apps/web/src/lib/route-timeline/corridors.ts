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
] as const

function normPlace(label: string) {
  return label
    .toLowerCase()
    .split(',')[0]!
    .replace(/[^a-z]/g, '')
}

export function isHyderabadSrikakulamCorridor(source: string, destination: string) {
  const a = normPlace(source)
  const b = normPlace(destination)
  const isHyd = (x: string) => x.includes('hyderabad')
  const isSk = (x: string) => x.includes('srikakulam')
  return (isHyd(a) && isSk(b)) || (isHyd(b) && isSk(a))
}

export function corridorStopsHyderabadSrikakulam(source: string, _destination: string) {
  const a = normPlace(source)
  return a.includes('hyderabad') ? HYDERABAD_SRIKAKULAM_STOPS : [...HYDERABAD_SRIKAKULAM_STOPS].reverse()
}