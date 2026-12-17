/**
 * 리듬 읽기 게임 — 리듬 만들기, 박 세기, 탭 판정.
 * 한 박을 12틱으로 센다: 4분 = 12, 8분 = 6, 16분 = 3, 셋잇단 8분 = 4. 4/4 한 마디 = 48틱.
 */

export const TICKS_PER_BEAT = 12;
export const BEATS_PER_BAR = 4;
export const TICKS_PER_BAR = TICKS_PER_BEAT * BEATS_PER_BAR;
export const RHYTHM_LESSON_ID = 'rhythm-reading';

export interface RhythmEvent {
  /** 마디 안에서의 시작 위치(틱) */
  tick: number;
  dur: number;
  rest: boolean;
  /** 셋잇단 묶음 안의 음·쉼표 */
  triplet: boolean;
  /** 마디 안에서 몇 번째 묶음(박 덩어리)인지 — 기둥은 같은 묶음 안에서만 잇는다 */
  group: number;
}

export interface RhythmMeasure {
  events: RhythmEvent[];
}

interface Part {
  dur: number;
  rest: boolean;
}

export interface Cell {
  beats: 1 | 2;
  parts: Part[];
  triplet?: boolean;
  /** 읽는 법 (레벨 설명의 보기 아래에 적는다) */
  caption: string;
}

const n = (dur: number): Part => ({ dur, rest: false });
const r = (dur: number): Part => ({ dur, rest: true });

/** 박 덩어리(셀) — 리듬은 이 덩어리를 이어 붙여 만든다 */
export const CELLS = {
  q: { beats: 1, parts: [n(12)], caption: '4분음표 = 한 박' },
  qr: { beats: 1, parts: [r(12)], caption: '4분쉼표 = 한 박 쉬기' },
  h: { beats: 2, parts: [n(24)], caption: '2분음표 = 두 박 (한 번 치고 기다리기)' },
  ee: { beats: 1, parts: [n(6), n(6)], caption: '8분음표 둘 = 한 박 (1 &)' },
  re: { beats: 1, parts: [r(6), n(6)], caption: '8분쉼표 + 8분 = 엇박 (& 에만)' },
  er: { beats: 1, parts: [n(6), r(6)], caption: '8분 + 8분쉼표 = 짧게 끊기' },
  ssss: { beats: 1, parts: [n(3), n(3), n(3), n(3)], caption: '16분음표 넷 = 한 박 (1 e & a)' },
  ess: { beats: 1, parts: [n(6), n(3), n(3)], caption: '갤럽: 8분 + 16분 둘 (1 & a)' },
  sse: { beats: 1, parts: [n(3), n(3), n(6)], caption: '역갤럽: 16분 둘 + 8분 (1 e &)' },
  ses: { beats: 1, parts: [n(3), n(6), n(3)], caption: '16분 · 8분 · 16분 (1 e a)' },
  ds: { beats: 1, parts: [n(9), n(3)], caption: '점8분 + 16분 (1 a)' },
  sd: { beats: 1, parts: [n(3), n(9)], caption: '16분 + 점8분 (1 e)' },
  dqe: { beats: 2, parts: [n(18), n(6)], caption: '점4분 + 8분 = 두 박 (1 · & )' },
  eqe: { beats: 2, parts: [n(6), n(12), n(6)], caption: '8분 · 4분 · 8분 = 두 박 싱코페이션' },
  ttt: { beats: 1, parts: [n(4), n(4), n(4)], triplet: true, caption: '셋잇단음표 = 한 박을 셋으로' },
  tqe: { beats: 1, parts: [n(8), n(4)], triplet: true, caption: '셔플: 셋잇단의 첫째·셋째' },
} satisfies Record<string, Cell>;

export type CellId = keyof typeof CELLS;

export interface RhythmLevel {
  id: number;
  name: string;
  /** 이 레벨에서 새로 배우는 것 한두 문장 */
  learn: string;
  /** 처음 시작할 때 권하는 BPM */
  bpm: number;
  /** 새로 나오는 덩어리 (설명 보기 + 리듬에 반드시 들어감) */
  fresh: CellId[];
  /** 덩어리별 가중치 */
  cells: Partial<Record<CellId, number>>;
}

