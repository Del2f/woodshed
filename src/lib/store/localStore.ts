import { createStore, get, set, update, type UseStore } from 'idb-keyval';
import type { BackupFile, DataStore, Lick, LoopSection, PracticeSession, QuizResult, Song, SongAnalysis } from './types';

type Keyed = { id: string };

function upsertById<T extends Keyed>(rows: T[], row: T): T[] {
  const i = rows.findIndex((r) => r.id === row.id);
  if (i < 0) return [...rows, row];
  const next = rows.slice();
  next[i] = row;
  return next;
}

/**
 * Supabase에 로그인하기 전 쓰는 저장소. 이 브라우저의 IndexedDB에만 남으므로
 * 사이트 데이터를 지우면 사라진다 — 설정 화면에서 클라우드로 옮기도록 안내한다.
 */
export class LocalStore implements DataStore {
  readonly kind = 'local' as const;
  private db: UseStore;

  constructor(dbName = 'woodshed-local') {
    this.db = createStore(dbName, 'kv');
  }

  private async rows<T>(key: string): Promise<T[]> {
    return (await get<T[]>(key, this.db)) ?? [];
  }

  private async save<T>(key: string, rows: T[]): Promise<void> {
    await set(key, rows, this.db);
  }

  async listSongs(): Promise<Song[]> {
    const songs = await this.rows<Song>('songs');
    return songs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async getSong(id: string): Promise<Song | null> {
    return (await this.rows<Song>('songs')).find((s) => s.id === id) ?? null;
  }

  async upsertSong(song: Song): Promise<void> {
    await update<Song[]>('songs', (rows) => upsertById(rows ?? [], song), this.db);
  }

  async updateSong(song: Song): Promise<void> {
    await update<Song[]>('songs', (rows) => (rows ?? []).map((s) => s.id === song.id ? song : s), this.db);
  }

  async deleteSong(id: string): Promise<void> {
    await update<Song[]>('songs', (rows) => (rows ?? []).filter((s) => s.id !== id), this.db);
    await this.save('loops', (await this.rows<LoopSection>('loops')).filter((l) => l.songId !== id));
    await this.save('analyses', (await this.rows<SongAnalysis>('analyses')).filter((a) => a.songId !== id));
    // 릭은 곡이 없어져도 남긴다 (타브는 그대로 쓸 수 있으니)
    await update<Lick[]>('licks', (rows) =>
      (rows ?? []).map((l) => (l.songId === id ? { ...l, songId: null, source: null } : l)), this.db);
    await update<PracticeSession[]>('sessions', (rows) =>
      (rows ?? []).map((s) => (s.songId === id ? { ...s, songId: null } : s)), this.db);
  }

  async listLoops(songId: string): Promise<LoopSection[]> {
    const loops = await this.rows<LoopSection>('loops');
    return loops.filter((l) => l.songId === songId).sort((a, b) => a.start - b.start);
  }

  async upsertLoop(loop: LoopSection): Promise<void> {
    await this.save('loops', upsertById(await this.rows<LoopSection>('loops'), loop));
  }

  async deleteLoop(id: string): Promise<void> {
    await this.save('loops', (await this.rows<LoopSection>('loops')).filter((l) => l.id !== id));
  }

  async getAnalysis(songId: string): Promise<SongAnalysis | null> {
    return (await this.rows<SongAnalysis>('analyses')).find((a) => a.songId === songId) ?? null;
  }

  async saveAnalysis(analysis: SongAnalysis): Promise<void> {
    const rows = (await this.rows<SongAnalysis>('analyses')).filter((a) => a.songId !== analysis.songId);
    await this.save('analyses', [...rows, analysis]);
  }

  async listLicks(): Promise<Lick[]> {
    return (await this.rows<Lick>('licks')).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getLick(id: string): Promise<Lick | null> {
    return (await this.rows<Lick>('licks')).find((l) => l.id === id) ?? null;
  }

  async upsertLick(lick: Lick): Promise<void> {
    await update<Lick[]>('licks', (rows) => upsertById(rows ?? [], lick), this.db);
  }

  async deleteLick(id: string): Promise<void> {
    await update<Lick[]>('licks', (rows) => (rows ?? []).filter((l) => l.id !== id), this.db);
  }

  async addQuizResult(result: QuizResult): Promise<void> {
    await this.save('quizResults', upsertById(await this.rows<QuizResult>('quizResults'), result));
  }

  async listQuizResults(lessonId: string): Promise<QuizResult[]> {
    const rows = await this.rows<QuizResult>('quizResults');
    return rows.filter((r) => r.lessonId === lessonId).sort((a, b) => b.finishedAt.localeCompare(a.finishedAt));
  }

  async addSession(session: PracticeSession): Promise<void> {
    await update<PracticeSession[]>('sessions', (rows) => upsertById(rows ?? [], session), this.db);
  }

  async listSessionsSince(iso: string, before?: string): Promise<PracticeSession[]> {
    const start = Date.parse(iso);
    const end = before ? Date.parse(before) : Infinity;
    return (await this.rows<PracticeSession>('sessions')).filter((s) => {
      const t = Date.parse(s.startedAt);
      return t >= start && t < end;
    });
  }

  async exportAll(): Promise<BackupFile> {
    return {
      app: 'woodshed',
      version: 1,
      exportedAt: new Date().toISOString(),
      songs: await this.rows<Song>('songs'),
      loops: await this.rows<LoopSection>('loops'),
      sessions: await this.rows<PracticeSession>('sessions'),
      analyses: await this.rows<SongAnalysis>('analyses'),
      licks: await this.rows<Lick>('licks'),
      quizResults: await this.rows<QuizResult>('quizResults'),
    };
  }

  async importAll(backup: BackupFile): Promise<void> {
    let songs = await this.rows<Song>('songs');
    let loops = await this.rows<LoopSection>('loops');
    let sessions = await this.rows<PracticeSession>('sessions');
    for (const s of backup.songs) songs = upsertById(songs, s);
    for (const l of backup.loops) loops = upsertById(loops, l);
    for (const s of backup.sessions) sessions = upsertById(sessions, s);
    await this.save('songs', songs);
    await this.save('loops', loops);
    await this.save('sessions', sessions);
    for (const a of backup.analyses ?? []) await this.saveAnalysis(a);
    let licks = await this.rows<Lick>('licks');
    for (const l of backup.licks ?? []) licks = upsertById(licks, l);
    await this.save('licks', licks);
    let quiz = await this.rows<QuizResult>('quizResults');
    for (const r of backup.quizResults ?? []) quiz = upsertById(quiz, r);
    await this.save('quizResults', quiz);
  }
}
