import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const fx = (f: string) => path.join(import.meta.dirname, 'fixtures', f);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vicuto-feat-'));
const gen = (f: string) => path.join(tmp, f);

test.beforeAll(() => {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', gen('red.mp4')]);
  // slow to seek: 1080p, one keyframe every 10 s
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=10',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '300', '-pix_fmt', 'yuv420p', gen('longgop.mp4')]);
});

/** RGB of the preview canvas at (x, y) in its 1280×720 pixels. */
async function previewPx(page: Page, x: number, y: number) {
  return page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement, [x, y]) => [...c.getContext('2d')!.getImageData(x, y, 1, 1).data].slice(0, 3), [x, y]);
}
/** RGB of an exported frame at time t, pixel (x, y). */
function filePx(file: string, t: number, x: number, y: number) {
  const buf = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', `crop=4:4:${x - 2}:${y - 2},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return [buf[0], buf[1], buf[2]];
}
/** Pixels of a 1-pixel-high row of an exported frame. */
function fileRow(file: string, t: number, x: number, y: number, w: number) {
  const buf = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', `crop=${w}:2:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const out: number[][] = [];
  for (let i = 0; i + 2 < w * 3; i += 3) out.push([buf[i], buf[i + 1], buf[i + 2]]);
  return out;
}
const red = ([r, g, b]: number[]) => r > 180 && g < 70 && b < 70;
const black = ([r, g, b]: number[]) => r < 30 && g < 30 && b < 30;
const halfRed = ([r, g, b]: number[]) => r > 90 && r < 170 && g < 50 && b < 50;

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('waveform band and volume line: dragging the line changes the clip volume, undo restores it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByTestId('import-file').setInputFiles([fx('clip.mp4'), fx('tone.mp3')]);
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await page.getByRole('button', { name: 'Add tone.mp3 to timeline' }).click();

  const v = page.getByTestId('lane-V1').getByTestId('clip').first();
  const line = v.getByTestId('vol-line');
  await expect(line).toBeVisible();
  // waveform is drawn (canvas has non-transparent pixels)
  const drawn = await v.locator('canvas.wave').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  });
  expect(drawn).toBeGreaterThan(50);

  // drag the line down to the bottom of the band → −30 dB
  const b = (await line.boundingBox())!;
  const band = (await v.getByTestId('clip-audio').boundingBox())!;
  await page.mouse.move(b.x + 40, b.y + 1);
  await page.mouse.down();
  await page.mouse.move(b.x + 40, band.y + band.height / 2, { steps: 4 });
  await page.mouse.move(b.x + 40, band.y + band.height + 30, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('lane-V1').getByText('Audio · −30 dB')).toBeVisible();
  await expect(page.getByLabel('Video sound volume')).toHaveValue('-30');
  // the clip did not move while dragging the line
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(1);
  expect((await v.boundingBox())!.x).toBeCloseTo(band.x, 0);

  // undo restores 0 dB
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('lane-V1').getByText('Audio · 0 dB')).toBeVisible();

  // audio clip: drag the line up to the top → +12 dB
  const a = page.getByTestId('lane-A1').getByTestId('clip').first();
  const al = (await a.getByTestId('vol-line').boundingBox())!;
  await page.mouse.move(al.x + 40, al.y + 1);
  await page.mouse.down();
  await page.mouse.move(al.x + 40, al.y - 60, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByLabel('Volume', { exact: true })).toHaveValue('12');
  expect(errors).toEqual([]);
});

