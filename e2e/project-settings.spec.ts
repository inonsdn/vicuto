import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vicuto-settings-'));
const source = path.join(dir, 'landscape-red.mp4');
test.beforeAll(() => {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', source]);
});
test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'Project settings', exact: true }).click();
}
async function applySettings(page: Page) {
  await page.getByRole('button', { name: 'Apply settings' }).click();
}
const size = (page: Page) => page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => [c.width, c.height]);

test('project presets, custom validation, undo/redo and reload share the same canvas and overlay', async ({ page }) => {
  expect(await size(page)).toEqual([1280, 720]);
  for (const [aspect, ratio] of [['9:16', 9 / 16], ['1:1', 1], ['4:5', 4 / 5], ['21:9', 21 / 9]] as const) {
    await openSettings(page);
    await page.getByLabel('Aspect ratio').selectOption(aspect);
    await applySettings(page);
    await expect.poll(async () => {
      const [w, h] = await size(page);
      return w / h;
    }).toBeCloseTo(ratio, 2);
    const [w, h] = await size(page);
    await expect(page.getByTestId('preview-overlay')).toHaveAttribute('viewBox', `0 0 ${w} ${h}`);
  }
  await openSettings(page);
  await page.getByLabel('Aspect ratio').selectOption('custom');
  await page.getByLabel('Width (px)').fill('801');
  await page.getByLabel('Height (px)').fill('1200');
  await expect(page.getByRole('button', { name: 'Apply settings' })).toBeDisabled();
  await page.getByLabel('Width (px)').fill('800');
  await page.getByLabel('Background color').fill('#234567');
  await page.getByLabel('Project frame rate').selectOption('50');
  await applySettings(page);
  expect(await size(page)).toEqual([720, 1080]);
  await expect(page.getByTestId('preview-overlay')).toHaveAttribute('viewBox', '0 0 720 1080');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  const [w, h] = await size(page);
  expect(w / h).toBeCloseTo(21 / 9, 2);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  expect(await size(page)).toEqual([720, 1080]);
  await expect.poll(() => page.evaluate(() => {
    const l = JSON.parse(localStorage.getItem('cutline.projects.v1') ?? '{}');
    return l.projects?.find((p: { id: string }) => p.id === l.activeId)?.doc?.settings;
  })).toMatchObject({
    aspect: 'custom', width: 800, height: 1200, background: '#234567', fps: 50,
  });
  await page.reload();
  expect(await size(page)).toEqual([720, 1080]);
  await openSettings(page);
  await expect(page.getByLabel('Aspect ratio')).toHaveValue('custom');
  await expect(page.getByLabel('Width (px)')).toHaveValue('800');
  await expect(page.getByLabel('Height (px)')).toHaveValue('1200');
  await expect(page.getByLabel('Background color')).toHaveValue('#234567');
  await expect(page.getByLabel('Project frame rate')).toHaveValue('50');
});

test('portrait 1080×1920 MP4 matches preview framing, background and default 24 fps', async ({ page }) => {
  await page.getByTestId('import-file').setInputFiles(source);
  await expect(page.getByRole('button', { name: 'Add landscape-red.mp4 to timeline' })).toBeEnabled();
  await page.getByRole('button', { name: 'Add landscape-red.mp4 to timeline' }).click();
  await openSettings(page);
  await page.getByLabel('Aspect ratio').selectOption('9:16');
  await page.getByLabel('Background color').fill('#00ff00');
  await page.getByLabel('Project frame rate').selectOption('24');
  await applySettings(page);
  expect(await size(page)).toEqual([720, 1280]);
  await page.getByRole('button', { name: 'Go to start' }).click();
  await page.keyboard.press('i');
  await page.getByRole('button', { name: 'Forward 1 second' }).click();
  await page.keyboard.press('o');
  const pixels = () => page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement) => {
    const g = c.getContext('2d')!;
    return [360, 640, 360, 100].reduce<number[][]>((a, _, i, all) => {
      if (i % 2 === 0) a.push([...g.getImageData(all[i], all[i + 1], 1, 1).data].slice(0, 3));
      return a;
    }, []);
  });
  const red = ([r, g, b]: number[]) => r > 180 && g < 70 && b < 70;
  const green = ([r, g, b]: number[]) => g > 180 && r < 70 && b < 70;
  await expect.poll(async () => {
    const [mid, top] = await pixels();
    return red(mid) && green(top);
  }).toBe(true);
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await expect(page.getByRole('button', { name: /^1080p/ })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: /^1080p/ })).toHaveText(/1080×1920/);
  await expect(page.getByRole('group', { name: 'Frame rate' }).getByRole('button', { name: '24', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dl = page.getByTestId('download');
  await expect(dl).toBeVisible({ timeout: 100_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), dl.click()]);
  const file = (await download.path())!;
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]).toString());
  const stream = probe.streams.find((s: { codec_type: string }) => s.codec_type === 'video');
  expect([stream.width, stream.height]).toEqual([1080, 1920]);
  expect(stream.avg_frame_rate).toBe('24/1');
  expect(Number(stream.nb_frames)).toBe(24);
  function pixel(x: number, y: number) {
    return [...execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '0.5', '-i', file, '-frames:v', '1',
      '-vf', `crop=4:4:${x - 2}:${y - 2},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])].slice(0, 3);
  }
  expect(red(pixel(540, 960))).toBe(true);
  expect(green(pixel(540, 100))).toBe(true);
});
