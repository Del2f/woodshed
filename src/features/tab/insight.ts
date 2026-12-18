/**
 * 타브 분석 보기 — 타브에 적힌 음만 보고 스케일을 짐작하고, 지금 치는 음이
 * 그 스케일의 몇 도인지, 지판의 어느 자리(박스)인지 알려 준다.
 */

import { NOTE_NAMES, spell } from '../../lib/theory';
import { toEvents, type PlayEvent, type TabData } from './model';

export type ScaleId =
  | 'minorPenta' | 'majorPenta' | 'blues' | 'aeolian' | 'ionian' | 'dorian' | 'phrygian' | 'lydian' | 'mixolydian' | 'locrian'
  | 'harmonicMinor' | 'phrygianDominant';

export interface ScaleDef {
  id: ScaleId;
  name: string;
  semis: number[];
  /** 각 음이 근음에서 몇 '글자' 위인지 (철자·도수 이름용) */
  steps: number[];
  /** 자리(박스)를 만들 때 쓰는 음. 블루스는 마이너 펜타토닉 박스에 블루 노트를 얹는다 */
  boxSemis?: number[];
  minor: boolean;
  /** 짐작할 때의 기본 점수 — 흔한 스케일일수록 높다 */
  prior: number;
}

const S7 = [0, 1, 2, 3, 4, 5, 6];

export const SCALES: ScaleDef[] = [
  { id: 'minorPenta', name: '마이너 펜타토닉', semis: [0, 3, 5, 7, 10], steps: [0, 2, 3, 4, 6], minor: true, prior: 3 },
  { id: 'aeolian', name: '내추럴 마이너', semis: [0, 2, 3, 5, 7, 8, 10], steps: S7, minor: true, prior: 2 },
  { id: 'ionian', name: '메이저', semis: [0, 2, 4, 5, 7, 9, 11], steps: S7, minor: false, prior: 2 },
  { id: 'majorPenta', name: '메이저 펜타토닉', semis: [0, 2, 4, 7, 9], steps: [0, 1, 2, 4, 5], minor: false, prior: 1 },
  { id: 'blues', name: '블루스', semis: [0, 3, 5, 6, 7, 10], steps: [0, 2, 3, 4, 4, 6], boxSemis: [0, 3, 5, 7, 10], minor: true, prior: 1 },
  { id: 'dorian', name: '도리안', semis: [0, 2, 3, 5, 7, 9, 10], steps: S7, minor: true, prior: 0.5 },
  { id: 'phrygian', name: '프리지안', semis: [0, 1, 3, 5, 7, 8, 10], steps: S7, minor: true, prior: 0.5 },
  { id: 'mixolydian', name: '믹솔리디안', semis: [0, 2, 4, 5, 7, 9, 10], steps: S7, minor: false, prior: 0.5 },
  { id: 'harmonicMinor', name: '하모닉 마이너', semis: [0, 2, 3, 5, 7, 8, 11], steps: S7, minor: true, prior: 0 },
  { id: 'phrygianDominant', name: '프리지안 도미넌트', semis: [0, 1, 4, 5, 7, 8, 10], steps: S7, minor: false, prior: -1 },
  { id: 'lydian', name: '리디안', semis: [0, 2, 4, 6, 7, 9, 11], steps: S7, minor: false, prior: 0 },
  { id: 'locrian', name: '로크리안', semis: [0, 1, 3, 5, 6, 8, 10], steps: S7, minor: true, prior: -3 },
];

/** 손으로 고른 스케일 (릭에 저장) */
export interface ScaleChoice {
  root: number;
  id: ScaleId;
}

export const scaleById = (id: string | null | undefined) => SCALES.find((s) => s.id === id) ?? SCALES[0];

const pc12 = (n: number) => ((n % 12) + 12) % 12;

// 근음 철자: 마이너 계열은 C#·F#·G#, 메이저 계열은 Db·Ab 쪽이 읽기 쉽다
const MINOR_ROOTS = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
const MAJOR_ROOTS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MAJOR_SEMIS = [0, 2, 4, 5, 7, 9, 11];

