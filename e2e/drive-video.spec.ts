import { expect, test, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const link = 'https://drive.google.com/file/d/fakeDriveVideo123/view?resourcekey=0-key';
const download = /^https:\/\/drive\.usercontent\.google\.com\/download\?/;
const video = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'clip.mp4'));
const headers = { 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-disposition, content-length', 'content-disposition': 'attachment; filename="drive-video.mp4"' };

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

async function open(page: Page, url = link) {
  await page.getByRole('button', { name: 'Import video from Google Drive' }).click();
  await page.getByLabel('Google Drive video or folder link').fill(url);
  await page.getByRole('button', { name: 'Try direct import', exact: true }).click();
}

test('imports a Drive video, edits, restores its original file and exports it', async ({ page }) => {
  let requests = 0;
  await page.route(download, async (route) => {
    requests++;
    expect(new URL(route.request().url()).searchParams.get('resourcekey')).toBe('0-key');
    await route.fulfill({ status: 200, contentType: 'video/mp4', headers, body: video });
  });
  await open(page);
  await expect(page.getByText('Added to the source bin ·', { exact: false })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add to timeline', exact: true }).click();
  await expect(page.getByTestId('bin-item')).toContainText('drive-video.mp4');
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(1);
  const ruler = page.getByTestId('ruler');
  const box = (await ruler.boundingBox())!;
  await page.mouse.click(box.x + 28, box.y + 10);
  await page.keyboard.press('s');
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(2);
  await page.keyboard.press('o');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Add drive-video.mp4 to timeline' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(2);
  expect(requests).toBe(1);
  await page.getByRole('button', { name: 'Export MP4' }).click();
  await page.getByRole('button', { name: /^720p/ }).click();
  await page.getByRole('group', { name: 'Frame rate' }).getByRole('button', { name: '24', exact: true }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dl = page.getByTestId('download');
  await expect(dl).toBeVisible({ timeout: 100_000 });
  const [result] = await Promise.all([page.waitForEvent('download'), dl.click()]);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', (await result.path())!]).toString());
  expect(probe.streams.some((s: { codec_type: string }) => s.codec_type === 'video')).toBe(true);
  expect(Number(probe.format.duration)).toBeCloseTo(2, 1);
});

test('shows the manual path when single-video downloads are forbidden', async ({ page }) => {
  let requests = 0;
  await page.route(download, async (route) => {
    requests++;
    await route.fulfill({ status: 403, headers, body: 'forbidden' });
  });
  await open(page);
  await expect.poll(() => requests).toBe(1);
  await expect(page.getByRole('alert')).toContainText('Drive refused access');
  await expect(page.getByRole('link', { name: 'Open in Google Drive' })).toHaveAttribute('href', 'https://drive.google.com/file/d/fakeDriveVideo123/view?resourcekey=0-key');
  await expect(page.getByTestId('bin-item')).toHaveCount(0);
});

test('cancels a pending import without adding any source', async ({ page }) => {
  let finish: () => void = () => {};
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  await page.route(download, async (route) => {
    await gate;
    await route.fulfill({ status: 200, contentType: 'video/mp4', headers, body: video }).catch(() => {});
  });
  await open(page);
  await expect(page.getByRole('dialog').getByRole('status')).toContainText('Downloading');
  await page.getByRole('button', { name: 'Cancel import' }).click();
  finish();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByTestId('bin-item')).toHaveCount(0);
  await page.getByRole('button', { name: 'Import video from Google Drive' }).click();
  await expect(page.getByLabel('Google Drive video or folder link')).toBeEmpty();
});

test('imports through the public Drive API with a browser key and never saves the key or link', async ({ page }) => {
  const requested: string[] = [];
  await page.route(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/fakeDriveVideo123\?/, async (route) => {
    const cors = { ...headers, 'access-control-allow-headers': 'x-goog-drive-resource-keys', 'access-control-allow-methods': 'GET, OPTIONS' };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const url = new URL(route.request().url());
    expect(url.searchParams.get('key')).toBe('browser-test-key');
    expect(route.request().headers()['x-goog-drive-resource-keys']).toBe('fakeDriveVideo123/0-key');
    if (url.searchParams.get('alt') === 'media') {
      requested.push('media');
      await route.fulfill({ status: 200, contentType: 'video/mp4', headers: cors, body: video });
    } else {
      requested.push('metadata');
      await route.fulfill({ status: 200, contentType: 'application/json', headers: cors, body: JSON.stringify({
        name: 'Drive API original.mp4', mimeType: 'video/mp4', size: String(video.length), capabilities: { canDownload: true },
      }) });
    }
  });
  await page.getByRole('button', { name: 'Import video from Google Drive' }).click();
  await page.getByLabel('Google Drive video or folder link').fill(link);
  await page.getByLabel('Google Drive API key (optional)').fill('browser-test-key');
  await page.getByRole('button', { name: 'Import video', exact: true }).click();
  await expect(page.getByText('Added to the source bin ·', { exact: false })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByTestId('bin-item')).toContainText('Drive API original.mp4');
  expect(requested).toEqual(['metadata', 'media']);
  await expect.poll(() => page.evaluate(() => Object.values(localStorage).join(' '))).toContain('Drive API original.mp4');
  const saved = await page.evaluate(() => Object.values(localStorage).join(' '));
  expect(saved).not.toContain('browser-test-key');
  expect(saved).not.toContain('fakeDriveVideo123');
});

test('offers a key-free native download and imports the selected original', async ({ page }) => {
  const requests: string[] = [];
  await page.context().route(download, async (route) => {
    requests.push(route.request().url());
    expect(route.request().isNavigationRequest()).toBe(true);
    await route.fulfill({ status: 200, contentType: 'text/html', body: '<p>Google download confirmation</p>' });
  });
  await page.getByRole('button', { name: 'Import video from Google Drive' }).click();
  const input = page.getByLabel('Google Drive video or folder link');
  await input.fill('https://example.com/file/d/fakeDriveVideo123/view');
  await expect(page.getByRole('link', { name: 'Download video from Google Drive' })).toHaveCount(0);
  await input.fill(link);
  const nativeDownload = page.getByRole('link', { name: 'Download video from Google Drive' });
  await expect(nativeDownload).toHaveAttribute('href', 'https://drive.usercontent.google.com/download?id=fakeDriveVideo123&export=download&confirm=t&resourcekey=0-key');
  await expect(nativeDownload).toHaveAttribute('target', '_blank');
  await expect(nativeDownload).toHaveAttribute('rel', 'noopener noreferrer');
  expect(requests).toEqual([]);
  const [popup] = await Promise.all([page.waitForEvent('popup'), nativeDownload.click()]);
  await expect(popup.getByText('Google download confirmation')).toBeVisible();
  await popup.close();
  await expect(page.getByRole('link', { name: 'Open in Google Drive' })).toHaveAttribute('href', link);
  await page.getByLabel('Import downloaded video').setInputFiles({ name: 'not-a-video.txt', mimeType: 'text/plain', buffer: Buffer.from('Not a video') });
  await expect(page.getByRole('alert')).toContainText('not a supported video');
  await expect(page.getByTestId('bin-item')).toHaveCount(0);
  await page.getByLabel('Import downloaded video').setInputFiles({ name: 'downloaded-original.mp4', mimeType: 'video/mp4', buffer: video });
  await expect(page.getByText('Added to the source bin ·', { exact: false })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Add to timeline', exact: true }).click();
  await expect(page.getByTestId('bin-item')).toContainText('downloaded-original.mp4');
  await expect(page.getByTestId('lane-V1').getByTestId('clip')).toHaveCount(1);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Add downloaded-original.mp4 to timeline' })).toBeVisible({ timeout: 30_000 });
  expect(requests).toEqual(['https://drive.usercontent.google.com/download?id=fakeDriveVideo123&export=download&confirm=t&resourcekey=0-key']);
});
