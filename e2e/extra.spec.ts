import { expect, test, type Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function clearStoredFiles(page: Page) {
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory();
    await root.removeEntry('cutline-media', { recursive: true }).catch(() => {});
    indexedDB.deleteDatabase('cutline-media');
  });
}

const fx = (f: string) => path.join(import.meta.dirname, 'fixtures', f);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vicuto-extra-'));
const gen = (f: string) => path.join(tmp, f);
const PPS = 14; // pixels per second at 100% zoom

test.beforeAll(() => {
  const ff = (...a: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a]);
  // red video, 4 s, with a 440 Hz tone; blue video, 2 s, no sound
  ff('-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', gen('red.mp4'));
  ff('-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', gen('blue.mp4'));
  // Video with a visible mid-source cut and sound all the way to the end, for rate mapping.
  ff('-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=2',
    '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-map', '2:a', '-t', '4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', gen('speed.mp4'));
  // mono 48 kHz WAV, 2 s, for the URL import resampling check
  ff('-f', 'lavfi', '-i', 'sine=frequency=1000:sample_rate=48000:duration=2', '-ac', '1', '-c:a', 'pcm_s16le', gen('mono48k.wav'));
});

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

// ---------- helpers ----------
const lane = (page: Page, t: string) => page.getByTestId(`lane-${t}`);

async function importFiles(page: Page, files: string[]) {
  const before = await page.getByTestId('bin-item').count();
  await page.getByTestId('import-file').setInputFiles(files);
  await expect(page.getByTestId('bin-item')).toHaveCount(before + files.length);
}

async function seekTo(page: Page, t: number) {
  const box = (await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(box.x + t * PPS, box.y + 10);
  await expect(page.getByTestId('ruler')).toHaveAttribute('aria-valuenow', String(Math.round(t * 10) / 10));
}

async function shortenTo10(page: Page, times = 5) {
  for (let i = 0; i < times; i++) await page.getByRole('button', { name: 'Shorten timeline by 10 seconds' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('0:10');
}

async function exportAndDownload(page: Page, opts: { res?: RegExp; fps?: string } = {}) {
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: opts.res ?? /^720p/ }).click();
  if (opts.fps) await page.getByRole('group', { name: 'Frame rate' }).getByRole('button', { name: opts.fps, exact: true }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dl = page.getByTestId('download');
  await expect(dl).toBeVisible({ timeout: 100_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), dl.click()]);
  return (await download.path())!;
}

function probe(file: string) {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_streams', '-show_format', '-of', 'json', file]).toString());
}

/** Mean volume (dB) of the audio between a and a+d seconds; -Infinity for digital silence. */
function meanVolume(file: string, a: number, d: number): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(a), '-t', String(d), '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-']);
  const m = r.stderr.toString().match(/mean_volume:\s*(-?[\d.]+|-inf) dB/);
  if (!m) throw new Error('no volumedetect output:\n' + r.stderr.toString());
  return m[1] === '-inf' ? -Infinity : Number(m[1]);
}

/** Average RGB of the video frame at time t. */
function frameColor(file: string, t: number): [number, number, number] {
  const buf = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', 'crop=iw/2:ih/2:iw/4:ih/4,scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}
const isRed = ([r, g, b]: number[]) => r > 180 && g < 60 && b < 60;
const isBlue = ([r, g, b]: number[]) => b > 180 && r < 60 && g < 60;
const isBlack = ([r, g, b]: number[]) => r < 25 && g < 25 && b < 25;

