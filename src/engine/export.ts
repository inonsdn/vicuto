import { drawClip } from './compose';
import { drawText, loadFont, textOf } from './text';
import {
  ALL_FORMATS,
  AudioBufferSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  Output,
  canEncodeAudio,
  getFirstEncodableVideoCodec,
  type WrappedCanvas,
} from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';
import type { Clip, MediaItem, ProjectSettings, Track } from '../types';
import { audibleClips, clipEnd, clipSourceTime, clipFrameTime, clipSpeed, isFrozen, isReversed, neededMediaIds, visualClips } from '../lib/timeline';
import { ensureAudio } from '../lib/media';
import { mediaStore } from '../lib/mediaStore';
import { dbToGain } from '../lib/time';
import { mappedAudioBuffer, usesMappedAudio } from '../lib/mappedAudio';

import { AUDIO_BPS, videoBitrate, type Quality, type Res, exportDimensions } from './exportOptions';

import { settingsOf } from '../lib/projectSettings';

export interface ExportOptions {
  settings?: ProjectSettings;
  clips: Clip[];
  tracks: Track[];
  media: MediaItem[];
  from: number;
  to: number;
  res: Res;
  fps: number;
  quality: Quality;
  onProgress: (frame: number, frames: number) => void;
  signal: AbortSignal;
}

const SR = 48000;
const AUDIO_CHUNK = 2; // seconds of mixed audio rendered at a time

/** Mixes all audible clips for [t0, t1) of the timeline into one stereo buffer. */
export async function mixAudio(clips: Clip[], t0: number, t1: number): Promise<AudioBuffer> {
  const frames = Math.max(1, Math.round((t1 - t0) * SR));
  const ctx = new OfflineAudioContext(2, frames, SR);
  for (const c of clips) {
    if (c.muted || isFrozen(c)) continue;
    const buf = mediaStore.get(c.mediaId)?.audio;
    if (!buf) continue;
    const s = Math.max(t0, c.start);
    const e = Math.min(t1, clipEnd(c));
    if (e <= s) continue;
    const mapped = usesMappedAudio(c);
    const offset = mapped ? 0 : clipSourceTime(c, s);
    const speed = mapped ? 1 : clipSpeed(c);
    const buffer = mapped ? mappedAudioBuffer(ctx, buf, c, s, e) : buf;
    if (offset >= buffer.duration) continue;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = speed;
    const gain = ctx.createGain();
    gain.gain.value = dbToGain(c.volumeDb);
    src.connect(gain).connect(ctx.destination);
    src.start(s - t0, offset, Math.min(buffer.duration - offset, (e - s) * speed));
  }
  return await ctx.startRendering();
}

let aacReady: Promise<void> | null = null;
function ensureAac() {
  aacReady ??= (async () => {
    if (!(await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SR }))) registerAacEncoder();
  })();
  return aacReady;
}

