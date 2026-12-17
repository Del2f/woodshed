import { practiceStreak } from './format';
import type { DataStore, PracticeSession } from './store/types';

/** 이번 주와 연속 일수에 필요한 만큼만 조회한다. 첫날까지 이어지면 그 이전 구간도 읽는다. */
export async function practiceHistory(store: Pick<DataStore, 'listSessionsSince'>, now: Date) {
  const sessions: PracticeSession[] = [];
  let before: string | undefined;
  for (let days = 60; ; days *= 2) {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
    const batch = await store.listSessionsSince(start.toISOString(), before);
    sessions.push(...batch);
    // 오늘 연습하지 않았을 때는 어제부터 센다.
    if (!batch.length || practiceStreak(sessions, now) < days) return sessions;
    before = start.toISOString();
  }
}