// ---------- keyboard ----------
test('keyboard: S splits, Delete removes, Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y undo and redo, I/O set the range, Home/End', async ({ page }) => {
  await importFiles(page, [fx('clip.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  const clips = lane(page, 'V1').getByTestId('clip');
  await expect(clips).toHaveCount(1);
  await seekTo(page, 2);
  // the clip is still selected after adding it; S splits at the playhead
  await page.keyboard.press('s');
  await expect(clips).toHaveCount(2);
  await expect(clips.nth(0)).toHaveAttribute('aria-label', /0:00\.0 to 0:02\.0/);
  await expect(clips.nth(1)).toHaveAttribute('aria-label', /0:02\.0 to 0:05\.0/);
  // the right part is selected now
  await expect(clips.nth(1)).toHaveAttribute('aria-pressed', 'true');

  await page.keyboard.press('Control+z');
  await expect(clips).toHaveCount(1);
  await page.keyboard.press('Control+Shift+z');
  await expect(clips).toHaveCount(2);
  await page.keyboard.press('Control+z');
  await expect(clips).toHaveCount(1);
  await page.keyboard.press('Control+y');
  await expect(clips).toHaveCount(2);

  // Delete removes the selected (right) part
  await page.keyboard.press('Delete');
  await expect(clips).toHaveCount(1);
  await expect(clips.first()).toHaveAttribute('aria-label', /0:00\.0 to 0:02\.0/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(clips).toHaveCount(2);
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(clips).toHaveCount(1);

  // I / O
  await seekTo(page, 1);
  await page.keyboard.press('i');
  await expect(page.getByTestId('range-label')).toHaveText('0:01.0 – 1:00.0');
  await seekTo(page, 3);
  await page.keyboard.press('o');
  await expect(page.getByTestId('range-label')).toHaveText('0:01.0 – 0:03.0');
  // O before the in point starts the range at 0
  await seekTo(page, 0.5);
  await page.keyboard.press('o');
  await expect(page.getByTestId('range-label')).toHaveText('0:00.0 – 0:00.5');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('range-label')).toHaveText('0:01.0 – 0:03.0');

  // Home / End
  await page.keyboard.press('End');
  await expect(page.getByTestId('timecode')).toContainText('00:01:00.00 /');
  await page.keyboard.press('Home');
  await expect(page.getByTestId('timecode')).toContainText('00:00:00.00 /');
});

test('keyboard: Space plays and pauses (focus on the ruler)', async ({ page }) => {
  await importFiles(page, [fx('clip.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await seekTo(page, 0); // focuses the ruler
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.waitForTimeout(600);
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  const now = Number(await page.getByTestId('ruler').getAttribute('aria-valuenow'));
  expect(now).toBeGreaterThan(0.2);
});

// Regression test: clips are <button>s, and App
test('keyboard: Space plays after clicking a clip', async ({ page }) => {
  await importFiles(page, [fx('clip.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await lane(page, 'V1').getByTestId('clip').click({ position: { x: 30, y: 20 } });
  await page.keyboard.press(' ');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 2000 });
});

test('keyboard: typing in the project name does not edit the timeline', async ({ page }) => {
  await importFiles(page, [fx('clip.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await seekTo(page, 2);
  const name = page.getByLabel('Project name');
  await name.click();
  await name.press('End');
  await name.press('Backspace');
  await name.press('Delete');
  await name.pressSequentially('s io');
  await expect(lane(page, 'V1').getByTestId('clip')).toHaveCount(1);
  await expect(page.getByTestId('range-label')).toHaveText('Whole timeline');
  await expect(name).toHaveValue('Untitled projecs io');
});

// ---------- split + undo/redo with the buttons ----------
test('split with the button, then undo and redo restore exact positions', async ({ page }) => {
  await importFiles(page, [fx('clip.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  const clips = lane(page, 'V1').getByTestId('clip');
  await seekTo(page, 3);
  await page.getByRole('button', { name: 'Split' }).click();
  await expect(clips).toHaveCount(2);
  await expect(page.getByTestId('src-in')).toHaveText('0:03.0');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(clips).toHaveCount(1);
  await expect(clips.first()).toHaveAttribute('aria-label', /0:00\.0 to 0:05\.0/);
  await expect(page.getByRole('button', { name: 'Redo' })).toBeEnabled();
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(clips).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Redo' })).toBeDisabled();
  // split is disabled when the playhead is outside the selected clip
  await clips.nth(0).click({ position: { x: 10, y: 20 } });
  await seekTo(page, 6);
  await expect(page.getByRole('button', { name: 'Split' })).toBeDisabled();
});

// ---------- trimming in the inspector ----------
test('inspector trim: neighbour on another track does not block; neighbour on the same track does', async ({ page }) => {
  await importFiles(page, [fx('clip.mp4'), fx('silent.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click(); // V1 0..5
  await page.getByTestId('bin-item').filter({ hasText: 'silent.mp4' }).dragTo(lane(page, 'V2'), { targetPosition: { x: 5 * PPS, y: 30 } }); // V2 5..8
  await expect(lane(page, 'V2').getByTestId('clip')).toHaveAttribute('aria-label', /0:05\.0 to 0:08\.0/);
  const v1 = lane(page, 'V1').getByTestId('clip');
  await v1.click({ position: { x: 30, y: 20 } });
  await page.getByRole('button', { name: 'Trim end by 1 second' }).click();
  await expect(page.getByTestId('src-out')).toHaveText('0:04.0');
  await page.getByRole('button', { name: 'Extend end by 1 second' }).click();
  await expect(page.getByTestId('src-out')).toHaveText('0:05.0');
  await expect(page.getByRole('button', { name: 'Extend end by 1 second' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Extend start by 1 second' })).toBeDisabled();

  // add a second clip.mp4 right after the first on V1 and try to extend the first one back over it
  await page.getByRole('button', { name: 'Trim end by 1 second' }).click(); // 0..4
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click(); // 4..9
  await expect(v1.nth(1)).toHaveAttribute('aria-label', /0:04\.0 to 0:09\.0/);
  await v1.nth(0).click({ position: { x: 10, y: 20 } });
  await page.getByRole('button', { name: 'Extend end by 1 second' }).click();
  await expect(page.getByTestId('src-out')).toHaveText('0:04.0');
  // trimming the start of the second clip and extending it back is fine, but stops at the first clip
  await v1.nth(1).click({ position: { x: 30, y: 20 } });
  await page.getByRole('button', { name: 'Trim start by 1 second' }).click();
  await page.getByRole('button', { name: 'Trim start by 1 second' }).click();
  await expect(v1.nth(1)).toHaveAttribute('aria-label', /0:06\.0 to 0:09\.0/);
  await page.getByRole('button', { name: 'Extend start by 1 second' }).click();
  await page.getByRole('button', { name: 'Extend start by 1 second' }).click();
  await expect(v1.nth(1)).toHaveAttribute('aria-label', /0:04\.0 to 0:09\.0/);
  await expect(page.getByTestId('src-in')).toHaveText('0:00.0');
  // trim start repeatedly never goes below the minimum length
  for (let i = 0; i < 7; i++) await page.getByRole('button', { name: 'Trim start by 1 second' }).click();
  await expect(page.getByTestId('clip-dur')).toHaveText('0:00.1');
});

// ---------- timeline length ----------
test('timeline length: -10s stops at 10 s with a message', async ({ page }) => {
  await shortenTo10(page);
  await page.getByRole('button', { name: 'Shorten timeline by 10 seconds' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('0:10');
  await expect(page.getByText('The timeline is at its shortest (10 seconds).')).toBeVisible();
  // with an 5 s clip the floor is still 10 s
  await importFiles(page, [fx('clip.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.getByRole('button', { name: 'Shorten timeline by 10 seconds' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('0:10');
  // content longer than 10 s raises the floor to the content, rounded up
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('0:15');
  await page.getByRole('button', { name: 'Extend timeline by 10 seconds' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('0:25');
  await page.getByRole('button', { name: 'Shorten timeline by 10 seconds' }).click();
  await page.getByRole('button', { name: 'Shorten timeline by 10 seconds' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('0:15');
});

// Regression test: pressing -10s at the floor still commits (App
test('timeline length: -10s at the floor adds no undo step', async ({ page }) => {
  await shortenTo10(page);
  await page.getByRole('button', { name: 'Shorten timeline by 10 seconds' }).click(); // no-op
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('0:20', { timeout: 2000 });
});

// ---------- paste beyond the end ----------
test('paste at the end of the timeline grows it', async ({ page }) => {
  await shortenTo10(page);
  await importFiles(page, [fx('clip.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  const clips = lane(page, 'V1').getByTestId('clip');
  await clips.first().click({ position: { x: 30, y: 20 } });
  await page.keyboard.press('Control+c');
  await page.keyboard.press('End');
  await expect(page.getByTestId('timecode')).toContainText('00:00:10.00 /');
  await page.keyboard.press('Control+v');
  await expect(clips).toHaveCount(2);
  await expect(clips.nth(1)).toHaveAttribute('aria-label', /0:10\.0 to 0:15\.0/);
  await expect(page.getByTestId('tl-length')).toHaveText('0:15');
  await expect(page.getByText('Timeline extended to fit the pasted clip.')).toBeVisible();
  // undo removes the clip and the growth
  await page.keyboard.press('Control+z');
  await expect(clips).toHaveCount(1);
  await expect(page.getByTestId('tl-length')).toHaveText('0:10');
});

// ---------- export ----------
test('export the whole timeline: V2 over V1, frame count, duration, sound where expected', async ({ page }) => {
  await shortenTo10(page);
  await importFiles(page, [gen('red.mp4'), gen('blue.mp4')]);
  await page.getByRole('button', { name: 'Add red.mp4 to timeline' }).click(); // V1 0..4 with tone
  await page.getByTestId('bin-item').filter({ hasText: 'blue.mp4' }).dragTo(lane(page, 'V2'), { targetPosition: { x: 1 * PPS + 2, y: 30 } });
  await expect(lane(page, 'V2').getByTestId('clip')).toHaveAttribute('aria-label', /0:01\.\d to 0:03\.\d/);
  const label = (await lane(page, 'V2').getByTestId('clip').getAttribute('aria-label'))!;
  const v2Start = Number(label.match(/0:(\d\d\.\d) to/)![1]);

  await page.getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByRole('button', { name: /Whole timeline/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /Whole timeline/ })).toContainText('0:10.0');
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const file = await exportAndDownload(page);

  const p = probe(file);
  const v = p.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  const a = p.streams.find((s: { codec_type: string }) => s.codec_type === 'audio');
  expect([v.width, v.height]).toEqual([1280, 720]);
  expect(Number(v.nb_read_frames)).toBe(300);
  expect(Number(v.duration)).toBeCloseTo(10, 1);
  expect(Number(p.format.duration)).toBeGreaterThan(9.9);
  expect(Number(p.format.duration)).toBeLessThan(10.2);
  expect(Number(a.duration)).toBeGreaterThan(9.9);

  expect(isRed(frameColor(file, 0.5))).toBe(true);
  expect(isBlue(frameColor(file, v2Start + 1))).toBe(true);
  expect(isRed(frameColor(file, 3.6))).toBe(true);
  expect(isBlack(frameColor(file, 6))).toBe(true);

  const loud = meanVolume(file, 0.3, 3.4);
  expect(loud).toBeGreaterThan(-30);
  expect(meanVolume(file, 4.5, 5)).toBeLessThan(-70);
});

test('export: -30 dB clip is about 30 dB quieter and a muted clip is silent', async ({ page }) => {
  await importFiles(page, [gen('red.mp4')]);
  const add = page.getByRole('button', { name: 'Add red.mp4 to timeline' });
  await add.click(); // 0..4 at 0 dB
  await add.click(); // 4..8, selected
  const vol = page.getByLabel('Video sound volume');
  await vol.fill('-30');
  await vol.dispatchEvent('keyup');
  await expect(lane(page, 'V1').getByText('−30 dB')).toBeVisible();
  await add.click(); // 8..12, selected
  await page.getByRole('button', { name: 'Mute clip audio' }).click();
  await expect(lane(page, 'V1').getByText('Muted')).toBeVisible();
  // export only the clips: range 0..12
  await seekTo(page, 0);
  await page.keyboard.press('i');
  await seekTo(page, 12);
  await page.keyboard.press('o');
  await expect(page.getByTestId('range-label')).toHaveText('0:00.0 – 0:12.0');
  const file = await exportAndDownload(page, { fps: '24' });

  const full = meanVolume(file, 0.3, 3.4);
  const quiet = meanVolume(file, 4.3, 3.4);
  const muted = meanVolume(file, 8.3, 3.4);
  expect(full).toBeGreaterThan(-30);
  expect(full - quiet).toBeGreaterThan(27);
  expect(full - quiet).toBeLessThan(33);
  expect(muted).toBeLessThan(-80);
});

test('export can be cancelled and the dialog goes back to the form', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await importFiles(page, [fx('clip.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.getByRole('button', { name: 'Extend timeline by 10 seconds' }).click(); // 70 s, slow to export at 1080p 60 fps
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: /^1080p/ }).click();
  await page.getByRole('group', { name: 'Frame rate' }).getByRole('button', { name: '60', exact: true }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const bar = page.getByRole('progressbar', { name: 'Export progress' });
  await expect(bar).toBeVisible();
  await expect(page.getByText(/Frame [1-9]\d* of 4200/)).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Cancel export' }).click();
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('download')).toHaveCount(0);
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  // a new export after cancelling still works
  await page.getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('group', { name: 'Frame rate' }).getByRole('button', { name: '24', exact: true }).click();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await shortenTo10(page, 6);
  const file = await exportAndDownload(page, { fps: '24' });
  const v = probe(file).streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  expect(Number(v.nb_read_frames)).toBe(240);
  expect(errors).toEqual([]);
});

// ---------- URL import ----------
async function wavBytesFromPage(page: Page, name: string): Promise<Buffer> {
  // the bin offers the converted WAV as a download
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: `Download ${name}` }).first().click()]);
  expect(dl.suggestedFilename()).toBe(name);
  return fs.readFileSync((await dl.path())!);
}

function wavHeader(buf: Buffer) {
  return {
    riff: buf.toString('ascii', 0, 4),
    wave: buf.toString('ascii', 8, 12),
    fmt: buf.readUInt16LE(20),
    channels: buf.readUInt16LE(22),
    sampleRate: buf.readUInt32LE(24),
    bits: buf.readUInt16LE(34),
    dataSize: buf.readUInt32LE(40),
  };
}

async function importUrl(page: Page, url: string) {
  await page.getByRole('button', { name: 'Import audio from URL' }).click();
  await page.getByLabel('Audio link').fill(url);
  await page.getByRole('button', { name: 'Import and convert' }).click();
  await expect(page.getByText('Added to the source bin · WAV · 44.1 kHz')).toBeVisible({ timeout: 30_000 });
}

test('URL import produces a real 44.1 kHz 16-bit stereo WAV (from MP3)', async ({ page }) => {
  await page.route('https://media.vicuto-test.invalid/**', (r) =>
    r.fulfill({ path: fx('tone.mp3'), headers: { 'content-type': 'audio/mpeg', 'access-control-allow-origin': '*' } }),
  );
  await importUrl(page, 'https://media.vicuto-test.invalid/a/tone.mp3');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.waitForTimeout(700); // project saved to localStorage
  const buf = await wavBytesFromPage(page, 'tone.wav');
  const h = wavHeader(buf);
  expect(h).toMatchObject({ riff: 'RIFF', wave: 'WAVE', fmt: 1, channels: 2, sampleRate: 44100, bits: 16 });
  expect(h.dataSize).toBe(buf.length - 44);
  const seconds = h.dataSize / 4 / 44100;
  expect(seconds).toBeGreaterThan(3.95);
  expect(seconds).toBeLessThan(4.15);
  const f = path.join(tmp, 'url-tone.wav');
  fs.writeFileSync(f, buf);
  const s = probe(f).streams[0];
  expect([s.codec_name, Number(s.sample_rate), s.channels]).toEqual(['pcm_s16le', 44100, 2]);
  const ref = meanVolume(fx('tone.mp3'), 0.5, 3);
  expect(Math.abs(meanVolume(f, 0.5, 3) - ref)).toBeLessThan(1.5);
});

test('URL import resamples a 48 kHz mono WAV to 44.1 kHz stereo with the same sound in both channels', async ({ page }) => {
  await page.route('https://media.vicuto-test.invalid/**', (r) =>
    r.fulfill({ path: gen('mono48k.wav'), headers: { 'content-type': 'audio/wav', 'access-control-allow-origin': '*' } }),
  );
  await importUrl(page, 'https://media.vicuto-test.invalid/beep.wav');
  await page.getByRole('button', { name: 'Add to timeline' }).click();
  await expect(lane(page, 'A1').getByTestId('clip')).toHaveCount(1);
  await page.waitForTimeout(700);
  const buf = await wavBytesFromPage(page, 'beep.wav');
  const h = wavHeader(buf);
  expect(h).toMatchObject({ channels: 2, sampleRate: 44100, bits: 16 });
  expect(h.dataSize / 4).toBe(88200);
  let diff = 0;
  let peak = 0;
  for (let i = 44; i < buf.length; i += 4) {
    const l = buf.readInt16LE(i);
    diff = Math.max(diff, Math.abs(l - buf.readInt16LE(i + 2)));
    peak = Math.max(peak, Math.abs(l));
  }
  expect(diff).toBe(0);
  // sine at amplitude 1/8 => peak about 4096
  expect(peak).toBeGreaterThan(3500);
  expect(peak).toBeLessThan(4700);
  // frequency is preserved: count zero crossings in the left channel (1000 Hz => about 4000 in 2 s)
  let zc = 0;
  for (let i = 48; i < buf.length; i += 4) if (buf.readInt16LE(i) >= 0 !== buf.readInt16LE(i - 4) >= 0) zc++;
  expect(zc).toBeGreaterThan(3950);
  expect(zc).toBeLessThan(4050);
});

test('URL audio is downloaded again after a reload', async ({ page }) => {
  await page.route('https://media.vicuto-test.invalid/**', (r) =>
    r.fulfill({ path: fx('tone.mp3'), headers: { 'content-type': 'audio/mpeg', 'access-control-allow-origin': '*' } }),
  );
  await importUrl(page, 'https://media.vicuto-test.invalid/song.mp3');
  await page.getByRole('button', { name: 'Add to timeline' }).click();
  await page.waitForTimeout(700);
  await clearStoredFiles(page); // not in browser storage: downloaded again from its link
  await page.reload();
  const clip = lane(page, 'A1').getByTestId('clip');
  await expect(clip).toHaveCount(1);
  await expect(clip).not.toHaveAttribute('aria-label', /file missing/, { timeout: 15_000 });
  await expect(page.getByText(/need(s)? re-importing/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add song.wav to timeline' })).toBeVisible();
  await expect(page.getByText('WAV · from URL')).toBeVisible();
});

// ---------- relink ----------
test('relink after reload with Find file; a file of the wrong kind is refused', async ({ page }) => {
  await importFiles(page, [fx('clip.mp4'), fx('tone.mp3')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.waitForTimeout(700);
  await clearStoredFiles(page);
  await page.reload();
  const clip = lane(page, 'V1').getByTestId('clip');
  await expect(clip).toHaveAttribute('aria-label', /file missing/);
  await expect(page.getByText('2 files need re-importing')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Export MP4' })).toBeEnabled();

  // wrong kind
  let [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Find the file clip.mp4' }).click()]);
  await chooser.setFiles(fx('tone.mp3'));
  await expect(page.getByRole('alert').filter({ hasText: 'tone.mp3 is audio, but clip.mp4 was a video' })).toBeVisible();
  await expect(clip).toHaveAttribute('aria-label', /file missing/);

  // the export dialog refuses while the file is missing
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('clip.mp4');
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  // right file
  [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Find the file clip.mp4' }).click()]);
  await chooser.setFiles(fx('clip.mp4'));
  await expect(clip).not.toHaveAttribute('aria-label', /file missing/);
  await expect(page.getByText('1 file needs re-importing')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add clip.mp4 to timeline' })).toBeVisible();
  await expect(lane(page, 'V1').getByTestId('clip-audio')).toHaveCount(1);
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeEnabled();
});

test('relink with a shorter file of another name fits the clip to it and warns', async ({ page }) => {
  await importFiles(page, [fx('clip.mp4')]);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.waitForTimeout(700);
  await clearStoredFiles(page);
  await page.reload();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Find the file clip.mp4' }).click()]);
  await chooser.setFiles(fx('silent.mp4'));
  await expect(page.getByText('silent.mp4 has a different length than clip.mp4')).toBeVisible();
  const clip = lane(page, 'V1').getByTestId('clip');
  await expect(clip).toHaveAttribute('aria-label', /^silent\.mp4, 0:00\.0 to 0:03\.0$/);
  await expect(page.getByText(/need(s)? re-importing/)).toHaveCount(0);
});

test('dynamic video tracks reorder and hide in preview/export; lock and audio state survive reload', async ({ page }) => {
  await shortenTo10(page);
  const add = page.getByRole('combobox', { name: 'Add track' });
  for (let i = 0; i < 3; i++) await add.selectOption('video');
  const title = page.getByRole('textbox', { name: 'Rename Video 5', exact: true });
  await expect(title).toHaveValue('Video 5');
  const header = title.locator('xpath=../..');
  const topLane = header.locator('xpath=..').locator('[data-lane]');
  await importFiles(page, [gen('red.mp4'), gen('blue.mp4')]);
  await page.getByRole('button', { name: 'Add red.mp4 to timeline' }).click();
  await page.getByTestId('bin-item').filter({ hasText: 'blue.mp4' }).dragTo(topLane, { targetPosition: { x: 2, y: 30 } });
  await expect(topLane.getByTestId('clip')).toHaveCount(1);
  await seekTo(page, 1);
  const px = () => page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) =>
    [...c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data].slice(0, 3));
  await expect.poll(async () => isBlue(await px())).toBe(true);

  // The newly created layer moves below V1, so red now covers blue.
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Move Video 5 down', exact: true }).click();
  await expect.poll(async () => isRed(await px())).toBe(true);
  await page.getByRole('button', { name: 'Hide Video 1', exact: true }).click();
  await expect.poll(async () => isBlue(await px())).toBe(true);
  await page.getByRole('button', { name: 'Hide Video 1', exact: true }).click();
  await expect.poll(async () => isRed(await px())).toBe(true);
  await page.getByRole('button', { name: 'Mute Video 1', exact: true }).click();

  await title.fill('Overlay');
  await title.press('Enter');
  await page.getByRole('button', { name: 'Lock Overlay', exact: true }).click();
  const overlayHeader = page.getByRole('textbox', { name: 'Rename Overlay', exact: true }).locator('xpath=../..');
  const overlayLane = overlayHeader.locator('xpath=..').locator('[data-lane]');
  await overlayLane.getByTestId('clip').click();
  await page.keyboard.press('Delete');
  await expect(overlayLane.getByTestId('clip')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Remove Overlay', exact: true })).toBeDisabled();

  await expect.poll(() => page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('cutline.project.v3') ?? '{}');
    return p.doc?.tracks?.some((t: { name: string; locked: boolean }) => t.name === 'Overlay' && t.locked);
  })).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Lock Overlay', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Mute Video 1', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Add red.mp4 to timeline' })).toBeEnabled();
  await seekTo(page, 1);
  await expect.poll(async () => isRed(await px())).toBe(true);
  const file = await exportAndDownload(page, { fps: '24' });
  expect(isRed(frameColor(file, 1))).toBe(true);
  expect(meanVolume(file, 0.5, 1)).toBeLessThan(-70);
});

test('a v1 saved project loads its six original tracks and migrates storage', async ({ page }) => {
  await expect.poll(() => page.evaluate(() => !!localStorage.getItem('cutline.project.v3'))).toBe(true);
  await page.evaluate(() => {
    localStorage.removeItem('cutline.project.v3');
    localStorage.removeItem('cutline.project.v2');
    localStorage.setItem('cutline.project.v1', JSON.stringify({
      name: 'Legacy cut',
      doc: { clips: [], length: 80, range: { a: 2, b: 4 } },
      media: [],
    }));
  });
  await page.reload();
  await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('Legacy cut');
  await expect(page.getByTestId('tl-length')).toHaveText('1:20');
  for (const id of ['T2', 'T1', 'V2', 'V1', 'A1', 'A2']) await expect(lane(page, id)).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => {
    const p = JSON.parse(localStorage.getItem('cutline.project.v3') ?? '{}');
    return p.doc?.tracks?.length;
  })).toBe(6);
  await page.getByRole('button', { name: 'Remove Video 2', exact: true }).click();
  await expect(lane(page, 'V2')).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(lane(page, 'V2')).toHaveCount(1);
});


test('constant 2x speed changes timeline duration and source-time mapping in preview and real MP4', async ({ page }) => {
  await importFiles(page, [gen('speed.mp4')]);
  await page.getByRole('button', { name: 'Add speed.mp4 to timeline' }).click();
  const speed = page.getByLabel('Playback speed');
  await expect(speed).toHaveValue('1');
  await speed.fill('2');
  await speed.press('Enter');
  await expect(page.getByTestId('clip-dur')).toHaveText('0:02.0');
  await expect(lane(page, 'V1').getByTestId('clip')).toHaveAttribute('aria-label', /0:00\.0 to 0:02\.0/);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('clip-dur')).toHaveText('0:04.0');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(speed).toHaveValue('2');
  const px = () => page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) =>
    Array.from(c.getContext('2d')!.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data).slice(0, 3));
  await seekTo(page, 0.5);
  await expect.poll(async () => isRed(await px())).toBe(true);
  await seekTo(page, 1.5);
  await expect.poll(async () => isBlue(await px())).toBe(true);
  await seekTo(page, 2.5);
  await expect.poll(async () => isBlack(await px())).toBe(true);
  await shortenTo10(page);
  const file = await exportAndDownload(page);
  expect(isRed(frameColor(file, 0.5))).toBe(true);
  expect(isBlue(frameColor(file, 1.5))).toBe(true);
  expect(isBlack(frameColor(file, 2.5))).toBe(true);
  // The audio must not stop halfway through the accelerated clip, nor continue into its gap.
  expect(meanVolume(file, 0.3, 0.2)).toBeGreaterThan(-35);
  expect(meanVolume(file, 1.5, 0.2)).toBeGreaterThan(-35);
  expect(meanVolume(file, 2.3, 0.4)).toBeLessThan(-55);
  await page.reload();
  await lane(page, 'V1').getByTestId('clip').click();
  await expect(speed).toHaveValue('2');
  await expect(page.getByTestId('clip-dur')).toHaveText('0:02.0');
});

test('reverse and held frame export the same images as preview and preserve the audio gap', async ({ page }) => {
  await importFiles(page, [gen('speed.mp4')]);
  await page.getByRole('button', { name: 'Add speed.mp4 to timeline' }).click();
  await page.getByRole('button', { name: 'Reverse clip' }).click();
  await expect(page.getByRole('button', { name: 'Reverse clip' })).toHaveAttribute('aria-pressed', 'true');
  const px = () => page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) =>
    Array.from(c.getContext('2d')!.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data).slice(0, 3));
  await seekTo(page, 0.5);
  await expect.poll(async () => isBlue(await px())).toBe(true);
  await seekTo(page, 3.5);
  await expect.poll(async () => isRed(await px())).toBe(true);
  await seekTo(page, 1);
  await page.getByRole('button', { name: 'Freeze frame (2 s)' }).click();
  await expect(lane(page, 'V1').getByTestId('clip')).toHaveCount(3);
  await expect(page.getByTestId('clip-dur')).toHaveText('0:02.0');
  await seekTo(page, 2);
  await expect.poll(async () => isBlue(await px())).toBe(true);
  await seekTo(page, 5.5);
  await expect.poll(async () => isRed(await px())).toBe(true);
  await shortenTo10(page);
  const file = await exportAndDownload(page, { fps: '24' });
  expect(isBlue(frameColor(file, 0.5))).toBe(true);
  expect(isBlue(frameColor(file, 2))).toBe(true);
  expect(isRed(frameColor(file, 5.5))).toBe(true);
  expect(meanVolume(file, 0.2, 0.3)).toBeGreaterThan(-35);
  expect(meanVolume(file, 1.5, 1)).toBeLessThan(-55);
  expect(meanVolume(file, 4.5, 0.5)).toBeGreaterThan(-35);
  expect(meanVolume(file, 6.5, 0.5)).toBeLessThan(-55);
});

test('speed ramp shares source timing between preview and real export', async ({ page }) => {
  await importFiles(page, [gen('speed.mp4')]);
  await page.getByRole('button', { name: 'Add speed.mp4 to timeline' }).click();
  await page.getByLabel('Ramp start rate').fill('0.5');
  await page.getByLabel('Ramp end rate').fill('3.5');
  await page.getByRole('button', { name: 'Apply speed ramp' }).click();
  await expect(page.getByTestId('clip-dur')).toHaveText('0:02.0');
  const px = () => page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) =>
    Array.from(c.getContext('2d')!.getImageData(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1).data).slice(0, 3));
  await seekTo(page, 1);
  await expect.poll(async () => isRed(await px())).toBe(true);
  await seekTo(page, 1.5);
  await expect.poll(async () => isBlue(await px())).toBe(true);
  await shortenTo10(page);
  const file = await exportAndDownload(page, { fps: '24' });
  expect(isRed(frameColor(file, 1))).toBe(true);
  expect(isBlue(frameColor(file, 1.5))).toBe(true);
  expect(isBlack(frameColor(file, 2.5))).toBe(true);
  expect(meanVolume(file, 0.3, 0.2)).toBeGreaterThan(-35);
  expect(meanVolume(file, 1.5, 0.2)).toBeGreaterThan(-35);
  expect(meanVolume(file, 2.3, 0.4)).toBeLessThan(-55);
});

test('frame-step and J/K/L shuttle operate from focused ruler', async ({ page }) => {
  await seekTo(page, 2);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('timecode')).toContainText('00:00:02.03');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('timecode')).toContainText('00:00:02.00');
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.getByTestId('timecode')).toContainText('00:00:03.00');
  await page.keyboard.press('j');
  await expect(page.getByLabel('Shuttle rate')).toHaveText('−1×');
  await page.keyboard.press('j');
  await expect(page.getByLabel('Shuttle rate')).toHaveText('−2×');
  await page.waitForTimeout(300);
  await page.keyboard.press('k');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect(Number(await page.getByTestId('ruler').getAttribute('aria-valuenow'))).toBeLessThan(2.8);
  await page.keyboard.press('l');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.keyboard.press('l');
  await expect(page.getByLabel('Shuttle rate')).toHaveText('2×');
  await page.keyboard.press('k');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
});
