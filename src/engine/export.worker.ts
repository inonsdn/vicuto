import { drawClip } from './compose';
import { drawText, textOf } from './text';
import {
  ALL_FORMATS, AudioSampleSource, BlobSource, BufferTarget, CanvasSink, CanvasSource, Input,
  Mp4OutputFormat, WebMOutputFormat, WavOutputFormat, Output, StreamTarget,
  canEncodeAudio, getFirstEncodableVideoCodec, type StreamTargetChunk, type WrappedCanvas,
} from 'mediabunny';
import { registerAacEncoder } from '@mediabunny/aac-encoder';
import type { Clip } from '../types';
import { audibleClips, clipEnd, neededMediaIds, visualClips } from '../lib/timeline';
import { AUDIO_BPS, exportDimensions, FORMATS, isAudioOnly, videoBitrate } from './exportOptions';
import { AUDIO_CHUNK, ChunkAudioMixer, EXPORT_SAMPLE_RATE } from './exportAudio';
import type { RenderOptions, RenderResult, WorkerReply, WorkerRequest } from './exportTypes';

const scope = globalThis as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (reply: WorkerReply) => void;
  fonts?: FontFaceSet;
};
const fontAssets = import.meta.glob('/node_modules/@fontsource/*/files/*-{latin,thai}-*.woff2', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
async function loadWorkerFonts(clips: Clip[]) {
  if (!scope.fonts || typeof FontFace === 'undefined') return;
  const wanted = new Set(clips.filter(c => c.text).map(c => textOf(c.text).font));
  if (!wanted.size) return;
  wanted.add('Noto Sans Thai');
  for (const [path, url] of Object.entries(fontAssets)) {
    const match = path.match(/\/files\/([a-z-]+)-(latin|thai)-(\d+)-(normal|italic)\.woff2$/);
    if (!match) continue;
    const [, slug, subset, weight, style] = match;
    const family = [...wanted].find(name => name.toLowerCase().replaceAll(' ', '-') === slug);
    if (!family) continue;
    const face = new FontFace(family, 'url(' + url + ')', { weight, style,
      unicodeRange: subset === 'thai' ? 'U+0E00-0E7F' : 'U+0000-024F,U+2000-206F,U+20A0-20CF' });
    try { scope.fonts.add(await face.load()); } catch { /* fall back to system font */ }
  }
}

async function createTarget(destination?: FileSystemFileHandle) {
  let tempName: string | undefined;
  let root: FileSystemDirectoryHandle | undefined;
  let handle = destination;
  if (!handle) {
    try {
      root = await navigator.storage.getDirectory();
      tempName = 'cutline-export-' + crypto.randomUUID();
      handle = await root.getFileHandle(tempName, { create: true });
    } catch {
      handle = undefined;
    }
  }
  if (handle) {
    try {
      const writer = await handle.createWritable();
      // Finalize explicitly: canceling an export must abort (not commit) the destination file.
      const stream = new WritableStream<StreamTargetChunk>({ write: chunk => writer.write(chunk) });
      return { target: new StreamTarget(stream, { chunked: true }), writer, handle, root, tempName };
    } catch (e) {
      if (tempName) await root?.removeEntry(tempName).catch(() => {});
      if (destination) throw e;
    }
  }
  return { target: new BufferTarget(), writer: undefined, handle: undefined, root: undefined, tempName: undefined };
}

async function render(o: RenderOptions, files: Map<string, File>, signal: AbortSignal): Promise<RenderResult> {
  const format = o.format ?? 'mp4';
  const audioOnly = isAudioOnly(format);
  const { w: W, h: H } = exportDimensions(o.res, o.aspect);
  const duration = o.to - o.from;
  if (!(duration > 0) || !Number.isFinite(duration)) throw new Error('Choose a valid export range.');
  const frames = Math.max(1, Math.round(duration * o.fps));
  const mediaById = new Map(o.media.map(m => [m.id, m]));
  const inScope = o.clips.filter(c => clipEnd(c) > o.from && c.start < o.to);
  const audible = audibleClips(inScope, o.tracks);
  const needed = audioOnly ? new Set(audible.filter(c => mediaById.get(c.mediaId)?.hasAudio && !c.muted).map(c => c.mediaId)) :
    neededMediaIds(inScope, o.tracks, o.media);
  for (const key of needed) if (!files.has(key)) throw new Error((mediaById.get(key)?.name ?? 'A source file') + ' is missing. Import it again before exporting.');
  const videoCodec = audioOnly ? null : await getFirstEncodableVideoCodec(format === 'webm' ? ['vp9'] : ['avc', 'hevc', 'vp9', 'av1'],
    { width: W, height: H, bitrate: videoBitrate(o.res, o.quality) });
  if (!audioOnly && !videoCodec) throw new Error('This browser cannot encode the selected video format.');
  if (format === 'mp4' || format === 'm4a') {
    if (!(await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: EXPORT_SAMPLE_RATE }))) registerAacEncoder();
  }
  signal.throwIfAborted();
  const canvas = audioOnly ? null : new OffscreenCanvas(W, H);
  const g = canvas?.getContext('2d');
  if (!audioOnly && !g) throw new Error('Canvas rendering is unavailable in this browser.');
  const dst = await createTarget(o.destination);
  const output = new Output({ format: format === 'wav' ? new WavOutputFormat() : format === 'webm' ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: false }), target: dst.target });
  const vSource = canvas && videoCodec ? new CanvasSource(canvas, { codec: videoCodec, bitrate: videoBitrate(o.res, o.quality), keyFrameInterval: 2 }) : null;
  const audioCodec = format === 'wav' ? 'pcm-s16' : format === 'webm' ? 'opus' : 'aac';
  const aSource = new AudioSampleSource(audioCodec === 'pcm-s16' ? { codec: audioCodec } : { codec: audioCodec, bitrate: AUDIO_BPS });
  if (vSource) output.addVideoTrack(vSource, { frameRate: o.fps });
  output.addAudioTrack(aSource);
  const mixer = new ChunkAudioMixer(files, mediaById, signal);
  const visuals = audioOnly ? [] : visualClips(inScope, o.tracks);
  const frameRange = new Map<string, [number, number]>();
  for (const c of visuals) {
    const lo = Math.max(0, Math.ceil((c.start - o.from) * o.fps - 1e-8));
    const hi = Math.min(frames - 1, Math.ceil((clipEnd(c) - o.from) * o.fps - 1e-8) - 1);
    if (lo <= hi) frameRange.set(c.id, [lo, hi]);
  }
  interface Reader { input: Input; gen: AsyncGenerator<WrappedCanvas | null> }
  const readers = new Map<string, Reader>();
  const images = new Map<string, ImageBitmap>();
  async function openReader(c: Clip): Promise<Reader> {
    const f = files.get(c.mediaId);
    if (!f) throw new Error('A required video is missing.');
    const input = new Input({ source: new BlobSource(f), formats: ALL_FORMATS });
    try {
      const track = await input.getPrimaryVideoTrack();
      if (!track || !(await track.canDecode())) throw new Error('Cannot read the video in ' + f.name);
      const origin = mediaById.get(c.mediaId)?.origin ?? Math.max(0, await input.getFirstTimestamp());
      const [lo, hi] = frameRange.get(c.id)!;
      const speed = (c as Clip & { speed?: number }).speed ?? 1;
      function* times() {
        for (let i = lo; i <= hi; i++) yield origin + c.in + (o.from + i / o.fps - c.start) * speed;
      }
      const sw = await track.getDisplayWidth(), sh = await track.getDisplayHeight();
      const scale = Math.min(1, Math.min(W / sw, H / sh) * Math.max(1, c.tf?.scale ?? 1));
      const sink = new CanvasSink(track, { width: Math.max(2, Math.round(sw * scale / 2) * 2), height: Math.max(2, Math.round(sh * scale / 2) * 2), fit: 'fill', poolSize: 2 });
      return { input, gen: sink.canvasesAtTimestamps(times()) };
    } catch (e) { input.dispose(); throw e; }
  }
  async function closeReader(id: string) {
    const r = readers.get(id);
    if (!r) return;
    readers.delete(id);
    await r.gen.return(undefined).catch(() => {});
    r.input.dispose();
  }
  const progress = (frame: number, count: number) => scope.postMessage({ type: 'progress', frame, frames: count });
  let succeeded = false;
  try {
    await loadWorkerFonts(visuals);
    signal.throwIfAborted();
    await output.start();
    // Track audio by integer sample frames to avoid cumulative rounding or drift.
    const sr = EXPORT_SAMPLE_RATE, audioFrames = Math.max(1, Math.round(duration * sr));
    let audioDone = 0;
    const pumpAudio = async (until: number) => {
      while (audioDone < Math.min(audioFrames, Math.round((until - o.from) * sr))) {
        signal.throwIfAborted();
        const next = Math.min(audioFrames, audioDone + AUDIO_CHUNK * sr);
        const sample = await mixer.mix(audible, o.from + audioDone / sr, o.from + next / sr, audioDone / sr);
        try { await aSource.add(sample); } finally { sample.close(); }
        audioDone = next;
        if (audioOnly) progress(audioDone, audioFrames);
      }
    };
    if (audioOnly) await pumpAudio(o.to);
    else if (vSource && g) {
      for (let i = 0; i < frames; i++) {
        signal.throwIfAborted();
        const t = o.from + i / o.fps;
        await pumpAudio(t + AUDIO_CHUNK);
        g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
        for (const c of visuals) {
          const range = frameRange.get(c.id);
          if (!range || i < range[0] || i > range[1]) continue;
          if (c.text) { drawText(g, c.text, t - c.start, clipEnd(c) - c.start, W, H); continue; }
          if (String(mediaById.get(c.mediaId)?.kind) === 'image') {
            let bmp = images.get(c.mediaId);
            if (!bmp) { bmp = await createImageBitmap(files.get(c.mediaId)!); images.set(c.mediaId, bmp); }
            drawClip(g, bmp, bmp.width, bmp.height, W, H, c.tf);
            if (i === range[1]) { bmp.close(); images.delete(c.mediaId); }
          } else {
            let r = readers.get(c.id);
            if (!r) { r = await openReader(c); readers.set(c.id, r); }
            const { value } = await r.gen.next();
            if (value) drawClip(g, value.canvas as CanvasImageSource, value.canvas.width, value.canvas.height, W, H, c.tf);
            if (i === range[1]) await closeReader(c.id);
          }
        }
        await vSource.add(i / o.fps, 1 / o.fps);
        if (i % 6 === 0 || i === frames - 1) progress(i + 1, frames);
      }
      await pumpAudio(o.to);
    }
    signal.throwIfAborted();
    vSource?.close();
    aSource.close();
    await output.finalize();
    signal.throwIfAborted();
    await dst.writer?.close();
    const blob = dst.handle ? await dst.handle.getFile() : new Blob([(dst.target as BufferTarget).buffer!], { type: FORMATS[format].mime });
    succeeded = true;
    return { blob, videoCodec: videoCodec ?? audioCodec, tempName: dst.tempName, saved: !!o.destination };
  } catch (e) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
    throw e;
  } finally {
    if (!succeeded) {
      await dst.writer?.abort().catch(() => {});
      if (dst.tempName) await dst.root?.removeEntry(dst.tempName).catch(() => {});
    }
    mixer.close();
    for (const id of [...readers.keys()]) await closeReader(id);
    for (const bmp of images.values()) bmp.close();
  }
}
let controller: AbortController | null = null;
scope.onmessage = async e => {
  if (e.data.type === 'cancel') { controller?.abort(); return; }
  if (controller) return;
  controller = new AbortController();
  try {
    const result = await render(e.data.options, e.data.files, controller.signal);
    scope.postMessage({ type: 'done', result });
  } catch (err) {
    const e = err as Error;
    scope.postMessage({ type: 'error', message: e.message || 'Export failed.', name: e.name || 'Error' });
  } finally { controller = null; }
};
