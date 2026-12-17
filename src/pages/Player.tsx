import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import WaveSurfer from 'wavesurfer.js';
import RegionsPlugin, { type Region } from 'wavesurfer.js/dist/plugins/regions.esm.js';
import TimelinePlugin from 'wavesurfer.js/dist/plugins/timeline.esm.js';
import MinimapPlugin from 'wavesurfer.js/dist/plugins/minimap.esm.js';
import { Icon } from '../components/Icon';
import { Segmented, Switch } from '../components/controls';
import { useStore } from '../lib/store/StoreProvider';
import { useAsync } from '../lib/useAsync';
import {
  displayFileName,
  filePickerSupported,
  forgetSongFile,
  pickAudioFiles,
  rememberSessionFile,
  requestFolderAccess,
  resolveSongFile,
} from '../lib/audioFolder';
import { formatTime, formatTimePrecise, KEY_OPTIONS, keyLabel, uid } from '../lib/format';
import { anchoredScroll, clampZoom, markerStride, nudge, sliderToZoom, zoomToSlider, type NudgeStep } from '../features/player/zoom';
import { relativeDay, tileColor } from '../lib/songs';
import { TUNINGS, type LoopSection, type Song, type SongAnalysis } from '../lib/store/types';
import { clampRate, DEFAULT_TRAINER, MAX_RATE, MIN_RATE, rateAfterLoop, type TrainerConfig } from '../features/player/speedTrainer';
import { AnalyzeCard, ChordPanel } from '../features/analysis/AnalysisPanels';
import { TUNING_PRESETS } from '../features/tuner/pitch';
import { analyzeWithEngine, useEngine } from '../lib/engine';
import { deleteStems, hasStems, loadStem } from '../lib/stemCache';
import { barAt, parseKey, segmentAt, snapToBeat } from '../lib/theory';
import { measuresForRange, newLick } from '../features/licks/licks';

type Source = 'original' | 'guitar' | 'no_guitar';

const REGION_COLOR = 'rgba(255, 159, 10, 0.16)';
const SPEED_PRESETS = [0.5, 0.7, 0.85, 1, 1.1];
const VOLUME_KEY = 'woodshed.volume';
function readVolume(): number {
  try {
    const v = Number(localStorage.getItem(VOLUME_KEY));
    return Number.isFinite(v) && localStorage.getItem(VOLUME_KEY) !== null ? Math.min(1, Math.max(0, v)) : 1;
  } catch {
    return 1;
  }
}
/** 이 시간 이상 연습했을 때만 기록 (초) */
const MIN_SESSION = 15;
/** 오래 켜 두면 중간중간 나눠서 저장 (초) */
const CHUNK_SESSION = 300;

type FileState = 'loading' | 'ok' | 'need-permission' | 'missing';
interface Range {
  start: number;
  end: number;
}

export function PlayerLanding() {
  const { store, version } = useStore();
  const songsQ = useAsync(() => store.listSongs(), [store, version]);
  const songs = songsQ.data ?? [];
  const sorted = [...songs].sort((a, b) => (b.lastPracticedAt ?? '').localeCompare(a.lastPracticedAt ?? ''));
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <span className="eyebrow">플레이어</span>
          <h1 className="title-xl">어떤 곡을 열까요?</h1>
        </div>
      </div>
      {songs.length === 0 && !songsQ.loading ? (
        <div className="empty">
          <Icon name="library" size={32} />
          <strong style={{ fontSize: 18 }}>라이브러리에 곡이 없어요</strong>
          <Link to="/" className="btn light">
            라이브러리로
          </Link>
        </div>
      ) : (
        <section className="card">
          {sorted.map((s) => (
            <Link key={s.id} to={`/player/${s.id}`} className="file-row" style={{ color: 'var(--text)' }}>
              <span
                style={{ width: 40, height: 40, borderRadius: 10, display: 'grid', placeItems: 'center', fontWeight: 700, background: tileColor(s.id).bg, color: tileColor(s.id).fg, flex: 'none' }}
              >
                {s.musicalKey ?? '—'}
              </span>
              <span className="name" style={{ fontWeight: 600 }}>
                {s.title}
              </span>
              <span className="muted" style={{ fontSize: 13 }}>
                {s.lastPracticedAt ? relativeDay(s.lastPracticedAt) : '연습 전'}
              </span>
            </Link>
          ))}
        </section>
      )}
    </div>
  );
}

