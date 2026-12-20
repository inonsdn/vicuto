import { ALL_FORMATS, BlobSource, CanvasSink, Input } from 'mediabunny';
import type { MediaKind, MediaItem } from '../types';
import { computePeaks, decodeAudio } from './audio';
import { mediaStore } from './mediaStore';
import { STILL_LEN, uid } from './timeline';

const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|oga|opus|flac|weba)$/i;
const VIDEO_EXT = /\.(mp4|m4v|mov|webm|mkv|avi|ogv)$/i;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
const IMAGE_MIME = /^image\/(png|jpeg|jpg|webp|gif)$/i;

export function guessKind(file: File): MediaKind | null {
  if (IMAGE_MIME.test(file.type) || IMAGE_EXT.test(file.name)) return 'image';
  if (file.type.startsWith('video/') || VIDEO_EXT.test(file.name)) return 'video';
  if (file.type.startsWith('audio/') || AUDIO_EXT.test(file.name)) return 'audio';
  return null;
}

async function canvasToDataUrl(c: HTMLCanvasElement | OffscreenCanvas | ImageBitmap): Promise<string> {
  const out = document.createElement('canvas');
  out.width = 160;
  out.height = 90;
  const g = out.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 160, 90);
  const scale = Math.min(160 / c.width, 90 / c.height);
  const w = c.width * scale, h = c.height * scale;
  g.drawImage(c, (160 - w) / 2, (90 - h) / 2, w, h);
  return out.toDataURL('image/jpeg', 0.7);
}

/** Fallback probe through a <video>/<audio> element. */
function probeElement(url: string, kind: 'video' | 'audio'): Promise<{ duration: number; width?: number; height?: number }> {
  return new Promise((resolve, reject) => {
    const el = document.createElement(kind);
    el.preload = 'metadata';
    el.muted = true;
    el.onloadedmetadata = () => {
      const v = el as HTMLVideoElement;
      resolve({ duration: el.duration, width: v.videoWidth || undefined, height: v.videoHeight || undefined });
    };
    el.onerror = () => reject(new Error('This file type cannot be played in this browser.'));
    el.src = url;
  });
}

function fmtSize(b: number) {
  return b < 1048576 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`;
}

export interface ProbeResult {
  item: MediaItem;
  thumb?: string;
}

/** Snapshot a still once. createImageBitmap uses the default/first frame for animated images. */
async function probeImage(file: File, opts: { id?: string; meta?: string }, url: string): Promise<ProbeResult> {
  let image: ImageBitmap | undefined;
  try {
    image = await createImageBitmap(file);
    const thumb = await canvasToDataUrl(image);
    const item: MediaItem = {
      id: opts.id ?? uid('m'), name: file.name, kind: 'image', duration: STILL_LEN,
      width: image.width, height: image.height, hasAudio: false,
      meta: opts.meta ?? `${image.width}×${image.height}`,
      size: file.size, mime: file.type, available: true,
    };
    mediaStore.set(item.id, { file, url, thumb, image, audio: null });
    return { item, thumb };
  } catch {
    image?.close();
    URL.revokeObjectURL(url);
    throw new Error(`${file.name}: could not decode this image.`);
  }
}

/** Reads a file's length, size and sound, and makes a thumbnail. */
export async function probeFile(file: File, opts: { id?: string; sourceUrl?: string; meta?: string } = {}): Promise<ProbeResult> {
  const kind = guessKind(file);
  if (!kind) throw new Error(`${file.name}: not a supported video, audio or image file.`);
  const url = URL.createObjectURL(file);
  if (kind === 'image') return probeImage(file, opts, url);
  let duration = 0;
  let origin = 0;
  let width: number | undefined;
  let height: number | undefined;
  let hasAudio = kind === 'audio';
  let thumb: string | undefined;
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    // source time 0 = the file's first timestamp
    origin = Math.max(0, await input.getFirstTimestamp());
    duration = (await input.computeDuration()) - origin;
    const vt = kind === 'video' ? await input.getPrimaryVideoTrack() : null;
    const at = await input.getPrimaryAudioTrack();
    hasAudio = !!at;
    if (vt) {
      width = await vt.getDisplayWidth();
      height = await vt.getDisplayHeight();
      try {
        if (await vt.canDecode()) {
          const first = await vt.getFirstTimestamp();
          const sink = new CanvasSink(vt, { width: 160, height: 90, fit: 'contain' });
          const w = await sink.getCanvas(Math.max(first, origin) + Math.min(1, duration / 3));
          if (w) thumb = await canvasToDataUrl(w.canvas);
        }
      } catch {
        /* thumbnail is optional */
      }
    }
  } catch {
    try {
      const r = await probeElement(url, kind);
      duration = r.duration;
      width = r.width;
      height = r.height;
      hasAudio = true; // unknown; decoding will tell
    } catch (e) {
      URL.revokeObjectURL(url);
      throw new Error(`${file.name}: ${(e as Error).message}`);
    }
  } finally {
    input.dispose();
  }
  if (!(duration > 0) || !isFinite(duration)) {
    URL.revokeObjectURL(url);
    throw new Error(`${file.name}: could not read its length.`);
  }
  const ext = (file.name.split('.').pop() ?? '').toUpperCase();
  const item: MediaItem = {
    id: opts.id ?? uid('m'),
    name: file.name,
    kind,
    duration: Math.round(duration * 1000) / 1000,
    origin: Math.round(origin * 1e6) / 1e6,
    width,
    height,
    hasAudio,
    meta: opts.meta ?? (kind === 'video' && width && height ? `${width}×${height}` : `${ext} · ${fmtSize(file.size)}`),
    size: file.size,
    mime: file.type,
    sourceUrl: opts.sourceUrl,
    available: true,
  };
  mediaStore.set(item.id, { file, url, thumb });
  return { item, thumb };
}

/** Decodes a media item's sound once (shared promise) and stores peaks for the waveform. */
export function ensureAudio(item: MediaItem): Promise<AudioBuffer | null> {
  const rt = mediaStore.get(item.id);
  if (!rt) return Promise.resolve(null);
  if (rt.audio !== undefined) return Promise.resolve(rt.audio);
  if (rt.audioPromise) return rt.audioPromise;
  if (!item.hasAudio) {
    mediaStore.patch(item.id, { audio: null });
    return Promise.resolve(null);
  }
  const p = decodeAudio(rt.file, item.kind === 'video')
    .then((buf) => {
      mediaStore.patch(item.id, { audio: buf, peaks: buf ? computePeaks(buf) : undefined, audioPromise: undefined });
      return buf;
    })
    .catch(() => {
      mediaStore.patch(item.id, { audio: null, audioPromise: undefined });
      return null;
    });
  mediaStore.patch(item.id, { audioPromise: p });
  return p;
}
