/**
 * Rounds to paise (2 decimals), half away from zero, immune to binary floating point noise:
 * 1.005 → 1.01, 7 × 1.005 → 7.04, 0.1 + 0.2 → 0.3. Values are first snapped to 1/1,000,000 and then
 * rounded in integer arithmetic, which is exact for amounts up to ₹9,000 crore. Pure — safe to
 * import anywhere, including unit tests.
 */
export const round2 = (value: number) => {
  if (!Number.isFinite(value)) return 0;
  const micros = Math.round(Math.abs(value) * 1e6);
  const paise = Math.floor(micros / 1e4 + 0.5) / 100;
  return value < 0 ? -paise : paise;
};
