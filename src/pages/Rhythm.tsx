import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Switch } from '../components/controls';
import { uid } from '../lib/format';
import { useStore } from '../lib/store/StoreProvider';
import { useAsync } from '../lib/useAsync';
import { usePracticeLog } from '../lib/usePracticeLog';
import type { QuizResult } from '../lib/store/types';
import { rich } from '../features/learn/LessonBlocks';
import { RhythmAudio } from '../features/rhythm/audio';
import { RhythmStaff, type NoteMark, type RhythmStaffHandle, type TapMark } from '../features/rhythm/RhythmStaff';
import {
  BEATS_PER_BAR, CELLS, LEVELS, PASS_SCORE, RHYTHM_LESSON_ID, TICKS_PER_BEAT, advice, bestByLevel, judgeTap, levelById, makeExercise, measureOf,
  missedBy, noteTimes, summarize, windowsFor, type RhythmSummary, type Verdict, type Windows,
} from '../features/rhythm/rhythm';

const PREF_KEY = 'woodshed.rhythm';
const MEASURES = 4;
const MIN_BPM = 40;
const MAX_BPM = 160;
const clampBpm = (v: number) => Math.min(MAX_BPM, Math.max(MIN_BPM, Math.round(v)));

interface Prefs {
  level: number;
  bpm: number;
  counts: boolean;
  click: boolean;
  tapSound: boolean;
  /** 입력 보정(ms): 정확히 쳐도 계속 '느림'이 나오면 올린다 (블루투스 이어폰 등) */
  offsetMs: number;
}

function loadPrefs(): Prefs {
  const base: Prefs = { level: 1, bpm: LEVELS[0].bpm, counts: true, click: true, tapSound: true, offsetMs: 0 };
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') };
  } catch {
    return base;
  }
}

type Phase = 'idle' | 'listen' | 'play' | 'done';

interface Run {
  mode: 'listen' | 'play';
  times: number[];
  verdicts: (Verdict | null)[];
  offsets: (number | null)[];
  taps: TapMark[];
  extra: number;
  win: Windows;
  beat: number;
  end: number;
  bpm: number;
  offsetMs: number;
}

const VERDICT_TEXT: Record<Verdict, string> = { perfect: '정확', early: '빠름', late: '느림', miss: '놓침' };