export function Player() {
  const { songId = '' } = useParams();
  const navigate = useNavigate();
  const { store, bump } = useStore();
  const songQ = useAsync(() => store.getSong(songId), [store, songId]);
  const loopsQ = useAsync(() => store.listLoops(songId), [store, songId]);

  const [song, setSong] = useState<Song | null>(null);
  const [loops, setLoops] = useState<LoopSection[]>([]);
  useEffect(() => {
    if (songQ.data !== undefined) setSong(songQ.data);
  }, [songQ.data]);
  useEffect(() => {
    if (loopsQ.data) setLoops(loopsQ.data);
  }, [loopsQ.data]);

  // ── 음원 파일 찾기 ──
  const [file, setFile] = useState<File | null>(null);
  const [fileState, setFileState] = useState<FileState>('loading');
  const [permHandle, setPermHandle] = useState<FileSystemHandle | null>(null);
  const fileName = song?.fileName;

  const resolve = useCallback(async () => {
    if (!fileName) return;
    const r = await resolveSongFile(fileName);
    if (r.status === 'ok') {
      setFile(r.file);
      setFileState('ok');
    } else if (r.status === 'need-permission') {
      setPermHandle(r.handle);
      setFileState('need-permission');
    } else {
      setFileState('missing');
    }
  }, [fileName]);

  useEffect(() => {
    setFile(null);
    setFileState('loading');
    resolve();
  }, [resolve]);

  const allowFolder = async () => {
    if (permHandle && (await requestFolderAccess(permHandle))) resolve();
  };
  const pickManually = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    rememberSessionFile(f);
    setFile(f);
    setFileState('ok');
  };
  /** 파일을 다시 골라 곡에 연결 — 다음 방문부터는 묻지 않고 열린다 */
  const relinkFile = async () => {
    const [path] = await pickAudioFiles(false);
    if (!path || !song) return;
    const old = song.fileName;
    await patchSong({ fileName: path });
    await forgetSongFile(old);
  };

  // ── 분석 결과 (로컬 엔진) ──
  const engine = useEngine();
  const analysisQ = useAsync(() => store.getAnalysis(songId), [store, songId]);
  const [analysis, setAnalysis] = useState<SongAnalysis | null>(null);
  useEffect(() => {
    if (analysisQ.data !== undefined) setAnalysis(analysisQ.data);
  }, [analysisQ.data]);
  const [job, setJob] = useState<{ step: string; progress: number; error: string | null } | null>(null);
  const [snap, setSnap] = useState(true);
  const [source, setSource] = useState<Source>('original');
  const [sourceError, setSourceError] = useState<string | null>(null);
  const beatsRef = useRef<number[]>([]);
  const snapRef = useRef(snap);
  beatsRef.current = analysis?.beats ?? [];
  snapRef.current = snap && !!analysis;

  const fileUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => {
    if (fileUrl) URL.revokeObjectURL(fileUrl);
  }, [fileUrl]);
  /** 브라우저에 저장해 둔 분리 트랙 (blob URL). 재생 중에는 엔진과 통신하지 않는다. */
  const [stemSrc, setStemSrc] = useState<{ key: string; url: string } | null>(null);
  const [stemProgress, setStemProgress] = useState<number | null>(null);
  const stemKey = source !== 'original' && analysis ? `${analysis.fileHash}/${source}` : null;
  // 분리 트랙을 받는 동안에는 원곡을 계속 틀어 두고, 준비되면 그 순간의 위치에서 바꿔 끼운다
  const playUrl = stemKey && stemSrc?.key === stemKey ? stemSrc.url : fileUrl;

  // ── 재생 상태 ──
  const waveEl = useRef<HTMLDivElement>(null);
  const wsRef = useRef<WaveSurfer | null>(null);
  const regionsRef = useRef<RegionsPlugin | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState(1);
  /** 0–1. 이 브라우저에 기억해 둔다 */
  const [volume, setVolume] = useState(readVolume);
  const [muted, setMuted] = useState(false);
  /** 오른쪽 아래 카드: 분석 / 곡 정보 */
  const [sideTab, setSideTab] = useState<'analysis' | 'info'>('analysis');
  const seekTo = useCallback((t: number) => wsRef.current?.setTime(t), []);
  const [loopOn, setLoopOn] = useState(false);
  const [range, setRange] = useState<Range | null>(null);
  const [activeLoopId, setActiveLoopId] = useState<string | null>(null);
  const [loopCount, setLoopCount] = useState(0);
  const [trainer, setTrainer] = useState<TrainerConfig>(DEFAULT_TRAINER);
  const [pendingStart, setPendingStart] = useState<number | null>(null);

  // 이벤트 핸들러에서 최신 값을 읽기 위한 ref
  const rateRef = useRef(rate);
  const loopOnRef = useRef(loopOn);
  const rangeRef = useRef(range);
  const trainerRef = useRef(trainer);
  const loopCountRef = useRef(0);
  const pendingLoopIdRef = useRef<string | null>(null);
  const activeLoopIdRef = useRef<string | null>(null);
  /** 음원을 바꿔 끼울 때(원곡 ↔ 분리 트랙) 이어서 재생할 위치·구간 */
  const resumeRef = useRef<{ time: number; playing: boolean; range: Range | null } | null>(null);
  const restoringRef = useRef(false);

  // ── 확대·축소 ──
  const minimapEl = useRef<HTMLDivElement>(null);
  const markersRef = useRef<RegionsPlugin | null>(null);
  const chordLaneRef = useRef<RegionsPlugin | null>(null);
  /** 0 = 전체 보기, 그 외 = 1초당 픽셀 */
  const [zoom, setZoom] = useState(0);
  const zoomRef = useRef(0);
  zoomRef.current = zoom;
  /** 전체 보기일 때의 1초당 픽셀 (창 크기·곡 길이에 따라 바뀜) */
  const [fitPx, setFitPx] = useState(0);
  const [nudgeStep, setNudgeStep] = useState<NudgeStep>(0.01);
  loopOnRef.current = loopOn;
  rangeRef.current = range;
  trainerRef.current = trainer;
  activeLoopIdRef.current = activeLoopId;

  useEffect(() => {
    rateRef.current = rate;
    wsRef.current?.setPlaybackRate(rate, true);
  }, [rate]);

  const volumeRef = useRef(volume);
  volumeRef.current = muted ? 0 : volume;
  useEffect(() => {
    wsRef.current?.setVolume(muted ? 0 : volume);
    try {
      localStorage.setItem(VOLUME_KEY, String(volume));
    } catch {
      /* 저장 못 해도 이번 재생에는 반영됨 */
    }
  }, [volume, muted]);

  // ── 연습 시간 기록 ──
  const storeRef = useRef(store);
  const songRef = useRef(song);
  storeRef.current = store;
  songRef.current = song;
  const practice = useRef({ startedAt: null as string | null, playStart: 0, accum: 0 });
  const deleting = useRef(false);
  const pendingSession = useRef(Promise.resolve());

  const flushPractice = useCallback(async () => {
    if (deleting.current) return;
    const p = practice.current;
    if (p.playStart) {
      p.accum += (performance.now() - p.playStart) / 1000;
      p.playStart = wsRef.current?.isPlaying() ? performance.now() : 0;
    }
    const s = songRef.current;
    if (p.accum < MIN_SESSION || !p.startedAt || !s) return pendingSession.current;
    const session = { id: uid(), songId: s.id, startedAt: p.startedAt, durationSec: Math.round(p.accum) };
    p.accum = 0;
    p.startedAt = p.playStart ? new Date().toISOString() : null;
    const updated: Song = { ...s, lastPracticedAt: new Date().toISOString(), lastLoopId: activeLoopIdRef.current ?? s.lastLoopId };
    songRef.current = updated;
    setSong(updated);
    const target = storeRef.current;
    pendingSession.current = pendingSession.current.then(async () => {
      await target.addSession(session);
      await target.updateSong(updated);
      bump();
    }).catch((e) => console.error('연습 기록 저장 실패', e));
    return pendingSession.current;
  }, [bump]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushPractice();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flushPractice);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flushPractice);
      void flushPractice();
    };
  }, [flushPractice]);

  const onLoopComplete = useCallback(() => {
    loopCountRef.current += 1;
    setLoopCount(loopCountRef.current);
    const next = rateAfterLoop(rateRef.current, loopCountRef.current, trainerRef.current);
    if (next !== rateRef.current) setRate(next);
  }, []);

  // ── WaveSurfer ──
  useEffect(() => {
    if (!playUrl || !waveEl.current || !minimapEl.current) return;
    const regions = RegionsPlugin.create();
    const markers = RegionsPlugin.create(); // 마디선 전용 — 반복 구간과 섞이지 않게 따로
    const chordLane = RegionsPlugin.create(); // 파형 위 코드 이름 줄
    const ws = WaveSurfer.create({
      container: waveEl.current,
      url: playUrl,
      height: 150,
      waveColor: '#48484A',
      progressColor: '#8E8E93',
      cursorColor: '#F5F5F7',
      cursorWidth: 2,
      barWidth: 2,
      barGap: 2,
      barRadius: 2,
      normalize: true,
      autoScroll: true,
      autoCenter: true,
      plugins: [
        regions,
        markers,
        chordLane,
        TimelinePlugin.create({
          height: 18,
          formatTimeCallback: (s) => (Math.abs(s - Math.round(s)) < 1e-6 ? formatTime(s) : formatTimePrecise(s)),
          style: { fontSize: '11px', color: '#C7C7CC' },
        }),
        MinimapPlugin.create({
          container: minimapEl.current,
          height: 36,
          waveColor: '#8E8E93',
          progressColor: '#C7C7CC',
          cursorColor: '#F5F5F7',
          overlayColor: 'rgba(255, 159, 10, 0.32)',
          barWidth: 1,
          barGap: 1,
          normalize: true,
        }),
      ],
    });
    wsRef.current = ws;
    regionsRef.current = regions;
    markersRef.current = markers;
    chordLaneRef.current = chordLane;
    const disableDrag = regions.enableDragSelection({ color: REGION_COLOR });

    const applyRegion = (r: Region) => setRange({ start: r.start, end: r.end });

    ws.on('ready', (d) => {
      setDuration(d);
      setReady(true);
      ws.setPlaybackRate(rateRef.current, true);
      ws.setVolume(volumeRef.current);
      // 트랙을 바꿔 끼워도 확대 배율 유지
      if (zoomRef.current > 0) ws.zoom(zoomRef.current);
      const resume = resumeRef.current;
      resumeRef.current = null;
      if (resume) {
        if (resume.range) {
          restoringRef.current = true;
          regions.addRegion({ ...resume.range, color: REGION_COLOR, drag: true, resize: true });
        }
        ws.setTime(resume.time);
        if (resume.playing) ws.play();
      }
      const s = songRef.current;
      if (s && !s.durationSec) {
        const updated = { ...s, durationSec: Math.round(d) };
        songRef.current = updated;
        setSong(updated);
        storeRef.current.updateSong(updated).catch(console.error);
      }
    });
    ws.on('timeupdate', (t) => {
      setCurrent(t);
      const r = rangeRef.current;
      if (loopOnRef.current && r && ws.isPlaying() && t >= r.end) {
        ws.setTime(r.start);
        onLoopComplete();
      }
    });
    ws.on('play', () => {
      setPlaying(true);
      const r = rangeRef.current;
      const t = ws.getCurrentTime();
      if (loopOnRef.current && r && (t < r.start || t >= r.end - 0.05)) ws.setTime(r.start);
      const p = practice.current;
      p.startedAt ??= new Date().toISOString();
      p.playStart = performance.now();
    });
    ws.on('pause', () => {
      setPlaying(false);
      const p = practice.current;
      if (p.playStart) {
        p.accum += (performance.now() - p.playStart) / 1000;
        p.playStart = 0;
      }
      if (p.accum >= CHUNK_SESSION) flushPractice();
    });
    // 구간 끝이 곡 끝과 겹치면 timeupdate보다 finish가 먼저 와서 재생이 멈춘다
    ws.on('finish', () => {
      const r = rangeRef.current;
      if (!loopOnRef.current || !r) return;
      ws.setTime(r.start);
      ws.play();
      onLoopComplete();
    });

    // 분리 트랙을 불러오지 못하면 원곡으로 되돌린다 (엔진이 꺼졌을 때 등)
    ws.on('error', () => {
      if (playUrl !== fileUrl) {
        setSourceError('분리된 트랙을 불러오지 못했어요. 분석 엔진이 켜져 있는지 확인해 주세요.');
        setSource('original');
      }
    });

    regions.on('region-created', (r) => {
      regions.getRegions().forEach((o) => o !== r && o.remove());
      applyRegion(r);
      if (restoringRef.current) {
        restoringRef.current = false; // 트랙 교체로 다시 그린 구간 — 반복 상태는 그대로
        return;
      }
      setActiveLoopId(pendingLoopIdRef.current);
      pendingLoopIdRef.current = null;
      setLoopOn(true);
      setPendingStart(null);
      loopCountRef.current = 0;
      setLoopCount(0);
    });
    regions.on('region-update', applyRegion);
    regions.on('region-updated', (r) => {
      // 마디에 맞추기: 드래그를 놓으면 양 끝을 가장 가까운 박으로
      if (snapRef.current && beatsRef.current.length) {
        const start = snapToBeat(r.start, beatsRef.current);
        let end = snapToBeat(r.end, beatsRef.current);
        if (end <= start) end = r.end;
        if (start !== r.start || end !== r.end) r.setOptions({ start, end });
      }
      applyRegion(r);
      setActiveLoopId(null); // 저장된 구간을 움직이면 '수정됨' 상태
    });

    return () => {
      disableDrag();
      ws.destroy();
      wsRef.current = null;
      regionsRef.current = null;
      markersRef.current = null;
      chordLaneRef.current = null;
      setReady(false);
      setPlaying(false);
    };
  }, [playUrl, fileUrl, onLoopComplete, flushPractice]);

  const captureResume = useCallback(() => {
    const ws = wsRef.current;
    resumeRef.current = { time: ws?.getCurrentTime() ?? 0, playing: ws?.isPlaying() ?? false, range: rangeRef.current };
  }, []);

  const switchSource = useCallback(
    (next: Source) => {
      setSourceError(null);
      // 원곡으로는 바로 바꾼다. 분리 트랙은 준비된 순간(아래 effect)에 위치를 잡는다.
      if (next === 'original') captureResume();
      setSource(next);
    },
    [captureResume],
  );

  // 분리 트랙: 브라우저에 저장돼 있으면 바로, 없으면 엔진에서 한 번 받아 저장한 뒤 재생
  useEffect(() => {
    if (!stemKey || !analysis || source === 'original' || stemSrc?.key === stemKey) return;
    let alive = true;
    setStemProgress(0);
    loadStem(analysis.fileHash, source, (p) => alive && setStemProgress(p))
      .then((blob) => {
        if (!alive) return;
        captureResume();
        const url = URL.createObjectURL(blob);
        setStemSrc((prev) => {
          // 이전 트랙은 새 트랙으로 바뀐 뒤에 정리 (재생 중인 주소를 바로 지우면 소리가 끊긴다)
          if (prev) setTimeout(() => URL.revokeObjectURL(prev.url), 3000);
          return { key: stemKey, url };
        });
        setStemProgress(null);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setStemProgress(null);
        setSourceError(
          e instanceof TypeError
            ? '분리 트랙이 아직 이 브라우저에 없어요. 처음 한 번은 분석 엔진을 켜 둔 상태에서 받아야 해요.'
            : e instanceof Error
              ? e.message
              : String(e),
        );
        setSource('original');
      });
    return () => {
      alive = false;
    };
  }, [stemKey, source, analysis, stemSrc?.key, captureResume]);

  // 분석에 분리 트랙이 있으면 미리 받아 둔다 — 엔진을 꺼도 기타만·기타 빼고를 들을 수 있게
  const [stemsSaved, setStemsSaved] = useState(false);
  useEffect(() => {
    const a = analysis;
    if (!a?.stems.length) return;
    let alive = true;
    (async () => {
      if (await hasStems(a.fileHash, a.stems)) {
        if (alive) setStemsSaved(true);
        return;
      }
      if (!engine.online) return;
      try {
        for (const name of a.stems) await loadStem(a.fileHash, name);
        if (alive) setStemsSaved(true);
      } catch {
        /* 실제로 고를 때 다시 시도하고 그때 오류를 보여 준다 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [analysis, engine.online]);

  // 떠날 때 blob 주소 정리
  const stemSrcRef = useRef(stemSrc);
  stemSrcRef.current = stemSrc;
  useEffect(() => () => {
    if (stemSrcRef.current) URL.revokeObjectURL(stemSrcRef.current.url);
  }, []);

  const snapT = (t: number) => (snapRef.current && beatsRef.current.length ? snapToBeat(t, beatsRef.current) : t);

  // 전체 보기 배율 = 파형 너비 / 곡 길이. 창 크기가 바뀌면 다시 잰다.
  useEffect(() => {
    const el = waveEl.current;
    if (!el || !duration) return;
    const measure = () => setFitPx(el.clientWidth / duration);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [duration]);

  /** 배율을 바꾸되 anchorX(파형 안 x 좌표)에 있던 시각은 제자리에 */
  const applyZoom = useCallback((pxPerSec: number, anchorX?: number) => {
    const ws = wsRef.current;
    const el = waveEl.current;
    const d = ws?.getDuration() ?? 0;
    if (!ws || !el || !d) return;
    const width = el.clientWidth;
    const fit = width / d;
    const cur = zoomRef.current > 0 ? zoomRef.current : fit;
    const x = anchorX ?? width / 2;
    const t = (ws.getScroll() + x) / cur;
    const next = clampZoom(pxPerSec, fit);
    const z = next <= fit * 1.001 ? 0 : next;
    zoomRef.current = z;
    setZoom(z);
    ws.zoom(z || fit);
    ws.setScroll(anchoredScroll(t, x, next));
  }, []);

  const zoomBy = useCallback(
    (factor: number) => {
      const d = wsRef.current?.getDuration() ?? 0;
      const fit = d && waveEl.current ? waveEl.current.clientWidth / d : 1;
      applyZoom((zoomRef.current || fit) * factor);
    },
    [applyZoom],
  );

  /** 반복 구간이 화면에 꽉 차게 (여백 7%씩) — 구간이 없으면 전체 보기 */
  const zoomToLoop = useCallback(() => {
    const ws = wsRef.current;
    const el = waveEl.current;
    const r = rangeRef.current;
    if (!ws || !el) return;
    if (!r) {
      applyZoom(0);
      return;
    }
    const len = r.end - r.start;
    const next = clampZoom(el.clientWidth / (len * 1.14), el.clientWidth / ws.getDuration());
    zoomRef.current = next;
    setZoom(next);
    ws.zoom(next);
    ws.setScroll(Math.max(0, (r.start - len * 0.07) * next));
  }, [applyZoom]);

  // Ctrl(⌘) + 휠, 트랙패드 핀치로 마우스 위치를 중심으로 확대·축소. 그냥 휠은 페이지 스크롤.
  useEffect(() => {
    const el = waveEl.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const d = wsRef.current?.getDuration() ?? 0;
      if (!d) return;
      const fit = el.clientWidth / d;
      const x = e.clientX - el.getBoundingClientRect().left;
      applyZoom((zoomRef.current || fit) * Math.exp(-e.deltaY * 0.004), x);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [applyZoom]);

  // 마디선과 번호 (분석된 곡만). 배율에 따라 번호 간격을 조절한다.
  const pxPerSec = zoom || fitPx;
  useEffect(() => {
    const markers = markersRef.current;
    if (!markers || !ready) return;
    markers.clearRegions();
    const downbeats = analysis?.downbeats ?? [];
    if (downbeats.length < 2 || !pxPerSec) return;
    const barSec = (downbeats[downbeats.length - 1] - downbeats[0]) / (downbeats.length - 1);
    const stride = markerStride(barSec * pxPerSec);
    downbeats.forEach((t, i) => {
      const labelled = i % stride === 0;
      const content = document.createElement('span');
      content.className = 'bar-label';
      // 파형은 Shadow DOM 안에 그려져 전역 CSS가 닿지 않으므로 직접 스타일을 준다
      content.style.cssText =
        "display:block;padding:2px 4px;font:600 10px 'JetBrains Mono',ui-monospace,monospace;color:#A1A1A6;pointer-events:none;";
      content.textContent = labelled ? String(i + 1) : '';
      markers.addRegion({ start: t, color: labelled ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.12)', drag: false, resize: false, content });
    });
  }, [ready, analysis?.downbeats, pxPerSec, playUrl]);

  // 파형 위 코드 줄 — 확대·스크롤을 그대로 따라가도록 영역(region)으로 그린다. 좁으면 이름을 생략
  useEffect(() => {
    const lane = chordLaneRef.current;
    if (!lane || !ready) return;
    lane.clearRegions();
    if (!analysis?.chords.length || !pxPerSec) return;
    for (const seg of analysis.chords) {
      if (seg.label === 'N') continue;
      const wide = (seg.end - seg.start) * pxPerSec >= 30;
      const content = document.createElement('span');
      // 파형은 Shadow DOM 안이라 전역 CSS가 닿지 않는다 — 마디 번호 아래 줄에 작은 이름표로
      content.style.cssText =
        "display:block;margin:17px 0 0 3px;padding:1px 5px;width:max-content;max-width:calc(100% - 6px);overflow:hidden;border-radius:5px;background:rgba(255,159,10,0.16);font:700 11px -apple-system,'Pretendard',sans-serif;color:#FFB340;pointer-events:none;";
      content.textContent = wide ? seg.label : '';
      if (!wide) content.style.background = 'transparent';
      lane.addRegion({ start: seg.start, end: seg.end, color: 'rgba(0,0,0,0)', drag: false, resize: false, content });
    }
  }, [ready, analysis?.chords, pxPerSec, playUrl]);

  /** 반복 구간의 시작(A)·끝(B)을 한 칸씩 옮긴다 */
  const nudgeEdge = useCallback(
    (edge: 'start' | 'end', dir: 1 | -1) => {
      const region = regionsRef.current?.getRegions()[0];
      if (!region) return;
      const d = wsRef.current?.getDuration() ?? Infinity;
      let start = region.start;
      let end = region.end;
      if (edge === 'start') start = Math.min(nudge(start, dir, nudgeStep, beatsRef.current), end - 0.05);
      else end = Math.min(d, Math.max(nudge(end, dir, nudgeStep, beatsRef.current), start + 0.05));
      region.setOptions({ start, end });
      setRange({ start, end });
      setActiveLoopId(null);
    },
    [nudgeStep],
  );

  const loadLoop = useCallback((l: LoopSection) => {
    const regions = regionsRef.current;
    const ws = wsRef.current;
    if (!regions || !ws) return;
    regions.clearRegions();
    pendingLoopIdRef.current = l.id;
    regions.addRegion({ start: l.start, end: l.end, color: REGION_COLOR, drag: true, resize: true });
    setRate(clampRate(l.speed));
    ws.setTime(l.start);
  }, []);

  // 마지막으로 연습한 구간 복원
  const restored = useRef(false);
  useEffect(() => {
    if (!ready || restored.current || !loopsQ.data || !song) return;
    restored.current = true;
    const last = loopsQ.data.find((l) => l.id === song.lastLoopId);
    if (last) loadLoop(last);
  }, [ready, loopsQ.data, song, loadLoop]);

  // ── 조작 ──
  const togglePlay = useCallback(() => wsRef.current?.playPause(), []);
  const seekBy = useCallback((d: number) => {
    const ws = wsRef.current;
    if (ws) ws.setTime(Math.max(0, Math.min(ws.getDuration(), ws.getCurrentTime() + d)));
  }, []);
  const toStart = useCallback(() => {
    const ws = wsRef.current;
    if (ws) ws.setTime(rangeRef.current && loopOnRef.current ? rangeRef.current.start : 0);
  }, []);
  const clearLoop = useCallback(() => {
    regionsRef.current?.clearRegions();
    setRange(null);
    setActiveLoopId(null);
    setLoopOn(false);
    setPendingStart(null);
  }, []);

  const markA = useCallback(() => {
    const ws = wsRef.current;
    if (!ws) return;
    const t = snapT(ws.getCurrentTime());
    const region = regionsRef.current?.getRegions()[0];
    if (region && t < region.end) {
      region.setOptions({ start: t });
      setRange({ start: t, end: region.end });
      setActiveLoopId(null);
    } else {
      regionsRef.current?.clearRegions();
      setRange(null);
      setPendingStart(t);
    }
  }, []);
  const markB = useCallback(() => {
    const ws = wsRef.current;
    const regions = regionsRef.current;
    if (!ws || !regions) return;
    const t = snapT(ws.getCurrentTime());
    const region = regions.getRegions()[0];
    if (pendingStart !== null && t > pendingStart + 0.2) {
      regions.addRegion({ start: pendingStart, end: t, color: REGION_COLOR, drag: true, resize: true });
    } else if (region && t > region.start) {
      region.setOptions({ end: t });
      setRange({ start: region.start, end: t });
      setActiveLoopId(null);
    }
  }, [pendingStart]);

  // 키보드 단축키
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target instanceof HTMLElement ? e.target : document.body;
      if (el.closest('input, select, textarea, [contenteditable="true"]') || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === ' ') {
        if (el.closest('button')) return; // 버튼 포커스 중 스페이스는 버튼 기본 동작
        e.preventDefault();
        togglePlay();
      } else if (k === 'l') setLoopOn((v) => !v);
      else if (k === 'arrowleft') seekBy(-5);
      else if (k === 'arrowright') seekBy(5);
      else if (k === '[') setRate((r) => clampRate(r - 0.05));
      else if (k === ']') setRate((r) => clampRate(r + 0.05));
      else if (k === 'arrowup' || k === 'arrowdown') {
        e.preventDefault();
        setMuted(false);
        setVolume((v) => Math.round(Math.min(1, Math.max(0, v + (k === 'arrowup' ? 0.05 : -0.05))) * 100) / 100);
      } else if (k === 'm') setMuted((m) => !m);
      else if (k === 'a') markA();
      else if (k === 'b') markB();
      else if (k === 'home' || k === '0') toStart();
      else if (k === '=' || k === '+') zoomBy(1.6);
      else if (k === '-' || k === '_') zoomBy(1 / 1.6);
      else if (k === 'z') {
        if (zoomRef.current > 0) applyZoom(0);
        else zoomToLoop();
      } else return;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, seekBy, markA, markB, toStart, zoomBy, applyZoom, zoomToLoop]);

  // ── 저장 ──
  const [loopName, setLoopName] = useState('');
  const saveLoop = async () => {
    if (!range || !song) return;
    const loop: LoopSection = {
      id: uid(),
      songId: song.id,
      name: loopName.trim() || `구간 ${formatTime(range.start)}–${formatTime(range.end)}`,
      start: range.start,
      end: range.end,
      speed: rate,
      createdAt: new Date().toISOString(),
    };
    await store.upsertLoop(loop);
    setLoops((ls) => [...ls, loop].sort((a, b) => a.start - b.start));
    setActiveLoopId(loop.id);
    setLoopName('');
  };
  // 지금 구간을 릭으로: 원곡 구간·속도를 붙여 빈 타브를 만들고 바로 에디터로
  const saveAsLick = async () => {
    if (!range || !song) return;
    const bpm = song.bpm ?? analysis?.bpm ?? null;
    const lick = newLick({
      title: loopName.trim() || activeLoop?.name || `${song.title} ${formatTime(range.start)}`,
      songId: song.id,
      source: { start: range.start, end: range.end, speed: rate },
      tuningLabel: song.tuning,
      bpm,
      measures: measuresForRange(range.start, range.end, analysis?.downbeats ?? null, bpm),
    });
    await store.upsertLick(lick);
    bump();
    navigate(`/tabs/${lick.id}`);
  };
  const updateLoopSpeed = async (l: LoopSection) => {
    const updated = { ...l, speed: rate, start: range?.start ?? l.start, end: range?.end ?? l.end };
    await store.upsertLoop(updated);
    setLoops((ls) => ls.map((x) => (x.id === l.id ? updated : x)));
    setActiveLoopId(l.id);
  };
  const removeLoop = async (l: LoopSection) => {
    if (!confirm(`‘${l.name}’ 구간을 삭제할까요?`)) return;
    await store.deleteLoop(l.id);
    setLoops((ls) => ls.filter((x) => x.id !== l.id));
    if (activeLoopId === l.id) setActiveLoopId(null);
  };

  const patchSong = async (patch: Partial<Song>) => {
    if (!song) return;
    const updated = { ...song, ...patch };
    setSong(updated);
    songRef.current = updated;
    await store.updateSong(updated);
  };
  const removeSong = async () => {
    if (deleting.current || !song || !confirm(`‘${song.title}’을(를) 라이브러리에서 뺄까요?\n저장한 구간도 함께 삭제됩니다. 음원 파일은 지워지지 않아요.`)) return;
    wsRef.current?.pause();
    // 마지막 세션까지 먼저 기록해야 삭제 시 곡 연결이 함께 해제된다.
    const saved = flushPractice();
    deleting.current = true;
    try {
      await saved;
      await store.deleteSong(song.id);
    } catch {
      deleting.current = false;
      alert('곡을 삭제하지 못했어요. 다시 시도해 주세요.');
      return;
    }
    await forgetSongFile(song.fileName).catch(console.error);
    if (analysis) await deleteStems(analysis.fileHash).catch(console.error);
    bump();
    navigate('/');
  };

  const runAnalysis = async (separate: boolean) => {
    if (!file || !song) return;
    setJob({ step: '준비 중', progress: 0, error: null });
    try {
      const result = await analyzeWithEngine(file, { separate }, (step, progress) => setJob({ step, progress, error: null }));
      const a: SongAnalysis = { ...result, songId: song.id };
      // 다른 모델로 새로 분리했으면 브라우저에 저장해 둔 예전 기타 트랙을 지운다 (아래에서 새로 받아 둠)
      if (a.stems.length && (analysis?.separator ?? null) !== (a.separator ?? null)) await deleteStems(a.fileHash);
      await store.saveAnalysis(a);
      setAnalysis(a);
      setJob(null);
      // 비어 있는 곡 정보만 채운다 — 직접 고친 값은 덮어쓰지 않음
      const patch: Partial<Song> = {};
      if (!song.bpm && a.bpm) patch.bpm = Math.round(a.bpm);
      if (!song.musicalKey) patch.musicalKey = a.key.name;
      if (Object.keys(patch).length) await patchSong(patch);
    } catch (e) {
      setJob({ step: '', progress: 0, error: e instanceof Error ? e.message : String(e) });
    }
  };

  // 분석 결과에서 화면에 쓸 값들
  const keyName = song?.musicalKey ?? analysis?.key.name ?? null;
  const keyInfo = useMemo(() => parseKey(keyName), [keyName]);
  const tuning = song?.tuning;
  const strings = useMemo(() => (TUNING_PRESETS.find((t) => t.label === tuning) ?? TUNING_PRESETS[0]).strings, [tuning]);
  let currentChord: string | null = null;
  if (analysis) {
    const i = segmentAt(analysis.chords, current);
    const seg = i >= 0 ? analysis.chords[i] : undefined;
    currentChord = seg && seg.label !== 'N' ? seg.label : (analysis.chords.find((c) => c.start > current && c.label !== 'N')?.label ?? null);
  }
  const bar = analysis ? barAt(current, analysis.downbeats) : null;

  // ── 렌더 ──
  if (songQ.loading && song === null) return <div className="page"><p className="muted">불러오는 중…</p></div>;
  if (!song) {
    return (
      <div className="page">
        <div className="empty">
          <strong style={{ fontSize: 18 }}>곡을 찾을 수 없어요</strong>
          <Link to="/" className="btn light">라이브러리로</Link>
        </div>
      </div>
    );
  }

  const rangeLen = range ? range.end - range.start : 0;
  const activeLoop = loops.find((l) => l.id === activeLoopId) ?? null;

  const volPct = Math.round((muted ? 0 : volume) * 100);

  return (
    <div className="page wide player-page">
      <header className="player-head">
        <Link to="/" className="icon-btn ghost" aria-label="라이브러리로" title="라이브러리">
          <Icon name="back" size={20} strokeWidth={2} />
        </Link>
        <h1 className="title-m player-title">{song.title}</h1>
        <div className="chips">
          {song.artist && <span className="chip">{song.artist}</span>}
          <span className="chip">{keyLabel(song.musicalKey)}</span>
          {song.bpm ? <span className="chip">{song.bpm} BPM</span> : null}
          <span className="chip">{song.tuning}</span>
        </div>
        <div className="player-head-right">
          {analysis && analysis.stems.length > 0 ? (
            <>
              <span className="muted" role="status" style={{ fontSize: 12 }}>
                {stemProgress !== null
                  ? `분리 트랙 받는 중 ${Math.round(stemProgress * 100)}%`
                  : stemsSaved
                    ? '분리 트랙 저장됨'
                    : engine.online
                      ? '분리 트랙 저장 중…'
                      : '처음 한 번은 엔진을 켜고 받아야 해요'}
              </span>
              <Segmented
                label="들을 트랙"
                surface
                value={source}
                onChange={switchSource}
                options={[
                  { value: 'original', label: '원곡' },
                  { value: 'guitar', label: '기타만' },
                  { value: 'no_guitar', label: '기타 빼고' },
                ]}
              />
            </>
          ) : analysis ? (
            <span className="muted" style={{ fontSize: 13 }}>
              기타 분리를 켜고 다시 분석하면 기타만·기타 빼고 들을 수 있어요
            </span>
          ) : null}
        </div>
      </header>

      {fileState === 'need-permission' && (
        <div className="banner">
          <Icon name="folder" />
          <span>
            {permHandle?.kind === 'file' ? '음원 파일' : '음원 폴더'} “{permHandle?.name}” 읽기를 허용해 주세요. 브라우저 보안상 방문할 때마다 한 번씩
            필요해요.
          </span>
          <button type="button" className="btn sm primary" onClick={allowFolder}>
            허용
          </button>
        </div>
      )}
      {fileState === 'missing' && (
        <div className="banner">
          <Icon name="alert" />
          <span>
            음원 파일 <strong>{displayFileName(song.fileName)}</strong>을(를) 찾지 못했어요. 옮겨졌거나 이름이 바뀌었을 수 있고, 다른 PC·브라우저라면
            파일을 다시 골라 주세요.
          </span>
          {filePickerSupported ? (
            <button type="button" className="btn sm primary" onClick={relinkFile}>
              파일 다시 연결
            </button>
          ) : (
            <label className="btn sm primary" style={{ cursor: 'pointer' }}>
              파일 직접 고르기
              <input type="file" accept="audio/*" hidden onChange={pickManually} />
            </label>
          )}
        </div>
      )}

      {sourceError && (
        <div className="banner error" role="status">
          <Icon name="alert" />
          <span>{sourceError}</span>
        </div>
      )}

      <section className="card wave-card" aria-label="파형과 반복 구간">
        <div className="card-head" style={{ alignItems: 'center' }}>
          <span className="muted" style={{ fontSize: 13 }}>
            {range ? (
              <span className="mono" style={{ color: 'var(--accent-text)' }}>
                A {formatTimePrecise(range.start)} → B {formatTimePrecise(range.end)} · {rangeLen.toFixed(2)}초
              </span>
            ) : pendingStart !== null ? (
              <span className="mono" style={{ color: 'var(--accent-text)' }}>
                A {formatTime(pendingStart)} → B를 지정하세요 (B 키)
              </span>
            ) : (
              '파형을 드래그해 반복 구간을 만드세요 · 구간 양 끝을 끌어 조절'
            )}
          </span>
          {analysis && (
            <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--text-3)' }}>
              구간을 박자에 맞추기
              <Switch label="구간을 박자에 맞추기" checked={snap} onChange={setSnap} />
            </label>
          )}
        </div>
        <div ref={waveEl} className="waveform">
          {fileState === 'ok' && !ready && (
            <p className="muted" style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', margin: 0 }}>
              파형 그리는 중…
            </p>
          )}
          {fileState === 'loading' && <p className="muted" style={{ margin: 0 }}>음원 찾는 중…</p>}
        </div>
        {/* 확대했을 때만 보이는 전체 미니맵 — 주황 창을 끌어 보이는 범위를 옮긴다 */}
        <div className={`minimap${zoom > 0 ? ' open' : ''}`} aria-hidden={zoom === 0}>
          <div ref={minimapEl} />
        </div>
        <div className="zoom-bar">
          <div className="zoom-controls" role="group" aria-label="파형 확대·축소">
            <button type="button" className="icon-btn" aria-label="축소 (-)" title="축소 (-)" onClick={() => zoomBy(1 / 1.6)} disabled={!ready || zoom === 0}>
              <Icon name="minus" size={18} strokeWidth={2.2} />
            </button>
            <label style={{ display: 'flex', alignItems: 'center', flex: 1, minWidth: 120 }}>
              <span className="sr-only">확대 배율</span>
              <input
                type="range"
                min={0}
                max={100}
                step={0.5}
                disabled={!ready || !fitPx}
                value={fitPx ? zoomToSlider(zoom || fitPx, fitPx) : 0}
                onChange={(e) => applyZoom(sliderToZoom(Number(e.target.value), fitPx))}
              />
            </label>
            <button type="button" className="icon-btn" aria-label="확대 (+)" title="확대 (+) · Ctrl+휠로도 돼요" onClick={() => zoomBy(1.6)} disabled={!ready}>
              <Icon name="plus" size={18} strokeWidth={2.2} />
            </button>
            <span className="mono muted" style={{ fontSize: 12, width: 48, textAlign: 'right' }}>
              ×{fitPx ? ((zoom || fitPx) / fitPx).toFixed(zoom && zoom / fitPx < 10 ? 1 : 0) : 1}
            </span>
            <button type="button" className="btn sm" onClick={zoomToLoop} disabled={!ready || !range} title="구간에 맞춰 확대 (Z)">
              구간 확대
            </button>
            <button type="button" className="btn sm" onClick={() => applyZoom(0)} disabled={!ready || zoom === 0} title="전체 보기 (Z)">
              전체 보기
            </button>
          </div>

          {range && (
            <div className="nudge" role="group" aria-label="구간 미세 조정">
              <span className="nudge-edge">
                <span className="muted">A</span>
                <button type="button" className="icon-btn ghost sm" aria-label="시작을 앞으로" onClick={() => nudgeEdge('start', -1)}>
                  <Icon name="back" size={16} strokeWidth={2.2} />
                </button>
                <span className="mono">{formatTimePrecise(range.start)}</span>
                <button type="button" className="icon-btn ghost sm" aria-label="시작을 뒤로" onClick={() => nudgeEdge('start', 1)}>
                  <Icon name="forward" size={16} strokeWidth={2.2} />
                </button>
              </span>
              <span className="nudge-edge">
                <span className="muted">B</span>
                <button type="button" className="icon-btn ghost sm" aria-label="끝을 앞으로" onClick={() => nudgeEdge('end', -1)}>
                  <Icon name="back" size={16} strokeWidth={2.2} />
                </button>
                <span className="mono">{formatTimePrecise(range.end)}</span>
                <button type="button" className="icon-btn ghost sm" aria-label="끝을 뒤로" onClick={() => nudgeEdge('end', 1)}>
                  <Icon name="forward" size={16} strokeWidth={2.2} />
                </button>
              </span>
              <Segmented
                label="미세 조정 단위"
                surface
                value={nudgeStep}
                onChange={setNudgeStep}
                options={[
                  { value: 0.01 as const, label: '0.01초' },
                  { value: 0.1 as const, label: '0.1초' },
                  ...(analysis ? [{ value: 'beat' as const, label: '1박' }] : []),
                ]}
              />
            </div>
          )}
        </div>
      </section>

      <section className="card transport-bar" aria-label="재생 제어">
        <div className="transport">
          <button
            type="button"
            className={`icon-btn${loopOn ? ' on' : ''}`}
            aria-pressed={loopOn}
            aria-label="구간 반복 (L)"
            title="구간 반복 (L)"
            onClick={() => setLoopOn((v) => !v)}
            disabled={!range}
          >
            <Icon name="repeat" strokeWidth={2} />
          </button>
          <button type="button" className="icon-btn ghost" aria-label="처음으로 (0)" title="구간 처음으로 (0)" onClick={toStart} disabled={!ready}>
            <Icon name="prev" size={22} />
          </button>
          <button type="button" className="play-btn md" aria-label={playing ? '일시정지 (Space)' : '재생 (Space)'} onClick={togglePlay} disabled={!ready}>
            <Icon name={playing ? 'pause' : 'play'} size={24} />
          </button>
          <button type="button" className="icon-btn ghost" aria-label="5초 앞으로 (→)" title="5초 앞으로 (→)" onClick={() => seekBy(5)} disabled={!ready}>
            <Icon name="next" size={22} />
          </button>
          <button type="button" className="icon-btn" aria-label="구간 해제" title="구간 해제" onClick={clearLoop} disabled={!range && pendingStart === null}>
            <Icon name="trash" size={18} />
          </button>
        </div>

        <div className="tb-time mono">
          <strong>{zoom > 0 ? formatTimePrecise(current) : formatTime(current)}</strong>
          <span className="muted"> / {formatTime(duration)}</span>
          {bar ? <span className="muted"> · 마디 {bar}</span> : null}
        </div>

        <div className="tb-speed">
          <span className="tb-label">속도</span>
          <Segmented
            label="재생 속도"
            value={SPEED_PRESETS.includes(rate) ? rate : -1}
            onChange={(v) => setRate(v)}
            options={SPEED_PRESETS.map((v) => ({ value: v, label: `${Math.round(v * 100)}%` }))}
          />
          <label className="tb-slider" title="음정은 그대로 · [ ] 키로 5%씩">
            <span className="sr-only">세밀한 속도</span>
            <input type="range" min={MIN_RATE} max={MAX_RATE} step={0.01} value={rate} onChange={(e) => setRate(clampRate(Number(e.target.value)))} />
            <span className="mono" style={{ width: 44, textAlign: 'right', fontWeight: 700 }}>
              {Math.round(rate * 100)}%
            </span>
          </label>
        </div>

        <div className="tb-volume">
          <button
            type="button"
            className="icon-btn ghost sm"
            aria-label={muted ? '소리 켜기 (M)' : '음소거 (M)'}
            title={muted ? '소리 켜기 (M)' : '음소거 (M)'}
            aria-pressed={muted}
            onClick={() => setMuted((m) => !m)}
          >
            <Icon name={muted || volume === 0 ? 'volumeOff' : 'volume'} size={18} strokeWidth={2} />
          </button>
          <label className="tb-slider" title="볼륨 · ↑ ↓ 키로 5%씩">
            <span className="sr-only">볼륨</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              value={muted ? 0 : volume}
              onChange={(e) => {
                setMuted(false);
                setVolume(Number(e.target.value));
              }}
            />
            <span className="mono" style={{ width: 40, textAlign: 'right', fontSize: 13 }}>
              {volPct}%
            </span>
          </label>
        </div>

        <div className="tb-trainer">
          <Switch
            label="스피드 트레이너"
            checked={trainer.enabled}
            onChange={(v) => {
              // 켜는 순간부터 반복 횟수를 다시 센다
              loopCountRef.current = 0;
              setLoopCount(0);
              setTrainer((t) => ({ ...t, enabled: v }));
            }}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            <span style={{ fontWeight: 600, fontSize: 14 }}>스피드 트레이너</span>
            <span className="muted" style={{ fontSize: 12 }}>
              {trainer.enabled
                ? `${trainer.everyLoops}번마다 +${Math.round(trainer.step * 100)}% → ${Math.round(trainer.target * 100)}% · ${loopCount}회째`
                : '반복할 때마다 조금씩 빨라져요'}
            </span>
          </div>
        </div>
            {trainer.enabled && (
              <div className="tb-trainer-fields" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
                <label className="field">
                  <span>올리는 폭</span>
                  <select className="select" value={trainer.step} onChange={(e) => setTrainer((t) => ({ ...t, step: Number(e.target.value) }))}>
                    {[0.02, 0.05, 0.1].map((v) => (
                      <option key={v} value={v}>+{Math.round(v * 100)}%</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>몇 번마다</span>
                  <select className="select" value={trainer.everyLoops} onChange={(e) => setTrainer((t) => ({ ...t, everyLoops: Number(e.target.value) }))}>
                    {[1, 2, 3, 4, 8].map((v) => (
                      <option key={v} value={v}>{v}번 반복</option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>목표 속도</span>
                  <select className="select" value={trainer.target} onChange={(e) => setTrainer((t) => ({ ...t, target: Number(e.target.value) }))}>
                    {[0.8, 0.9, 1, 1.1, 1.2].map((v) => (
                      <option key={v} value={v}>{Math.round(v * 100)}%</option>
                    ))}
                  </select>
                </label>
              </div>
            )}
      </section>

      <div className="player-grid">
        {analysis ? (
          <ChordPanel
            label={currentChord}
            keyInfo={keyInfo}
            strings={strings}
            chords={analysis.chords}
            downbeats={analysis.downbeats}
            current={current}
            onSeek={seekTo}
          />
        ) : (
          <section className="card chord-panel" aria-label="지금 코드와 지판">
            <h2 className="title-s">지금 코드 · 지판</h2>
            <p className="muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
              곡을 분석하면 재생 위치에 맞춰 지금 코드, 다음 코드, 지판 위 코드톤과 어울리는 스케일이 여기에 나와요. 오른쪽 <strong>분석</strong>에서 시작하세요.
            </p>
          </section>
        )}

        <section className="card loops-card" aria-label="저장한 구간">
          <div className="card-head">
            <h2 className="title-s">저장한 구간</h2>
            <span className="muted" style={{ fontSize: 13 }}>
              속도까지 함께 저장돼요
            </span>
          </div>
          {range && !activeLoop && (
            <form
              style={{ display: 'flex', gap: 8 }}
              onSubmit={(e) => {
                e.preventDefault();
                saveLoop();
              }}
            >
              <label className="sr-only" htmlFor="loop-name">구간 이름</label>
              <input id="loop-name" className="input" placeholder="예: 솔로 1절, 인트로 리프" value={loopName} onChange={(e) => setLoopName(e.target.value)} />
              <button type="submit" className="btn primary">저장</button>
            </form>
          )}
          {range && (
            <button type="button" className="btn sm light" style={{ alignSelf: 'flex-start' }} onClick={saveAsLick} title="이 구간을 듣고 따라 적을 타브를 만들어요">
              <Icon name="star" size={16} strokeWidth={2} />이 구간을 릭으로
            </button>
          )}
          {loops.length === 0 ? (
            <p className="muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
              파형에서 구간을 만들고 이름을 붙여 저장하세요. 다음에 열면 마지막 구간과 속도가 그대로 돌아와요.
            </p>
          ) : (
            <div className="loop-list">
              {loops.map((l) => (
                <div key={l.id} className={`loop-item${l.id === activeLoopId ? ' active' : ''}`}>
                  <button type="button" className="load" onClick={() => loadLoop(l)} disabled={!ready}>
                    <span style={{ fontWeight: 600 }}>{l.name}</span>
                    <span className="mono muted" style={{ fontSize: 12 }}>
                      {formatTime(l.start)}–{formatTime(l.end)} · {Math.round(l.speed * 100)}%
                    </span>
                  </button>
                  {l.id === activeLoopId && Math.abs(l.speed - rate) > 0.001 && (
                    <button type="button" className="btn sm" onClick={() => updateLoopSpeed(l)} title="지금 속도로 업데이트">
                      {Math.round(rate * 100)}%로 저장
                    </button>
                  )}
                  <button type="button" className="icon-btn ghost" aria-label={`${l.name} 삭제`} onClick={() => removeLoop(l)} style={{ width: 36, height: 36 }}>
                    <Icon name="trash" size={16} />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="muted" style={{ fontSize: 12, lineHeight: 2, marginTop: 'auto' }}>
            <span className="kbd">Space</span> 재생 · <span className="kbd">A</span> <span className="kbd">B</span> 구간 지정 · <span className="kbd">L</span> 반복 ·{' '}
            <span className="kbd">←</span> <span className="kbd">→</span> 5초 · <span className="kbd">[</span> <span className="kbd">]</span> 속도 ·{' '}
            <span className="kbd">Ctrl</span>+휠 · <span className="kbd">=</span> <span className="kbd">-</span> 확대·축소 · <span className="kbd">Z</span> 구간 확대
          </div>
        </section>

        <section className="card side-card" aria-label="곡 정보와 분석">
          <Segmented
            label="곡 정보와 분석"
            fill
            value={sideTab}
            onChange={setSideTab}
            options={[
              { value: 'analysis' as const, label: '분석' },
              { value: 'info' as const, label: '곡 정보' },
            ]}
          />
          {sideTab === 'analysis' ? (
            <AnalyzeCard health={engine.health} analysis={analysis} canAnalyze={!!file} job={job} onAnalyze={runAnalysis} bare />
          ) : (
            <>
              <span className="muted" style={{ fontSize: 13 }}>
                {analysis ? `분석: ${analysis.key.name} · ${Math.round(analysis.bpm)} BPM — 직접 고친 값이 우선이에요` : '분석하면 빈 칸이 자동으로 채워져요'}
              </span>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
            <label className="field">
              <span>제목</span>
              <input className="input" defaultValue={song.title} onBlur={(e) => e.target.value.trim() && e.target.value !== song.title && patchSong({ title: e.target.value.trim() })} />
            </label>
            <label className="field">
              <span>아티스트</span>
              <input className="input" defaultValue={song.artist} onBlur={(e) => e.target.value !== song.artist && patchSong({ artist: e.target.value.trim() })} />
            </label>
            <label className="field">
              <span>BPM</span>
              <input
                className="input"
                type="number"
                min={30}
                max={300}
                key={song.bpm ?? 'none'}
                defaultValue={song.bpm ?? ''}
                onBlur={(e) => {
                  const v = e.target.value ? Math.round(Number(e.target.value)) : null;
                  if (v !== song.bpm) patchSong({ bpm: v });
                }}
              />
            </label>
            <label className="field">
              <span>키</span>
              <select className="select" value={song.musicalKey ?? ''} onChange={(e) => patchSong({ musicalKey: e.target.value || null })}>
                <option value="">미정</option>
                {KEY_OPTIONS.map((k) => (
                  <option key={k} value={k}>{keyLabel(k)}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>튜닝</span>
              <select className="select" value={song.tuning} onChange={(e) => patchSong({ tuning: e.target.value })}>
                {TUNINGS.map((t) => (
                  <option key={t} value={t}>{t}</option>
                ))}
              </select>
            </label>
          </div>
          <button type="button" className="btn danger sm" style={{ alignSelf: 'flex-start' }} onClick={removeSong}>
            라이브러리에서 빼기
          </button>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
