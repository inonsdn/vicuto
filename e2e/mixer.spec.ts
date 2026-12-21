import { expect, test, type Page } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vicuto-extra-'));
const gen = (f: string) => path.join(tmp, f);
const PPS = 14; // pixels per second at 100% zoom

test.beforeAll(() => {
  const ff = (...a: string[]) => execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...a]);
  // red video, 4 s, with a 440 Hz tone; blue video, 2 s, no sound
  ff('-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', gen('red.mp4'));
  ff('-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', gen('blue.mp4'));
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

/** Mean volume (dB) of the audio between a and a+d seconds; -Infinity for digital silence. */
function meanVolume(file: string, a: number, d: number, channel:number): number {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(a), '-t', String(d), '-i', file, '-vn', '-af', 'pan=mono|c0=c'+channel+',volumedetect', '-f', 'null', '-']);
  const m = r.stderr.toString().match(/mean_volume:\s*(-?[\d.]+|-inf) dB/);
  if (!m) throw new Error('no volumedetect output:\n' + r.stderr.toString());
  return m[1] === '-inf' ? -Infinity : Number(m[1]);
}



test('track mixer affects real exported stereo and master meter runs during playback', async ({ page }) => {
  await importFiles(page,[gen('red.mp4')]);
  await page.getByRole('button',{name:'Add red.mp4 to timeline'}).click();
  await page.getByRole('button',{name:'Audio mixer',exact:true}).click();
  await page.getByLabel('Mixer track').selectOption('V1');
  await page.getByLabel('Track pan').fill('-1');
  await expect(page.getByLabel('Track pan')).toHaveValue('-1');
  await page.getByRole('button',{name:'Close',exact:true}).click();
  await seekTo(page,0);
  await page.getByRole('button',{name:'Play',exact:true}).click();
  await expect(page.getByTestId('master-peak')).not.toHaveText('−∞ dB',{timeout:10000});
  await page.getByRole('button',{name:'Pause',exact:true}).click();
  await seekTo(page,0);await page.keyboard.press('i');
  await seekTo(page,4);await page.keyboard.press('o');
  const file=await exportAndDownload(page,{fps:'24'});
  const left=meanVolume(file,1,.5,0),right=meanVolume(file,1,.5,1);
  expect(left).toBeGreaterThan(-40);
  expect(right).toBeLessThan(left-22);
});
