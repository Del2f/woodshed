import { describe, expect, it } from 'vitest';
import {
  CELLS, LEVELS, TICKS_PER_BAR, advice, beamRuns, bestByLevel, countLabel, flagCount, judgeTap, makeExercise, measureOf, missedBy, noteTimes,
  summarize, windowsFor, type CellId, type Verdict,
} from './rhythm';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('덩어리', () => {
  it('모든 덩어리의 길이가 박 수와 맞는다', () => {
    for (const [id, cell] of Object.entries(CELLS)) {
      expect(cell.parts.reduce((a, p) => a + p.dur, 0), id).toBe(cell.beats * 12);
    }
  });
});

describe('리듬 만들기', () => {
  it('모든 레벨: 마디가 꽉 차고, 새 덩어리가 들어가고, 4분음표로 끝난다', () => {
    for (const level of LEVELS) {
      for (let seed = 1; seed <= 200; seed++) {
        const ex = makeExercise(level, 4, rng(seed));
        expect(ex).toHaveLength(4);
        for (const meas of ex) {
          let tick = 0;
          for (const e of meas.events) {
            expect(e.tick).toBe(tick);
            tick += e.dur;
          }
          expect(tick).toBe(TICKS_PER_BAR);
        }
        const last = ex[3].events[ex[3].events.length - 1];
        expect(last).toMatchObject({ tick: 36, dur: 12, rest: false });
        expect(ex[0].events[0].rest).toBe(false);
        expect(noteTimes(ex, 60).length).toBeGreaterThanOrEqual(8);
      }
    }
  });

  it('두 박짜리 덩어리는 1·3박에서만 시작한다', () => {
    const level = LEVELS[5];
    for (let seed = 1; seed <= 200; seed++) {
      for (const meas of makeExercise(level, 4, rng(seed))) {
        for (const e of meas.events) {
          if (e.dur === 18 || e.dur === 24) expect(e.tick % 24).toBe(0);
        }
      }
    }
  });

  it('레벨 1에는 8분보다 짧은 음이 없다', () => {
    for (let seed = 1; seed <= 50; seed++) {
      for (const meas of makeExercise(LEVELS[0], 4, rng(seed))) {
        for (const e of meas.events) expect(e.dur).toBeGreaterThanOrEqual(12);
      }
    }
  });
});

describe('시각과 박 세기', () => {
  it('60 BPM에서 8분음표는 0.5초 간격, 쉼표는 빠진다', () => {
    const t = noteTimes([measureOf(['ee', 're', 'q', 'qr']), measureOf(['q', 'q', 'q', 'q'])], 60);
    expect(t.map((x) => x.time)).toEqual([0, 0.5, 1.5, 2, 4, 5, 6, 7]);
  });

  it('박 세기 글자', () => {
    expect([0, 3, 6, 9, 12, 36].map((t) => countLabel(t))).toEqual(['1', 'e', '&', 'a', '2', '4']);
    expect([12, 16, 20].map((t) => countLabel(t, true))).toEqual(['2', '트', '립']);
  });
});

describe('기둥 잇기', () => {
  const runs = (ids: CellId[]) => beamRuns(measureOf(ids));
  it('한 박 안의 8분·16분을 잇고, 박을 넘어서는 잇지 않는다', () => {
    expect(runs(['ee', 'ssss', 'q', 'q'])).toEqual([[0, 1], [2, 3, 4, 5]]);
  });
  it('쉼표 옆에 혼자 남은 8분은 깃발', () => {
    expect(runs(['re', 'er', 'q', 'q'])).toEqual([[1], [2]]);
  });
  it('점4분 뒤의 8분, 셔플의 8분은 혼자', () => {
    expect(runs(['dqe', 'tqe', 'q'])).toEqual([[1], [3]]);
  });
  it('꼬리 수', () => {
    const m = measureOf(['ds', 'ttt', 'h']);
    expect(m.events.map(flagCount)).toEqual([1, 2, 1, 1, 1, 0]);
  });
});

describe('판정', () => {
  const times = [0, 0.5, 1, 1.5];
  const w = { perfect: 0.045, ok: 0.11 };

  it('가까운 음에 붙이고 빠름·느림을 가린다', () => {
    const v: (Verdict | null)[] = [null, null, null, null];
    expect(judgeTap(times, v, 0.02, w)).toMatchObject({ index: 0, verdict: 'perfect' });
    expect(judgeTap(times, v, 0.42, w)).toMatchObject({ index: 1, verdict: 'early' });
    expect(judgeTap(times, v, 1.09, w)).toMatchObject({ index: 2, verdict: 'late' });
    expect(judgeTap(times, v, 0.25, w)).toBeNull();
  });

  it('이미 판정한 음에는 다시 붙지 않는다', () => {
    expect(judgeTap(times, ['perfect', null, null, null], 0.03, w)).toBeNull();
  });

  it('지나간 음은 놓침', () => {
    expect(missedBy(times, ['perfect', null, null, null], 1.2, w)).toEqual([1, 2]);
  });

  it('빠른 리듬은 판정 폭이 줄어든다', () => {
    expect(windowsFor([0, 1, 2])).toEqual({ ok: 0.11, perfect: 0.045 });
    const fast = windowsFor([0, 0.1, 0.2]);
    expect(fast.ok).toBeCloseTo(0.045);
    expect(fast.perfect).toBeCloseTo(0.0225);
  });
});

describe('결과', () => {
  it('점수: 정확 1점, 빠름·느림 0.6점, 헛친 탭은 감점', () => {
    const s = summarize(['perfect', 'perfect', 'early', 'miss'], [0.01, -0.01, -0.08, null], 0);
    expect(s).toMatchObject({ notes: 4, perfect: 2, early: 1, late: 0, miss: 1, score: 65 });
    expect(summarize(['perfect', 'perfect'], [0, 0], 2).score).toBe(75);
    expect(summarize([null, null], [null, null], 5).score).toBe(0);
  });

  it('평균 어긋남', () => {
    const s = summarize(['late', 'late', 'miss'], [0.06, 0.08, null], 0);
    expect(s.meanMs).toBe(70);
    expect(s.spreadMs).toBe(70);
    expect(advice(s)).toContain('늦었어요');
  });

  it('레벨별 최고 점수', () => {
    const best = bestByLevel([
      { settings: { level: 1, bpm: 70, score: 80 } },
      { settings: { level: 1, bpm: 70, score: 95 } },
      { settings: { level: 3, bpm: 70, score: 60 } },
      { settings: { mode: 'find' } },
    ]);
    expect([...best]).toEqual([[1, 95], [3, 60]]);
  });
});