/** 리듬 읽기 게임: 악보를 보고 박에 맞춰 탭 → 음마다 정확·빠름·느림 판정 */
export function Rhythm() {
  const { store, version, bump } = useStore();
  const [prefs, setPrefs] = useState(loadPrefs);
  useEffect(() => {
    try {
      localStorage.setItem(PREF_KEY, JSON.stringify(prefs));
    } catch {
      /* 무시 */
    }
  }, [prefs]);
  const level = levelById(prefs.level);
  const [exercise, setExercise] = useState(() => makeExercise(level, MEASURES));
  const times = useMemo(() => noteTimes(exercise, prefs.bpm).map((n) => n.time), [exercise, prefs.bpm]);

  const [phase, setPhase] = useState<Phase>('idle');
  const [marks, setMarks] = useState<NoteMark[]>([]);
  const [taps, setTaps] = useState<TapMark[]>([]);
  const [countIn, setCountIn] = useState<number | null>(null);
  const [flash, setFlash] = useState<{ verdict: Verdict | 'extra'; ms: number; key: number } | null>(null);
  const [summary, setSummary] = useState<RhythmSummary | null>(null);

  const audio = useRef<RhythmAudio | null>(null);
  if (!audio.current) audio.current = new RhythmAudio();
  const staff = useRef<RhythmStaffHandle>(null);
  const run = useRef<Run | null>(null);
  const raf = useRef(0);
  const pad = useRef<HTMLDivElement>(null);
  const game = useRef<HTMLDivElement>(null);
  const { start: logStart, pause: logPause } = usePracticeLog();

  const resultsQ = useAsync(() => store.listQuizResults(RHYTHM_LESSON_ID), [store, version]);
  const best = useMemo(() => bestByLevel(resultsQ.data ?? []), [resultsQ.data]);

  const halt = useCallback(() => {
    cancelAnimationFrame(raf.current);
    audio.current?.stop();
    staff.current?.setPlayhead(null);
    run.current = null;
    setCountIn(null);
    logPause();
  }, [logPause]);
  useEffect(() => () => {
    cancelAnimationFrame(raf.current);
    audio.current?.dispose();
  }, []);

  const reset = useCallback(() => {
    halt();
    setPhase('idle');
    setMarks([]);
    setTaps([]);
    setFlash(null);
    setSummary(null);
  }, [halt]);

  const finish = useCallback(() => {
    const r = run.current;
    halt();
    if (!r || r.mode === 'listen') {
      setMarks([]);
      setPhase('idle');
      return;
    }
    const verdicts = r.verdicts.map((v) => v ?? 'miss');
    const s = summarize(verdicts, r.offsets, r.extra);
    setMarks(verdicts);
    setTaps([...r.taps]);
    setSummary(s);
    setPhase('done');
    // 한 번도 치지 않은 판은 기록하지 않는다
    if (s.miss === s.notes && !r.extra) return;
    const result: QuizResult = {
      id: uid(),
      lessonId: RHYTHM_LESSON_ID,
      finishedAt: new Date().toISOString(),
      tuningLabel: '',
      settings: { level: prefs.level, bpm: r.bpm, score: s.score },
      retry: false,
      correct: s.notes - s.miss,
      total: s.notes,
      avgMs: s.spreadMs,
      items: verdicts.map((v, i) => ({ key: `n${i + 1}`, ok: v !== 'miss', ms: Math.round((r.offsets[i] ?? 0) * 1000) })),
    };
    store.addQuizResult(result).then(bump, (e) => console.error('리듬 기록 저장 실패', e));
  }, [halt, prefs.level, store, bump]);
  const finishRef = useRef(finish);
  finishRef.current = finish;

  const begin = useCallback(
    async (mode: 'listen' | 'play') => {
      halt();
      const beat = 60 / prefs.bpm;
      run.current = {
        mode,
        times,
        verdicts: times.map(() => null),
        offsets: times.map(() => null),
        taps: [],
        extra: 0,
        win: windowsFor(times),
        beat,
        end: MEASURES * BEATS_PER_BAR * beat,
        bpm: prefs.bpm,
        offsetMs: prefs.offsetMs,
      };
      setMarks([]);
      setTaps([]);
      setFlash(null);
      setSummary(null);
      setPhase(mode);
      setCountIn(1);
      if (mode === 'play') {
        logStart();
        // 스페이스바가 방금 누른 단추를 다시 누르지 않도록 초점을 탭 판으로
        pad.current?.focus({ preventScroll: true });
        // 작은 화면: 악보와 탭 판이 한 화면에 들어오게 올린다
        const top = game.current?.getBoundingClientRect().top ?? 0;
        const bottom = pad.current?.getBoundingClientRect().bottom ?? 0;
        if (top < 0 || bottom > window.innerHeight) window.scrollBy({ top: top - 12, behavior: 'smooth' });
      }
      await audio.current!.start({
        bpm: prefs.bpm,
        countInBeats: BEATS_PER_BAR,
        totalBeats: MEASURES * BEATS_PER_BAR,
        click: mode === 'listen' || prefs.click,
        notes: mode === 'listen' ? times : undefined,
      });
      let shownCount = 0;
      let shownNow = -1;
      const frame = () => {
        const r = run.current;
        if (!r) return;
        const pos = audio.current!.position();
        if (pos < 0) {
          const n = Math.min(BEATS_PER_BAR, Math.max(1, BEATS_PER_BAR - Math.ceil(-pos / r.beat) + 1));
          if (n !== shownCount) setCountIn((shownCount = n));
          staff.current?.setPlayhead(0);
        } else {
          if (shownCount) {
            shownCount = 0;
            setCountIn(null);
          }
          staff.current?.setPlayhead((pos / r.beat) * TICKS_PER_BEAT);
          if (r.mode === 'play') {
            const missed = missedBy(r.times, r.verdicts, pos, r.win);
            if (missed.length) {
              for (const i of missed) r.verdicts[i] = 'miss';
              setMarks([...r.verdicts]);
            }
          } else {
            let now = -1;
            for (let i = 0; i < r.times.length && r.times[i] <= pos + 0.01; i++) now = i;
            if (now !== shownNow) {
              shownNow = now;
              setMarks(r.times.map((_, i) => (i === now ? 'now' : null)));
            }
          }
        }
        if (pos > r.end + (r.mode === 'play' ? r.win.ok : 0)) {
          finishRef.current();
          return;
        }
        raf.current = requestAnimationFrame(frame);
      };
      raf.current = requestAnimationFrame(frame);
    },
    [halt, prefs.bpm, prefs.click, prefs.offsetMs, times, logStart],
  );

  const tap = useCallback(
    (perf: number) => {
      const r = run.current;
      if (!r || r.mode !== 'play') return;
      const t = audio.current!.position(perf) - r.offsetMs / 1000;
      if (prefs.tapSound) audio.current!.tap();
      if (t < -r.win.ok) return; // 세는 동안의 탭은 무시
      const hit = judgeTap(r.times, r.verdicts, t, r.win);
      const tick = (t / r.beat) * TICKS_PER_BEAT;
      if (hit) {
        r.verdicts[hit.index] = hit.verdict;
        r.offsets[hit.index] = hit.offset;
        r.taps.push({ tick, hit: true });
        setMarks([...r.verdicts]);
        setFlash({ verdict: hit.verdict, ms: Math.round(hit.offset * 1000), key: performance.now() });
      } else {
        r.extra += 1;
        r.taps.push({ tick, hit: false });
        setFlash({ verdict: 'extra', ms: 0, key: performance.now() });
      }
      setTaps([...r.taps]);
    },
    [prefs.tapSound],
  );

  // 키보드: 게임 중엔 스페이스·F·J가 탭, 쉬는 중엔 스페이스로 시작
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const beginRef = useRef(begin);
  beginRef.current = begin;
  const tapRef = useRef(tap);
  tapRef.current = tap;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (phaseRef.current === 'play') {
        if (key === 'escape') return finishRef.current();
        if (key === ' ' || key === 'f' || key === 'j') {
          e.preventDefault();
          if (!e.repeat) tapRef.current(e.timeStamp);
        }
        return;
      }
      if (key === ' ' && phaseRef.current !== 'listen' && !(el && el.tagName === 'BUTTON')) {
        e.preventDefault();
        if (!e.repeat) beginRef.current('play');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const setLevel = (id: number) => {
    const next = levelById(id);
    reset();
    setPrefs((p) => ({ ...p, level: next.id, bpm: next.bpm }));
    setExercise(makeExercise(next, MEASURES));
  };
  const setBpm = (v: number) => {
    reset();
    setPrefs((p) => ({ ...p, bpm: clampBpm(v) }));
  };
  const newRhythm = () => {
    reset();
    setExercise(makeExercise(level, MEASURES));
  };

  const busy = phase === 'play' || phase === 'listen';
  const nextLevel = LEVELS.find((l) => l.id === level.id + 1);
  const status = countIn
    ? { text: String(countIn), sub: phase === 'listen' ? '듣기 — 눈으로 따라가세요' : '세고 있어요…', cls: 'count' }
    : phase === 'play' && flash
      ? flash.verdict === 'extra'
        ? { text: '음이 없는 자리', sub: '', cls: 'miss' }
        : { text: VERDICT_TEXT[flash.verdict], sub: flash.verdict === 'perfect' ? '' : `${flash.ms > 0 ? '+' : ''}${flash.ms}ms`, cls: flash.verdict }
      : phase === 'play'
        ? { text: '치세요', sub: '', cls: 'idle' }
        : phase === 'listen'
          ? { text: '듣는 중', sub: '눈으로 따라가세요', cls: 'idle' }
          : null;

  return (
    <div className="page" style={{ maxWidth: 1040 }}>
      <header className="page-head">
        <div>
          <Link to="/learn" style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 15 }}>
            <Icon name="back" size={18} strokeWidth={2} />
            커리큘럼
          </Link>
          <span className="eyebrow">리듬 읽기</span>
          <h1 className="title-xl">눈으로 읽고, 박에 맞춰 치기</h1>
          <p className="lead">
            악보의 리듬을 보고 스페이스바(또는 화면의 판)를 박에 맞춰 눌러요. 음마다 정확했는지, 빨랐는지 늦었는지 바로 보여 줘요. 음높이는 없고 <b>언제 치는지</b>만 읽으면 돼요.
          </p>
        </div>
      </header>

      <section className="card lg lesson-section" aria-label="레벨">
        <div className="rhythm-levels" role="group" aria-label="레벨 고르기">
          {LEVELS.map((l) => {
            const score = best.get(l.id);
            return (
              <button key={l.id} type="button" className="rhythm-level" aria-pressed={l.id === level.id} onClick={() => setLevel(l.id)}>
                <span className="n">{l.id}</span>
                <span className="name">{l.name}</span>
                {score !== undefined && <span className={`score${score >= PASS_SCORE ? ' pass' : ''}`}>{score >= PASS_SCORE ? `✓ ${score}` : score}</span>}
              </button>
            );
          })}
        </div>
        <p>{rich(level.learn)}</p>
        {level.fresh.length > 0 && (
          <div className="rhythm-examples">
            {level.fresh.map((id) => (
              <figure key={id}>
                <RhythmStaff measures={[measureOf([id])]} ticksPerMeasure={CELLS[id].beats * TICKS_PER_BEAT} perLine={1} fixedWidth={CELLS[id].beats === 2 ? 150 : 112} label={CELLS[id].caption} />
                <figcaption>{CELLS[id].caption}</figcaption>
              </figure>
            ))}
          </div>
        )}
      </section>

      <section className="card lg" aria-label="리듬 게임" style={{ gap: 18 }}>
        <div className="drill-controls">
          <button type="button" className="play-btn md accent" aria-label={phase === 'play' ? '멈춤 (Esc)' : '시작 (Space)'} onClick={() => (phase === 'play' ? finish() : begin('play'))}>
            <Icon name={phase === 'play' ? 'pause' : 'play'} size={22} />
          </button>
          <button type="button" className="btn sm" onClick={() => (phase === 'listen' ? reset() : begin('listen'))} disabled={phase === 'play'}>
            {phase === 'listen' ? '듣기 멈춤' : '먼저 듣기'}
          </button>
          <button type="button" className="btn sm" onClick={newRhythm} disabled={busy}>새 리듬</button>
          <div className="drill-bpm" role="group" aria-label="BPM">
            <button type="button" className="icon-btn" aria-label="BPM 5 내리기" style={{ width: 36, height: 36 }} disabled={busy} onClick={() => setBpm(prefs.bpm - 5)}>−</button>
            <input
              className="input mono" type="number" min={MIN_BPM} max={MAX_BPM} aria-label="BPM" disabled={busy} key={prefs.bpm} defaultValue={prefs.bpm}
              onBlur={(e) => { const v = Number(e.target.value); if (v && clampBpm(v) !== prefs.bpm) setBpm(v); }}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
            />
            <button type="button" className="icon-btn" aria-label="BPM 5 올리기" style={{ width: 36, height: 36 }} disabled={busy} onClick={() => setBpm(prefs.bpm + 5)}>+</button>
            <span className="muted" style={{ fontSize: 13 }}>BPM</span>
          </div>
          <label className="drill-switch">
            <Switch label="박 세기 표시" checked={prefs.counts} onChange={(v) => setPrefs((p) => ({ ...p, counts: v }))} /> 박 세기
          </label>
          <label className="drill-switch">
            <Switch label="메트로놈" checked={prefs.click} onChange={(v) => { reset(); setPrefs((p) => ({ ...p, click: v })); }} /> 메트로놈
          </label>
          <label className="drill-switch">
            <Switch label="탭 소리" checked={prefs.tapSound} onChange={(v) => setPrefs((p) => ({ ...p, tapSound: v }))} /> 탭 소리
          </label>
        </div>

        <div ref={game} style={{ minWidth: 0 }}>
          <RhythmStaff ref={staff} measures={exercise} marks={marks} taps={taps} showCounts={prefs.counts} label={`레벨 ${level.id} ${level.name} 리듬 ${MEASURES}마디`} />
        </div>

        <div
          ref={pad}
          className={`rhythm-pad${phase === 'play' ? ' live' : ''}${status ? ` ${status.cls}` : ''}`}
          role="button"
          tabIndex={0}
          aria-label={phase === 'play' ? '탭' : '시작'}
          onPointerDown={(e) => {
            e.preventDefault();
            if (phase === 'play') tap(e.timeStamp);
            else if (phase !== 'listen') begin('play');
          }}
        >
          {status ? (
            <>
              <strong key={flash?.key}>{status.text}</strong>
              {status.sub && <span className="mono">{status.sub}</span>}
            </>
          ) : phase === 'done' && summary ? (
            <>
              <strong className={summary.score >= PASS_SCORE ? 'pass' : undefined}>{summary.score}점</strong>
              <span>다시 하려면 여기를 누르거나 스페이스바</span>
            </>
          ) : (
            <>
              <strong>시작</strong>
              <span>여기를 누르거나 스페이스바 — 네 박을 세어 준 다음 시작해요</span>
            </>
          )}
        </div>

        {phase === 'done' && summary && (
          <div className="rhythm-result" aria-live="polite">
            <div className="chips" style={{ gap: 8 }}>
              <span className="chip good">정확 {summary.perfect}</span>
              <span className="chip warn">빠름 {summary.early}</span>
              <span className="chip warn">느림 {summary.late}</span>
              <span className="chip bad">놓침 {summary.miss}</span>
              {summary.extra > 0 && <span className="chip bad">헛친 탭 {summary.extra}</span>}
              {summary.notes > summary.miss && (
                <span className="chip">평균 {summary.meanMs === 0 ? '0' : `${summary.meanMs > 0 ? '+' : ''}${summary.meanMs}`}ms</span>
              )}
            </div>
            <p style={{ margin: 0, fontSize: 15, lineHeight: 1.6, color: 'var(--text-2)' }}>{advice(summary)}</p>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>
              악보 아래 작은 눈금이 내가 친 자리예요. 음표보다 왼쪽이면 빨랐고, 오른쪽이면 늦었어요.
            </p>
            <div className="chips" style={{ gap: 8 }}>
              <button type="button" className="btn sm" onClick={() => begin('play')}>같은 리듬 다시</button>
              <button type="button" className="btn sm" onClick={newRhythm}>새 리듬</button>
              {summary.score >= PASS_SCORE && prefs.bpm + 10 <= MAX_BPM && (
                <button type="button" className="btn sm" onClick={() => setBpm(prefs.bpm + 10)}>BPM +10</button>
              )}
              {summary.score >= PASS_SCORE && nextLevel && (
                <button type="button" className="btn sm primary" onClick={() => setLevel(nextLevel.id)}>다음 레벨: {nextLevel.name}</button>
              )}
            </div>
          </div>
        )}
      </section>

      <section className="card" aria-label="도움말과 보정" style={{ gap: 12 }}>
        <h2 className="title-s">읽는 법 · 보정</h2>
        <ul className="lesson-list">
          <li>주황 막대가 음표에 닿는 순간에 쳐요. 키보드는 <b>스페이스바</b>나 <b>F · J</b>, 휴대폰은 큰 판을 누르면 돼요.</li>
          <li>초록 = 정확, 주황 = 조금 빠르거나 느림, 빨강 = 놓침. {PASS_SCORE}점이 넘으면 통과(✓)예요.</li>
          <li>처음 보는 리듬은 ‘먼저 듣기’로 소리를 듣고, 입으로 박을 세면서(1 e & a) 따라 하면 빨리 익어요.</li>
        </ul>
        <label style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 14 }}>
          입력 보정
          <input
            className="input mono" type="number" min={-200} max={300} step={5} value={prefs.offsetMs} disabled={busy} style={{ width: 92, minHeight: 36 }}
            onChange={(e) => setPrefs((p) => ({ ...p, offsetMs: Math.min(300, Math.max(-200, Math.round(Number(e.target.value) || 0))) }))}
          />
          ms
          <span className="muted" style={{ fontSize: 13 }}>정확히 쳐도 계속 ‘느림’이면 올리고, 계속 ‘빠름’이면 내리세요 (블루투스 이어폰은 보통 100–200).</span>
        </label>
      </section>
    </div>
  );
}
