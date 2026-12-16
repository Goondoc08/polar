import { DAY_MS, daysBetween, localDateString, parseLocalDate } from './dates';

describe('dates', () => {
  it('round-trips a local date', () => {
    expect(localDateString(parseLocalDate('2026-03-08'))).toBe('2026-03-08');
  });
  it('parses to local midnight', () => {
    const d = new Date(parseLocalDate('2026-12-15'));
    expect([d.getHours(), d.getMinutes(), d.getDate()]).toEqual([0, 0, 15]);
  });
  it('counts whole calendar days, ignoring time of day', () => {
    const a = new Date(2026, 5, 1, 23, 30).getTime();
    const b = new Date(2026, 5, 2, 0, 10).getTime();
    expect(daysBetween(a, b)).toBe(1);
    expect(daysBetween(b, a)).toBe(-1);
    expect(daysBetween(a, a)).toBe(0);
  });
  it('is DST-safe across a year', () => {
    expect(daysBetween(parseLocalDate('2026-03-01'), parseLocalDate('2026-04-01'))).toBe(31);
    expect(daysBetween(parseLocalDate('2026-10-01'), parseLocalDate('2026-11-15'))).toBe(45);
  });
  it('DAY_MS is a day', () => expect(DAY_MS).toBe(86400000));
});
