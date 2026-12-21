import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const fx = (f: string) => path.join(import.meta.dirname, 'fixtures', f);

async function clearStoredFiles(page: Page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry('cutline-media', { recursive: true }).catch(() => {});
    indexedDB.deleteDatabase('cutline-media');
  });
}

async function importAll(page: Page) {
  await page.getByTestId('import-file').setInputFiles([fx('clip.mp4'), fx('silent.mp4'), fx('tone.mp3')]);
  await expect(page.getByTestId('bin-item')).toHaveCount(3);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('import, add clips many times, split, trim, volume, length and range', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await importAll(page);
  await expect(page.getByText('Video + sound · 640×360')).toBeVisible();

  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.getByRole('button', { name: 'Add tone.mp3 to timeline' }).click();
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(2);
  await expect(page.getByTestId('lane-A1').getByTestId('clip')).toHaveCount(1);
  await expect(page.getByText('Used 2 times')).toBeVisible();
  // video with sound shows its sound under the clip
  await expect(page.getByTestId('lane-V1').getByTestId('clip-audio')).toHaveCount(2);

  // select the first clip and split at 2s
  const first = page.getByTestId('lane-V1').getByTestId('clip').first();
  await first.click({ position: { x: 30, y: 20 } });
  await expect(page.getByTestId('src-in')).toHaveText('0:00.0');
  const ruler = page.getByTestId('ruler');
  const box = (await ruler.boundingBox())!;
  await page.mouse.click(box.x + 2 * 14, box.y + 10); // 14 px per second at 100%
  await page.getByRole('button', { name: 'Split' }).click();
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(3);

  // trim start of the selected (right) part by 1 s
  await page.getByRole('button', { name: 'Trim start by 1 second' }).click();
  await expect(page.getByTestId('src-in')).toHaveText('0:03.0');
  await page.getByRole('button', { name: 'Extend start by 1 second' }).click();
  await expect(page.getByTestId('src-in')).toHaveText('0:02.0');

  // volume
  await page.getByLabel('Video sound volume').fill('-6');
  await page.getByLabel('Video sound volume').dispatchEvent('keyup');
  await expect(page.getByTestId('lane-V1').getByText('−6 dB')).toBeVisible();

  // remove and undo
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(2);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(3);

  // manual timeline length
  await expect(page.getByTestId('tl-length')).toHaveText('1:00');
  await page.getByRole('button', { name: 'Extend timeline by 10 seconds' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('1:10');

  // drag an export range on the strip: 1s..4s
  const strip = (await page.getByTestId('range-strip').boundingBox())!;
  await page.mouse.move(strip.x + 14, strip.y + 10);
  await page.mouse.down();
  await page.mouse.move(strip.x + 40, strip.y + 10);
  await page.mouse.move(strip.x + 4 * 14, strip.y + 10);
  await page.mouse.up();
  await expect(page.getByTestId('range-label')).toHaveText('0:01.0 – 0:04.0');

  // copy / paste puts a clip at the playhead
  await page.getByTestId('lane-A1').getByTestId('clip').click({ position: { x: 20, y: 10 } });
  await page.keyboard.press('Control+c');
  await page.keyboard.press('Control+v');
  await expect(page.getByTestId('lane-A1').getByTestId('clip')).toHaveCount(2);

  expect(errors).toEqual([]);
});

test('drag a clip on the timeline and drag from the bin', async ({ page }) => {
  await importAll(page);
  const lane = page.getByTestId('lane-V2');
  await page.getByTestId('bin-item').filter({ hasText: 'silent.mp4' }).dragTo(lane, { targetPosition: { x: 10 * 14, y: 30 } });
  const clip = lane.getByTestId('clip');
  await expect(clip).toHaveCount(1);
  await expect(clip).toHaveAttribute('aria-label', /0:10\.0 to 0:13\.0/);
  const b = (await clip.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + 20);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 - 30, b.y + 20, { steps: 4 });
  await page.mouse.move(b.x + b.width / 2 - 5 * 14, b.y + 20, { steps: 4 });
  await page.mouse.up();
  await expect(clip).toHaveAttribute('aria-label', /0:05\.0 to 0:08\.0/);
  // drag right edge to trim 1 s
  const b2 = (await clip.boundingBox())!;
  await page.mouse.move(b2.x + b2.width - 3, b2.y + 20);
  await page.mouse.down();
  await page.mouse.move(b2.x + b2.width - 10, b2.y + 20, { steps: 3 });
  await page.mouse.move(b2.x + b2.width - 3 - 14, b2.y + 20, { steps: 3 });
  await page.mouse.up();
  await expect(clip).toHaveAttribute('aria-label', /0:05\.0 to 0:07\.0/);
});

test('import audio from URL as WAV', async ({ page }) => {
  await page.route('https://audio.example.test/**', (r) =>
    r.fulfill({ path: fx('tone.mp3'), headers: { 'content-type': 'audio/mpeg', 'access-control-allow-origin': '*' } }),
  );
  await page.getByRole('button', { name: 'Import audio from URL' }).click();
  await page.getByLabel('Audio link').fill('not a link');
  await page.getByRole('button', { name: 'Import and convert' }).click();
  await expect(page.getByRole('alert')).toContainText('https://');
  await page.getByLabel('Audio link').fill('https://audio.example.test/beats/Lofi%20Beat.mp3');
  await page.getByRole('button', { name: 'Import and convert' }).click();
  await expect(page.getByText('Lofi Beat.wav').first()).toBeVisible();
  await page.getByRole('button', { name: 'Add to timeline' }).click();
  await expect(page.getByTestId('lane-A1').getByTestId('clip')).toHaveCount(1);
  await expect(page.getByText('WAV · from URL')).toBeVisible();

  // blocked by CORS shows advice
  // a CORS refusal reaches fetch() as a network error
  await page.route('https://no-cors.example.test/**', (r) => r.abort('accessdenied'));
  await page.getByRole('button', { name: 'Import audio from URL' }).click();
  await page.getByLabel('Audio link').fill('https://no-cors.example.test/x.mp3');
  await page.getByRole('button', { name: 'Import and convert' }).click();
  await expect(page.getByRole('alert')).toContainText('Import file');
});

test('export the selected range to MP4', async ({ page }) => {
  await importAll(page);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.getByTestId('lane-V2');
  await page.getByTestId('bin-item').filter({ hasText: 'silent.mp4' }).dragTo(page.getByTestId('lane-V2'), { targetPosition: { x: 1 * 14, y: 30 } });
  await page.getByRole('button', { name: 'Add tone.mp3 to timeline' }).click();
  const strip = (await page.getByTestId('range-strip').boundingBox())!;
  await page.mouse.move(strip.x + 14 * 1, strip.y + 10);
  await page.mouse.down();
  await page.mouse.move(strip.x + 14 * 2, strip.y + 10, { steps: 3 });
  await page.mouse.move(strip.x + 14 * 2.5, strip.y + 10, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByTestId('range-label')).toHaveText('0:01.0 – 0:02.5');
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByRole('button', { name: /Selected range/ })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dl = page.getByTestId('download');
  await expect(dl).toBeVisible({ timeout: 90_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), dl.click()]);
  const file = await download.path();
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file]).toString());
  const v = probe.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const a = probe.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
  expect(v.codec_name).toBe('h264');
  expect([v.width, v.height]).toEqual([1280, 720]);
  expect(a.codec_name).toBe('aac');
  expect(Number(v.nb_frames)).toBe(45);
  expect(Number(probe.format.duration)).toBeGreaterThan(1.45);
  expect(Number(probe.format.duration)).toBeLessThan(1.6);
});

