import { decodeAudio, toWav } from './audio';

export type UrlStep = 'download' | 'decode' | 'wav';

export class UrlImportError extends Error {}

export function checkUrl(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch {
    return null;
  }
}

export function wavNameFor(u: URL, contentDisposition?: string | null): string {
  let base = '';
  const m = contentDisposition?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  if (m) base = decodeURIComponent(m[1]);
  if (!base) base = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() ?? '');
  base = base.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[^\p{L}\p{N} _.-]+/gu, '_').trim();
  return (base || 'audio') + '.wav';
}

/**
 * Downloads audio from a direct link, decodes it and converts it to a
 * 44.1 kHz 16-bit stereo WAV file.
 */
export async function importAudioFromUrl(
  raw: string,
  onStep: (s: UrlStep, pct: number) => void,
  signal?: AbortSignal,
): Promise<File> {
  const u = checkUrl(raw);
  if (!u) throw new UrlImportError('Enter a full link that starts with https://');
  onStep('download', 0);
  let res: Response;
  try {
    res = await fetch(u.href, { signal, mode: 'cors' });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new UrlImportError(
      'Could not download this link. The site may not allow downloads from other websites (CORS). Download the file and use Import file instead.',
    );
  }
  if (!res.ok) throw new UrlImportError(`The link answered with error ${res.status}. Check that it points straight to an audio file.`);
  const type = res.headers.get('content-type') ?? '';
  if (/text\/html/i.test(type)) {
    throw new UrlImportError('This link opens a web page, not an audio file. Use a direct link to an MP3, M4A, OGG, WAV or MP4 file.');
  }
  const total = Number(res.headers.get('content-length')) || 0;
  const chunks: Uint8Array[] = [];
  let got = 0;
  const reader = res.body?.getReader();
  if (reader) {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      got += value.length;
      onStep('download', total ? Math.min(99, Math.round((got / total) * 100)) : 50);
    }
  } else {
    chunks.push(new Uint8Array(await res.arrayBuffer()));
  }
  const blob = new Blob(chunks as BlobPart[], { type });
  const stop = () => {
    if (signal?.aborted) throw new DOMException('Import cancelled', 'AbortError');
  };
  stop();
  onStep('decode', 0);
  let buf: AudioBuffer | null;
  try {
    buf = await decodeAudio(blob, /video|mp4|quicktime/i.test(type));
  } catch {
    buf = null;
  }
  if (!buf) throw new UrlImportError('The file was downloaded but has no sound this browser can read.');
  stop();
  onStep('wav', 0);
  const wav = await toWav(buf);
  stop();
  onStep('wav', 100);
  return new File([wav], wavNameFor(u, res.headers.get('content-disposition')), { type: 'audio/wav' });
}