/** Renders the timeline between `from` and `to` to an MP4 (H.264 + AAC when the browser can). */
export async function exportMp4(o: ExportOptions): Promise<{ blob: Blob; videoCodec: string }> {
  const settings = settingsOf(o.settings);
  const { w: W, h: H } = exportDimensions(o.res, settings);
  const duration = o.to - o.from;
  const frames = Math.max(1, Math.round(duration * o.fps));
  const mediaById = new Map(o.media.map((m) => [m.id, m]));

  const inScope = o.clips.filter((c) => clipEnd(c) > o.from && c.start < o.to);
  const needed = neededMediaIds(inScope, o.tracks, o.media);
  const audible = audibleClips(inScope, o.tracks);
  for (const m of o.media) {
    if (needed.has(m.id) && !m.available) throw new Error(`${m.name} is missing. Import it again before exporting.`);
  }

  const videoCodec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: W, height: H, bitrate: videoBitrate(o.res, o.quality) });
  if (!videoCodec) throw new Error('This browser cannot encode video. Try a recent Chrome, Edge or Safari.');
  await ensureAac();

  // sound for every clip that has some
  await Promise.all([...new Set(audible.map((c) => c.mediaId))].map((id) => mediaById.get(id)).filter((m) => m?.hasAudio).map((m) => ensureAudio(m!)));

  const canvas = new OffscreenCanvas(W, H);
  const g = canvas.getContext('2d')!;
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const vSource = new CanvasSource(canvas, { codec: videoCodec, bitrate: videoBitrate(o.res, o.quality), keyFrameInterval: 2 });
  const aSource = new AudioBufferSource({ codec: 'aac', bitrate: AUDIO_BPS });
  output.addVideoTrack(vSource, { frameRate: o.fps });
  output.addAudioTrack(aSource);

  // one frame reader per video clip in the range, fed the exact source times it needs
  const inRange = (c: Clip, i: number) => {
    const t = o.from + i / o.fps;
    return c.start <= t + 1e-9 && t < clipEnd(c) - 1e-9;
  };
  const visuals = visualClips(inScope, o.tracks);
  const vclips = visuals.filter((c) => !c.text && !c.still);
  await Promise.all(visuals.filter((c) => c.text).map((c) => loadFont(textOf(c.text))));
  // A frame reader (decoder) is opened when its clip's first frame comes up and closed after its last one,
  // so a clip used many times never holds many decoders at once.
  interface Reader {
    input: Input;
    gen: AsyncGenerator<WrappedCanvas | null>;
  }
  const frameRange = new Map<string, [number, number]>();
  for (const c of vclips) {
    let lo = -1;
    let hi = -1;
    for (let i = 0; i < frames; i++) {
      if (!inRange(c, i)) continue;
      if (lo < 0) lo = i;
      hi = i;
    }
    if (lo >= 0) frameRange.set(c.id, [lo, hi]);
  }
  const readers = new Map<string, Reader>();
  const openReader = async (c: Clip): Promise<Reader | null> => {
    const rt = mediaStore.get(c.mediaId);
    if (!rt) return null;
    const input = new Input({ source: new BlobSource(rt.file), formats: ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) throw new Error(`Cannot read the video in ${mediaById.get(c.mediaId)?.name ?? 'a clip'}.`);
      const origin = mediaById.get(c.mediaId)?.origin ?? Math.max(0, await input.getFirstTimestamp());
      const [lo, hi] = frameRange.get(c.id)!;
      const times: number[] = [];
      for (let i = lo; i <= hi; i++) if (inRange(c, i)) times.push(origin + clipFrameTime(c, o.from + i / o.fps));
      // decode at the size the clip will be drawn at (bigger when scaled up, never above the file's own size)
      const sw = await track.getDisplayWidth();
      const sh = await track.getDisplayHeight();
      const s = Math.min(1, Math.min(W / sw, H / sh) * Math.max(1, c.tf?.scale ?? 1));
      const width = Math.max(2, Math.round((sw * s) / 2) * 2);
      const height = Math.max(2, Math.round((sh * s) / 2) * 2);
      const sink = new CanvasSink(track, { width, height, fit: 'fill', poolSize: 2 });
      // Reverse timestamps are not monotonic; individually request earlier frames.
      // Decode a held frame once and reuse it.
      const gen = isFrozen(c) ? (async function* () {
        const frame = await sink.getCanvas(times[0]);
        for (let i = 0; i < times.length; i++) yield frame;
      })() : isReversed(c) ? (async function* () {
        for (const time of times) yield await sink.getCanvas(time);
      })() : sink.canvasesAtTimestamps(times);
      return { input, gen };
    } catch (e) {
      input.dispose();
      throw e;
    }
  };
  const closeReader = async (id: string) => {
    const r = readers.get(id);
    if (!r) return;
    readers.delete(id);
    await r.gen.return(undefined).catch(() => {});
    r.input.dispose();
  };
  try {
    await output.start();
    let audioDone = o.from;
    const pumpAudio = async (until: number) => {
      while (audioDone < Math.min(until, o.to) - 1e-9) {
        const next = Math.min(o.to, audioDone + AUDIO_CHUNK);
        await aSource.add(await mixAudio(audible, audioDone, next));
        audioDone = next;
      }
    };

    for (let i = 0; i < frames; i++) {
      if (o.signal.aborted) throw new DOMException('Export cancelled', 'AbortError');
      const t = o.from + i / o.fps;
      await pumpAudio(t + AUDIO_CHUNK);
      g.fillStyle = settings.background;
      g.fillRect(0, 0, W, H);
      for (const c of visuals) {
        if (!inRange(c, i)) continue;
        if (c.text) {
          drawText(g, c.text, t - c.start, clipEnd(c) - c.start, W, H);
          continue;
        }
        if (c.still) {
          const image = mediaStore.get(c.mediaId)?.image;
          if (!image) throw new Error(`Cannot read the image ${mediaById.get(c.mediaId)?.name ?? 'file'}.`);
          drawClip(g, image, image.width, image.height, W, H, c.tf);
          continue;
        }
        let r = readers.get(c.id);
        if (!r) {
          const opened = await openReader(c);
          if (!opened) continue;
          readers.set(c.id, opened);
          r = opened;
        }
        const { value } = await r.gen.next();
        if (value) drawClip(g, value.canvas as CanvasImageSource, value.canvas.width, value.canvas.height, W, H, c.tf);
        if (i === frameRange.get(c.id)![1]) await closeReader(c.id);
      }
      await vSource.add(i / o.fps, 1 / o.fps);
      o.onProgress(i + 1, frames);
    }
    await pumpAudio(o.to);
    vSource.close();
    aSource.close();
    await output.finalize();
    const buf = (output.target as BufferTarget).buffer!;
    return { blob: new Blob([buf], { type: 'video/mp4' }), videoCodec };
  } catch (e) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
    throw e;
  } finally {
    for (const id of [...readers.keys()]) await closeReader(id);
  }
}
