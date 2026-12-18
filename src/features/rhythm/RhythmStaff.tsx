import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { TICKS_PER_BAR, TICKS_PER_BEAT, beamRuns, countLabel, flagCount, type RhythmEvent, type RhythmMeasure, type Verdict } from './rhythm';

/** 음마다의 상태: 판정 결과 또는 '지금 울리는 음'(듣기) */
export type NoteMark = Verdict | 'now' | null;

export interface TapMark {
  /** 첫 마디 시작부터의 틱 */
  tick: number;
  hit: boolean;
}

export interface RhythmStaffHandle {
  /** 재생 막대 위치(첫 마디 시작부터의 틱). null이면 숨김 */
  setPlayhead(tick: number | null): void;
}

const COLOR: Record<Exclude<NoteMark, null>, string> = {
  perfect: 'var(--green)',
  early: 'var(--accent)',
  late: 'var(--accent)',
  miss: 'var(--red)',
  now: 'var(--accent)',
};
const INK = 'var(--text)';

const STAFF_Y = 56;
const STEM_TOP = 24;
const SYSTEM_H = 124;
const PAD_L = 26;
const PAD_R = 10;

/** 쉼표 그림 (x, STAFF_Y 가운데) */
function Rest({ x, dur, color }: { x: number; dur: number; color: string }) {
  const y = STAFF_Y;
  if (dur >= 12) {
    // 4분쉼표: 지그재그 + 아래 갈고리
    return (
      <path
        d={`M${x - 3} ${y - 14} L${x + 3.5} ${y - 6} L${x - 2.5} ${y + 1} L${x + 3} ${y + 7} C${x - 4} ${y + 4} ${x - 6} ${y + 10} ${x - 1} ${y + 14}`}
        fill="none" stroke={color} strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round"
      />
    );
  }
  // 8분쉼표: 점 하나 + 비스듬한 기둥, 16분쉼표: 점 둘
  const dots = dur === 3 ? [[-3.2, -7], [-4.6, 0]] : [[-3.2, -4]];
  return (
    <g stroke={color} fill={color}>
      <path d={`M${x + 4.5} ${y - (dur === 3 ? 9 : 6)} L${x - 0.5} ${y + 11}`} strokeWidth={1.8} strokeLinecap="round" fill="none" />
      {dots.map(([dx, dy], i) => (
        <g key={i}>
          <circle cx={x + dx} cy={y + dy} r={2.5} stroke="none" />
          <path d={`M${x + dx} ${y + dy + 2} Q${x + dx + 5} ${y + dy + 2.5} ${x + dx + 7.2} ${y + dy - 2}`} strokeWidth={1.5} fill="none" strokeLinecap="round" />
        </g>
      ))}
    </g>
  );
}

/** 혼자 있는 8분·16분의 깃발 */
function Flags({ x, count, color }: { x: number; count: number; color: string }) {
  return (
    <>
      {Array.from({ length: count }, (_, k) => {
        const y = STEM_TOP + k * 8;
        return <path key={k} d={`M${x} ${y} C${x + 1} ${y + 7} ${x + 10} ${y + 9} ${x + 7} ${y + 20} C${x + 8.5} ${y + 13} ${x + 3} ${y + 10} ${x} ${y + 8} Z`} fill={color} />;
      })}
    </>
  );
}

/**
 * 한 줄짜리 리듬 악보. 음표 간격은 시간에 비례하므로 재생 막대가 같은 속도로 지나간다.
 * marks: 쳐야 하는 음(쉼표 제외) 순서대로의 상태. taps: 내가 친 자리를 악보 아래에 작은 눈금으로.
 */
