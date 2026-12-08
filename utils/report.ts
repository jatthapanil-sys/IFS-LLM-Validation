import fs from 'node:fs';
import path from 'node:path';
import { ValidationSummary } from './types';

export function writeReport(summary: ValidationSummary, extra: Record<string, unknown> = {}) {
  fs.mkdirSync('reports', { recursive: true });
  const payload = {
    generatedAt: new Date().toISOString(),
    ...extra,
    ...summary
  };
  fs.writeFileSync(path.join('reports', 'wis-validation-report.json'), JSON.stringify(payload, null, 2));

  const activityRows = [
    '| Activity | Matched values | Required | Expected values | Status |',
    '|---|---:|---:|---:|---|',
    ...summary.activityResults.map(a => `| ${a.activity} | ${a.matchedValues} | ${a.requiredMatches} | ${a.totalExpectedValues} | ${a.passed ? 'PASS' : 'FAIL'} |`)
  ];
  const fieldRows = [
    '| Activity | Field | Expected | Matched value | Result | Notes |',
    '|---|---|---|---|---|---|',
    ...summary.results.map(r => `| ${r.activity} | ${r.field} | ${escapeCell(r.expected)} | ${escapeCell(r.matchedValue || '')} | ${r.found ? 'PASS' : 'MISMATCH'} | ${escapeCell(r.excludedFromScore ? 'Non-blocking: activity met threshold' : (r.reason || ''))} |`)
  ];
  const markdown = [
    '# WIS Extraction Validation',
    '',
    `- Activity status: ${summary.passed}/${summary.total} passed (${summary.accuracyPercent}%)`,
    `- Minimum matched values per activity: ${summary.minimumMatchesPerActivity}`,
    `- Field accuracy: ${summary.fieldPassed}/${summary.fieldTotal} (${summary.fieldAccuracyPercent}%)`,
    `- Field mismatches: ${summary.fieldFailed}`,
    '',
    '## Activity-level results',
    ...activityRows,
    '',
    '## Field-level results',
    ...fieldRows,
    '',
    '## Blocking failures',
    ...summary.activityResults.filter(a => !a.passed).map(a => `- **${a.activity}:** ${a.matchedValues} matched; ${a.requiredMatches} required`),
    ''
  ].join('\n');
  fs.writeFileSync(path.join('reports', 'wis-validation-report.md'), markdown);
}

function escapeCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}
