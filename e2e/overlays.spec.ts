import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';

async function number(page: Page, label: string, value: string) {
  const input = page.getByLabel(label, { exact: true });
  await input.fill(value);
  await input.press('Enter');
}
async function seek(page: Page, time: number) {
  await page.getByTestId('ruler').click({ position: { x: time * 14, y: 10 } });
}
function pixel(page: Page, x: number, y: number) {
  return page.getByTestId('preview-canvas').evaluate((c: HTMLCanvasElement, p) =>
    [...c.getContext('2d')!.getImageData(Math.round(c.width * p[0]), Math.round(c.height * p[1]), 1, 1).data].slice(0, 3), [x, y]);
}
const reddish = ([r,g,b]: number[]) => r > 140 && r > b * 1.4 && g < 65;
const bluish = ([r,g,b]: number[]) => b > 140 && b > r * 1.4 && g < 65;
function filePixel(file: string, x: number, y: number): number[] {
  const frame = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-ss', '1', '-i', file, '-frames:v', '1',
    '-vf', 'crop=4:4:' + x + ':' + y + ',scale=1:1:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  return [...frame.subarray(0, 3)];
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

test('composite lower third, independently styled text, gradient SVG shape and reload/export', async ({ page }) => {
  await page.getByRole('button', { name: 'Add text' }).click();
  await page.getByRole('button', { name: 'Name + role', exact: true }).click();
  const content = page.locator('#tx-content');
  await expect(content).toHaveValue('Your name');
  await content.fill('Alex');
  await content.blur();
  await number(page, 'Curve', '35');
  await page.getByLabel('Gradient fill').check();
  const blocks = page.getByLabel('Text / graphic block');
  await expect(blocks.locator('option')).toHaveCount(2);
  await blocks.selectOption('1');
  await content.fill('Designer');
  await content.blur();
  await page.getByLabel('Font', { exact: true }).selectOption('Kanit');
  await page.getByLabel('Color', { exact: true }).fill('#00ff00');
  await blocks.selectOption('0');
  await expect(content).toHaveValue('Alex');
  await expect(page.getByLabel('Curve', { exact: true })).toHaveValue('35');
  await expect(page.getByLabel('Gradient fill')).toBeChecked();
  await page.getByRole('button', { name: 'Add text block' }).click();
  await expect(blocks.locator('option')).toHaveCount(3);
  await page.getByLabel('Overlay type').selectOption('smile');
  await expect(page.getByRole('img', { name: 'Smiling face emoji preview' })).toBeVisible();
  await page.getByLabel('Overlay type').selectOption('circle');
  await number(page, 'Size', '300');
  await number(page, 'Position X', '0');
  await number(page, 'Position Y', '0');
  await page.getByLabel('Animate in').selectOption('none');
  await page.getByLabel('Animate out').selectOption('none');
  await page.getByLabel('Color', { exact: true }).fill('#ff0000');
  await page.getByLabel('Gradient fill').check();
  await page.getByLabel('Gradient color', { exact: true }).fill('#0000ff');
  await seek(page, 1);
  await expect.poll(() => pixel(page, 0.445, 0.5).then(reddish)).toBe(true);
  await expect.poll(() => pixel(page, 0.555, 0.5).then(bluish)).toBe(true);
  await expect.poll(() => page.evaluate(() => {
    const t = JSON.parse(localStorage.getItem('cutline.project.v3') ?? '{}').doc?.clips?.[0]?.text;
    return t?.content === 'Alex' && t.curve === 35 && t.gradient && t.layers?.[0]?.content === 'Designer'
      && t.layers?.[1]?.asset === 'circle' && t.layers?.[1]?.gradientColor === '#0000FF';
  })).toBe(true);
  await page.reload();
  await page.getByTestId('lane-T1').getByTestId('clip').click();
  await expect(blocks.locator('option')).toHaveCount(3);
  await blocks.selectOption('1');
  await expect(content).toHaveValue('Designer');
  await expect(page.getByLabel('Font', { exact: true })).toHaveValue('Kanit');
  await blocks.selectOption('2');
  await expect(page.getByLabel('Overlay type')).toHaveValue('circle');
  await expect(page.getByLabel('Gradient fill')).toBeChecked();
  await seek(page, 1);
  await expect.poll(() => pixel(page, 0.445, 0.5).then(reddish)).toBe(true);
  await expect.poll(() => pixel(page, 0.555, 0.5).then(bluish)).toBe(true);

  await seek(page, 0);
  await page.keyboard.press('i');
  await seek(page, 2);
  await page.keyboard.press('o');
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const downloadLink = page.getByTestId('download');
  await expect(downloadLink).toBeVisible({ timeout: 100_000 });
  const [download] = await Promise.all([page.waitForEvent('download'), downloadLink.click()]);
  const file = (await download.path())!;
  expect(reddish(filePixel(file, 568, 358))).toBe(true);
  expect(bluish(filePixel(file, 710, 358))).toBe(true);
});

test('add and remove graphic blocks, undo and redo keep the composite editable', async ({ page }) => {
  await page.getByRole('button', { name: 'Add text' }).click();
  await page.getByRole('button', { name: 'Add text block' }).click();
  const blocks = page.getByLabel('Text / graphic block');
  await expect(blocks.locator('option')).toHaveCount(2);
  await page.getByLabel('Overlay type').selectOption('star');
  await page.getByRole('button', { name: 'Remove text block' }).click();
  await expect(blocks.locator('option')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(blocks.locator('option')).toHaveCount(2);
  await blocks.selectOption('1');
  await expect(page.getByLabel('Overlay type')).toHaveValue('star');
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(blocks.locator('option')).toHaveCount(1);
});
