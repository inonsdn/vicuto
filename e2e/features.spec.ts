import { expect, test } from '@playwright/test';
import path from 'node:path';

const fx = (f: string) => path.join(import.meta.dirname, 'fixtures', f);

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
