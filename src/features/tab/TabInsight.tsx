import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FN_LABEL, chordTones, parseChord } from '../../lib/theory';
import {
  SCALES, assignBoxes, currentAt, degreeHint, degreeText, guessScales, pitchedEvents, scaleBoxes, scaleView, techLabel, topicParticle, zoomWindow,
  type Box, type KeyHint, type ScaleChoice, type ScaleId, type ScaleView,
} from './insight';
import { measureStarts, slotSeconds, type PlayEvent, type TabData } from './model';

const PREF_KEY = 'woodshed.insight';
const OPEN_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MARKERS = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
const ROOT_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

function loadOpen(): boolean {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}').open !== false;
  } catch {
    return true;
  }
}

/** 지판 전체 미니맵: 스케일 음은 작은 점, 지금 자리는 테두리, 지금 음은 흰 점 */
function NeckMap({ strings, view, box, now, maxFret }: { strings: number[]; view: ScaleView; box: Box | null; now: PlayEvent[]; maxFret: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const n = strings.length;
  const gap = 7;
  const top = 10;
  const bottom = top + (n - 1) * gap;
  const cell = width / (maxFret + 1);
  const x = (f: number) => (f + 0.5) * cell;
  const y = (si: number) => top + (n - 1 - si) * gap;
  const inBox = new Set(box?.spots.map((s) => `${s.si}:${s.fret}`));
  const numbers = [...MARKERS].filter((f) => f <= maxFret);
  if (!numbers.includes(1)) numbers.unshift(1);

  return (
    <div ref={ref} className="neck-map">
      {width > 0 && (
        <svg width={width} height={bottom + 26} role="img" aria-label={`지판 전체에서 ${view.title}${box ? `, 지금 자리 ${box.min}–${box.max}프렛` : ''}`}>
          {strings.map((_, si) => (
            <line key={si} x1={cell} x2={width} y1={y(si)} y2={y(si)} stroke="#4a4038" strokeWidth={1} />
          ))}
          {Array.from({ length: maxFret + 1 }, (_, f) => (
            <line key={f} x1={(f + 1) * cell} x2={(f + 1) * cell} y1={top} y2={bottom} stroke={f === 0 ? '#d8d2ca' : '#3a322c'} strokeWidth={f === 0 ? 2.5 : 1} />
          ))}
          {box && (
            <rect
              x={box.min * cell + 1.5} y={top - 6} width={(box.max - box.min + 1) * cell - 3} height={bottom - top + 12} rx={7}
              fill="var(--accent-soft)" stroke="var(--accent)" strokeWidth={1.5}
            />
          )}
          {strings.map((open, si) =>
            Array.from({ length: maxFret + 1 }, (_, f) => {
              const pc = (open + f) % 12;
              if (!view.has(pc)) return null;
              const root = pc === view.root;
              const lit = inBox.has(`${si}:${f}`);
              return <circle key={`${si}:${f}`} cx={x(f)} cy={y(si)} r={root ? 2.7 : 2} fill={root ? 'var(--accent)' : lit ? '#e5e5ea' : '#6b625a'} />;
            }),
          )}
          {now.map((e, i) => (
            <circle key={i} cx={x(e.fret)} cy={y(e.str)} r={4.5} fill="#f5f5f7" stroke="var(--accent)" strokeWidth={2} />
          ))}
          {numbers.map((f) => (
            <text key={f} x={x(f)} y={bottom + 20} textAnchor="middle" fontSize={11} fontFamily="var(--mono)" fill={box && f >= box.min && f <= box.max ? 'var(--accent-text)' : 'var(--muted)'}>
              {f}
            </text>
          ))}
        </svg>
      )}
    </div>
  );
}

type DotKind = 'now' | 'target' | 'root' | 'box' | 'faint';

const DOT: Record<DotKind, { background: string; color: string; borderColor: string; borderStyle?: string }> = {
  now: { background: '#F5F5F7', color: '#000', borderColor: 'var(--accent)' },
  target: { background: '#1B140F', color: '#FFB340', borderColor: '#FF9F0A', borderStyle: 'dashed' },
  root: { background: '#FF9F0A', color: '#000', borderColor: 'transparent' },
  box: { background: '#1B140F', color: '#E5E5EA', borderColor: '#8E8E93' },
  faint: { background: '#1B140F', color: '#8E8E93', borderColor: 'transparent' },
};

/** 지금 자리만 크게: 스케일 음 이름, 근음은 주황, 지금 음은 흰색, 벤딩 도착점은 점선 */
function ZoomBoard({ strings, view, box, now, start, count }: { strings: number[]; view: ScaleView; box: Box | null; now: PlayEvent[]; start: number; count: number }) {
  const order = strings.map((_, si) => si).reverse();
  const cols = `28px repeat(${count}, minmax(0, 1fr))`;
  const minWidth = 46 * count + 28;
  const inBox = new Set(box?.spots.map((s) => `${s.si}:${s.fret}`));
  const nowKeys = new Set(now.map((e) => `${e.str}:${e.fret}`));
  const targets = new Set(now.filter((e) => e.techs.includes('bend') && e.bend).map((e) => `${e.str}:${e.fret + e.bend}`));
  const frets = Array.from({ length: count }, (_, i) => start + i);

  return (
    <div style={{ overflowX: 'auto', paddingBottom: 4 }}>
      <div className="fretboard insight-board" style={{ minWidth }} role="img" aria-label={`${start}–${start + count - 1}프렛 확대`}>
        {order.map((si) => (
          <div key={si} className="fb-row" style={{ gridTemplateColumns: cols }}>
            <span className="fb-string">{si === strings.length - 1 ? OPEN_NAMES[strings[si] % 12].toLowerCase() : OPEN_NAMES[strings[si] % 12]}</span>
            {frets.map((f) => {
              const key = `${si}:${f}`;
              const pc = (strings[si] + f) % 12;
              const kind: DotKind | null = nowKeys.has(key)
                ? 'now'
                : targets.has(key)
                  ? 'target'
                  : !view.has(pc)
                    ? null
                    : pc === view.root
                      ? 'root'
                      : inBox.has(key)
                        ? 'box'
                        : 'faint';
              return (
                <div key={f} className={`fb-cell${f === 0 ? ' open' : ''}`} style={{ backgroundSize: `100% ${1 + (strings.length - 1 - si) * 0.45}px` }}>
                  {kind && (
                    <span key={kind} className={`fb-dot${kind === 'now' ? ' now' : ''}`} style={DOT[kind]}>
                      {view.nameOf(pc)}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div className="fb-row fb-nums" style={{ gridTemplateColumns: cols, minWidth }}>
        <span />
        {frets.map((f) => (
          <span key={f} className={MARKERS.has(f) ? 'mark' : undefined}>{f === 0 ? '개방' : f}</span>
        ))}
      </div>
    </div>
  );
}

/**
 * 분석 보기: 이 타브가 어떤 스케일인지, 지금 치는 음이 지판의 어느 자리에서 스케일의 몇 도인지.
 * pos는 재생 중이면 재생 위치, 멈췄으면 커서. chosen이 없으면 스케일을 타브의 음으로 짐작한다.
 */
export function TabInsight({
  tab, pos, playing, hint, chosen, onChoose, chordAt,
}: {
  tab: TabData;
  pos: { m: number; s: number; str?: number } | null;
  playing: boolean;
  /** 곡의 키를 알면 짐작에 쓴다 */
  hint?: KeyHint | null;
  chosen?: ScaleChoice | null;
  /** 없으면 스케일 고르기를 숨긴다 (보기 전용) */
  onChoose?: (c: ScaleChoice | null) => void;
  /** 타브 시각(초) → 그때 원곡의 코드 이름 */
  chordAt?: (tabTime: number) => string | null;
}) {
  const [open, setOpen] = useState(loadOpen);
  useEffect(() => {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify({ open }));
    } catch {
      /* 무시 */
    }
  }, [open]);

  const events = useMemo(() => pitchedEvents(tab), [tab]);
  const guesses = useMemo(() => guessScales(tab, hint), [tab, hint?.tonic, hint?.mode]);
  const active = chosen ?? (guesses[0] ? { root: guesses[0].root, id: guesses[0].id } : null);
  const view = useMemo(() => (active ? scaleView(active.root, active.id) : null), [active?.root, active?.id]);
  const boxes = useMemo(() => (view ? scaleBoxes(tab.tuning, view.root, view.def) : []), [tab.tuning, view]);
  const assigned = useMemo(() => assignBoxes(events, boxes), [events, boxes]);

  if (!view || !events.length) {
    return (
      <section className="card insight" aria-label="분석 보기">
        <h2 className="title-s">분석 보기</h2>
        <p className="muted" style={{ margin: 0, fontSize: 14 }}>타브에 음을 적으면 어떤 스케일인지, 지판의 어느 자리인지 여기에 보여 줘요.</p>
      </section>
    );
  }

  const idx = currentAt(events, pos?.m ?? 0, pos?.s ?? 0);
  const now = idx.map((i) => events[i]);
  // 여러 줄을 같이 치면 커서가 있는 줄, 없으면 가장 높은 줄을 대표로
  const mainIdx = idx.find((i) => events[i].str === pos?.str) ?? idx[idx.length - 1];
  const main = events[mainIdx];
  const box = assigned[mainIdx];
  const win = zoomWindow(box, now.flatMap((e) => (e.techs.includes('bend') && e.bend ? [e.fret, e.fret + e.bend] : [e.fret])));
  const maxFret = Math.max(22, ...events.map((e) => e.fret + (e.techs.includes('bend') ? e.bend : 0)));

  const degree = view.degreeOf(main.midi);
  const tone = view.tones.find((t) => t.degree === degree);
  const bendTo = main.techs.includes('bend') && main.bend ? main.midi + main.bend : null;
  const bendDegree = bendTo !== null ? view.tones.find((t) => t.pc === bendTo % 12) : null;
  const guess = guesses.find((g) => g.root === view.root && g.id === view.def.id);
  const cover = guess ? Math.round(guess.cover * 100) : null;
  const unit = (view.def.boxSemis ?? view.def.semis).length <= 5 ? '박스' : '포지션';
  const total = (view.def.boxSemis ?? view.def.semis).length;

  const time = measureStarts(tab)[main.measure] + main.slot * slotSeconds(tab, tab.measures[main.measure]);
  const chordLabel = chordAt?.(time) ?? null;
  const chord = chordLabel ? parseChord(chordLabel) : null;
  const chordTone = chord ? chordTones(chord).find((t) => t.pc === main.midi % 12) : null;

  return (
    <section className="card lg insight" aria-label="분석 보기">
      <div className="card-head" style={{ alignItems: 'center' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <span className="eyebrow" style={{ fontSize: 13 }}>분석 보기{chosen ? ' · 직접 고름' : ''}</span>
          <h2 className="title-m">{view.title}</h2>
        </div>
        <div className="insight-head-side">
          {box && (
            <span className="insight-box">
              <b>{unit} {box.n}<small> / {total}</small></b>
              <span className="mono">{box.min}–{box.max}프렛</span>
            </span>
          )}
          <button type="button" className="btn sm" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? '접기' : '펼치기'}</button>
        </div>
      </div>

      {open && (
        <>
          <NeckMap strings={tab.tuning} view={view} box={box} now={now} maxFret={maxFret} />

          <div className="insight-now" aria-live={playing ? 'off' : 'polite'}>
            <div><small>자리</small><b>{tab.tuning.length - main.str}번 줄 · {main.fret === 0 ? '개방' : `${main.fret}프렛`}</b></div>
            <div><small>음</small><b className="note">{view.nameOf(main.midi)}</b></div>
            <div><small>스케일에서</small><b>{tone ? `${tone.degree === '1' ? '근음' : `${tone.degree}도`}` : '밖의 음'}</b></div>
            <div><small>주법</small><b>{techLabel(main)}</b></div>
            {chordLabel && chordLabel !== 'N' && <div><small>코드</small><b>{chordLabel}</b></div>}
          </div>

          <ZoomBoard strings={tab.tuning} view={view} box={box} now={now} start={win.start} count={win.count} />

          <div className="insight-tones" role="group" aria-label="스케일 음">
            {view.tones.map((t) => (
              <span key={t.pc} className={`${t.pc === main.midi % 12 ? 'on' : ''}${t.degree === '1' ? ' root' : ''}`}>
                <b>{t.name}</b>
                <small>{t.degree === '1' ? '근음' : t.degree}</small>
              </span>
            ))}
          </div>

          <div className="insight-explain">
            <p>
              {tone ? (
                <>
                  <b>{tone.name}</b>{topicParticle(tone.name)} {view.title}의 <b>{degreeText(tone)}</b>. {degreeHint(tone.degree)}
                </>
              ) : (
                <>
                  <b>{view.nameOf(main.midi)}</b>{topicParticle(view.nameOf(main.midi))} {view.title} <b>밖의 음</b>이에요. 스케일 음 사이를 잇는 경과음으로 짧게 지나가면 긴장감을 줘요.
                </>
              )}
            </p>
            {bendTo !== null && (
              <p>
                {techLabel({ techs: ['bend'], bend: main.bend, pm: false })}으로 <b>{view.nameOf(bendTo)}</b>
                {bendDegree ? `(${bendDegree.degree === '1' ? '근음' : `${bendDegree.degree}도`})` : '(스케일 밖)'}까지 올려요 — 지판의 점선 자리가 도착하는 음높이예요.
              </p>
            )}
            {chord && (
              <p>
                {chordTone
                  ? <>지금 코드 <b>{chord.label}</b>의 <b>{FN_LABEL[chordTone.fn]}</b>이라 반주와 딱 맞물리는 코드톤이에요.</>
                  : <>지금 코드 <b>{chord.label}</b>의 구성음은 아니에요 — 코드톤으로 가는 길목의 음이에요.</>}
              </p>
            )}
          </div>

          <div className="insight-foot">
            <span className="muted" style={{ fontSize: 13 }}>
              {cover !== null && (cover >= 85 ? `타브의 음 ${cover}%가 이 스케일 안에 있어요.` : `딱 맞는 스케일은 아니에요 (타브의 음 ${cover}%만 들어가요).`)}
              {' '}주황 = 근음, 흰색 = 지금 음.
            </span>
            {onChoose && (
              <span className="insight-pick">
                <select className="select" aria-label="근음" value={view.root} onChange={(e) => onChoose({ root: Number(e.target.value), id: view.def.id })}>
                  {ROOT_NAMES.map((name, pc) => (
                    <option key={pc} value={pc}>{name}</option>
                  ))}
                </select>
                <select className="select" aria-label="스케일" value={view.def.id} onChange={(e) => onChoose({ root: view.root, id: e.target.value as ScaleId })}>
                  {SCALES.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
                {chosen && <button type="button" className="btn sm" onClick={() => onChoose(null)}>자동으로</button>}
              </span>
            )}
          </div>
        </>
      )}
    </section>
  );
}
