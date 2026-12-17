import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SupabaseStore } from './supabaseStore';

/** 조회 범위와 페이지를 기록하는 가짜 클라이언트. 표마다 행 수를 정한다 */
function fakeClient(counts: Record<string, number>) {
  const calls: string[] = [];
  const sb = {
    from(table: string) {
      return {
        select: () => ({
          gte(column: string, value: string) {
            calls.push(`${column} >= ${value}`);
            return this;
          },
          lt(column: string, value: string) {
            calls.push(`${column} < ${value}`);
            return this;
          },
          order: () => ({
            range: async (from: number, to: number) => {
              calls.push(`${table} ${from}-${to}`);
              const n = counts[table] ?? 0;
              const rows = Array.from({ length: Math.max(0, Math.min(n, to + 1) - from) }, (_, i) => fakeRow(table, from + i));
              return { data: rows, error: null };
            },
          }),
        }),
      };
    },
  };
  return { sb: sb as unknown as SupabaseClient, calls };
}

function fakeRow(table: string, i: number) {
  const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
  if (table === 'practice_sessions') return { id, song_id: null, started_at: '2026-01-01T00:00:00Z', duration_sec: 60 };
  if (table === 'quiz_results') return { data: { id, lessonId: 'fretboard-notes' } };
  return { id };
}

it('연습 통계도 1000행을 넘기면 같은 기간에서 다음 페이지를 읽는다', async () => {
  const { sb, calls } = fakeClient({ practice_sessions: 1001 });
  const sessions = await new SupabaseStore(sb).listSessionsSince('2026-01-01', '2026-02-01');
  expect(new Set(sessions.map((s) => s.id)).size).toBe(1001);
  expect(calls).toEqual([
    'started_at >= 2026-01-01', 'started_at < 2026-02-01', 'practice_sessions 0-999',
    'started_at >= 2026-01-01', 'started_at < 2026-02-01', 'practice_sessions 1000-1999',
  ]);
});

describe('SupabaseStore.exportAll', () => {
  it('1000행이 넘는 표도 나눠서 전부 받는다', async () => {
    const { sb, calls } = fakeClient({ practice_sessions: 2345 });
    const backup = await new SupabaseStore(sb).exportAll();
    expect(backup.sessions).toHaveLength(2345);
    expect(new Set(backup.sessions.map((s) => s.id)).size).toBe(2345);
    expect(calls.filter((c) => c.startsWith('practice_sessions'))).toEqual([
      'practice_sessions 0-999',
      'practice_sessions 1000-1999',
      'practice_sessions 2000-2999',
    ]);
  });

  it('딱 1000행이면 빈 페이지를 한 번 더 확인하고 끝낸다', async () => {
    const { sb, calls } = fakeClient({ practice_sessions: 1000 });
    const backup = await new SupabaseStore(sb).exportAll();
    expect(backup.sessions).toHaveLength(1000);
    expect(calls.filter((c) => c.startsWith('practice_sessions'))).toHaveLength(2);
  });

  it('퀴즈 기록도 백업에 들어간다', async () => {
    const { sb } = fakeClient({ quiz_results: 3 });
    const backup = await new SupabaseStore(sb).exportAll();
    expect(backup.quizResults?.map((r) => r.lessonId)).toEqual(['fretboard-notes', 'fretboard-notes', 'fretboard-notes']);
  });
});
