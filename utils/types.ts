export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export interface ExpectedActivity {
  key: string;
  activityType: string;
  activityDate: string;
  location: string;
  coordinates?: { lat: number; lng: number };
  formation: string[];
  equipment: string[];
  personMentions: string[];
  organizationMentions: string[];
}

export interface FieldResult {
  activity: string;
  field: string;
  expected: string;
  found: boolean;
  matchedValue?: string;
  reason?: string;
  excludedFromScore?: boolean;
  activityPassed?: boolean;
  activityMatchedCount?: number;
  activityRequiredMatches?: number;
  selectedRecordIndex?: number;
}

export interface ActivityValidation {
  activity: string;
  matchedValues: number;
  totalExpectedValues: number;
  requiredMatches: number;
  passed: boolean;
  selectedRecordIndex?: number;
}

export interface ValidationSummary {
  total: number;
  passed: number;
  failed: number;
  accuracyPercent: number;
  fieldTotal: number;
  fieldPassed: number;
  fieldFailed: number;
  fieldAccuracyPercent: number;
  minimumMatchesPerActivity: number;
  activityResults: ActivityValidation[];
  results: FieldResult[];
}
