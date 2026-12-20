import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vicuto-proxy-'));
const original = path.join(dir, 'uhd.mp4');
const alternate = path.join(dir, 'proxy-blue.mp4');
test.beforeAll(() => {
  for (const [file, color, dims] of [[original, 'red', '3840x2160'], [alternate, 'blue', '1280x720']]) {
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=${dims}:r=6:d=1`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '2', '-pix_fmt', 'yuv420p', file]);
  }
});
test.afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});
async function addOriginal(page: Page) {
  await page.getByTestId('import-file').setInputFiles(original);
  await page.getByRole('button', { name: 'Add uhd.mp4 to timeline' }).click();
}
const canvas = (page: Page) => page.getByTestId('preview-canvas');
const size = (page: Page) => canvas(page).evaluate((c: HTMLCanvasElement) => [c.width, c.height]);
const pixel = (page: Page) => canvas(page).evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(c.width / 2, c.height / 2, 1, 1).data]);
const red = ([r, g, b]: number[]) => r > 170 && g < 80 && b < 80;
const blue = ([r, g, b]: number[]) => b > 170 && g < 80 && r < 80;

test('4K import builds a real background proxy and toggles preview size and source', async ({ page }) => {
  test.setTimeout(120_000);
  await addOriginal(page);
  const quality = page.getByLabel('Preview quality');
  await expect(quality).toHaveValue('full');
  expect(await size(page)).toEqual([1280, 720]);
  await quality.selectOption('half');
  expect(await size(page)).toEqual([640, 360]);
  await expect(page.getByTestId('preview-overlay')).toHaveAttribute('viewBox', '0 0 640 360');
  await expect(page.getByTestId('proxy-status')).toHaveText('Proxy ready', { timeout: 90_000 });
  await expect(page.getByTestId('using-proxy')).toBeVisible();
  await expect.poll(() => pixel(page).then(red)).toBe(true);
  await quality.selectOption('quarter');
  expect(await size(page)).toEqual([320, 180]);
  await expect(page.getByTestId('preview-overlay')).toHaveAttribute('viewBox', '0 0 320 180');
  await expect.poll(() => pixel(page).then(red)).toBe(true);
  await quality.selectOption('full');
  expect(await size(page)).toEqual([1280, 720]);
  await expect(page.getByTestId('using-proxy')).toHaveCount(0);
  await expect.poll(() => pixel(page).then(red)).toBe(true);
});

test('if a proxy worker cannot start, low-quality preview uses the original', async ({ page }) => {
  await page.evaluate(() => {
    const OriginalWorker = window.Worker;
    window.Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        if (String(url).includes('proxy.worker')) throw new Error('Simulated unavailable worker');
        super(url, options);
      }
    };
  });
  await addOriginal(page);
  await page.getByLabel('Preview quality').selectOption('quarter');
  await expect(page.getByTestId('proxy-status')).toHaveText('Proxy unavailable; original used');
  await expect(page.getByTestId('using-proxy')).toHaveCount(0);
  await expect.poll(() => pixel(page).then(red)).toBe(true);
});

test('export reads original even when a visibly different proxy is selected', async ({ page }) => {
  test.setTimeout(120_000);
  // Inject a deliberately different but valid video-only result into only the proxy worker.
  // Low-quality preview must show blue, while full preview and export retain the original red.
  await page.evaluate((encoded) => {
    const OriginalWorker = window.Worker;
    window.Worker = class extends OriginalWorker {
      private stub = false;
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        this.stub = String(url).includes('proxy.worker');
      }
      postMessage(message: unknown) {
        if (!this.stub) { super.postMessage(message); return; }
        const buffer = Uint8Array.from(atob(encoded), (s) => s.charCodeAt(0)).buffer;
        setTimeout(() => this.onmessage?.(new MessageEvent('message', { data: { buffer, width: 1280, height: 720 } })), 0);
      }
    };
  }, fs.readFileSync(alternate).toString('base64'));
  await addOriginal(page);
  await page.getByLabel('Preview quality').selectOption('half');
  await expect(page.getByTestId('proxy-status')).toHaveText('Proxy ready');
  await expect.poll(() => pixel(page).then(blue)).toBe(true);
  await page.getByRole('button', { name: 'Go to start' }).click();
  await page.keyboard.press('i');
  await page.getByRole('button', { name: 'Forward 1 second' }).click();
  await page.keyboard.press('o');
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const link = page.getByTestId('download');
  await expect(link).toBeVisible({ timeout: 100_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
  const file = (await download.path())!;
  const px = [...execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '0.5', '-i', file, '-frames:v', '1',
    '-vf', 'crop=4:4:638:358,scale=1:1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'])];
  expect(red(px)).toBe(true);
});
