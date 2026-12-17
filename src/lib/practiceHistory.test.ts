import 'fake-indexeddb/auto';
import { expect, it, vi } from 'vitest';
import { practiceStreak } from './format';
import { practiceHistory } from './practiceHistory';
import { LocalStore } from './store/localStore';

const now = new Date(2026, 11, 17, 11);

it.each([
  { first: 0, days: 90 },
  { first: 1, days: 121 },
  { first: 0, days: 365 },
])('오늘에서 $first일 전부터 $days일 연속, 자정 기록도 한 번씩만 센다', async ({ first, days }) => {
  const store = new LocalStore(`streak-${days}`);
  const sessions = Array.from({ length: days }, (_, i) => ({
    id: String(i), songId: null, durationSec: 60,
    startedAt: new Date(2026, 11, 17 - first - i).toISOString(),
  }));
  await store.importAll({ app: 'woodshed', version: 1, exportedAt: now.toISOString(), songs: [], loops: [], sessions });
  const result = await practiceHistory(store, now);
  expect(result).toHaveLength(days);
  expect(practiceStreak(result, now)).toBe(days);
});

it('연습하지 않은 날을 만나면 이전 기간을 조회하지 않는다', async () => {
  const listSessionsSince = vi.fn().mockResolvedValue([
    { startedAt: now.toISOString() }, { startedAt: new Date(2026, 11, 15).toISOString() },
  ]);
  const result = await practiceHistory({ listSessionsSince }, now);
  expect(practiceStreak(result, now)).toBe(1);
  expect(listSessionsSince).toHaveBeenCalledTimes(1);
});
