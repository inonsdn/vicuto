import { describe, expect, it, vi } from 'vitest';
import {
  driveFolderShareUrl,
  listDriveFolderVideos,
  parseDriveLink,
  parseDriveTarget,
} from '../../src/lib/driveVideo';

const folderId = 'folderAbc123';
const folderKey = '0-folder-key';
const folder = `https://drive.google.com/drive/folders/${folderId}?usp=sharing&resourcekey=${folderKey}`;
const fileLink = 'https://drive.google.com/file/d/videoAbc123/view?resourcekey=0-video-key';
const secret = 'browser-test-key';

const video = (overrides: Record<string, unknown> = {}) => ({
  id: 'videoAbc123',
  name: 'Holiday.mp4',
  mimeType: 'video/mp4',
  size: '64076452',
  resourceKey: '0-video-key',
  capabilities: { canDownload: true },
  ...overrides,
});

describe('Google Drive folder targets', () => {
  it('recognizes a canonical public folder link and preserves its resource key', () => {
    const target = parseDriveTarget(folder);
    expect(target).toMatchObject({ kind: 'folder', id: folderId, resourceKey: folderKey });
    expect(driveFolderShareUrl(target)).toBe(`https://drive.google.com/drive/folders/${folderId}?resourcekey=${folderKey}`);
  });

  it('recognizes file links without regressing the original single-video parser', () => {
    expect(parseDriveTarget(fileLink)).toMatchObject({ kind: 'file', id: 'videoAbc123', resourceKey: '0-video-key' });
    expect(parseDriveLink(fileLink)).toEqual({ id: 'videoAbc123', resourceKey: '0-video-key' });
    expect(() => parseDriveLink(folder)).toThrow(/folder/i);
  });

  it.each([
    'http://drive.google.com/drive/folders/folderAbc123',
    'https://drive.google.com.evil.test/drive/folders/folderAbc123',
    'https://user@drive.google.com/drive/folders/folderAbc123',
    'https://drive.google.com:8443/drive/folders/folderAbc123',
    'https://drive.google.com/drive/folders/a%2Fb',
    'https://drive.google.com/drive/folders/folderAbc123?resourcekey=bad%2Fkey',
    'https://drive.google.com/drive/folders/',
    'https://drive.usercontent.google.com/drive/folders/folderAbc123',
    'not a URL',
  ])('rejects a malformed or unsafe sharing URL %s', (url) => {
    expect(() => parseDriveTarget(url)).toThrow();
  });
});