export const LEVELS: RhythmLevel[] = [
  {
    id: 1, name: '4분음표', bpm: 70, fresh: ['q', 'qr', 'h'],
    learn: '메트로놈 소리 하나가 **한 박**이에요. 4분음표는 박마다 한 번, 4분쉼표는 그 박을 소리 없이 세기만, 2분음표는 한 번 치고 두 박을 기다려요.',
    cells: { q: 6, qr: 2, h: 1.5 },
  },
  {
    id: 2, name: '8분음표', bpm: 70, fresh: ['ee'],
    learn: '한 박을 **둘로** 나눈 게 8분음표예요. 입으로 “하나-앤, 둘-앤”을 세면서 박(숫자)과 박 사이(&)에 한 번씩 쳐요. 기둥이 묶여 있으면 한 박 안의 음이에요.',
    cells: { q: 3, ee: 5, qr: 1, h: 1 },
  },
  {
    id: 3, name: '쉼표와 엇박', bpm: 70, fresh: ['re', 'er'],
    learn: '쉼표도 길이만큼 **세야** 해요. 박(숫자)에서 쉬고 “앤”에만 치는 게 엇박 — 록·메탈 리프가 앞으로 쏠리는 느낌이 여기서 나와요.',
    cells: { q: 2, ee: 3, re: 4, er: 2, qr: 1.5 },
  },
  {
    id: 4, name: '16분음표', bpm: 60, fresh: ['ssss'],
    learn: '한 박을 **넷으로** 나누면 16분음표. “1 e & a(원-이-앤-아)”로 세요. 기둥을 잇는 줄이 두 줄이면 16분이에요. 빠른 얼터네이트 피킹의 기본 단위예요.',
    cells: { q: 2, ee: 3, ssss: 5, qr: 1 },
  },
  {
    id: 5, name: '갤럽 리듬', bpm: 60, fresh: ['ess', 'sse'],
    learn: '8분 하나 + 16분 둘(**딴-따다**)이 갤럽, 뒤집으면 역갤럽(**따다-딴**). 말 달리는 소리 같은 메탈 리프의 뼈대예요.',
    cells: { ess: 5, sse: 4, ssss: 2, ee: 2, q: 2, re: 1 },
  },
  {
    id: 6, name: '점음표와 싱코페이션', bpm: 60, fresh: ['ds', 'dqe', 'ses', 'eqe'],
    learn: '음표 옆에 **점**이 붙으면 길이가 1.5배예요. 긴 음 뒤의 짧은 음이 다음 박 직전에 걸려서, 강한 박을 비껴 치는 싱코페이션이 돼요.',
    cells: { ds: 4, sd: 1.5, ses: 3, dqe: 3, eqe: 2, ee: 2, q: 2, ssss: 1 },
  },
  {
    id: 7, name: '셋잇단음표', bpm: 70, fresh: ['ttt', 'tqe'],
    learn: '한 박을 **셋으로** 고르게 나눈 게 셋잇단(위에 3 표시). “1-트-립”으로 세요. 가운데를 빼고 첫째·셋째만 치면 블루스의 셔플이에요.',
    cells: { ttt: 5, tqe: 3, q: 3, ee: 2, qr: 1 },
  },
  {
    id: 8, name: '모두 섞기', bpm: 70, fresh: [],
    learn: '지금까지의 리듬이 전부 섞여 나와요. 눈은 지금 치는 음보다 **한 박 앞**을 보세요.',
    cells: { q: 3, qr: 1, h: 0.7, ee: 3, re: 2, er: 1, ssss: 2, ess: 2, sse: 2, ses: 1.5, ds: 2, dqe: 1.5, eqe: 1, ttt: 2, tqe: 1 },
  },
];

export const levelById = (id: number) => LEVELS.find((l) => l.id === id) ?? LEVELS[0];

/** 덩어리 하나를 마디 안 start틱에 놓는다 */
export function placeCell(id: CellId, start: number, group: number): RhythmEvent[] {
  const cell: Cell = CELLS[id];
  let tick = start;
  return cell.parts.map((p) => {
    const e: RhythmEvent = { tick, dur: p.dur, rest: p.rest, triplet: !!cell.triplet, group };
    tick += p.dur;
    return e;
  });
}

/** 덩어리 이름 목록 → 마디 (테스트·보기용) */
export function measureOf(ids: CellId[]): RhythmMeasure {
  const events: RhythmEvent[] = [];
  let tick = 0;
  ids.forEach((id, g) => {
    events.push(...placeCell(id, tick, g));
    tick += CELLS[id].beats * TICKS_PER_BEAT;
  });
  return { events };
}

function pick<T extends string>(weights: [T, number][], random: () => number): T {
  const total = weights.reduce((a, [, w]) => a + w, 0);
  let x = random() * total;
  for (const [id, w] of weights) {
    x -= w;
    if (x < 0) return id;
  }
  return weights[weights.length - 1][0];
}

