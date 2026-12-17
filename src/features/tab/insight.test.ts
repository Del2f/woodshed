import { describe, expect, it } from 'vitest';
import { threeNpsPositions } from '../learn/patterns';
import { assignBoxes, currentAt, degreeText, guessScales, pitchedEvents, scaleBoxes, scaleById, scaleView, techLabel, topicParticle, zoomWindow } from './insight';
import { emptyTab, setNote, type TabData, type TabNote } from './model';

const STD = [40, 45, 50, 55, 59, 64];
const DROP_D = [38, 45, 50, 55, 59, 64];

/** [칸, 줄(0 = 가장 낮은 줄), 프렛, 주법?] 목록으로 한 마디짜리(16칸) 타브들을 만든다 */
function tabOf(notes: [number, number, number, Partial<TabNote>?][], strings = STD): TabData {
  const measures = Math.max(1, Math.ceil((Math.max(...notes.map((n) => n[0])) + 1) / 16));
  let tab = emptyTab(strings, 'test', 120, measures, 16);
  for (const [slot, str, fret, extra] of notes) tab = setNote(tab, Math.floor(slot / 16), slot % 16, str, { fret, ...extra });
  return tab;
}

describe('스케일 보기', () => {
  it('B 마이너 펜타토닉의 음 이름과 도수', () => {
    const v = scaleView(11, 'minorPenta');
    expect(v.title).toBe('B 마이너 펜타토닉');
    expect(v.tones.map((t) => t.name)).toEqual(['B', 'D', 'E', 'F#', 'A']);
    expect(v.tones.map((t) => t.degree)).toEqual(['1', '♭3', '4', '5', '♭7']);
    expect(v.degreeOf(64)).toBe('4');
    expect(v.degreeOf(60)).toBeNull();
    expect(v.nameOf(60)).toBe('C');
  });

  it('철자: 메이저는 플랫 쪽, 마이너는 샤프 쪽 근음', () => {
    expect(scaleView(3, 'ionian').tones.map((t) => t.name)).toEqual(['Eb', 'F', 'G', 'Ab', 'Bb', 'C', 'D']);
    expect(scaleView(8, 'aeolian').title).toBe('G# 내추럴 마이너');
    expect(scaleView(8, 'ionian').title).toBe('Ab 메이저');
  });

  it('도수 읽기와 조사', () => {
    const v = scaleView(11, 'minorPenta');
    expect(v.tones.map(degreeText)).toEqual(['근음', '♭3도(단3도)', '4도', '5도', '♭7도(단7도)']);
    expect(['E', 'F#', 'Bb', 'B'].map(topicParticle)).toEqual(['는', '은', '은', '는']);
  });

  it('블루 노트는 ♭5, 리디안의 특징음은 ♯4', () => {
    expect(scaleView(4, 'blues').tones.map((t) => t.degree)).toEqual(['1', '♭3', '4', '♭5', '5', '♭7']);
    expect(scaleView(4, 'lydian').tones[3]).toMatchObject({ degree: '♯4', name: 'A#' });
  });
});

describe('스케일 짐작', () => {
  it('B 마이너 펜타토닉 릭 (온음 벤딩 포함)', () => {
    // 2번 줄 17b19 → 15, 3번 줄 16 14, 4번 줄 16, 3번 줄 16 (B)
    const tab = tabOf([[0, 4, 17, { techs: ['bend'], bend: 2 }], [4, 4, 15], [6, 3, 16], [8, 3, 14], [10, 2, 16], [12, 3, 16]]);
    const [best] = guessScales(tab);
    expect(best).toMatchObject({ root: 11, id: 'minorPenta', cover: 1 });
  });

  it('7음을 다 쓰는 E 마이너 런은 내추럴 마이너', () => {
    const tab = tabOf([[0, 0, 0], [1, 0, 2], [2, 0, 3], [3, 1, 0], [4, 1, 2], [5, 1, 3], [6, 2, 0], [7, 2, 2], [12, 0, 0]]);
    expect(guessScales(tab)[0]).toMatchObject({ root: 4, id: 'aeolian' });
  });

  it('이끈음(G#)이 있는 A 마이너 릭은 하모닉 마이너', () => {
    // A B C D E F G# A
    const tab = tabOf([[0, 2, 7], [1, 2, 9], [2, 2, 10], [3, 3, 7], [4, 3, 9], [5, 3, 10], [6, 4, 9], [8, 4, 10]]);
    expect(guessScales(tab)[0]).toMatchObject({ root: 9, id: 'harmonicMinor' });
  });

  it('곡의 키를 알면 나란한조 사이에서 그쪽을 고른다', () => {
    // D E F# A B — B 마이너 펜타토닉과 D 메이저 펜타토닉은 같은 음. 시작·끝은 D
    const tab = tabOf([[0, 1, 5], [2, 1, 7], [4, 2, 4], [6, 2, 7], [8, 3, 4], [12, 1, 5]]);
    expect(guessScales(tab)[0]).toMatchObject({ root: 2, id: 'majorPenta' });
    expect(guessScales(tab, { tonic: 11, mode: 'minor' })[0]).toMatchObject({ root: 11, id: 'minorPenta' });
  });

  it('뮤트만 있는 타브는 짐작하지 않는다', () => {
    const tab = tabOf([[0, 0, 0, { techs: ['mute'] }]]);
    expect(pitchedEvents(tab)).toHaveLength(0);
    expect(guessScales(tab)).toEqual([]);
  });
});

