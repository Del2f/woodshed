import { expect, test, type Page } from '@playwright/test';
import { newLick } from '../src/features/licks/licks';

test.beforeEach(async ({ page, baseURL }) => {
  await page.route('**/*', (route) =>
    route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function editor(page: Page) {
  await page.goto('/#/tabs');
  await button(page, '새 타브').click();
  await expect(page.getByLabel('릭 이름')).toBeVisible();
  return page.url();
}

// IDB의 저장 완료까지 기다린다. 분리 트랙은 원곡과 같은 무음 WAV로 대체한다.
async function writeRows(page: Page, rows: Record<string, unknown>, stem?: Buffer) {
  await page.evaluate(async ({ rows, wav }) => {
    function write(name: string, table: string, data: Record<string, unknown>) {
      return new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(name);
        request.onupgradeneeded = () => request.result.createObjectStore(table);
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction(table, 'readwrite');
          for (const [key, value] of Object.entries(data)) tx.objectStore(table).put(value, key);
          tx.oncomplete = () => { request.result.close(); resolve(); };
          tx.onabort = () => reject(tx.error);
        };
      });
    }
    if (wav) {
      const bytes = Uint8Array.from(atob(wav), (c) => c.charCodeAt(0));
      await write('woodshed-stems', 'stems', { 'test/guitar': new Blob([bytes], { type: 'audio/wav' }) });
    }
    await write('woodshed-local', 'kv', rows);
  }, { rows, wav: stem?.toString('base64') });
}

async function readRows(page: Page, key: string) {
  return page.evaluate((key) => new Promise<any[]>((resolve, reject) => {
    const db = indexedDB.open('woodshed-local');
    db.onsuccess = () => {
      const req = db.result.transaction('kv').objectStore('kv').get(key);
      req.onsuccess = () => { db.result.close(); resolve(req.result ?? []); };
      req.onerror = () => reject(req.error);
    };
    db.onerror = () => reject(db.error);
  }), key);
}