/** 반음 수 → 우리말 음정 이름 */
const INTERVAL_KO = ['근음', '단2도', '2도', '단3도', '3도', '4도', '감5도', '5도', '단6도', '6도', '단7도', '7도'];

/** 도수마다의 한 줄 성격 (도수 표기 기준) */
const DEGREE_HINT: Record<string, string> = {
  '1': '집 같은 음이에요. 여기서 프레이즈를 끝내면 가장 안정적으로 들려요.',
  '♭2': '근음 바로 위 반음 — 어둡고 긴장된 색을 내요.',
  '2': '부드럽게 지나가는 음이에요. 근음이나 3도로 이어 주면 자연스러워요.',
  '♭3': '마이너의 어두운 색을 정하는 음이에요.',
  '3': '메이저의 밝은 색을 정하는 음이에요.',
  '4': '살짝 떠 있는 음이에요. 오래 머물기보다 3도나 5도로 풀어 주세요.',
  '♯4': '리디안의 떠 있는 듯한 색을 내는 음이에요.',
  '♭5': '블루 노트 — 짧게 스치면 블루지한 맛이 나요.',
  '5': '근음 다음으로 단단한 음이에요. 길게 끌어도 안전해요.',
  '♭6': '마이너의 슬픈 색을 더하는 음이에요.',
  '6': '마이너에서는 밝은 빛을, 메이저에서는 편안함을 더하는 음이에요.',
  '♭7': '블루지한 긴장을 주는 음이에요. 근음으로 올라가고 싶어 해요.',
  '7': '근음 바로 아래 반음 — 근음으로 강하게 끌려가는 이끈음이에요.',
};

export interface ScaleView {
  root: number;
  rootName: string;
  def: ScaleDef;
  /** 'B 마이너 펜타토닉' */
  title: string;
  /** 스케일 음들 (근음부터): 음 이름과 도수 */
  tones: { pc: number; name: string; degree: string; ko: string }[];
  has(pc: number): boolean;
  nameOf(pc: number): string;
  /** 스케일 안의 음이면 도수 ('1', '♭3' …), 밖이면 null */
  degreeOf(pc: number): string | null;
}

export function scaleView(root: number, id: ScaleId | string): ScaleView {
  const def = scaleById(id);
  const r = pc12(root);
  const rootName = (def.minor ? MINOR_ROOTS : MAJOR_ROOTS)[r];
  const tones = def.semis.map((s, i) => {
    const step = def.steps[i];
    const diff = s - MAJOR_SEMIS[step];
    const degree = (diff < 0 ? '♭'.repeat(-diff) : '♯'.repeat(diff)) + String(step + 1);
    return { pc: (r + s) % 12, name: spell(rootName, s, step), degree, ko: INTERVAL_KO[s] };
  });
  const byPc = new Map(tones.map((t) => [t.pc, t]));
  return {
    root: r,
    rootName,
    def,
    title: `${rootName} ${def.name}`,
    tones,
    has: (pc) => byPc.has(pc12(pc)),
    nameOf: (pc) => byPc.get(pc12(pc))?.name ?? NOTE_NAMES[pc12(pc)],
    degreeOf: (pc) => byPc.get(pc12(pc))?.degree ?? null,
  };
}

export const degreeHint = (degree: string) => DEGREE_HINT[degree] ?? '';

/** 도수를 읽기 좋게: '근음', '4도', '♭3도(단3도)' — 우리말 이름이 같으면 한 번만 */
export function degreeText(tone: { degree: string; ko: string }): string {
  if (tone.degree === '1') return '근음';
  const plain = `${tone.degree}도`;
  return tone.ko === plain ? plain : `${plain}(${tone.ko})`;
}