describe('Google Drive folder listing', () => {
  it('queries the official API for immediate children with the correct resource key, pagination and metadata fields', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({
        files: [video()],
        nextPageToken: 'next/page+token=1',
      }))
      .mockResolvedValueOnce(Response.json({
        files: [video({ id: 'videoDef456', name: 'Second.mov', mimeType: 'video/quicktime', size: '1200', resourceKey: '0-second-key' })],
      }));
    const controller = new AbortController();

    const files = await listDriveFolderVideos(folder, { apiKey: ` ${secret} `, fetcher, signal: controller.signal });

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(files).toHaveLength(2);
    expect(files).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'videoAbc123', name: 'Holiday.mp4', mimeType: 'video/mp4', size: 64076452, resourceKey: '0-video-key', canDownload: true }),
      expect.objectContaining({ id: 'videoDef456', name: 'Second.mov', mimeType: 'video/quicktime', size: 1200, resourceKey: '0-second-key', canDownload: true }),
    ]));

    for (const [request, init] of fetcher.mock.calls) {
      const url = new URL(String(request));
      expect(url.origin).toBe('https://www.googleapis.com');
      expect(url.pathname).toBe('/drive/v3/files');
      expect(url.searchParams.get('key')).toBe(secret);
      expect(url.searchParams.get('q')).toContain(`'${folderId}' in parents`);
      expect(url.searchParams.get('q')).toContain('trashed = false');
      expect(url.searchParams.get('supportsAllDrives')).toBe('true');
      expect(url.searchParams.get('includeItemsFromAllDrives')).toBe('true');
      const fields = url.searchParams.get('fields') ?? '';
      expect(fields).toContain('nextPageToken');
      expect(fields).toContain('resourceKey');
      expect(fields).toContain('capabilities');
      expect(fields).toContain('canDownload');
      expect(init?.credentials).toBe('omit');
      expect(init?.mode).toBe('cors');
      expect(init?.signal).toBe(controller.signal);
      expect(new Headers(init?.headers).get('X-Goog-Drive-Resource-Keys')).toBe(`${folderId}/${folderKey}`);
    }
    expect(new URL(String(fetcher.mock.calls[0][0])).searchParams.get('pageToken')).toBeNull();
    expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('pageToken')).toBe('next/page+token=1');
  });

  it('filters non-video items and malformed IDs, and preserves download-disabled video metadata', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      files: [
        video(),
        video({ id: 'audioAbc123', name: 'music.mp3', mimeType: 'audio/mpeg' }),
        video({ id: 'docAbc123', name: 'report.pdf', mimeType: 'application/pdf' }),
        video({ id: 'subfolderAbc123', name: 'subfolder.mp4', mimeType: 'application/vnd.google-apps.folder' }),
        video({ id: 'bad/id', name: 'Invalid.mp4' }),
        video({ id: 'bad', name: 'Short id.mp4' }),
        video({ id: 'videoLocked123', name: 'Locked.mp4', capabilities: { canDownload: false } }),
        null,
        'unexpected-value',
      ],
    }));

    const files = await listDriveFolderVideos(folder, { apiKey: secret, fetcher });
    expect(files.map((f) => f.id).sort()).toEqual(['videoAbc123', 'videoLocked123']);
    expect(files.find((f) => f.id === 'videoLocked123')?.canDownload).toBe(false);
    expect(files.find((f) => f.id === 'videoAbc123')?.canDownload).toBe(true);
  });

  it('deduplicates a repeated file ID across pages and continues through an empty page', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ files: [video()], nextPageToken: 'p2' }))
      .mockResolvedValueOnce(Response.json({ files: [], nextPageToken: 'p3' }))
      .mockResolvedValueOnce(Response.json({
        files: [video(), video({ id: 'videoDef456', name: 'Second.mp4' })],
      }));

    const files = await listDriveFolderVideos(folder, { apiKey: secret, fetcher });
    expect(files).toHaveLength(2);
    expect(new Set(files.map((f) => f.id))).toEqual(new Set(['videoAbc123', 'videoDef456']));
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('returns an empty list for a folder containing no videos', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      files: [video({ id: 'audioAbc123', name: 'music.wav', mimeType: 'audio/wav' })],
    }));
    expect(await listDriveFolderVideos(folder, { apiKey: secret, fetcher })).toEqual([]);
  });

  it('accepts folders without a resource key and does not create a resource-key header', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ files: [] }));
    await listDriveFolderVideos(`https://drive.google.com/drive/folders/${folderId}`, { apiKey: secret, fetcher });
    expect(new Headers(fetcher.mock.calls[0][1]?.headers).has('X-Goog-Drive-Resource-Keys')).toBe(false);
  });

  it.each([undefined, '', '   '])('requires a non-empty API key before requesting folder contents (%s)', async (apiKey) => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(listDriveFolderVideos(folder, { apiKey, fetcher })).rejects.toThrow(/API key/i);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects a file link without requesting any folder data', async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(listDriveFolderVideos(fileLink, { apiKey: secret, fetcher })).rejects.toThrow(/folder/i);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([401, 403, 404, 429, 500])('reports HTTP %s without leaking the API key or upstream payload', async (status) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(`private response mentioning ${secret}`, { status }),
    );
    const result = listDriveFolderVideos(folder, { apiKey: secret, fetcher });
    await expect(result).rejects.toThrow(/Drive|quota|request limit/i);
    await expect(result).rejects.not.toThrow(secret);
    await expect(result).rejects.not.toThrow('private response');
  });

  it.each([
    () => Response.json(null),
    () => Response.json({ files: 'invalid' }),
    () => new Response('<html>Permission denied</html>', { headers: { 'content-type': 'text/html' } }),
  ])('rejects invalid or malformed folder-listing responses', async (response) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response());
    await expect(listDriveFolderVideos(folder, { apiKey: secret, fetcher })).rejects.toThrow();
  });

  it('rejects a repeated pagination token instead of repeatedly requesting the same page', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ files: [], nextPageToken: 'same' }))
      .mockResolvedValueOnce(Response.json({ files: [], nextPageToken: 'same' }));
    await expect(listDriveFolderVideos(folder, { apiKey: secret, fetcher })).rejects.toThrow();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not fetch when the signal is already aborted', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const controller = new AbortController();
    controller.abort();
    await expect(listDriveFolderVideos(folder, { apiKey: secret, fetcher, signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('stops before the next page when the signal is aborted during a request', async () => {
    const controller = new AbortController();
    const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(async () => {
      controller.abort();
      return Response.json({ files: [video()], nextPageToken: 'p2' });
    });
    await expect(listDriveFolderVideos(folder, { apiKey: secret, fetcher, signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('additional folder edge cases', () => {
  it('recognizes account-indexed and legacy folder sharing links', () => {
    expect(parseDriveTarget('https://drive.google.com/drive/u/0/folders/folderAbc123').kind).toBe('folder');
    expect(parseDriveTarget('https://drive.google.com/folderview?id=folderAbc123').kind).toBe('folder');
  });
  it('rejects an incomplete listing rather than silently omitting videos', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ files: [video()], incompleteSearch: true }));
    await expect(listDriveFolderVideos(folder, { apiKey: secret, fetcher })).rejects.toThrow(/incomplete folder listing/);
  });
});