test('project and its files survive a reload', async ({ page }) => {
  await importAll(page);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(1);
  await expect(page.getByTestId('bin-item')).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Add clip.mp4 to timeline' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add tone.mp3 to timeline' })).toBeVisible();
  await expect(page.getByText(/need(s)? re-importing/)).toHaveCount(0);
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).not.toHaveAttribute('aria-label', /missing/);
  // removing an unused file from the bin also removes it from browser storage
  await page.getByRole('button', { name: 'Remove silent.mp4 from the source bin' }).click();
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await page.waitForTimeout(800);
  await page.reload();
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Add clip.mp4 to timeline' })).toBeVisible();
});

test('files that are no longer in browser storage are flagged and can be re-imported', async ({ page }) => {
  await importAll(page);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.waitForTimeout(800);
  await clearStoredFiles(page);
  await page.reload();
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(1);
  await expect(page.getByText(/3 files need re-importing/)).toBeVisible();
  await page.getByTestId('import-file').setInputFiles([fx('clip.mp4')]);
  await expect(page.getByText(/2 files need re-importing/)).toBeVisible();
  await expect(page.getByTestId('bin-item')).toHaveCount(3);
});

test('preview shows the right frame for a file whose timestamps start at 2 s', async ({ page }) => {
  // offset.mp4: brightness grows with time (0 → 240 over 4 s) and its first timestamp is 2 s
  await page.getByTestId('import-file').setInputFiles([fx('offset.mp4')]);
  await expect(page.getByText('0:04', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Add offset.mp4 to timeline' }).click();
  const read = () =>
    page.evaluate(() => {
      const c = document.querySelector<HTMLCanvasElement>('[data-testid=preview-canvas]')!;
      return c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data[1];
    });
  const ruler = (await page.getByTestId('ruler').boundingBox())!;
  const at = async (t: number) => {
    await page.mouse.click(ruler.x + t * 14, ruler.y + 10);
    await expect.poll(read, { timeout: 5000 }).toBeGreaterThan(t * 60 * 0.85 - 10);
    return read();
  };
  const v1 = await at(1);
  const v3 = await at(3);
  expect(v1).toBeGreaterThan(30);
  expect(v1).toBeLessThan(90);
  expect(v3).toBeGreaterThan(140);
  expect(v3).toBeLessThan(210);
});

test('Shift + scroll moves the timeline sideways, Ctrl + scroll zooms around the mouse', async ({ page }) => {
  await page.getByTestId('import-file').setInputFiles([fx('clip.mp4')]);
  for (let i = 0; i < 8; i++) await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.getByRole('button', { name: 'Extend timeline by 10 seconds' }).click();
  const sc = page.getByTestId('tl-scroll');
  const box = (await sc.boundingBox())!;
  const scrollLeft = () => sc.evaluate((el) => el.scrollLeft);
  const zoom = () => page.getByText(/^\d+%$/).textContent();

  // Ctrl + scroll up zooms in; the time under the mouse stays under the mouse
  const headWidth = await page.getByTestId('track-V1').evaluate((el) => el.getBoundingClientRect().width);
  const mx = box.x + headWidth + 20 * 14; // 0:20 at 100 %
  await page.mouse.move(mx, box.y + 60);
  expect(await zoom()).toBe('100%');
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await expect.poll(zoom).toBe('150%');
  const s1 = await scrollLeft();
  expect(Math.abs(s1 + (mx - box.x) - headWidth - 20 * 21)).toBeLessThan(2); // 21 px per second at 150 %

  // Ctrl + scroll down zooms out again
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 120);
  await page.keyboard.up('Control');
  await expect.poll(zoom).toBe('100%');

  // Shift + scroll moves sideways
  await page.keyboard.down('Control');
  for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await expect.poll(zoom).not.toBe('100%');
  const before = await scrollLeft();
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 200);
  await page.keyboard.up('Shift');
  await expect.poll(scrollLeft).toBeGreaterThan(before + 100);
  const mid = await scrollLeft();
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, -150);
  await page.keyboard.up('Shift');
  await expect.poll(scrollLeft).toBeLessThan(mid - 100);
});