describe('자리(박스)', () => {
  it('B 마이너 펜타토닉: 박스 1은 7–10프렛, 박스 4는 2–5와 14–17프렛', () => {
    const boxes = scaleBoxes(STD, 11, scaleById('minorPenta'));
    const range = (n: number) => boxes.filter((b) => b.n === n).map((b) => [b.min, b.max]);
    expect(range(1)).toEqual([[7, 10], [19, 22]]);
    expect(range(4)).toEqual([[2, 5], [14, 17]]);
    for (const b of boxes) expect(b.spots).toHaveLength(12);
  });

  it('7음 스케일의 자리는 3nps 포지션과 같다', () => {
    const boxes = scaleBoxes(STD, 7, scaleById('ionian'));
    const key = (spots: { si: number; fret: number }[]) => spots.map((s) => `${s.si}:${s.fret}`).join(' ');
    const have = new Set(boxes.map((b) => key(b.spots)));
    for (const pos of threeNpsPositions(STD, 7, scaleById('ionian').semis)) expect(have.has(key(pos))).toBe(true);
  });

  it('모든 키·튜닝에서 자리의 음은 전부 스케일 음이고 프렛은 0–24', () => {
    for (const strings of [STD, DROP_D, [35, 40, 45, 50, 55, 59, 64]]) {
      for (let root = 0; root < 12; root++) {
        for (const id of ['minorPenta', 'majorPenta', 'blues', 'aeolian', 'harmonicMinor'] as const) {
          const view = scaleView(root, id);
          const boxes = scaleBoxes(strings, root, view.def);
          expect(boxes.length).toBeGreaterThanOrEqual(view.def.boxSemis ? 5 : view.def.semis.length);
          for (const b of boxes) {
            for (const s of b.spots) {
              expect(view.has(strings[s.si] + s.fret)).toBe(true);
              expect(s.fret).toBeGreaterThanOrEqual(0);
              expect(s.fret).toBeLessThanOrEqual(24);
            }
          }
        }
      }
    }
  });

  it('릭의 음마다 치고 있는 자리를 고른다 — 이웃 자리 사이에서 흔들리지 않게', () => {
    const tab = tabOf([[0, 4, 17, { techs: ['bend'], bend: 2 }], [4, 4, 15], [6, 3, 16], [8, 3, 14], [10, 2, 16], [12, 3, 16]]);
    const events = pitchedEvents(tab);
    const boxes = assignBoxes(events, scaleBoxes(STD, 11, scaleById('minorPenta')));
    expect(boxes.map((b) => b?.n)).toEqual([4, 4, 4, 4, 4, 4]);
    expect(boxes[0]).toMatchObject({ min: 14, max: 17 });
  });
});

describe('지금 음', () => {
  it('주법 이름', () => {
    expect(techLabel({ techs: [], bend: 0, pm: false })).toBe('피킹');
    expect(techLabel({ techs: ['bend', 'vibrato'], bend: 2, pm: false })).toBe('온음 벤딩 + 비브라토');
    expect(techLabel({ techs: ['h'], bend: 0, pm: true })).toBe('해머링 + 팜뮤트');
  });

  it('그 칸에 음이 없으면 바로 앞의 음, 같은 칸의 음은 모두', () => {
    const tab = tabOf([[0, 0, 0], [0, 1, 2], [4, 2, 2], [16, 0, 3]]);
    const events = pitchedEvents(tab);
    expect(currentAt(events, 0, 0)).toEqual([0, 1]);
    expect(currentAt(events, 0, 3)).toEqual([0, 1]);
    expect(currentAt(events, 0, 9)).toEqual([2]);
    expect(currentAt(events, 1, 0)).toEqual([3]);
  });

  it('확대 범위는 자리 앞뒤 한 칸, 벤딩 도착점까지', () => {
    const box = { n: 4, spots: [], min: 14, max: 17 };
    expect(zoomWindow(box, [17])).toEqual({ start: 13, count: 6 });
    expect(zoomWindow(box, [17, 19])).toEqual({ start: 13, count: 8 });
    expect(zoomWindow(null, [0])).toEqual({ start: 0, count: 5 });
  });
});