test('range tool removes a part of a clip on the picked tracks, leaving a gap; undo restores it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByTestId('import-file').setInputFiles([fx('clip.mp4'), fx('tone.mp3')]);
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click(); // V1 0..5
  await page.getByRole('button', { name: 'Add tone.mp3 to timeline' }).click(); // A1 0..4
  // zoom so 1 s = 56 px (400%)
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(page.getByText('400%')).toBeVisible();
  await page.keyboard.press('r');
  await expect(page.getByRole('button', { name: 'Range tool' })).toHaveAttribute('aria-pressed', 'true');

  // drag from 1 s on V1 to 2 s on A1 (snap off for exact times)
  await page.getByRole('button', { name: 'Snap' }).click();
  const v1 = (await page.getByTestId('lane-V1').boundingBox())!;
  const a1 = (await page.getByTestId('lane-A1').boundingBox())!;
  await page.mouse.move(v1.x + 56, v1.y + 20);
  await page.mouse.down();
  await page.mouse.move(v1.x + 90, a1.y + 20, { steps: 4 });
  await page.mouse.move(v1.x + 112, a1.y + 20, { steps: 4 });
  await page.mouse.up();
  await expect(page.getByTestId('cut-label')).toHaveText('0:01.0 – 0:02.0 · Video 1, Audio 1');
  await expect(page.getByTestId('cut-V1')).toBeVisible();
  await expect(page.getByTestId('cut-A1')).toBeVisible();
  await expect(page.getByTestId('cut-V2')).toHaveCount(0);

  await page.keyboard.press('Delete');
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(2);
  await expect(page.getByTestId('lane-A1').getByTestId('clip')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'clip.mp4, 0:00.0 to 0:01.0' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'clip.mp4, 0:02.0 to 0:05.0' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'tone.mp3, 0:02.0 to 0:04.0' })).toBeVisible();
  await expect(page.getByTestId('cut-label')).toHaveCount(0);

  // the right part still plays the same source time: select it, source in is 2 s
  await page.keyboard.press('a');
  await page.getByRole('button', { name: 'clip.mp4, 0:02.0 to 0:05.0' }).click({ position: { x: 20, y: 20 } });
  await expect(page.getByTestId('src-in')).toHaveText('0:02.0');

  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(1);
  await expect(page.getByTestId('lane-A1').getByTestId('clip')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('clip transform: scale, position, crop, opacity in the Clip panel and drag in the preview; export matches', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByTestId('import-file').setInputFiles([gen('red.mp4')]);
  await expect(page.getByTestId('bin-item')).toHaveCount(1);
  await page.getByRole('button', { name: 'Add red.mp4 to timeline' }).click();
  await page.getByTestId('ruler').click({ position: { x: 14, y: 10 } }); // 1 s
  await expect.poll(() => previewPx(page, 100, 360).then(red)).toBe(true);
  await expect(page.getByTestId('tf-box')).toBeVisible();

  const set = async (label: string, v: string) => {
    const f = page.getByLabel(label, { exact: true });
    await f.fill(v);
    await f.press('Enter');
  };
  await set('Scale', '50');
  await set('Position X', '25');
  // picture is now 640×360 centred at (960, 360)
  await expect.poll(() => previewPx(page, 960, 360).then(red)).toBe(true);
  await expect.poll(() => previewPx(page, 320, 360).then(black)).toBe(true);
  await expect.poll(() => previewPx(page, 960, 100).then(black)).toBe(true);

  await set('Crop left', '50');
  // picture spans x 640..1280; cropping its left half leaves 960..1280
  await expect.poll(() => previewPx(page, 900, 360).then(black)).toBe(true);
  await expect.poll(() => previewPx(page, 1100, 360).then(red)).toBe(true);

  await page.getByLabel('Opacity slider').fill('50');
  await page.getByLabel('Opacity slider').dispatchEvent('keyup');
  await expect.poll(() => previewPx(page, 1100, 360).then(halfRed)).toBe(true);
  await expect(page.getByLabel('Opacity', { exact: true })).toHaveValue('50');

  // drag the picture 25% of the width to the left in the preview
  const ov = (await page.getByTestId('preview-overlay').boundingBox())!;
  const sx = ov.width / 1280;
  await page.mouse.move(ov.x + 1100 * sx, ov.y + 360 * sx);
  await page.mouse.down();
  await page.mouse.move(ov.x + 900 * sx, ov.y + 360 * sx, { steps: 5 });
  await page.mouse.move(ov.x + 780 * sx, ov.y + 360 * sx, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('0');
  // now visible at 640..960
  await expect.poll(() => previewPx(page, 800, 360).then(halfRed)).toBe(true);
  await expect.poll(() => previewPx(page, 1100, 360).then(black)).toBe(true);

  // undo the drag, then redo
  await page.keyboard.press('Control+z');
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('25');
  await page.keyboard.press('Control+Shift+z');
  await expect(page.getByLabel('Position X', { exact: true })).toHaveValue('0');

  // export at 720p: same picture
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dl = page.getByTestId('download');
  await expect(dl).toBeVisible({ timeout: 100_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), dl.click()]);
  const file = (await download.path())!;
  expect(halfRed(filePx(file, 1, 800, 360))).toBe(true);
  expect(black(filePx(file, 1, 500, 360))).toBe(true); // cropped-off left half
  expect(black(filePx(file, 1, 1100, 360))).toBe(true); // right of the picture
  expect(black(filePx(file, 1, 800, 100))).toBe(true); // above the picture
  await page.keyboard.press('Escape');

  // reset
  await page.getByRole('group', { name: 'Transform' }).getByRole('button', { name: 'Reset' }).click();
  await expect(page.getByLabel('Scale', { exact: true })).toHaveValue('100');
  await expect.poll(() => previewPx(page, 100, 360).then(red)).toBe(true);
  expect(errors).toEqual([]);
});

