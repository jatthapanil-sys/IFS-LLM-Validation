import { ExpectedActivity, FieldResult, ValidationSummary, ActivityValidation } from './types';
import { containsValue, flattenStrings } from './normalise';

const DEFAULT_MIN_MATCHES = 4;

function positiveIntegerFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : fallback;
}

function getMinimumMatches(): number {
  return positiveIntegerFromEnv('MIN_MATCHED_VALUES_PER_ACTIVITY', DEFAULT_MIN_MATCHES);
}

function getCoordinateTolerance(): number {
  const parsed = Number(process.env.COORDINATE_TOLERANCE ?? '0.05');
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0.05;
}

function scalarValues(value: unknown): string[] {
  return flattenStrings(value).map(v => String(v));
}

function textMatch(record: unknown, expected: string): { found: boolean; matchedValue?: string } {
  const values = scalarValues(record);
  const matchedValue = values.find(value => containsValue(value, expected));
  return matchedValue === undefined ? { found: false } : { found: true, matchedValue };
}

function dateMatch(record: unknown, expected: string): { found: boolean; matchedValue?: string } {
  const alternatives = [...new Set([
    expected,
    expected.replace(/-/g, '/'),
    expected.split('-').reverse().join('-'),
    expected.replace(/-/g, '')
  ])];
  for (const value of scalarValues(record)) {
    if (alternatives.some(candidate => containsValue(value, candidate))) {
      return { found: true, matchedValue: value };
    }
  }
  return { found: false };
}

function numericPairs(value: unknown, output: Array<{ lat: number; lng: number; source: string }> = [], path = 'root') {
  if (typeof value === 'string' && /[,;]/.test(value)) {
    const tokens = value.match(/-?\d+(?:\.\d+)?/g) || [];
    if (tokens.length === 2) {
      output.push({ lng: Number(tokens[0]), lat: Number(tokens[1]), source: `${path} coordinate string [longitude, latitude]` });
    }
    return output;
  }
  if (Array.isArray(value)) {
    if (value.length >= 2 && Number.isFinite(Number(value[0])) && Number.isFinite(Number(value[1]))) {
      // IFS coordinates arrays are treated as [longitude, latitude].
      output.push({ lng: Number(value[0]), lat: Number(value[1]), source: `${path} [longitude, latitude]` });
    }
    value.forEach((child, index) => numericPairs(child, output, `${path}[${index}]`));
    return output;
  }

  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const lat = obj.lat ?? obj.latitude;
    const lng = obj.lng ?? obj.lon ?? obj.longitude;
    if (lat !== undefined && lng !== undefined && Number.isFinite(Number(lat)) && Number.isFinite(Number(lng))) {
      output.push({ lat: Number(lat), lng: Number(lng), source: `${path} object coordinates` });
    }
    for (const [key, child] of Object.entries(obj)) {
      numericPairs(child, output, `${path}.${key}`);
    }
  }
  return output;
}

function coordinateMatch(record: unknown, axis: 'latitude' | 'longitude', expected: number) {
  const pairs = numericPairs(record);
  const tolerance = getCoordinateTolerance();
  const match = pairs.find(pair => Math.abs(pair[axis === 'latitude' ? 'lat' : 'lng'] - expected) <= tolerance);
  if (match) {
    return {
      found: true,
      matchedValue: String(match[axis === 'latitude' ? 'lat' : 'lng']),
      reason: undefined
    };
  }
  const closest = pairs.sort((a, b) =>
    Math.abs(a[axis === 'latitude' ? 'lat' : 'lng'] - expected) -
    Math.abs(b[axis === 'latitude' ? 'lat' : 'lng'] - expected)
  )[0];
  return {
    found: false,
    matchedValue: closest ? String(closest[axis === 'latitude' ? 'lat' : 'lng']) : undefined,
    reason: closest
      ? `${axis} did not match ${closest.source}; configured tolerance is ${tolerance}`
      : `No latitude/longitude coordinate pair was found`
  };
}

function makeField(
  activity: string,
  field: string,
  expected: string,
  match: { found: boolean; matchedValue?: string; reason?: string }
): FieldResult {
  return {
    activity,
    field,
    expected,
    found: match.found,
    matchedValue: match.matchedValue,
    reason: match.found ? undefined : (match.reason || `Expected value "${expected}" was not found in the selected activity record`),
    excludedFromScore: false
  };
}

