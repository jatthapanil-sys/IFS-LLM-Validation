import { test, expect } from '@playwright/test';
import { validateActivity, summarize } from '../../utils/validator';
import { ExpectedActivity } from '../../utils/types';

const chengdu: ExpectedActivity = {
  key: 'chengdu', activityType: 'Deployment', activityDate: '2026-11-08', location: 'Chengdu',
  coordinates: { lat: 30.7, lng: 104.1 }, formation: ['17 Hy Bde', '76 CC'],
  equipment: ['Mi-17'], personMentions: ['Hafiz Saeed'], organizationMentions: ['ETIC']
};

test('activity passes when at least four expected values match', () => {
  const response = [{
    activity_type: 'Deployment', activity_date: '2026-11-08', location_name: 'Chengdu',
    formation: '17 Hy Bde', coordinates: [104.1, 30.7],
    equipment: 'Different equipment', person: 'Not extracted'
  }];
  const results = validateActivity(chengdu, response);
  const summary = summarize(results);
  expect(summary.passed).toBe(1);
  expect(summary.failed).toBe(0);
  expect(results.filter(r => !r.found).every(r => r.excludedFromScore)).toBe(true);
});

test('values from another location cannot satisfy this activity', () => {
  const response = [
    { activity_type: 'Deployment', location_name: 'Mianyang', coordinates: [104.7, 31.5], equipment: 'Mi-17', formation: '76 CC' },
    { activity_type: 'Deployment', location_name: 'Chengdu', coordinates: [104.1, 30.7], formation: '17 Hy Bde' }
  ];
  const results = validateActivity(chengdu, response);
  const longitude = results.find(r => r.field === 'longitude');
  expect(longitude?.found).toBe(true);
  expect(longitude?.matchedValue).toBe('104.1');
  expect(results.find(r => r.field === 'location')?.found).toBe(true);
});

test('activity fails when fewer than four expected values match', () => {
  const response = [{ location_name: 'Chengdu', notes: 'No other expected details available' }];
  const summary = summarize(validateActivity(chengdu, response));
  expect(summary.passed).toBe(0);
  expect(summary.failed).toBe(1);
});
