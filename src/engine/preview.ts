import type { Clip, MediaItem, ProjectSettings, Track } from '../types';
import { audibleClips, clipEnd, clipsAt, clipSourceTime, clipFrameTime, clipRateAt, clipSpeed, isFrozen, isReversed, visualClips } from '../lib/timeline';
import { mediaStore } from '../lib/mediaStore';
import { dbToGain } from '../lib/time';
import { pitchPreservedPreviewBuffer } from '../lib/speedAudio';
import { mappedAudioBuffer, usesMappedAudio } from '../lib/mappedAudio';
import { DecodedSource } from './decodedSource';
import { drawClip } from './compose';
import { settingsOf } from '../lib/projectSettings';
import { drawText, fontReady, loadFont, textOf } from './text';

interface SeekInfo {
  at: number; // performance.now() of the last seek while playing
  latency: number; // how long seeks of this element take, seconds
  started: number;
}


/**
 * Plays the timeline in the preview canvas. Video comes from muted <video>
 * elements (one per clip), sound from decoded AudioBuffers through Web Audio,
 * which is also the clock while playing.
 */
export class PreviewEngine {
  private g: CanvasRenderingContext2D;
  private videos = new Map<string, HTMLVideoElement>();
  /** WebCodecs decoders for files the <video> player can't play, by media id. */
  private decoded = new Map<string, DecodedSource | null>();
  private fontWait = new Set<string>();
  private retry = 0;
  private seekInfo = new WeakMap<HTMLVideoElement, SeekInfo>();
  private lastUi = 0;
  private visuals: Clip[] = [];
  private audible: Clip[] = [];
  private media = new Map<string, MediaItem>();
  private ctx: AudioContext | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private gains = new Map<string, GainNode>();
  private audioKey = '';
  private mappedThrough = new Map<string, number>();
  private shuttleRate = 1;
  private playing = false;
  private starting = false;
  private playToken = 0;
  private startT = 0;
  private startCtx = 0;
  private startPerf = 0;
  private raf = 0;
  private time = 0;
  private length = 10;
  private settings = settingsOf();
  onTime: (t: number) => void = () => {};
  onEnded: () => void = () => {};

  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d')!;
  }

  /** What the audio schedule depends on (not volume, which is changed in place). */
  private scheduleKey(clips: Clip[]) {
    return clips
      .map((c) => `${c.id}:${c.mediaId}:${c.start}:${c.in}:${c.out}:${clipSpeed(c)}:${c.reverse}:${c.speedRamp?.start}:${c.speedRamp?.end}:${c.freezeFrame}:${c.muted}:${mediaStore.get(c.mediaId)?.audio ? 1 : 0}`)
      .join('|');
  }

  setData(clips: Clip[], media: MediaItem[], length: number, tracks: Track[], settings?: ProjectSettings) {
    this.settings = settingsOf(settings);
    this.visuals = visualClips(clips, tracks);
    this.audible = audibleClips(clips, tracks);
    this.media = new Map(media.map((m) => [m.id, m]));
    this.length = length;
    const ids = new Set(this.visuals.map((c) => c.id));
    for (const [id, el] of this.videos) {
      const c = clips.find((x) => x.id === id);
      const rt = c && mediaStore.get(c.mediaId);
      if (!ids.has(id) || !rt || el.dataset.src !== rt.url) {
        el.pause();
        el.removeAttribute('src');
        el.load();
        this.videos.delete(id);
      }
    }
    if (this.playing) {
      if (this.scheduleKey(this.audible) !== this.audioKey) this.restartAudio();
      else for (const c of this.audible) this.gains.get(c.id)?.gain.setTargetAtTime(dbToGain(c.volumeDb), this.ctx!.currentTime, 0.02);
    } else this.draw(this.time);
  }

  get isPlaying() {
    return this.playing;
  }

  get playbackSpeed() { return this.shuttleRate; }

  get isStarting() {
    return this.starting;
  }

  currentTime() {
    if (!this.playing) return this.time;
    if (this.ctx && this.ctx.state === 'running') return this.startT + (this.ctx.currentTime - this.startCtx) * this.shuttleRate;
    return this.startT + (performance.now() - this.startPerf) / 1000 * this.shuttleRate;
  }

  seek(t: number) {
    this.time = Math.max(0, t);
    if (this.playing) {
      this.startT = this.time;
      this.startCtx = this.ctx?.currentTime ?? 0;
      this.startPerf = performance.now();
      this.restartAudio();
    } else {
      this.draw(this.time);
    }
  }

  async play(from: number, shuttleRate = 1) {
    if (this.playing || this.starting) return;
    this.shuttleRate = shuttleRate;
    if (shuttleRate > 0 && from >= this.length - 0.05) from = 0;
    if (shuttleRate < 0 && from <= 0.01) from = this.length;
    this.starting = true;
    const token = ++this.playToken;
    this.ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch {
        /* falls back to performance clock */
      }
    }
    if (!this.starting || token !== this.playToken) return; // paused or superseded while starting
    this.starting = false;
    this.time = from;
    this.playing = true;
    this.startT = from;
    this.startCtx = this.ctx.currentTime;
    this.startPerf = performance.now();
    this.restartAudio();
    let lastFrame = -1;
    let lastFps = this.settings.fps;
    const tick = () => {
      if (!this.playing) return;
      let t = this.currentTime();
      if (t >= this.length || (t <= 0 && this.shuttleRate < 0)) {
        t = Math.max(0, Math.min(this.length, t));
        this.pause();
        this.time = t;
        this.onTime(t);
        this.onEnded();
        return;
      }
      this.time = t;
      // Sample the project at its chosen frame rate, while the audio clock drives transport.
      const fps = this.settings.fps;
      const frame = Math.floor(t * fps + 1e-9);
      if (frame !== lastFrame || fps !== lastFps) {
        lastFrame = frame;
        lastFps = fps;
        this.draw(frame / fps);
      }
      // the rest of the page only needs ~30 updates a second; the preview itself draws every frame
      const now = performance.now();
      if (now - this.lastUi > 33) {
        this.lastUi = now;
        this.onTime(t);
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause() {
    this.playToken++;
    this.starting = false;
    if (!this.playing) return this.time;
    this.time = Math.max(0, Math.min(this.length, this.currentTime()));
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.stopAudio();
    for (const el of this.videos.values()) el.pause();
    this.draw(this.time);
    return this.time;
  }

  private stopAudio() {
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        /* already stopped */
      }
      s.disconnect();
    }
    this.sources = [];
    for (const g of this.gains.values()) g.disconnect();
    this.gains.clear();
    this.mappedThrough.clear();
    this.audioKey = '';
  }

  private restartAudio() {
    this.stopAudio();
    const ctx = this.ctx;
    if (!ctx) return;
    const t = this.currentTime();
    if (this.shuttleRate !== 1) {
      this.startT = t;
      this.startCtx = ctx.currentTime;
      this.startPerf = performance.now();
      this.audioKey = this.scheduleKey(this.audible);
      return; // fast/backward shuttle monitors picture without sound
    }
    // Prepare bounded pitch-preserved preview buffers before starting the new clock.
    const sounds = this.audible.flatMap((c) => {
      if (clipEnd(c) <= t || usesMappedAudio(c) || isFrozen(c)) return [];
      const source = mediaStore.get(c.mediaId)?.audio;
      if (!source) return [];
      const rate = clipSpeed(c);
      // Far-future clips use normal rate scheduling rather than delaying play for a stretch.
      const stretched = c.start < t + 2 ? pitchPreservedPreviewBuffer(source, c.in, c.out, rate, ctx) : null;
      return [{ c, buffer: stretched ?? source, rate: stretched ? 1 : rate, stretched: !!stretched }];
    });
    const now = ctx.currentTime;
    // keep the clock in step with the new schedule
    this.startT = t;
    this.startCtx = now;
    this.startPerf = performance.now();
    this.audioKey = this.scheduleKey(this.audible);
    for (const { c, buffer, rate, stretched } of sounds) {
      const end = clipEnd(c);
      const from = Math.max(t, c.start);
      const offset = stretched ? from - c.start : clipSourceTime(c, from);
      if (offset >= buffer.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;
      const gain = ctx.createGain();
      gain.gain.value = dbToGain(c.volumeDb);
      src.connect(gain).connect(ctx.destination);
      src.start(now + (from - t), offset, Math.min(buffer.duration - offset, (end - from) * rate));
      this.sources.push(src);
      this.gains.set(c.id, gain);
    }
    this.pumpMappedAudio(t);
  }

  /** Schedule bounded two-second windows of reversed/ramped audio using the shared map. */
  private pumpMappedAudio(t: number) {
    const ctx = this.ctx;
    if (!ctx || this.shuttleRate !== 1) return;
    for (const c of this.audible) {
      if (!usesMappedAudio(c) || isFrozen(c) || clipEnd(c) <= t || c.start > t + 2) continue;
      const source = mediaStore.get(c.mediaId)?.audio;
      if (!source) continue;
      const from = Math.max(t, c.start, this.mappedThrough.get(c.id) ?? 0);
      if (from > t + 0.7 || from >= clipEnd(c) - 1e-6) continue;
      const to = Math.min(clipEnd(c), from + 2);
      const buffer = mappedAudioBuffer(ctx, source, c, from, to);
      const node = ctx.createBufferSource();
      node.buffer = buffer;
      let gain = this.gains.get(c.id);
      if (!gain) {
        gain = ctx.createGain();
        gain.gain.value = dbToGain(c.volumeDb);
        gain.connect(ctx.destination);
        this.gains.set(c.id, gain);
      }
      node.connect(gain);
      const at = this.startCtx + (from - this.startT);
      const delay = Math.max(0, ctx.currentTime - at);
      if (delay < buffer.duration) {
        node.start(Math.max(ctx.currentTime, at), delay);
        this.sources.push(node);
        node.onended = () => {
          node.disconnect();
          this.sources = this.sources.filter((item) => item !== node);
        };
      } else node.disconnect();
      this.mappedThrough.set(c.id, to);
    }
  }

  private videoFor(c: Clip): HTMLVideoElement | null {
    const rt = mediaStore.get(c.mediaId);
    if (!rt) return null;
    let el = this.videos.get(c.id);
    if (!el) {
      el = document.createElement('video');
      el.muted = true;
      el.preservesPitch = true;
      el.playsInline = true;
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      el.dataset.src = rt.url;
      el.dataset.media = c.mediaId;
      el.src = rt.url;
      el.addEventListener('seeking', () => {
        const info = this.seekInfo.get(el!) ?? { at: 0, latency: 0.15, started: 0 };
        info.started = performance.now();
        this.seekInfo.set(el!, info);
      });
      el.addEventListener('seeked', () => {
        const info = this.seekInfo.get(el!);
        if (info && info.started) info.latency = Math.min(2, info.latency * 0.5 + ((performance.now() - info.started) / 1000) * 0.5);
        if (!this.playing) this.draw(this.time);
      });
      el.addEventListener('error', () => {
        // the browser can't play this file: decode it with WebCodecs instead
        const mid = el!.dataset.media!;
        if (!this.decoded.has(mid)) this.useDecoder(mid);
      });
      el.addEventListener('loadeddata', () => {
        if (!this.playing) this.draw(this.time);
      });
      this.videos.set(c.id, el);
    }
    return el;
  }

  private release(id: string) {
    const el = this.videos.get(id);
    if (!el) return;
    el.pause();
    el.removeAttribute('src');
    el.load();
    this.videos.delete(id);
  }

  /** Draws the frame at t using the shared bottom-to-top track order. */
  draw(t: number) {
    const { g, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    const vclips = this.visuals.filter((c) => !c.text && !c.still);
    const visible = clipsAt(this.visuals, t);
    const active = visible.filter((c) => !c.text && !c.still);
    const activeIds = new Set(active.map((c) => c.id));
    // get the next clips ready so cuts don't flash black; free elements far from the playhead
    const soon = new Set<string>();
    for (const c of vclips) {
      if (activeIds.has(c.id)) continue;
      if (c.start > t && c.start - t < 1.5) {
        soon.add(c.id);
        const el = this.videoFor(c);
        const at = this.origin(c) + clipFrameTime(c, c.start);
        if (el && !el.seeking && Math.abs(el.currentTime - at) > 0.05) el.currentTime = at;
      }
    }
    for (const [id, el] of this.videos) {
      if (activeIds.has(id) || soon.has(id)) continue;
      if (!el.paused) el.pause();
      const c = vclips.find((x) => x.id === id);
      if (!c || t < c.start - 10 || t > clipEnd(c) + 10 || this.videos.size > 12) this.release(id);
    }
    const layers = active.map((c) => {
      const dec = this.decoded.get(c.mediaId);
      if (dec) {
        dec.request(this.origin(c) + clipFrameTime(c, t), this.playing && this.shuttleRate > 0 && !isReversed(c) && !isFrozen(c));
        return { c, dec, el: null };
      }
      return { c, dec: null, el: this.videoFor(c) };
    });
    for (const { c, el } of layers) if (el) this.sync(c, el, t);
    // keep the last picture until every visible clip has a frame (while playing and while scrubbing),
    // instead of flashing black during a seek; 'seeked' / 'loadeddata' draw again
    if (layers.some(({ el }) => el && (el.readyState < 2 || (!this.playing && el.seeking)) && !el.error)) {
      // safety net in case no 'seeked' / 'loadeddata' event comes
      if (!this.playing && !this.retry) {
        this.retry = window.setTimeout(() => {
          this.retry = 0;
          if (!this.playing) this.draw(this.time);
        }, 120);
      }
      return;
    }
    g.fillStyle = this.settings.background;
    g.fillRect(0, 0, W, H);
    const byId = new Map(layers.map((layer) => [layer.c.id, layer] as const));
    for (const c of visible) {
      if (c.still) {
        const image = mediaStore.get(c.mediaId)?.image;
        if (image) drawClip(g, image, image.width, image.height, W, H, c.tf);
        continue;
      }
      if (!c.text) {
        const layer = byId.get(c.id);
        if (layer?.dec?.frame) {
          const frame = layer.dec.frame.canvas;
          drawClip(g, frame as CanvasImageSource, frame.width, frame.height, W, H, c.tf);
        } else if (layer?.el && layer.el.readyState >= 2) {
          drawClip(g, layer.el, layer.el.videoWidth, layer.el.videoHeight, W, H, c.tf);
        }
        continue;
      }
      const st = textOf(c.text);
      if (!fontReady(st)) {
        const key = `${st.font}|${st.bold}|${st.italic}|${st.content}`;
        if (!this.fontWait.has(key)) {
          this.fontWait.add(key);
          loadFont(st).then(() => {
            if (!this.playing) this.draw(this.time);
          });
        }
      }
      drawText(g, st, t - c.start, clipEnd(c) - c.start, W, H);
    }
  }

  private useDecoder(mediaId: string) {
    const rt = mediaStore.get(mediaId);
    if (!rt) return;
    this.decoded.set(mediaId, null);
    const dec = new DecodedSource(rt.file, () => {
      if (!this.playing) this.draw(this.time);
    });
    dec.ready.then((ok) => {
      if (!ok) {
        dec.dispose();
        return;
      }
      this.decoded.set(mediaId, dec);
      for (const [id, el] of this.videos) if (el.dataset.media === mediaId) this.release(id);
      if (!this.playing) this.draw(this.time);
    });
  }

  private origin(c: Clip) {
    return this.media.get(c.mediaId)?.origin ?? 0;
  }

  private sync(c: Clip, el: HTMLVideoElement, t: number) {
    {
      const target = this.origin(c) + clipFrameTime(c, t);
      const signedRate = clipRateAt(c, t) * this.shuttleRate * (isReversed(c) ? -1 : 1);
      const rate = Math.min(16, Math.max(0.0625, signedRate));
      if (this.playing && signedRate > 0 && !isFrozen(c)) {
        const info = this.seekInfo.get(el) ?? { at: 0, latency: 0.15, started: 0 };
        this.seekInfo.set(el, info);
        const now = performance.now();
        const seekAhead = () => Math.min(this.origin(c) + c.out - 0.001, target + info.latency * rate);
        const rateChanged = !el.dataset.rate || Math.abs(Number(el.dataset.rate) - rate) > 0.1;
        el.dataset.rate = String(rate);
        if (el.paused || rateChanged) {
          if (Math.abs(el.currentTime - target) > 0.05 && !el.seeking) {
            el.currentTime = Math.max(target, seekAhead());
            info.at = now;
          }
          el.play().catch(() => {});
          el.playbackRate = rate;
        } else if (!el.seeking) {
          // Small differences are smoothed by playing a little faster or slower. Only a big one
          // jumps, and then ahead by the time a jump takes, so slow-to-seek footage catches up
          // instead of jumping again and again.
          const drift = target - el.currentTime;
          if (Math.abs(drift) > 1 && now - info.at > 1500) {
            el.currentTime = Math.max(target, seekAhead());
            info.at = now;
            el.playbackRate = rate;
          } else if (Math.abs(drift) > 0.04) {
            el.playbackRate = Math.min(16, rate * Math.max(0.75, Math.min(1.5, 1 + drift / rate)));
          } else {
            el.playbackRate = rate;
          }
        }
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - target) > 0.005 && !el.seeking) el.currentTime = target;
      }
    }
  }

  destroy() {
    this.pause();
    for (const d of this.decoded.values()) d?.dispose();
    this.decoded.clear();
    for (const el of this.videos.values()) {
      el.removeAttribute('src');
      el.load();
    }
    this.videos.clear();
    this.ctx?.close();
  }
}
