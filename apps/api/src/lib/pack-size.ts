export const SIZE_PACK_ML: Record<string, number> = {
  l: 100,
  q: 750,
  p: 375,
  n: 180,
  d: 90,
}

export const SIZE_PACK_FILTER_KEY = 'size_pack'

export function parseSizePackFilter(raw: string): string[] {
  return [
    ...new Set(
      raw
        .split(/[,|\s]+/)
        .map((s) => s.trim().toLowerCase())
        .filter((c) => c in SIZE_PACK_ML),
    ),
  ]
}

/** SQL fragment matching size column or product_code for one pack letter (use with AND/OR). */
export function sqlPackLetterMatch(letter: string, pIndex: number): { sql: string; nextP: number } {
  void SIZE_PACK_ML[letter];
  const sizeExpr = `lower(json_unquote(json_extract(r.cells, '$.size')))`;
  const codeExpr = `lower(json_unquote(json_extract(r.cells, '$.product_code')))`;
  const sql = `(
    ${sizeExpr} = $${pIndex}
    or ${sizeExpr} like $${pIndex + 1}
    or ${sizeExpr} like $${pIndex + 2}
    or ${codeExpr} like $${pIndex + 3}
    or ${codeExpr} like $${pIndex + 4}
  )`;
  return {
    sql,
    nextP: pIndex + 5,
  };
}

export function packFilterValues(letter: string): string[] {
  const ml = SIZE_PACK_ML[letter]!;
  return [
    letter,
    `%${ml}%`,
    `%${ml}ml%`,
    `%${letter}%`,
    `%${letter}${letter}%`,
  ];
}