test('text: add, type, style, place, animate; preview and export show it', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // black background video so text is easy to find
  await page.getByTestId('import-file').setInputFiles([gen('red.mp4')]);
  await page.getByRole('button', { name: 'Add red.mp4 to timeline' }).click(); // 0..4
  await page.getByRole('button', { name: 'Add text' }).click(); // at 0, 5 s
  await expect(page.locator('#tx-content')).toBeFocused();
  await page.keyboard.type('Hello สวัสดี');
  await page.locator('#tx-content').blur();
  const tclip = page.getByTestId('lane-T1').getByTestId('clip');
  await expect(tclip).toHaveCount(1);
  await expect(tclip).toHaveAccessibleName(/^Text "Hello สวัสดี", 0:00\.0 to 0:05\.0$/);

  // green background box, fully opaque, no animation: centre pixel turns green
  await page.getByLabel('Background box').check();
  await page.getByLabel('Background color').fill('#00ff00');
  const bo = page.getByLabel('Background opacity');
  await bo.fill('100');
  await bo.press('Enter');
  await page.getByLabel('Animate in').selectOption('none');
  await page.getByLabel('Animate out').selectOption('none');
  await page.getByTestId('ruler').click({ position: { x: 14, y: 10 } }); // 1 s
  const green = ([r, g, b]: number[]) => g > 180 && r < 80 && b < 80;
  await expect.poll(() => previewPx(page, 640, 360).then(green)).toBe(true);

  // style controls
  await page.getByLabel('Font', { exact: true }).selectOption('Bebas Neue');
  await page.getByRole('button', { name: 'Italic' }).click();
  await expect(page.getByRole('button', { name: 'Italic' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => document.fonts.check('italic 700 40px "Bebas Neue"', 'Hello'))).toBe(true);
  await page.getByLabel('Color', { exact: true }).fill('#ff0000');
  await page.getByLabel('Size').fill('150');
  await page.getByLabel('Size').press('Enter');

  // quick place: top left → box moves away from the centre
  await page.getByRole('button', { name: 'Place top left' }).click();
  await expect(page.getByLabel('Position X')).toHaveValue('-30');
  await expect.poll(() => previewPx(page, 640, 360).then(red)).toBe(true); // video shows through
  const anyGreenNear = async (x: number, y: number) => {
    for (let d = -40; d <= 40; d += 8) if (green(await previewPx(page, x + d, y))) return true;
    return false;
  };
  await expect.poll(() => anyGreenNear(640 - 0.3 * 1280, 360 - 0.36 * 720)).toBe(true);

  // drag the text in the preview back to the centre
  const ov = (await page.getByTestId('preview-overlay').boundingBox())!;
  const sx = ov.width / 1280;
  await page.mouse.move(ov.x + (640 - 384) * sx, ov.y + (360 - 259.2) * sx);
  await page.mouse.down();
  await page.mouse.move(ov.x + 500 * sx, ov.y + 300 * sx, { steps: 5 });
  await page.mouse.move(ov.x + 640 * sx, ov.y + 360 * sx, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByLabel('Position X')).toHaveValue('0');
  await expect(page.getByLabel('Position Y')).toHaveValue('0');
  await expect.poll(() => anyGreenNear(640, 360)).toBe(true);

  // fade in: nothing at the very start of the clip, full at 1 s
  await page.getByLabel('Animate in').selectOption('fade');
  await page.getByTestId('ruler').click({ position: { x: 0, y: 10 } });
  await expect.poll(() => previewPx(page, 640, 300).then(red)).toBe(true);

  // ticker: text crosses the frame from right to left over the clip
  await page.getByLabel('Animate in').selectOption('none');
  await page.getByLabel('Movement').selectOption('ticker');

  // second text with T goes on Text 2 (Text 1 is busy there)
  await page.getByTestId('ruler').click({ position: { x: 14, y: 10 } });
  await page.getByTestId('preview-canvas').click({ position: { x: 5, y: 5 }, force: true }).catch(() => {});
  await page.keyboard.press('Escape');
  await page.keyboard.press('t');
  await expect(page.getByTestId('lane-T2').getByTestId('clip')).toHaveCount(1);
  const secondText = page.locator('#tx-content');
  await expect(secondText).toBeFocused();
  await page.keyboard.type('Second');
  await expect(secondText).toHaveValue('Second');
  await page.keyboard.press('Tab');
  await expect(secondText).not.toBeFocused();
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('lane-T2').getByTestId('clip')).toHaveCount(1);
  await expect(secondText).not.toHaveValue('Second');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('lane-T2').getByTestId('clip')).toHaveCount(0);

  // export 0..4 s at 720p, 30 fps
  await page.keyboard.press('Home');
  await page.keyboard.press('i');
  await page.getByTestId('ruler').click({ position: { x: 56, y: 10 } });
  await page.keyboard.press('o');
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dl = page.getByTestId('download');
  await expect(dl).toBeVisible({ timeout: 100_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), dl.click()]);
  const file = (await download.path())!;
  // ticker over a 5 s clip: centred at 2.5 s, still right of centre at 1 s
  const greens = (t: number) => fileRow(file, t, 540, 360, 200).filter(green).length;
  expect(greens(2.5)).toBeGreaterThan(20);
  expect(greens(0.5)).toBe(0); // still off to the right
  expect(red(filePx(file, 0.5, 640, 360))).toBe(true);
  expect(errors).toEqual([]);
});

