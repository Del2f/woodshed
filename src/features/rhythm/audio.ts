import { renderPluck } from '../tab/synth';

const CHUG_MIDI = 52; // E3 팜뮤트 — 탭·듣기 소리

export interface RhythmRunOptions {
  bpm: number;
  /** 시작 전에 세어 주는 박 수 */
  countInBeats: number;
  /** 본 리듬의 박 수 */
  totalBeats: number;
  /** 본 리듬 동안에도 메트로놈을 울릴지 (세어 주는 박은 언제나 울린다) */
  click: boolean;
  /** 들려줄 음의 시각(초, 첫 마디 시작 기준) — '먼저 듣기'일 때만 */
  notes?: number[];
}

/**
 * 리듬 게임용 소리. 한 판의 클릭·음을 시작할 때 모두 오디오 시계에 예약해 둔다 (30초 안쪽이라 충분).
 * position()은 '지금 귀에 들리는 시각'을 준다 — 탭 판정과 재생 막대가 스피커 지연만큼 어긋나지 않게.
 */
export class RhythmAudio {
  private ctx: AudioContext | null = null;
  private chug: AudioBuffer | null = null;
  private nodes: AudioScheduledSourceNode[] = [];
  /** 첫 마디가 시작하는 오디오 시각 */
  private startAt = 0;

  private ensure(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      const data = renderPluck(this.ctx.sampleRate, CHUG_MIDI, 'pm');
      this.chug = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      this.chug.copyToChannel(data as Float32Array<ArrayBuffer>, 0);
    }
    return this.ctx;
  }

  async start(opts: RhythmRunOptions): Promise<void> {
    this.stop();
    const ctx = this.ensure();
    await ctx.resume();
    const beat = 60 / opts.bpm;
    const t0 = ctx.currentTime + 0.12;
    this.startAt = t0 + opts.countInBeats * beat;
    for (let b = 0; b < opts.countInBeats; b++) this.click(t0 + b * beat, b === 0);
    if (opts.click) {
      for (let b = 0; b < opts.totalBeats; b++) this.click(this.startAt + b * beat, b % 4 === 0);
    }
    for (const t of opts.notes ?? []) this.pluck(this.startAt + t, 0.9);
  }

  /** 첫 마디 시작부터 지금까지(초). 세는 동안은 음수. perf: 이벤트의 timeStamp(ms) — 없으면 지금 */
  position(perf?: number): number {
    const ctx = this.ctx;
    if (!ctx) return 0;
    const at = perf ?? performance.now();
    const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    let heard: number;
    if (ts && ts.contextTime && ts.performanceTime) heard = ts.contextTime + (at - ts.performanceTime) / 1000;
    else heard = ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) + (at - performance.now()) / 1000;
    return heard - this.startAt;
  }

  /** 탭했을 때 바로 나는 소리 */
  tap(): void {
    if (this.ctx) this.pluck(this.ctx.currentTime, 0.7);
  }

  private pluck(at: number, level: number): void {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.chug;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, at);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
    src.connect(g).connect(ctx.destination);
    src.start(at);
    src.stop(at + 0.24);
    this.track(src);
  }

  private click(at: number, accent: boolean): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.frequency.value = accent ? 1760 : 1320;
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(accent ? 0.3 : 0.18, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
    osc.connect(g).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + 0.05);
    this.track(osc);
  }

  private track(node: AudioScheduledSourceNode): void {
    this.nodes.push(node);
    node.onended = () => {
      this.nodes = this.nodes.filter((x) => x !== node);
    };
  }

  stop(): void {
    for (const node of this.nodes) {
      try {
        node.onended = null;
        node.stop();
      } catch {
        /* 이미 끝남 */
      }
    }
    this.nodes = [];
  }

  dispose(): void {
    this.stop();
    this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.chug = null;
  }
}
