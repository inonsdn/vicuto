import { expect, test, type Page } from '@playwright/test';

test.use({ launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

async function openRecorder(page: Page) {
  await page.getByRole('button', { name: 'Record voiceover', exact: true }).click();
  return page.getByRole('dialog', { name: 'Record voiceover' });
}

async function observeTracks(page: Page) {
  await page.evaluate(() => {
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await get(constraints);
      (window as Window & { voiceTracks?: MediaStreamTrack[] }).voiceTracks = stream.getTracks();
      return stream;
    };
  });
}
const tracks = (page: Page) => page.evaluate(() => (window as Window & { voiceTracks?: MediaStreamTrack[] }).voiceTracks?.map((t) => t.readyState));

test('records a real browser fake microphone, reviews WAV, saves it in the bin and adds to timeline', async ({ page, context }) => {
  await context.grantPermissions(['microphone']);
  await observeTracks(page);
  const dialog = await openRecorder(page);
  await dialog.getByRole('button', { name: 'Start recording' }).click();
  await expect(dialog.getByTestId('voiceover-timer')).toHaveText('00:01', { timeout: 10_000 });
  expect(await tracks(page)).toEqual(['live']);
  await dialog.getByRole('button', { name: 'Stop recording' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Recording ready');
  expect(await tracks(page)).toEqual(['ended']);
  await expect(dialog.getByLabel('Review recording')).toBeVisible();
  await dialog.getByRole('button', { name: 'Add recording to bin' }).click();
  await expect(dialog).toHaveCount(0);
  const add = page.getByRole('button', { name: /^Add Voiceover-.*\.wav to timeline$/ });
  await expect(add).toBeEnabled();
  await add.click();
  await expect(page.getByTestId('lane-A1').getByTestId('clip')).toHaveCount(1);
});

test('handles denied permission and releases a cancelled stream without adding a recording', async ({ page, context }) => {
  await context.grantPermissions(['microphone']);
  await page.evaluate(() => {
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    let deny = true;
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      if (deny) { deny = false; throw new DOMException('Denied', 'NotAllowedError'); }
      const stream = await original(constraints);
      (window as Window & { voiceTracks?: MediaStreamTrack[] }).voiceTracks = stream.getTracks();
      return stream;
    };
  });
  const dialog = await openRecorder(page);
  await dialog.getByRole('button', { name: 'Start recording' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Microphone permission was denied');
  await dialog.getByRole('button', { name: 'Start recording' }).click();
  await expect(dialog.getByTestId('voiceover-timer')).toBeVisible();
  expect(await tracks(page)).toEqual(['live']);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => tracks(page)).toEqual(['ended']);
  await expect(page.getByTestId('bin-item')).toHaveCount(0);
});

// Short PCM WAV with known 0.5-second offsets; no external fixture is required.
function pulseWav() {
  const rate = 8000, length = 4 * rate;
  const data = Buffer.alloc(44 + length * 2);
  data.write('RIFF', 0); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(length * 2, 40);
  for (const t of [0.5, 1.5, 2.5, 3.5]) {
    for (let i = t * rate; i < (t + 0.06) * rate; i++) data.writeInt16LE(Math.round(24000 * Math.sin(2 * Math.PI * 100 * i / rate)), 44 + i * 2);
  }
  return data;
}

const markers = (page: Page) => page.evaluate(() => {
  const doc = JSON.parse(localStorage.getItem('cutline.project.v3') ?? localStorage.getItem('cutline.project.v2') ?? '{}').doc;
  return (doc?.markers ?? []).map((m: { time: number }) => m.time);
});

test('finds beats within a trimmed audio clip, commits once, deduplicates, undoes and persists', async ({ page }) => {
  await page.getByTestId('import-file').setInputFiles({ name: 'pulses.wav', mimeType: 'audio/wav', buffer: pulseWav() });
  await page.getByRole('button', { name: 'Add pulses.wav to timeline' }).click();
  await page.getByRole('button', { name: 'Trim start by 1 second' }).click();
  const detect = page.getByRole('button', { name: 'Detect beats', exact: true });
  const analyze = async () => {
    await detect.click();
    const dialog = page.getByRole('dialog', { name: 'Detect beats' });
    await dialog.getByRole('button', { name: 'Analyze audio' }).click();
    await expect(dialog.getByTestId('beat-result')).toHaveText('3 beat candidates found');
    await dialog.getByRole('button', { name: 'Add beat markers' }).click();
  };
  await analyze();
  await expect.poll(() => markers(page)).toEqual([1.5, 2.5, 3.5]);
  await analyze();
  await expect.poll(() => markers(page)).toEqual([1.5, 2.5, 3.5]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(() => markers(page)).toEqual([]);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect.poll(() => markers(page)).toEqual([1.5, 2.5, 3.5]);
  await page.reload();
  await expect.poll(() => markers(page)).toEqual([1.5, 2.5, 3.5]);
});