export const RhythmStaff = forwardRef<RhythmStaffHandle, {
  measures: RhythmMeasure[];
  marks?: NoteMark[];
  taps?: TapMark[];
  showCounts?: boolean;
  /** 한 마디의 틱 수 (보기용 작은 악보는 12·24) */
  ticksPerMeasure?: number;
  /** 한 줄에 넣을 마디 수 — 없으면 넓이에 맞춘다 */
  perLine?: number;
  /** 넓이 고정 (보기용) */
  fixedWidth?: number;
  label: string;
}>(function RhythmStaff({ measures, marks, taps, showCounts = true, ticksPerMeasure = TICKS_PER_BAR, perLine, fixedWidth, label }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const [measured, setMeasured] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (fixedWidth || !el) return;
    setMeasured(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setMeasured(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, [fixedWidth]);
  const width = fixedWidth ?? measured;

  const per = perLine ?? (width >= 640 ? 2 : 1);
  const lines = Math.ceil(measures.length / per);
  const mw = width / per;
  const inner = mw - PAD_L - PAD_R;
  const xOf = (m: number, tick: number) => (m % per) * mw + PAD_L + (tick / ticksPerMeasure) * inner;
  const yOf = (m: number) => Math.floor(m / per) * SYSTEM_H;
  const height = lines * SYSTEM_H - (showCounts ? 0 : 26);

  const head = useRef<SVGLineElement>(null);
  const layout = useRef({ per, mw, inner, ticksPerMeasure, count: measures.length });
  layout.current = { per, mw, inner, ticksPerMeasure, count: measures.length };
  useImperativeHandle(ref, () => ({
    setPlayhead(tick) {
      const el = head.current;
      if (!el) return;
      const L = layout.current;
      if (tick === null || tick < 0 || tick >= L.count * L.ticksPerMeasure) {
        el.style.display = 'none';
        return;
      }
      const m = Math.floor(tick / L.ticksPerMeasure);
      const x = (m % L.per) * L.mw + PAD_L + ((tick - m * L.ticksPerMeasure) / L.ticksPerMeasure) * L.inner;
      const y = Math.floor(m / L.per) * SYSTEM_H;
      el.style.display = '';
      el.setAttribute('transform', `translate(${x.toFixed(1)} ${y})`);
    },
  }), []);

  let noteIndex = 0;

  return (
    <div ref={box} className="rhythm-staff" style={fixedWidth ? { width: fixedWidth } : undefined}>
      {width > 0 && (
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
          {/* 줄과 마디선 */}
          {Array.from({ length: lines }, (_, l) => {
            const inLine = Math.min(per, measures.length - l * per);
            return (
              <g key={l} transform={`translate(0 ${l * SYSTEM_H})`} stroke="var(--muted)" strokeWidth={1.2}>
                <line x1={0} x2={inLine * mw} y1={STAFF_Y} y2={STAFF_Y} />
                {Array.from({ length: inLine + 1 }, (_, i) => (
                  <line key={i} x1={Math.min(width - 0.6, Math.max(0.6, i * mw))} x2={Math.min(width - 0.6, Math.max(0.6, i * mw))} y1={STAFF_Y - 16} y2={STAFF_Y + 16} />
                ))}
              </g>
            );
          })}

          {measures.map((meas, m) => {
            const y0 = yOf(m);
            const first = noteIndex;
            const idxOf = new Map<number, number>(); // 마디 안 인덱스 → 음 순번
            meas.events.forEach((e, i) => {
              if (!e.rest) idxOf.set(i, noteIndex++);
            });
            const colorOf = (i: number) => {
              const mark = marks?.[idxOf.get(i) ?? -1];
              return mark ? COLOR[mark] : INK;
            };
            const stemX = (e: RhythmEvent) => xOf(m, e.tick) + 5.2;
            const runs = beamRuns(meas);
            const beatTicks = Array.from({ length: ticksPerMeasure / TICKS_PER_BEAT }, (_, b) => b * TICKS_PER_BEAT);
            const onsets = new Map(meas.events.map((e) => [e.tick, e]));

            return (
              <g key={m} transform={`translate(0 ${y0})`} data-first={first}>
                {/* 기둥을 잇는 줄 */}
                {runs.filter((run) => run.length > 1).map((run, k) => {
                  const ev = run.map((i) => meas.events[i]);
                  const x1 = stemX(ev[0]);
                  const x2 = stemX(ev[ev.length - 1]);
                  const second: [number, number][] = [];
                  ev.forEach((e, j) => {
                    if (flagCount(e) < 2) return;
                    const next = ev[j + 1];
                    const prev = ev[j - 1];
                    if (next && flagCount(next) >= 2) second.push([stemX(e), stemX(next)]);
                    else if (!(prev && flagCount(prev) >= 2)) second.push(j === 0 ? [stemX(e), stemX(e) + 8] : [stemX(e) - 8, stemX(e)]);
                  });
                  return (
                    <g key={`b${k}`} fill={INK}>
                      <rect x={x1 - 0.7} y={STEM_TOP} width={x2 - x1 + 1.4} height={5} />
                      {second.map(([a, b], j) => (
                        <rect key={j} x={a - 0.7} y={STEM_TOP + 8} width={b - a + 1.4} height={5} />
                      ))}
                    </g>
                  );
                })}

                {/* 셋잇단 표시 */}
                {[...new Set(meas.events.filter((e) => e.triplet).map((e) => e.group))].map((g) => {
                  const ev = meas.events.filter((e) => e.group === g);
                  const x1 = xOf(m, ev[0].tick) - 2;
                  const x2 = stemX(ev[ev.length - 1]) + 2;
                  const beamed = ev.every((e) => flagCount(e) > 0);
                  const cx = (x1 + x2) / 2;
                  return (
                    <g key={`t${g}`} stroke={INK} fill="none" strokeWidth={1.1}>
                      {!beamed && <path d={`M${x1} ${STEM_TOP - 5} V${STEM_TOP - 10} H${cx - 7} M${cx + 7} ${STEM_TOP - 10} H${x2} V${STEM_TOP - 5}`} />}
                      <text x={cx} y={STEM_TOP - 6} textAnchor="middle" fontSize={12} fontStyle="italic" fontWeight={700} fill={INK} stroke="none">3</text>
                    </g>
                  );
                })}

                {/* 음표·쉼표 */}
                {meas.events.map((e, i) => {
                  const x = xOf(m, e.tick);
                  const color = colorOf(i);
                  if (e.rest) return <Rest key={i} x={x} dur={e.dur} color="var(--text-3)" />;
                  const open = !e.triplet && e.dur >= 24;
                  const alone = runs.some((run) => run.length === 1 && run[0] === i);
                  const dotted = !e.triplet && (e.dur === 9 || e.dur === 18);
                  return (
                    <g key={i}>
                      <line x1={stemX(e)} x2={stemX(e)} y1={STAFF_Y - 1.5} y2={STEM_TOP} stroke={color} strokeWidth={1.5} />
                      <ellipse
                        cx={x} cy={STAFF_Y} rx={open ? 5.2 : 5.9} ry={open ? 3.5 : 4.2} transform={`rotate(-22 ${x} ${STAFF_Y})`}
                        fill={open ? 'var(--surface)' : color} stroke={color} strokeWidth={open ? 1.9 : 0}
                      />
                      {alone && <Flags x={stemX(e)} count={flagCount(e)} color={color} />}
                      {dotted && <circle cx={x + 10.5} cy={STAFF_Y - 4.5} r={1.8} fill={color} />}
                    </g>
                  );
                })}

                {/* 박 세기: 박의 머리는 언제나, 사이 글자는 음·쉼표가 시작하는 곳에만 */}
                {showCounts && (
                  <g fontSize={12} textAnchor="middle" fontFamily="var(--mono)">
                    {beatTicks.map((t) => {
                      const e = onsets.get(t);
                      const sounding = !!e && !e.rest;
                      return (
                        <text key={`n${t}`} x={xOf(m, t)} y={STAFF_Y + 44} fill={sounding ? 'var(--text)' : 'var(--muted)'} fontWeight={sounding ? 700 : 400}>
                          {countLabel(t)}
                        </text>
                      );
                    })}
                    {meas.events.filter((e) => e.tick % TICKS_PER_BEAT !== 0).map((e) => (
                      <text key={`c${e.tick}`} x={xOf(m, e.tick)} y={STAFF_Y + 44} fill={e.rest ? 'var(--muted)' : 'var(--text-3)'}>
                        {countLabel(e.tick, e.triplet)}
                      </text>
                    ))}
                  </g>
                )}
              </g>
            );
          })}

          {/* 내가 친 자리 */}
          {taps?.map((t, i) => {
            const m = Math.floor(t.tick / ticksPerMeasure);
            if (m < 0 || m >= measures.length) return null;
            const x = xOf(m, t.tick - m * ticksPerMeasure);
            const y = yOf(m) + STAFF_Y + 18;
            return <rect key={i} x={x - 1.25} y={y} width={2.5} height={9} rx={1.25} fill={t.hit ? 'var(--green)' : 'var(--red)'} opacity={0.9} />;
          })}

          <line ref={head} x1={0} x2={0} y1={STAFF_Y - 44} y2={STAFF_Y + 30} stroke="var(--accent)" strokeWidth={2.5} strokeLinecap="round" style={{ display: 'none' }} />
        </svg>
      )}
    </div>
  );
});