test('right-click clears the export range; the playhead can be dragged and the preview never goes black while scrubbing', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.getByTestId('import-file').setInputFiles([gen('longgop.mp4')]);
  await expect(page.getByTestId('bin-item')).toHaveCount(1);
  await page.getByRole('button', { name: 'Add longgop.mp4 to timeline' }).click(); // 0..10 s of video
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Zoom in' }).click(); // 300%: 42 px/s

  // export range by keys, then right-click the strip to clear it
  await page.getByTestId('ruler').click({ position: { x: 42, y: 10 } });
  await page.keyboard.press('i');
  await page.getByTestId('ruler').click({ position: { x: 168, y: 10 } });
  await page.keyboard.press('o');
  await expect(page.getByTestId('range-label')).toHaveText('0:01.0 – 0:04.0');
  await page.getByTestId('range-strip').click({ button: 'right', position: { x: 100, y: 10 } });
  await expect(page.getByTestId('range-label')).toHaveText('Whole timeline');
  await page.keyboard.press('Control+z');
  await expect(page.getByTestId('range-label')).toHaveText('0:01.0 – 0:04.0');

  // drag the playhead line (over the lanes) from 4 s to about 9 s
  await expect.poll(() => page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(640, 200, 1, 1).data].slice(0, 3).some((v) => v > 40))).toBe(true);
  const snap = () => page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
    const d = c.getContext('2d')!.getImageData(0, 0, 1280, 720).data;
    let h = 0;
    for (let k = 0; k < d.length; k += 4 * 101) h = (h * 31 + d[k] + d[k + 1] * 7 + d[k + 2] * 13) >>> 0;
    return h;
  });
  const before = await snap();
  const ph = (await page.getByTestId('playhead').boundingBox())!;
  const lane = (await page.getByTestId('lane-V2').boundingBox())!; // an empty part of a track
  const y = lane.y + 20;
  await page.mouse.move(ph.x + 1, y);
  await page.mouse.down();
  let black = 0;
  for (let i = 1; i <= 20; i++) {
    await page.mouse.move(ph.x + 1 + i * 10.5, y);
    await page.waitForTimeout(16);
    const lit = await page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
      const d = c.getContext('2d')!.getImageData(0, 0, 1280, 720).data;
      let n = 0;
      for (let k = 0; k < d.length; k += 4 * 997) if (d[k] + d[k + 1] + d[k + 2] > 60) n++;
      return n;
    });
    if (lit === 0) black++;
  }
  await page.mouse.up();
  expect(black).toBe(0);
  // and it shows the new position once the seek lands
  await expect.poll(snap, { timeout: 10_000 }).not.toBe(before);
  const v = Number(await page.getByTestId('ruler').getAttribute('aria-valuenow'));
  expect(v).toBeGreaterThan(8.5);
  expect(v).toBeLessThan(9.5);
  // the clip under the playhead was not moved by the drag
  await expect(page.getByRole('button', { name: 'longgop.mp4, 0:00.0 to 0:10.0' })).toBeVisible();
  expect(errors).toEqual([]);
});