async function openSong(page: Page) {
  const buffer = Buffer.alloc(44 + 8000 * 2 * 30);
  buffer.write('RIFF');
  buffer.writeUInt32LE(buffer.length - 8, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(8000, 24);
  buffer.writeUInt32LE(16000, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(buffer.length - 44, 40);
  await page.goto('/');
  await page.locator('input[type=file]').setInputFiles({ name: 'practice.wav', mimeType: 'audio/wav', buffer });
  await expect(button(page, '재생 (Space)')).toBeEnabled();
  return buffer;
}

test('프렛을 적고 바로 이동해도 마지막 입력이 남는다', async ({ page }) => {
  const url = await editor(page);
  await page.keyboard.press('7');
  await page.locator('main').getByRole('link', { name: '릭 보관함' }).dispatchEvent('click', { button: 0 });
  await expect(page).toHaveURL(/#\/licks$/);
  await expect.poll(async () => (await readRows(page, 'licks'))[0]?.tab.measures[0].cells[0][5]?.fret).toBe(7);
  await page.goto(url);
  await expect(page.locator('.tab-cell.cursor')).toHaveText('7');
});

test('자동 저장 대기 중 지운 릭은 화면을 떠나도 복구되지 않는다', async ({ page }) => {
  await page.clock.install();
  await editor(page);
  await page.getByLabel('릭 이름').fill('삭제 예정');
  page.once('dialog', (dialog) => dialog.accept());
  await button(page, '삭제').click();
  await expect(page).toHaveURL(/#\/licks$/);
  await expect(button(page, '새 릭 적기')).toBeVisible();
  await page.clock.fastForward(1000);
  expect(await readRows(page, 'licks')).toHaveLength(0);
});

test('2마디 삭제 후 1마디를 편집하고 실행 취소와 다시 실행을 할 수 있다', async ({ page }) => {
  await editor(page);
  await page.keyboard.press('Shift+ArrowRight');
  await button(page, '2마디 삭제').click();
  await expect(page.locator('.tab-measure')).toHaveCount(1);
  await page.keyboard.press('Control+z');
  await expect(page.locator('.tab-measure')).toHaveCount(2);
  await page.keyboard.press('Control+y');
  await page.keyboard.press('5');
  await expect(page.locator('.tab-cell.cursor')).toHaveText('5');
  await expect(page.locator('.tab-measure')).toHaveCount(1);
});

test('연습한 곡을 삭제하면 이력만 남고 곡은 다시 생기지 않는다', async ({ page }) => {
  await openSong(page);
  await button(page, '재생 (Space)').click();
  await expect(button(page, '일시정지 (Space)')).toBeVisible();
  // 오디오 재생은 유지하고 연습 시간 측정용 시계만 16초 앞당긴다.
  await page.evaluate(() => {
    const now = performance.now.bind(performance);
    performance.now = () => now() + 16000;
  });
  await button(page, '일시정지 (Space)').click();
  await page.getByText('곡 정보', { exact: true }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await button(page, '라이브러리에서 빼기').click();
  await expect(page.getByRole('heading', { name: '오늘은 어떤 곡을 연습할까요?' })).toBeVisible();
  await expect.poll(() => readRows(page, 'sessions')).toHaveLength(1);
  await page.reload();
  expect(await readRows(page, 'songs')).toHaveLength(0);
  expect((await readRows(page, 'sessions'))[0]).toMatchObject({ songId: null });
});

test('튜너를 떠난 뒤 허용된 마이크는 즉시 해제된다', async ({ page }) => {
  await page.goto('/#/tuner');
  await page.evaluate(() => {
    const stream = new AudioContext().createMediaStreamDestination().stream;
    navigator.mediaDevices.getUserMedia = () => new Promise((resolve) => {
      Object.assign(window, { allowMic: () => resolve(stream), testTrack: stream.getTracks()[0] });
    });
  });
  await button(page, '마이크 켜기').click();
  await page.goto('/#/tabs');
  await expect(button(page, '새 타브')).toBeVisible();
  await page.evaluate(() => (window as any).allowMic());
  await expect.poll(() => page.evaluate(() => (window as any).testTrack.readyState)).toBe('ended');
});

test('원곡 ↔ 기타 전환 시 재생 위치와 재생·정지 상태가 유지된다', async ({ page }) => {
  const wav = await openSong(page);
  const [{ id: songId }] = await readRows(page, 'songs');
  const lick = newLick({ songId, source: { start: 1, end: 25, speed: 1 }, now: new Date(2020, 0, 1) });
  await writeRows(page, {
    licks: [lick],
    analyses: [{ songId, stems: ['guitar'], fileHash: 'test', downbeats: [], beats: [], chords: [] }],
  }, wav);
  await page.goto('/#/licks/review');
  const guitar = page.getByText('기타만', { exact: true });
  await expect(guitar).toBeVisible();
  await button(page, '원곡 구간 반복 재생').click();
  const time = async () => Number((await page.locator('section[aria-label="원곡 구간"] .mono').innerText()).split(':')[1]);
  await expect.poll(time).toBeGreaterThan(1.4);
  for (const track of [guitar, page.getByText('원곡', { exact: true })]) {
    await track.click();
    const at = await time();
    await expect.poll(time).toBeGreaterThan(at + 0.3);
    await expect(button(page, '원곡 멈춤')).toBeVisible();
  }
  await button(page, '원곡 멈춤').click();
  await guitar.click();
  await expect(button(page, '원곡 구간 반복 재생')).toBeVisible();
});

test('같은 릭을 연속 평가해도 한 번만 기록하고 두 번째 릭을 연다', async ({ page }) => {
  await page.goto('/');
  const licks = ['첫째', '둘째', '셋째'].map((title, i) => newLick({ title, now: new Date(2020, 0, i + 1) }));
  await writeRows(page, { licks });
  await page.goto('/#/licks/review');
  await expect(page.locator('main h1')).toHaveText('첫째');
  await page.getByLabel('오늘 친 BPM').fill('110');
  const rating = page.locator('.rating-btn').nth(2);
  await rating.evaluate((el) => { (el as HTMLElement).click(); (el as HTMLElement).click(); });
  await expect(page.locator('main h1')).toHaveText('둘째');
  await rating.dispatchEvent('click', { detail: 2 });
  await expect(page.getByText('복습 2 / 3')).toBeVisible();
  const rows = await readRows(page, 'licks');
  expect(rows[0].bpmLog).toHaveLength(1);
  expect(rows[1].srs.lastReviewedAt).toBeNull();
});

test('평가 저장에 실패하면 현재 릭과 입력 BPM을 유지하고 재시도한다', async ({ page }) => {
  await page.goto('/');
  await writeRows(page, { licks: [newLick({ title: '테스트', now: new Date(2020, 0, 1) })] });
  await page.goto('/#/licks/review');
  await page.getByLabel('오늘 친 BPM').fill('95');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, value, key) {
      const request = put.call(this, value, key);
      if (key === 'licks') {
        IDBObjectStore.prototype.put = put;
        this.transaction.abort();
      }
      return request;
    };
  });
  const rating = page.locator('.rating-btn').nth(2);
  await rating.click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('오늘 친 BPM')).toHaveValue('95');
  await rating.click();
  await expect(page.locator('main h1')).toHaveText('오늘 복습 끝!');
  expect((await readRows(page, 'licks'))[0].bpmLog).toMatchObject([{ bpm: 95 }]);
});

test('90일 연속 연습을 60일에서 잘라내지 않는다', async ({ page }) => {
  await page.goto('/#/tabs');
  const sessions = Array.from({ length: 90 }, (_, i) => {
    const day = new Date();
    day.setDate(day.getDate() - i);
    return { id: String(i), startedAt: day.toISOString(), durationSec: 60, songId: null };
  });
  await writeRows(page, { sessions });
  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.getByText('90일 연속')).toBeVisible();
});
