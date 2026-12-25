import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vicuto-stills-'));
const fixture = (name: string) => path.join(tmp, name);
const names = ['red.png', 'blue.jpg', 'green.webp', 'first.gif'];
const PPS = 14;
const colors = [
  ([r, g, b]: number[]) => r > 180 && g < 70 && b < 70,
  ([r, g, b]: number[]) => b > 180 && r < 70 && g < 70,
  ([r, g, b]: number[]) => g > 180 && r < 70 && b < 70,
];
const isRed = colors[0];

test.beforeAll(() => {
  const ff = (...args: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
  for (const [name, color] of [['red.png', 'red'], ['blue.jpg', 'blue'], ['green.webp', 'lime']]) {
    ff('-f', 'lavfi', '-i', 'color=c=' + color + ':s=320x180', '-frames:v', '1', '-threads', '1', fixture(name));
  }
  // A two-frame GIF: the second color differs, so animation would fail this test.
  ff('-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=1:d=1', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=1:d=1',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[out]', '-map', '[out]', '-threads', '1', fixture('first.gif'));
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

async function seek(page: Page, time: number) {
  const box = (await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(box.x + time * PPS, box.y + 10);
  await expect(page.getByTestId('ruler')).toHaveAttribute('aria-valuenow', String(time));
}
function pixel(page: Page) {
  return page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) =>
    [...c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data].slice(0, 3));
}
async function importFiles(page: Page, files: string[]) {
  await page.getByTestId('import-file').setInputFiles(files.map(fixture));
  await expect(page.getByTestId('bin-item')).toHaveCount(files.length);
}

test('PNG, JPG, WebP and GIF import, preview and drag to ordinary video tracks; GIF is always its first frame', async ({ page }) => {
  await importFiles(page, names);
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  await expect(page.getByTestId('bin-item')).toHaveCount(4);
  await page.getByRole('button', { name: 'Video', exact: true }).click();
  await expect(page.getByTestId('bin-item')).toHaveCount(0);
  await page.getByRole('button', { name: 'Image', exact: true }).click();
  for (const name of names) await page.getByRole('button', { name: 'Add ' + name + ' to timeline' }).click();
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(4);
  for (const [time, index] of [[1, 0], [6, 1], [11, 2], [16, 0], [19, 0]]) {
    await seek(page, time);
    await expect.poll(async () => colors[index](await pixel(page))).toBe(true);
  }
  await page.getByTestId('bin-item').filter({ hasText: 'blue.jpg' }).dragTo(page.getByTestId('lane-V2'), {
    targetPosition: { x: 2 * PPS, y: 30 },
  });
  await expect(page.getByTestId('lane-V2').getByTestId('clip')).toHaveAttribute('aria-label', 'blue.jpg, 0:02.0 to 0:07.0');
  await seek(page, 3);
  await expect.poll(async () => colors[1](await pixel(page))).toBe(true);
});

test('timeless image can extend in both directions, survives reload and exports real MP4 frames', async ({ page }) => {
  await importFiles(page, ['first.gif']);
  const lane = page.getByTestId('lane-V1');
  await page.getByTestId('bin-item').filter({ hasText: 'first.gif' }).dragTo(lane, {
    targetPosition: { x: 2 * PPS, y: 30 },
  });
  const clip = lane.getByTestId('clip');
  await expect(clip).toHaveAttribute('aria-label', 'first.gif, 0:02.0 to 0:07.0');
  await clip.click();
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Extend start by 1 second' }).click();
  for (let i = 0; i < 2; i++) await page.getByRole('button', { name: 'Extend end by 1 second' }).click();
  await expect(clip).toHaveAttribute('aria-label', 'first.gif, 0:00.0 to 0:09.0');
  await seek(page, 8);
  await expect.poll(async () => isRed(await pixel(page))).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const l = JSON.parse(localStorage.getItem('cutline.projects.v1') ?? '{}');
    const saved = l.projects?.find((p: { id: string }) => p.id === l.activeId) ?? {};
    return saved.doc?.clips?.some((c: { still?: boolean; out: number }) => c.still && c.out === 9);
  })).toBe(true);
  await page.reload();
  await expect(clip).toHaveAttribute('aria-label', 'first.gif, 0:00.0 to 0:09.0');
  await expect(page.getByRole('button', { name: 'Add first.gif to timeline' })).toBeVisible();
  await seek(page, 8);
  await expect.poll(async () => isRed(await pixel(page))).toBe(true);

  for (let i = 0; i < 5; i++) await page.getByRole('button', { name: 'Shorten timeline by 10 seconds' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('0:10');
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('group', { name: 'Frame rate' }).getByRole('button', { name: '24', exact: true }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const link = page.getByTestId('download');
  await expect(link).toBeVisible({ timeout: 100_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  const file = (await download.path())!;
  const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file]).toString().trim());
  expect(duration).toBeCloseTo(10, 1);
  const frame = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '8', '-i', file, '-frames:v', '1',
    '-vf', 'crop=iw/2:ih/2:iw/4:ih/4,scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  expect(isRed([...frame.subarray(0, 3)])).toBe(true);
});
