import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const fixture = path.join(import.meta.dirname, 'fixtures', 'clip.mp4');
function probe(file: string) {
  return JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file], { encoding: 'utf8' }));
}
test('worker exports WebM with square preset and WAV audio-only', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await page.getByTestId('import-file').setInputFiles(fixture);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  // Limit the export to two seconds of the real fixture.
  const ruler = (await page.getByTestId('ruler').boundingBox())!;
  await page.mouse.click(ruler.x + 1, ruler.y + 10);
  await page.keyboard.press('i');
  await page.mouse.click(ruler.x + 28, ruler.y + 10);
  await page.keyboard.press('o');
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('group', { name: 'Format' }).getByRole('button', { name: 'WebM' }).click();
  await page.getByRole('button', { name: 'Instagram 1:1' }).click();
  await page.getByRole('group', { name: 'Resolution' }).getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByTestId('download')).toBeVisible({ timeout: 90_000 });
  const webmDownload = page.waitForEvent('download');
  await page.getByTestId('download').click();
  const webm = probe((await (await webmDownload).path())!);
  expect(webm.streams.find((s: { codec_type: string }) => s.codec_type === 'video')).toMatchObject({ codec_name: 'vp9', width: 720, height: 720 });
  await page.getByRole('button', { name: 'Close', exact: true }).last().click();
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('group', { name: 'Format' }).getByRole('button', { name: 'WAV' }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByTestId('download')).toBeVisible({ timeout: 90_000 });
  const wavDownload = page.waitForEvent('download');
  await page.getByTestId('download').click();
  const wav = probe((await (await wavDownload).path())!);
  expect(wav.streams).toHaveLength(1);
  expect(wav.streams[0]).toMatchObject({ codec_name: 'pcm_s16le', sample_rate: '48000', channels: 2 });
});

test('optional 10-minute 1080p export keeps the UI responsive', async ({ page }) => {
  test.skip(process.env.E2E_LONG_EXPORT !== '1', 'Run explicitly with E2E_LONG_EXPORT=1.');
  test.setTimeout(30 * 60_000);
  await page.goto('/');
  await page.getByTestId('import-file').setInputFiles(fixture);
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  for (let i = 0; i < 54; i++) await page.getByRole('button', { name: 'Extend timeline by 10 seconds' }).click();
  await expect(page.getByTestId('tl-length')).toHaveText('10:00');
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: 'YouTube 1080p' }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('progressbar')).toBeVisible();
  expect(await page.evaluate(() => new Promise<number>(resolve => {
    const now = performance.now();
    setTimeout(() => resolve(performance.now() - now), 100);
  }))).toBeLessThan(1500);
  await expect(page.getByTestId('download')).toBeVisible({ timeout: 29 * 60_000 });
  const pending = page.waitForEvent('download');
  await page.getByTestId('download').click();
  const output = probe((await (await pending).path())!);
  expect(Number(output.format.duration)).toBeCloseTo(600, 0);
});
