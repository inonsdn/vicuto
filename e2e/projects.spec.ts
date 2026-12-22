import { expect, test, type Page } from '@playwright/test';
import path from 'node:path';
import fs from 'node:fs/promises';

const rows = (page: Page, name: string) => page.getByTestId('project-item').filter({ has: page.getByText(name, { exact: true }) });
const openProjects = (page: Page) => page.getByRole('button', { name: 'Projects', exact: true }).click();
const name = (page: Page) => page.getByRole('textbox', { name: 'Project name' });

test('projects switch, autosave, duplicate, rename, backup and preserve shared media', async ({ page }) => {
  await page.goto('/');
  await name(page).fill('Original');
  await page.getByTestId('import-file').setInputFiles(path.join(import.meta.dirname, 'fixtures', 'clip.mp4'));
  await page.getByRole('button', { name: 'Add clip.mp4 to timeline' }).click();
  await expect(page.getByTestId('clip')).toHaveCount(1);

  // Immediate switching flushes the pending autosave.
  await openProjects(page);
  await rows(page, 'Original').getByRole('button', { name: 'Duplicate' }).click();
  await expect(name(page)).toHaveValue('Original copy');
  await expect(page.getByTestId('clip')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Add clip.mp4 to timeline' })).toBeEnabled();

  await openProjects(page);
  await rows(page, 'Original copy').getByRole('button', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'New project name' }).fill('Copy');
  await page.getByRole('button', { name: 'Save name' }).click();
  await expect(name(page)).toHaveValue('Copy');

  // Delete original while another project still references the exact source.
  await rows(page, 'Original').getByRole('button', { name: 'Delete', exact: true }).click();
  await rows(page, 'Original').getByRole('button', { name: 'Confirm delete' }).click();
  await expect(rows(page, 'Original')).toHaveCount(0);
  await page.getByRole('button', { name: 'New project' }).click();
  await expect(name(page)).toHaveValue('Untitled project');
  await expect(page.getByTestId('clip')).toHaveCount(0);
  await expect(page.getByTestId('bin-item')).toHaveCount(0);

  await openProjects(page);
  await rows(page, 'Copy').getByRole('button', { name: 'Open' }).click();
  await expect(name(page)).toHaveValue('Copy');
  await expect(page.getByTestId('clip')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Add clip.mp4 to timeline' })).toBeEnabled();
  await page.reload();
  await expect(name(page)).toHaveValue('Copy');
  await expect(page.getByRole('button', { name: 'Add clip.mp4 to timeline' })).toBeEnabled();

  await openProjects(page);
  const downloading = page.waitForEvent('download');
  await rows(page, 'Copy').getByRole('button', { name: 'Export JSON' }).click();
  const jsonFile = await (await downloading).path();
  const contents = await fs.readFile(jsonFile!);
  await page.getByTestId('project-import-file').setInputFiles({ name: 'copy.json', mimeType: 'application/json', buffer: contents });
  await expect(name(page)).toHaveValue('Copy');
  await expect(page.getByTestId('clip')).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Add clip.mp4 to timeline' })).toBeEnabled();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('cutline.projects.v1')!));
  expect(saved.projects).toHaveLength(3);
  expect(saved.projects.filter((p: { name: string }) => p.name === 'Copy')).toHaveLength(2);
});