/** 음 이름 뒤의 조사: E는 / F#은 (샵·플랫으로 끝나면 받침이 있다) */
export const topicParticle = (noteName: string) => (/[#b]$/.test(noteName) ? '은' : '는');

// ── 스케일 짐작 ─────────────────────────

export interface KeyHint {
  tonic: number;
  mode: 'major' | 'minor';
}

export interface ScaleGuess {
  root: number;
  id: ScaleId;
  score: number;
  /** 타브의 음 중 스케일 안에 있는 비율 (0–1, 길이 가중) */
  cover: number;
}

/** 소리가 나는 음들 (뮤트 제외) */
export function pitchedEvents(tab: TabData): PlayEvent[] {
  return toEvents(tab).filter((e) => !e.techs.includes('mute'));
}

/**
 * 타브의 음으로 스케일을 짐작한다. 좋은 순서로 최대 limit개.
 * - 음이 스케일 안에 많이 들어갈수록, 스케일 음을 남김없이 쓸수록 (5음만 쓰면 펜타토닉)
 * - 근음이 길고 자주, 처음·끝·가장 낮은 음으로 나올수록
 * - 곡의 키를 알면 그 키 쪽으로
 */
export function guessScales(tab: TabData, hint?: KeyHint | null, limit = 4): ScaleGuess[] {
  const events = pitchedEvents(tab);
  if (!events.length) return [];
  const beat = 60 / tab.bpm;
  const w = new Array<number>(12).fill(0);
  for (const e of events) {
    const weight = 0.5 + Math.min(2, e.dur / beat);
    w[pc12(e.midi)] += weight;
    if (e.techs.includes('bend') && e.bend) w[pc12(e.midi + e.bend)] += weight * 0.5;
  }
  const total = w.reduce((a, b) => a + b, 0);
  const first = pc12(events[0].midi);
  const last = pc12(events[events.length - 1].midi);
  const lowest = pc12(events.reduce((a, e) => (e.midi < a.midi ? e : a)).midi);

  const out: ScaleGuess[] = [];
  for (let root = 0; root < 12; root++) {
    for (const def of SCALES) {
      const pcs = def.semis.map((s) => (root + s) % 12);
      const inside = pcs.reduce((a, pc) => a + w[pc], 0);
      const unused = pcs.filter((pc) => w[pc] === 0).length;
      let score = (100 * inside) / total - 4 * unused + (30 * w[root]) / total + (10 * w[(root + 7) % 12]) / total + def.prior;
      if (last === root) score += 6;
      if (first === root) score += 3;
      if (lowest === root) score += 3;
      if (hint && pc12(hint.tonic) === root && (hint.mode === 'minor') === def.minor) score += 12;
      out.push({ root, id: def.id, score, cover: inside / total });
    }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, limit);
}

// ── 자리(박스) ─────────────────────────

export interface Box {
  /** 몇 번째 자리인지 (1 = 가장 낮은 줄에서 근음으로 시작) */
  n: number;
  spots: { si: number; fret: number }[];
  min: number;
  max: number;
}

/**
 * 지판 전체의 자리들. 5음 스케일은 줄마다 두 음(펜타토닉 박스 5개), 7음 스케일은 줄마다 세 음(3nps 7개).
 * 같은 모양이 12프렛 위에 또 나오므로 지판 안에 들어가는 것은 모두 돌려준다 (낮은 프렛부터).
 */
export function scaleBoxes(strings: number[], root: number, def: ScaleDef, maxFret = 24): Box[] {
  const semis = def.boxSemis ?? def.semis;
  const count = semis.length;
  const per = count <= 5 ? 2 : 3;
  const out: Box[] = [];
  for (let start = 0; start < count; start++) {
    let deg = start;
    let midi = strings[0] + pc12(root + semis[start] - strings[0]);
    const base: { si: number; fret: number }[] = [];
    for (let si = 0; si < strings.length; si++) {
      for (let k = 0; k < per; k++) {
        if (base.length) {
          const next = (deg + 1) % count;
          midi += pc12(semis[next] - semis[deg]) || 12;
          deg = next;
        }
        base.push({ si, fret: midi - strings[si] });
      }
    }
    for (const shift of [-12, 0, 12, 24]) {
      const spots = base.map((s) => ({ si: s.si, fret: s.fret + shift }));
      const frets = spots.map((s) => s.fret);
      const min = Math.min(...frets);
      const max = Math.max(...frets);
      if (min >= 0 && max <= maxFret) out.push({ n: start + 1, spots, min, max });
    }
  }
  return out.sort((a, b) => a.min - b.min || a.n - b.n);
}

/**
 * 음마다 어느 자리에서 치고 있는지. 앞뒤 세 음까지 같이 보고 가장 많이 겹치는 자리를 고른다
 * (한 음만 보면 이웃한 두 자리에 모두 들어가서 자리가 왔다 갔다 한다).
 */
export function assignBoxes(events: PlayEvent[], boxes: Box[]): (Box | null)[] {
  if (!boxes.length) return events.map(() => null);
  const keys = boxes.map((b) => new Set(b.spots.map((s) => `${s.si}:${s.fret}`)));
  const out: (Box | null)[] = [];
  let prev = -1;
  events.forEach((e, i) => {
    let best = -1;
    let bestScore = -Infinity;
    boxes.forEach((b, bi) => {
      let score = 0;
      for (let j = Math.max(0, i - 3); j <= Math.min(events.length - 1, i + 3); j++) {
        const x = events[j];
        const wgt = j === i ? 2 : 1;
        if (keys[bi].has(`${x.str}:${x.fret}`)) score += wgt;
        else if (x.fret >= b.min - 1 && x.fret <= b.max + 1) score += wgt * 0.4;
      }
      score -= Math.abs((b.min + b.max) / 2 - e.fret) * 0.02;
      if (bi === prev) score += 0.3;
      if (score > bestScore) {
        bestScore = score;
        best = bi;
      }
    });
    prev = best;
    out.push(boxes[best]);
  });
  return out;
}

// ── 지금 음 ─────────────────────────

const BEND_KO: Record<number, string> = { 1: '반음', 2: '온음', 3: '1음 반', 4: '2음' };

/** 주법 이름. 아무 표시가 없으면 '피킹' */
export function techLabel(e: Pick<PlayEvent, 'techs' | 'bend' | 'pm'>): string {
  const parts: string[] = [];
  const t = e.techs;
  if (t.includes('tap')) parts.push('태핑');
  if (t.includes('h')) parts.push('해머링');
  if (t.includes('p')) parts.push('풀링');
  if (t.includes('slideUp')) parts.push('슬라이드 업');
  if (t.includes('slideDown')) parts.push('슬라이드 다운');
  if (t.includes('bend')) parts.push(`${BEND_KO[e.bend] ?? ''} 벤딩`.trim());
  if (t.includes('vibrato')) parts.push('비브라토');
  if (t.includes('harmonic')) parts.push('하모닉스');
  if (t.includes('mute')) parts.push('뮤트');
  if (e.pm) parts.push('팜뮤트');
  return parts.length ? parts.join(' + ') : '피킹';
}

/**
 * (마디, 칸)에서 울리고 있는 음들의 인덱스 — 그 칸에 음이 없으면 바로 앞의 음.
 * 아직 아무 음도 안 나왔으면 첫 음.
 */
export function currentAt(events: PlayEvent[], m: number, s: number): number[] {
  if (!events.length) return [];
  let at = -1;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.measure < m || (e.measure === m && e.slot <= s)) at = i;
    else break;
  }
  if (at < 0) at = 0;
  const { measure, slot } = events[at];
  const out: number[] = [];
  events.forEach((e, i) => {
    if (e.measure === measure && e.slot === slot) out.push(i);
  });
  return out;
}

/** 지판 확대 범위: 자리 앞뒤로 한 칸, 지금 음(과 벤딩 도착점)이 밖에 있으면 거기까지 */
export function zoomWindow(box: Box | null, frets: number[], minCount = 5, maxFret = 24): { start: number; count: number } {
  let lo = box ? box.min : Math.min(...frets);
  let hi = box ? box.max : Math.max(...frets);
  for (const f of frets) {
    lo = Math.min(lo, f);
    hi = Math.max(hi, f);
  }
  let start = Math.max(0, lo - 1);
  let end = Math.min(maxFret, hi + 1);
  while (end - start + 1 < minCount) {
    if (end < maxFret) end++;
    else if (start > 0) start--;
    else break;
  }
  return { start, count: end - start + 1 };
}
