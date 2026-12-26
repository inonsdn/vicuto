import { describe, expect, it, vi } from 'vitest';
import { dispositionName, driveDownloadUrl, driveShareUrl, importDriveVideo, parseDriveLink } from '../../src/lib/driveVideo';

const link = 'https://drive.google.com/file/d/videoAbc123/view?usp=sharing&resourcekey=0-secret';
const bytes = new Uint8Array([0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109]);
const media = () => new Response(bytes, { headers: { 'content-type': 'video/mp4', 'content-length': String(bytes.length) } });

describe('Google Drive video links', () => {
  it('parses single-file sharing, open, and download links and preserves the resource key', () => {
    expect(parseDriveLink(link)).toEqual({ id: 'videoAbc123', resourceKey: '0-secret' });
    expect(parseDriveLink('https://drive.google.com/open?id=videoAbc123').id).toBe('videoAbc123');
    expect(parseDriveLink('https://drive.google.com/uc?id=videoAbc123').id).toBe('videoAbc123');
    expect(parseDriveLink(driveDownloadUrl(parseDriveLink(link)))).toEqual(parseDriveLink(link));
    expect(driveShareUrl(parseDriveLink(link))).toBe('https://drive.google.com/file/d/videoAbc123/view?resourcekey=0-secret');
  });
  it.each([
    'http://drive.google.com/file/d/videoAbc123/view',
    'https://drive.google.com.evil.test/file/d/videoAbc123/view',
    'https://user@drive.google.com/file/d/videoAbc123/view',
    'https://drive.google.com:1234/file/d/videoAbc123/view',
    'https://drive.google.com/drive/folders/videoAbc123',
    'https://drive.google.com/open?id=a%2Fb',
    'https://drive.google.com/file/d/videoAbc123/view?resourcekey=invalid%2Fkey',
    'not a URL',
  ])('rejects unsupported or malformed link %s', (url) => expect(() => parseDriveLink(url)).toThrow());
  it('reads UTF-8 content-disposition and strips path separators', () => {
    expect(dispositionName("attachment; filename*=UTF-8''%E0%B8%A7%E0%B8%B4%E0%B8%94%E0%B8%B5%E0%B9%82%E0%B8%AD.mp4")).toBe('วิดีโอ.mp4');
    expect(dispositionName('attachment; filename="a/b.mp4"')).toBe('a_b.mp4');
  });
});

describe('Google Drive video downloads', () => {
  it('uses the Drive API metadata and original media, reports bytes, and preserves the original filename', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ name: 'Holiday.mp4', mimeType: 'video/mp4', size: String(bytes.length), capabilities: { canDownload: true } }))
      .mockResolvedValueOnce(media());
    const progress = vi.fn();
    const file = await importDriveVideo(link, { apiKey: 'test-key', fetcher, onProgress: progress });
    expect(file.name).toBe('Holiday.mp4');
    expect(file.type).toBe('video/mp4');
    expect(new Uint8Array(await file.arrayBuffer())).toEqual(bytes);
    const [metadataUrl, init] = fetcher.mock.calls[0];
    const url = new URL(String(metadataUrl));
    expect(url.origin).toBe('https://www.googleapis.com');
    expect(url.pathname).toBe('/drive/v3/files/videoAbc123');
    expect(url.searchParams.get('key')).toBe('test-key');
    expect(new Headers(init?.headers).get('X-Goog-Drive-Resource-Keys')).toBe('videoAbc123/0-secret');
    expect(init?.credentials).toBe('omit');
    expect(new URL(String(fetcher.mock.calls[1][0])).searchParams.get('alt')).toBe('media');
    expect(progress).toHaveBeenLastCalledWith({ loaded: bytes.length, total: bytes.length });
  });
  it('tries the direct download URL without a key and identifies binary MP4 data', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }));
    const file = await importDriveVideo(link, { fetcher });
    expect(file.name).toBe('drive-videoAbc123.mp4');
    expect(file.type).toBe('video/mp4');
    expect(String(fetcher.mock.calls[0][0])).toContain('https://drive.usercontent.google.com/download?');
  });
  it('uses the filename in a direct response', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(bytes, { headers: { 'content-type': 'video/mp4', 'content-disposition': 'attachment; filename="my-video.mp4"' } }));
    expect((await importDriveVideo(link, { fetcher })).name).toBe('my-video.mp4');
  });
  it('does not treat a Drive sign-in or confirmation page as video', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response('<html>Sign in</html>', { headers: { 'content-type': 'text/html' } }));
    await expect(importDriveVideo(link, { fetcher })).rejects.toThrow(/web page or a non-video/);
  });
  it('reports access denial and quota errors without leaking the API key', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response('denied', { status: 403 })).mockResolvedValueOnce(new Response('quota', { status: 429 }));
    await expect(importDriveVideo(link, { apiKey: 'secret-key', fetcher })).rejects.toThrow(/refused access/);
    await expect(importDriveVideo(link, { fetcher })).rejects.toThrow(/quota/);
  });
  it('does not request media for non-video or download-disabled metadata', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ name: 'folder', mimeType: 'application/vnd.google-apps.folder' }))
      .mockResolvedValueOnce(Response.json({ name: 'movie.mp4', mimeType: 'video/mp4', capabilities: { canDownload: false } }));
    await expect(importDriveVideo(link, { apiKey: 'key', fetcher })).rejects.toThrow(/Choose a video/);
    await expect(importDriveVideo(link, { apiKey: 'key', fetcher })).rejects.toThrow(/disabled downloading/);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('rejects malformed metadata and an empty download', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(null))
      .mockResolvedValueOnce(new Response(new Uint8Array(), { headers: { 'content-type': 'video/mp4' } }));
    await expect(importDriveVideo(link, { apiKey: 'key', fetcher })).rejects.toThrow(/valid file information/);
    await expect(importDriveVideo(link, { fetcher })).rejects.toThrow(/empty file/);
  });
  it('reports browser CORS or connection failures with a manual fallback', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(importDriveVideo(link, { fetcher })).rejects.toThrow(/download the video from Drive/);
  });
  it('does not fetch when cancelled and stops when cancellation occurs during download', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = vi.fn<typeof fetch>();
    await expect(importDriveVideo(link, { fetcher, signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).not.toHaveBeenCalled();
    const active = new AbortController();
    fetcher.mockImplementationOnce(async () => { active.abort(); return media(); });
    await expect(importDriveVideo(link, { fetcher, signal: active.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });
});
