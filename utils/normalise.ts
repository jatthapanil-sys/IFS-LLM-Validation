export function normalise(value: unknown): string {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9.]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

export function containsValue(haystack: unknown, expected: string): boolean {
  return normalise(haystack).includes(normalise(expected));
}

export function flattenStrings(value: unknown): string[] {
  const output: string[] = [];
  const visit = (v: unknown) => {
    if (typeof v === 'string' || typeof v === 'number') output.push(String(v));
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === 'object') Object.values(v as Record<string, unknown>).forEach(visit);
  };
  visit(value);
  return output;
}

export function approxEqual(actual: number, expected: number, tolerance = 0.0002): boolean {
  return Math.abs(actual - expected) <= tolerance;
}
