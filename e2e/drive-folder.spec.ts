import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const folderId = 'fakePublicFolder123';
const folderKey = '0-test-folder-key';
const folderLink = 'https://drive.google.com/drive/folders/' + folderId + '?resourcekey=' + folderKey;
const apiKey = 'browser-folder-test-key';
const apiRoutes = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files(?:\/[^?]+)?\?/;
const video = fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'clip.mp4'));
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'x-goog-drive-resource-keys',
  'access-control-allow-methods': 'GET, OPTIONS',
  'access-control-expose-headers': 'content-disposition, content-length',
};
type MockFile = {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  resourceKey?: string;
  capabilities?: { canDownload: boolean };
};
const clip = (id: string, name: string, resourceKey?: string, canDownload = true): MockFile => ({
  id, name, mimeType: 'video/mp4', size: String(video.length), resourceKey, capabilities: { canDownload },
});

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
});

async function openFolder(page: Page, key = apiKey) {
  await page.getByRole('button', { name: 'Import video from Google Drive' }).click();
  await page.getByLabel('Google Drive video or folder link').fill(folderLink);
  if (key) await page.getByLabel('Google Drive API key (for automatic folder listing)').fill(key);
  await page.getByRole('button', { name: 'Choose videos', exact: true }).click();
}

async function mockApi(
  page: Page,
  pages: MockFile[][],
  options: { denyMedia?: string; denyOnce?: boolean; delayMedia?: string; gate?: Promise<void> } = {},
) {
  const files = new Map(pages.flat().map((file) => [file.id, file]));
  const observed = { list: [] as string[], metadata: [] as string[], media: [] as string[] };
  await page.route(apiRoutes, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    const request = route.request();
    const url = new URL(request.url());
    expect(url.searchParams.get('key')).toBe(apiKey);
    if (url.pathname === '/drive/v3/files') {
      expect(url.searchParams.get('q')).toContain("'" + folderId + "' in parents");
      expect(url.searchParams.get('q')).toContain('trashed = false');
      expect(request.headers()['x-goog-drive-resource-keys']).toContain(folderId + '/' + folderKey);
      const pageToken = url.searchParams.get('pageToken') ?? '';
      observed.list.push(pageToken);
      const index = pageToken ? Number(pageToken) : 0;
      expect(index).toBeLessThan(pages.length);
      await route.fulfill({
        status: 200, contentType: 'application/json', headers,
        body: JSON.stringify({
          files: pages[index],
          ...(index < pages.length - 1 ? { nextPageToken: String(index + 1) } : {}),
        }),
      });
      return;
    }
    const id = decodeURIComponent(url.pathname.split('/').at(-1)!);
    const file = files.get(id);
    expect(file, 'The importer must only request listed file IDs').toBeDefined();
    if (file?.resourceKey) {
      expect(request.headers()['x-goog-drive-resource-keys']).toContain(id + '/' + file.resourceKey);
    }
    if (url.searchParams.get('alt') === 'media') {
      observed.media.push(id);
      if (id === options.delayMedia) await options.gate;
      if (id === options.denyMedia && (!options.denyOnce || observed.media.filter((x) => x === id).length === 1)) {
        await route.fulfill({ status: 403, headers, body: 'forbidden' });
      } else {
        await route.fulfill({
          status: 200, contentType: file!.mimeType, body: video,
          headers: { ...headers, 'content-disposition': 'attachment; filename="' + file!.name + '"' },
        }).catch((err) => {
          if (id !== options.delayMedia) throw err;
        });
      }
      return;
    }
    observed.metadata.push(id);
    await route.fulfill({ status: 200, contentType: 'application/json', headers, body: JSON.stringify(file) });
  });
  return observed;
}

test('lists paginated folder videos, selects two, imports and restores both original files', async ({ page }) => {
  const observed = await mockApi(page, [
    [
      clip('folderFirstVideo123', 'first-clip.mp4', '0-first-key'),
      { id: 'folderNonVideo123', name: 'notes.txt', mimeType: 'text/plain' },
      clip('folderNotSelected123', 'unselected.mp4'),
    ],
    [
      clip('folderSecondVideo123', 'second-clip.mp4', '0-second-key'),
      clip('folderLockedVideo123', 'owner-disabled.mp4', undefined, false),
    ],
  ]);
  await openFolder(page);
  await expect(page.getByText('Select videos', { exact: false }).first()).toBeVisible();
  const dialog = page.getByRole('dialog');
  const first = dialog.getByRole('checkbox', { name: /first-clip\.mp4/ });
  const second = dialog.getByRole('checkbox', { name: /second-clip\.mp4/ });
  const skip = dialog.getByRole('checkbox', { name: /unselected\.mp4/ });
  const disabled = dialog.getByRole('checkbox', { name: /owner-disabled\.mp4/ });
  await expect(first).not.toBeChecked();
  await expect(second).not.toBeChecked();
  await expect(skip).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: /Import selected videos/i })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Select all', exact: true }).click();
  await expect(first).toBeChecked();
  await expect(second).toBeChecked();
  await expect(skip).toBeChecked();
  await expect(disabled).not.toBeChecked();
  await expect(disabled).toBeDisabled();
  await expect(dialog.getByText('notes.txt', { exact: false })).toHaveCount(0);
  expect(observed.list).toEqual(['', '1']);
  await skip.uncheck();
  await expect(skip).not.toBeChecked();
  await dialog.getByRole('button', { name: /Import selected videos/i }).click();
  await expect(dialog.getByText(/2 videos added/i).first()).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
  await expect(page.getByTestId('bin-item').filter({ hasText: 'first-clip.mp4' })).toHaveCount(1);
  await expect(page.getByTestId('bin-item').filter({ hasText: 'second-clip.mp4' })).toHaveCount(1);
  expect(observed.media.slice().sort()).toEqual(['folderFirstVideo123', 'folderSecondVideo123']);
  await expect.poll(() => page.evaluate(() => Object.values(localStorage).join(' '))).toContain('second-clip.mp4');
  const saved = await page.evaluate(() => Object.values(localStorage).join(' '));
  expect(saved).not.toContain(apiKey);
  expect(saved).not.toContain(folderId);
  const mediaRequests = observed.media.length;
  await page.reload();
  await expect(page.getByRole('button', { name: 'Add first-clip.mp4 to timeline' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: 'Add second-clip.mp4 to timeline' })).toBeVisible({ timeout: 30_000 });
  expect(observed.media).toHaveLength(mediaRequests);
});

