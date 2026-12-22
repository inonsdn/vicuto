import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cutline-keyframe-'));
const red = path.join(tmp, 'red.mp4');
const still = path.join(tmp,'red.png');
test.beforeAll(() => {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i',
    'color=c=red:s=320x180:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', red]);
  execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','color=c=red:s=320x180','-frames:v','1','-threads','1',still]);
});
test.afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const isRed = ([r,g,b]: number[]) => r > 180 && g < 60 && b < 60;
const isBlack = ([r,g,b]: number[]) => r < 25 && g < 25 && b < 25;

for (const filePath of [red,still]) test(`keyframed zoom on ${path.basename(filePath)} interpolates identically in preview and MP4`, async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByTestId('import-file').setInputFiles(filePath);
  await page.getByRole('button', { name: `Add ${path.basename(filePath)} to timeline` }).click();
  await page.getByRole('button', { name: 'Add keyframe', exact: true }).click();
  const scale = page.getByLabel('Scale', { exact: true });
  await scale.fill('50');
  await scale.press('Enter');
  const canvas = page.getByTestId('preview-canvas');
  const px = () => canvas.evaluate((c: HTMLCanvasElement) => [...c.getContext('2d')!.getImageData(250, 360, 1, 1).data].slice(0,3));
  await expect.poll(async () => isBlack(await px())).toBe(true);
  const ruler = page.getByTestId('ruler');
  // 100% zoom = 14 px/sec.
  await ruler.click({ position: { x: 2 * 14, y: 10 } });
  await page.getByRole('button', { name: 'Add keyframe', exact: true }).click();
  await scale.fill('100');
  await scale.press('Enter');
  await expect.poll(async () => isRed(await px())).toBe(true);
  await expect(page.getByTestId('clip-keyframe')).toHaveCount(2);
  await page.getByRole('button', { name: 'Previous keyframe' }).click();
  await expect(scale).toHaveValue('50');
  await page.getByRole('button', { name: 'Next keyframe' }).click();
  await expect(scale).toHaveValue('100');

  // Export 0..3 seconds so both a zoomed-out and zoomed-in frame are checked.
  await ruler.click({ position: { x: 1, y: 10 } });
  await page.getByRole('button', { name: 'Set in' }).click();
  await ruler.click({ position: { x: 3 * 14, y: 10 } });
  await page.getByRole('button', { name: 'Set out' }).click();
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByTestId('download')).toBeVisible({ timeout: 100_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download').click()]);
  const file = (await download.path())!;
  const pixel = (time: number) => [...execFileSync('ffmpeg', ['-hide_banner','-loglevel','error','-ss',String(time),'-i',file,
    '-frames:v','1','-vf','crop=4:4:248:358,scale=1:1:flags=area','-f','rawvideo','-pix_fmt','rgb24','-']).slice(0,3)];
  expect(isBlack(pixel(0.1))).toBe(true);
  expect(isRed(pixel(2.5))).toBe(true);
});