/**
 * 레벨에 맞는 리듬을 만든다.
 * - 두 박짜리 덩어리는 1·3박에서만 시작 (읽기 쉬운 표기)
 * - 쉼표로만 된 박이 연달아 나오지 않게
 * - 새로 배우는 덩어리가 적어도 measures번 들어가게
 * - 맨 끝 박은 4분음표로 마무리
 */
export function makeExercise(level: RhythmLevel, measures = 4, random: () => number = Math.random): RhythmMeasure[] {
  for (let attempt = 0; attempt < 40; attempt++) {
    const ids: CellId[][] = [];
    let prevRest = true; // 첫 박을 쉼표로 시작하지 않게
    for (let m = 0; m < measures; m++) {
      const bar: CellId[] = [];
      let beat = 0;
      while (beat < BEATS_PER_BAR) {
        if (m === measures - 1 && beat === BEATS_PER_BAR - 1) {
          bar.push('q');
          break;
        }
        const options = (Object.entries(level.cells) as [CellId, number][]).filter(([id]) => {
          const cell: Cell = CELLS[id];
          if (cell.beats === 2 && (beat % 2 !== 0 || (m === measures - 1 && beat === 2))) return false;
          if (prevRest && cell.parts[0].rest) return false;
          return true;
        });
        const id = pick(options, random);
        bar.push(id);
        prevRest = id === 'qr';
        beat += CELLS[id].beats;
      }
      ids.push(bar);
    }
    const flat = ids.flat();
    const freshCount = flat.filter((id) => level.fresh.includes(id)).length;
    if (level.fresh.length && freshCount < measures) continue;
    return ids.map(measureOf);
  }
  // 운이 아주 나쁜 경우: 새 덩어리로만 채운다
  return Array.from({ length: measures }, () => measureOf(Array.from({ length: BEATS_PER_BAR }, () => level.fresh.find((f) => CELLS[f].beats === 1) ?? 'q')));
}

/** 쳐야 하는 음(쉼표 제외)의 시각(초, 첫 마디 시작 기준)과 위치 */
export function noteTimes(measures: RhythmMeasure[], bpm: number): { time: number; m: number; i: number }[] {
  const tickSec = 60 / bpm / TICKS_PER_BEAT;
  const out: { time: number; m: number; i: number }[] = [];
  measures.forEach((meas, m) => {
    meas.events.forEach((e, i) => {
      if (!e.rest) out.push({ time: (m * TICKS_PER_BAR + e.tick) * tickSec, m, i });
    });
  });
  return out;
}

/** 박 세기 글자: 박의 머리는 숫자, 사이는 e & a (셋잇단은 트·립) */
export function countLabel(tick: number, triplet = false): string {
  const inBeat = ((tick % TICKS_PER_BEAT) + TICKS_PER_BEAT) % TICKS_PER_BEAT;
  if (inBeat === 0) return String(Math.floor(tick / TICKS_PER_BEAT) % BEATS_PER_BAR + 1);
  if (triplet) return inBeat === 4 ? '트' : inBeat === 8 ? '립' : '';
  return inBeat === 3 ? 'e' : inBeat === 6 ? '&' : inBeat === 9 ? 'a' : '';
}

/** 꼬리(기둥을 잇는 줄) 개수: 4분 이상 0, 8분 1, 16분 2 */
export function flagCount(e: RhythmEvent): number {
  if (e.rest) return 0;
  if (e.triplet) return e.dur <= 4 ? 1 : 0;
  if (e.dur === 3) return 2;
  return e.dur === 6 || e.dur === 9 ? 1 : 0;
}

/** 기둥을 이어 그릴 음들의 묶음 (마디 안 인덱스). 혼자 남은 음은 길이 1 — 깃발로 그린다 */
export function beamRuns(meas: RhythmMeasure): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  const flush = () => {
    if (run.length) runs.push(run);
    run = [];
  };
  meas.events.forEach((e, i) => {
    const prev = run.length ? meas.events[run[run.length - 1]] : null;
    if (flagCount(e) === 0 || (prev && prev.group !== e.group)) flush();
    if (flagCount(e) > 0) run.push(i);
  });
  flush();
  return runs;
}

// ── 판정 ─────────────────────────

export type Verdict = 'perfect' | 'early' | 'late' | 'miss';

export interface Windows {
  /** 이 안이면 '정확' (초) */
  perfect: number;
  /** 이 안이면 맞은 것으로 (빠름·느림) */
  ok: number;
}