test('continues folder import after one download is refused, retaining the successful video', async ({ page }) => {
  const observed = await mockApi(page, [[
    clip('folderGoodVideo123', 'good.mp4'),
    clip('folderDeniedVideo123', 'permission-denied.mp4'),
  ]], { denyMedia: 'folderDeniedVideo123' });
  await openFolder(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Select all', exact: true }).click();
  await dialog.getByRole('button', { name: /Import selected videos/i }).click();
  await expect(dialog.getByText(/1 video added/i).first()).toBeVisible({ timeout: 30_000 });
  await expect(dialog.getByText(/permission-denied\.mp4/i).first()).toBeVisible();
  await expect(dialog.getByText(/Drive refused access/i).first()).toBeVisible();
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByTestId('bin-item')).toHaveCount(1);
  await expect(page.getByTestId('bin-item')).toContainText('good.mp4');
  expect(observed.media.slice().sort()).toEqual(['folderDeniedVideo123', 'folderGoodVideo123']);
});

test('offers a key-free folder download workflow, without requesting the Drive API', async ({ page }) => {
  let requests = 0;
  await page.route(apiRoutes, async (route) => {
    requests++;
    await route.fulfill({ status: 403, headers, body: 'forbidden' });
  });
  await page.getByRole('button', { name: 'Import video from Google Drive' }).click();
  await page.getByLabel('Google Drive video or folder link').fill(folderLink);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('link', { name: 'Open folder in Google Drive' })).toHaveAttribute('href', folderLink);
  await expect(dialog.getByRole('button', { name: 'Choose videos', exact: true })).toBeDisabled();
  await expect(dialog.getByText(/extract it first/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByTestId('import-file').setInputFiles([
    { name: 'first-downloaded.mp4', mimeType: 'video/mp4', buffer: video },
    { name: 'second-downloaded.mp4', mimeType: 'video/mp4', buffer: video },
  ]);
  await expect(page.getByTestId('bin-item')).toHaveCount(2, { timeout: 30_000 });
  expect(requests).toBe(0);
});

test('cancels a folder batch while a download is pending', async ({ page }) => {
  let finish: () => void = () => {};
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  try {
    const observed = await mockApi(page, [[clip('folderSlowVideo123', 'slow.mp4')]], {
      delayMedia: 'folderSlowVideo123',
      gate,
    });
    await openFolder(page);
    await page.getByRole('dialog').getByRole('button', { name: 'Select all', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Import selected videos/i }).click();
    await expect.poll(() => observed.media).toEqual(['folderSlowVideo123']);
    await page.getByRole('dialog').getByRole('button', { name: /Cancel import/i }).click();
    finish();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('bin-item')).toHaveCount(0);
  } finally {
    finish();
  }
});

test('retries only failed videos without duplicating a completed import', async ({ page }) => {
  const observed = await mockApi(page, [[
    clip('folderCompleted123', 'a-completed.mp4'),
    clip('folderRetryable123', 'b-retry.mp4'),
  ]], { denyMedia: 'folderRetryable123', denyOnce: true });
  await openFolder(page);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Select all', exact: true }).click();
  await dialog.getByRole('button', { name: /Import selected videos/i }).click();
  await expect(dialog.getByText(/1 video added/i).first()).toBeVisible({ timeout: 30_000 });
  await dialog.getByRole('button', { name: 'Retry failed', exact: true }).click();
  await expect(dialog.getByText(/2 videos added/i).first()).toBeVisible({ timeout: 30_000 });
  expect(observed.media).toEqual(['folderCompleted123', 'folderRetryable123', 'folderRetryable123']);
  await dialog.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByTestId('bin-item')).toHaveCount(2);
});

test('preserves completed videos if the user cancels a subsequent download', async ({ page }) => {
  let finish: () => void = () => {};
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  try {
    const observed = await mockApi(page, [[
      clip('folderComplete456', 'a-finished.mp4'),
      clip('folderSlow456', 'z-slow.mp4'),
    ]], { delayMedia: 'folderSlow456', gate });
    await openFolder(page);
    await page.getByRole('dialog').getByRole('button', { name: 'Select all', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: /Import selected videos/i }).click();
    await expect.poll(() => observed.media).toEqual(['folderComplete456', 'folderSlow456']);
    await page.getByRole('dialog').getByRole('button', { name: /Cancel import/i }).click();
    finish();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByTestId('bin-item')).toHaveCount(1);
    await expect(page.getByTestId('bin-item')).toContainText('a-finished.mp4');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Add a-finished.mp4 to timeline' })).toBeVisible({ timeout: 30_000 });
  } finally { finish(); }
});

test('shows an empty folder without enabling the import action', async ({ page }) => {
  await mockApi(page, [[{ id: 'folderNotes123', name: 'readme.txt', mimeType: 'text/plain' }]]);
  await openFolder(page);
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('No downloadable video files were found at this folder level.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: /Import selected videos/i })).toBeDisabled();
});