function buildChecks(expected: ExpectedActivity, record: unknown): FieldResult[] {
  const results: FieldResult[] = [];
  results.push(makeField(expected.key, 'activityType', expected.activityType, textMatch(record, expected.activityType)));
  results.push(makeField(expected.key, 'location', expected.location, textMatch(record, expected.location)));
  results.push(makeField(expected.key, 'activityDate', expected.activityDate, dateMatch(record, expected.activityDate)));

  for (const value of expected.formation || []) {
    results.push(makeField(expected.key, 'formation', value, textMatch(record, value)));
  }
  for (const value of expected.equipment || []) {
    results.push(makeField(expected.key, 'equipment', value, textMatch(record, value)));
  }
  for (const value of expected.personMentions || []) {
    results.push(makeField(expected.key, 'personMention', value, textMatch(record, value)));
  }
  for (const value of expected.organizationMentions || []) {
    results.push(makeField(expected.key, 'organizationMention', value, textMatch(record, value)));
  }

  if (expected.coordinates) {
    results.push(makeField(expected.key, 'latitude', String(expected.coordinates.lat), coordinateMatch(record, 'latitude', expected.coordinates.lat)));
    results.push(makeField(expected.key, 'longitude', String(expected.coordinates.lng), coordinateMatch(record, 'longitude', expected.coordinates.lng)));
  }
  return results;
}

function candidateRecords(response: unknown): unknown[] {
  if (Array.isArray(response)) return response.length ? response : [response];
  if (response && typeof response === 'object') {
    const obj = response as Record<string, unknown>;
    for (const key of ['data', 'results', 'records', 'activities']) {
      if (Array.isArray(obj[key]) && (obj[key] as unknown[]).length) return obj[key] as unknown[];
    }
  }
  return [response];
}

/**
 * Validates one expected activity against one best-matching activity record.
 * It deliberately does not search the combined JSON for each field: that can
 * incorrectly use Chengdu's coordinates or equipment to satisfy Lanzhou.
 */
export function validateActivity(expected: ExpectedActivity, response: unknown): FieldResult[] {
  const candidates = candidateRecords(response);
  const evaluated = candidates.map((record, index) => {
    const checks = buildChecks(expected, record);
    const location = checks.find(check => check.field === 'location');
    const matched = checks.filter(check => check.found).length;
    return { record, index, checks, locationFound: Boolean(location?.found), matched };
  });

  // Prefer an exact activity/location record. If the API omits a location field,
  // use the single best-scoring record, but never combine fields across records.
  evaluated.sort((a, b) => Number(b.locationFound) - Number(a.locationFound) || b.matched - a.matched);
  const selected = evaluated[0];
  const minimum = getMinimumMatches();
  const matchedCount = selected.checks.filter(check => check.found).length;
  const activityPassed = matchedCount >= minimum;

  for (const result of selected.checks) {
    result.activityPassed = activityPassed;
    result.activityMatchedCount = matchedCount;
    result.activityRequiredMatches = minimum;
    result.selectedRecordIndex = selected.index;
    // Mismatches remain visible in reports. They are excluded from the blocking
    // failure count only when this activity meets the configured threshold.
    result.excludedFromScore = activityPassed && !result.found;
  }
  return selected.checks;
}

export function summarize(results: FieldResult[]): ValidationSummary {
  const grouped = new Map<string, FieldResult[]>();
  for (const result of results) {
    const group = grouped.get(result.activity) || [];
    group.push(result);
    grouped.set(result.activity, group);
  }

  const activityResults: ActivityValidation[] = [...grouped.entries()].map(([activity, checks]) => {
    const matchedValues = checks.filter(check => check.found).length;
    const requiredMatches = checks[0]?.activityRequiredMatches ?? getMinimumMatches();
    return {
      activity,
      matchedValues,
      totalExpectedValues: checks.length,
      requiredMatches,
      passed: matchedValues >= requiredMatches,
      selectedRecordIndex: checks[0]?.selectedRecordIndex
    };
  });

  const fieldPassed = results.filter(result => result.found).length;
  const fieldTotal = results.length;
  const passed = activityResults.filter(activity => activity.passed).length;
  const failed = activityResults.length - passed;

  return {
    total: activityResults.length,
    passed,
    failed,
    accuracyPercent: activityResults.length ? Number((passed / activityResults.length * 100).toFixed(2)) : 0,
    fieldTotal,
    fieldPassed,
    fieldFailed: fieldTotal - fieldPassed,
    fieldAccuracyPercent: fieldTotal ? Number((fieldPassed / fieldTotal * 100).toFixed(2)) : 0,
    minimumMatchesPerActivity: getMinimumMatches(),
    activityResults,
    results
  };
}