/** 판정 폭. 음 사이가 좁으면(빠른 16분) 옆 음과 헷갈리지 않게 줄인다 */
export function windowsFor(times: number[]): Windows {
  let gap = Infinity;
  for (let i = 1; i < times.length; i++) gap = Math.min(gap, times[i] - times[i - 1]);
  const ok = Math.min(0.11, gap * 0.45);
  return { ok, perfect: Math.min(0.045, ok * 0.5) };
}

/** 탭 하나를 아직 판정 안 된 가장 가까운 음에 붙인다. 판정 폭 밖이면 null (헛친 탭) */
export function judgeTap(times: number[], verdicts: (Verdict | null)[], tap: number, w: Windows): { index: number; verdict: Verdict; offset: number } | null {
  let best = -1;
  for (let i = 0; i < times.length; i++) {
    if (verdicts[i]) continue;
    const d = Math.abs(tap - times[i]);
    if (d <= w.ok && (best < 0 || d < Math.abs(tap - times[best]))) best = i;
  }
  if (best < 0) return null;
  const offset = tap - times[best];
  return { index: best, offset, verdict: Math.abs(offset) <= w.perfect ? 'perfect' : offset < 0 ? 'early' : 'late' };
}

/** 지나가 버린(판정 폭이 끝난) 음들 */
export function missedBy(times: number[], verdicts: (Verdict | null)[], now: number, w: Windows): number[] {
  const out: number[] = [];
  for (let i = 0; i < times.length; i++) {
    if (!verdicts[i] && times[i] + w.ok < now) out.push(i);
  }
  return out;
}

export interface RhythmSummary {
  notes: number;
  perfect: number;
  early: number;
  late: number;
  miss: number;
  /** 음이 없는 곳을 친 횟수 */
  extra: number;
  /** 0–100 */
  score: number;
  /** 맞힌 음들의 평균 어긋남(ms). 음수 = 빠르게 */
  meanMs: number;
  /** 맞힌 음들의 평균 절대 어긋남(ms) */
  spreadMs: number;
}

export const PASS_SCORE = 90;

export function summarize(verdicts: (Verdict | null)[], offsets: (number | null)[], extra: number): RhythmSummary {
  const count = (v: Verdict) => verdicts.filter((x) => x === v).length;
  const perfect = count('perfect');
  const early = count('early');
  const late = count('late');
  const notes = verdicts.length;
  const hits = offsets.filter((o, i): o is number => o !== null && verdicts[i] !== 'miss' && verdicts[i] !== null);
  const mean = hits.length ? hits.reduce((a, b) => a + b, 0) / hits.length : 0;
  const spread = hits.length ? hits.reduce((a, b) => a + Math.abs(b), 0) / hits.length : 0;
  const raw = notes ? (perfect + 0.6 * (early + late) - 0.25 * extra) / notes : 0;
  return {
    notes, perfect, early, late, extra,
    miss: notes - perfect - early - late,
    score: Math.round(Math.min(1, Math.max(0, raw)) * 100),
    meanMs: Math.round(mean * 1000),
    spreadMs: Math.round(spread * 1000),
  };
}

/** 결과 한 줄 조언 */
export function advice(s: RhythmSummary): string {
  if (s.notes && s.perfect === s.notes && !s.extra) return '완벽해요! BPM을 올리거나 다음 레벨로 가 보세요.';
  if (s.miss > s.notes / 2) return '놓친 음이 많아요. ‘먼저 듣기’로 리듬을 귀에 넣고, BPM을 10 낮춰서 다시 해 보세요.';
  if (s.extra >= 3) return '음이 없는 곳을 쳤어요. 쉼표와 긴 음에서는 손을 멈추고 속으로만 세요.';
  if (s.meanMs <= -25) return `평균 ${-s.meanMs}ms 빨랐어요. 급해지지 말고 메트로놈 소리를 끝까지 듣고 치세요.`;
  if (s.meanMs >= 25) return `평균 ${s.meanMs}ms 늦었어요. 음표를 보고 나서 치면 늦어요 — 한 박 앞을 미리 읽어 두세요.`;
  if (s.score >= PASS_SCORE) return '좋아요! 이 레벨은 통과예요.';
  return '박은 잡혔어요. 빠름·느림이 뜬 음만 골라 다시 해 보세요.';
}

/** 레벨별 최고 점수 (기록의 settings.level / settings.score) */
export function bestByLevel(results: { settings: Record<string, string | number | boolean> }[]): Map<number, number> {
  const best = new Map<number, number>();
  for (const r of results) {
    const level = Number(r.settings.level);
    const score = Number(r.settings.score);
    if (!Number.isFinite(level) || !Number.isFinite(score)) continue;
    if (score > (best.get(level) ?? -1)) best.set(level, score);
  }
  return best;
}
