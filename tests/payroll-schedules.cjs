const assert = require('node:assert/strict');
const { test } = require('node:test');
const { periodFor, latestClosed, forGroup } = require('../payroll-schedules.js');

const schedule = (periods_per_year, reference_start, payday_offset = 0) =>
  ({ periods_per_year, reference_start, payday_offset });

test('weekly periods stay anchored across month and daylight saving boundaries', () => {
  assert.deepEqual(periodFor(schedule(52, '2026-03-02', 5), '2026-03-08'), {
    startsOn:'2026-03-02', endsOn:'2026-03-08', payDate:'2026-03-13', payPeriodsPerYear:52
  });
});

test('biweekly periods use their full two-week span even before the anchor', () => {
  assert.deepEqual(periodFor(schedule(26, '2026-01-05', 5), '2026-01-01'), {
    startsOn:'2025-12-22', endsOn:'2026-01-04', payDate:'2026-01-09', payPeriodsPerYear:26
  });
});

test('semimonthly periods split on the fifteenth and honor leap day', () => {
  const semimonthly = schedule(24, null);
  assert.deepEqual(periodFor(semimonthly, '2028-02-15'), {
    startsOn:'2028-02-01', endsOn:'2028-02-15', payDate:'2028-02-15', payPeriodsPerYear:24
  });
  assert.deepEqual(periodFor(semimonthly, '2028-02-16'), {
    startsOn:'2028-02-16', endsOn:'2028-02-29', payDate:'2028-02-29', payPeriodsPerYear:24
  });
});

test('monthly payroll defaults to the previous completed month', () => {
  assert.deepEqual(latestClosed(schedule(12, null, 3), '2027-01-01'), {
    startsOn:'2026-12-01', endsOn:'2026-12-31', payDate:'2027-01-03', payPeriodsPerYear:12
  });
});

test('group schedules override the company default and may inherit it', () => {
  const company = schedule(52, '2026-01-05');
  const salary = schedule(24, null);
  const saved = { default:company, salary };
  assert.equal(forGroup(saved, 'hourly'), company);
  assert.equal(forGroup(saved, 'salary'), salary);
  assert.equal(forGroup({}, 'drivers'), undefined);
});
