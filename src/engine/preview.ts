import type { Clip, MediaItem, ProjectSettings, Track, Transition } from '../types';
import { audibleClips, clipEnd, clipSourceTime, clipSpeed, visualClips } from '../lib/timeline';
import { mediaStore } from '../lib/mediaStore';
import { pitchPreservedPreviewBuffer } from '../lib/speedAudio';
import { activeAt, clipExtent, transitionRate, transitionWindows, virtualTime, type TransitionWindow } from '../lib/transitions';
import { scheduleClipAudio } from './transitionAudio';
import { TransitionPainter } from './transitionPaint';
import { DecodedSource } from './decodedSource';
import { drawClip } from './compose';
import { settingsOf } from '../lib/projectSettings';
import { drawText, fontReady, loadFont } from './text';
import { transformAt, textAt } from '../lib/keyframes';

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
  /** WebCodecs decoders for files the <video> player can't play, by clip id. */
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
  private gains: GainNode[] = [];
  private windows: TransitionWindow[] = [];
  private painter = new TransitionPainter();
  private audioKey = '';
  private playing = false;
  private starting = false;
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

  /** What the audio schedule depends on. */
  private scheduleKey(clips: Clip[]) {
    return JSON.stringify(this.windows.map(w => w.transition)) + clips
      .map((c) => `${c.id}:${c.mediaId}:${c.start}:${c.in}:${c.out}:${clipSpeed(c)}:${c.muted}:${c.volumeDb}:${JSON.stringify([c.fadeIn,c.fadeOut,c.volumeKeys])}:${mediaStore.get(c.mediaId)?.audio ? 1 : 0}`)
      .join('|');
  }

  setData(clips: Clip[], media: MediaItem[], length: number, tracks: Track[], settings?: ProjectSettings, transitions?: Transition[]) {
    this.settings = settingsOf(settings);
    this.visuals = visualClips(clips, tracks);
    this.audible = audibleClips(clips, tracks);
    this.media = new Map(media.map((m) => [m.id, m]));
    this.length = length;
    this.windows = transitionWindows(clips, transitions);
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
    for (const [id, dec] of this.decoded) {
      if (!ids.has(id)) { dec?.dispose(); this.decoded.delete(id); }
    }
    if (this.playing) {
      if (this.scheduleKey(this.audible) !== this.audioKey) this.restartAudio();
    } else this.draw(this.time);
  }

  get isPlaying() {
    return this.playing;
  }

  get isStarting() {
    return this.starting;
  }

  currentTime() {
    if (!this.playing) return this.time;
    if (this.ctx && this.ctx.state === 'running') return this.startT + (this.ctx.currentTime - this.startCtx);
    return this.startT + (performance.now() - this.startPerf) / 1000;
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

  async play(from: number) {
    if (this.playing || this.starting) return;
    if (from >= this.length - 0.05) from = 0;
    this.starting = true;
    this.ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch {
        /* falls back to performance clock */
      }
    }
    if (!this.starting) return; // paused while starting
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
      if (t >= this.length) {
        t = this.length;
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
    this.starting = false;
    if (!this.playing) return this.time;
    this.time = this.currentTime();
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
    for (const g of this.gains) g.disconnect();
    this.gains = [];
    this.audioKey = '';
  }

  private restartAudio() {
    this.stopAudio();
    const ctx = this.ctx;
    if (!ctx) return;
    const t = this.currentTime();
    // Prepare bounded pitch-preserved preview buffers before starting the new clock.
    const sounds = this.audible.flatMap((c) => {
      if (clipExtent(c,this.windows)[1] <= t) return [];
      const source = mediaStore.get(c.mediaId)?.audio;
      if (!source) return [];
      const rate = clipSpeed(c);
      // Far-future clips use normal rate scheduling rather than delaying play for a stretch.
      const hasTransition = this.windows.some(w => w.left.id===c.id || w.right.id===c.id);
      const stretched = !hasTransition && c.start < t + 2 ? pitchPreservedPreviewBuffer(source, c.in, c.out, rate, ctx) : null;
      return [{ c, buffer: stretched ?? source, stretched: !!stretched }];
    });
    const now = ctx.currentTime;
    // keep the clock in step with the new schedule
    this.startT = t;
    this.startCtx = now;
    this.startPerf = performance.now();
    this.audioKey = this.scheduleKey(this.audible);
    for (const {c,buffer,stretched} of sounds) {
      for (const {src,gain} of scheduleClipAudio(ctx,c,buffer,this.windows,t,this.length,now,this.media.get(c.mediaId)?.duration,stretched)) {
        this.sources.push(src);
        this.gains.push(gain);
      }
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
        // Separate decoders per clip, since transitions may use two times from one file.
        if (!this.decoded.has(c.id)) this.useDecoder(c);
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
    const vclips = this.visuals.filter(c => !c.text && !c.still);
    const visible = this.visuals.filter(c => activeAt(c,this.windows,t));
    const active = visible.filter(c => !c.text && !c.still);
    const activeIds = new Set(active.map((c) => c.id));
    // get the next clips ready so cuts don't flash black; free elements far from the playhead
    const soon = new Set<string>();
    for (const c of vclips) {
      if (activeIds.has(c.id)) continue;
      const [start] = clipExtent(c,this.windows);
      if (start > t && start - t < 1.5) {
        soon.add(c.id);
        const el = this.videoFor(c);
        const at = this.sourceTime(c,start);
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
      const dec = this.decoded.get(c.id);
      if (dec) {
        dec.request(this.sourceTime(c,t), this.playing);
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
    this.painter.paint(g,W,H,this.visuals,this.windows,t,(g,c) => {
      if (c.still) {
        const image = mediaStore.get(c.mediaId)?.image;
        if (image) drawClip(g,image,image.width,image.height,W,H,transformAt(c,this.virtual(c,t)));
        return;
      }
      if (!c.text) {
        const layer = byId.get(c.id);
        if (layer?.dec?.frame) {
          const frame = layer.dec.frame.canvas;
          drawClip(g, frame as CanvasImageSource, frame.width, frame.height, W, H, transformAt(c, this.virtual(c,t)));
        } else if (layer?.el && layer.el.readyState >= 2) {
          drawClip(g, layer.el, layer.el.videoWidth, layer.el.videoHeight, W, H, transformAt(c, this.virtual(c,t)));
        }
        return;
      }
      const st = textAt(c, this.virtual(c,t));
      if (!fontReady(st)) {
        const key = `${st.font}|${st.bold}|${st.italic}|${st.content}`;
        if (!this.fontWait.has(key)) {
          this.fontWait.add(key);
          loadFont(st).then(() => {
            if (!this.playing) this.draw(this.time);
          });
        }
      }
      drawText(g, st, this.virtual(c,t)-c.start, clipEnd(c)-c.start, W,H);
    });
  }

  private useDecoder(c: Clip) {
    const rt = mediaStore.get(c.mediaId);
    if (!rt) return;
    this.decoded.set(c.id, null);
    const dec = new DecodedSource(rt.file, () => {
      if (!this.playing) this.draw(this.time);
    });
    dec.ready.then((ok) => {
      if (!ok) {
        dec.dispose();
        return;
      }
      if (!this.decoded.has(c.id)) { dec.dispose(); return; }
      this.decoded.set(c.id, dec);
      this.release(c.id);
      if (!this.playing) this.draw(this.time);
    });
  }

  private origin(c: Clip) {
    return this.media.get(c.mediaId)?.origin ?? 0;
  }

  private virtual(c: Clip, t: number) {
    return virtualTime(c,this.windows,t,this.media.get(c.mediaId)?.duration);
  }

  private sourceTime(c: Clip, t: number) {
    const m = this.media.get(c.mediaId);
    return this.origin(c) + Math.max(0,Math.min((m?.duration ?? c.out)-0.001,clipSourceTime(c,this.virtual(c,t))));
  }

  private sync(c: Clip, el: HTMLVideoElement, t: number) {
    {
      const target = this.sourceTime(c,t);
      const rate = clipSpeed(c)*transitionRate(c,this.windows,t,this.media.get(c.mediaId)?.duration);
      const ahead = (latency: number) => this.sourceTime(c,t+latency);
      if (this.playing) {
        const info = this.seekInfo.get(el) ?? { at: 0, latency: 0.15, started: 0 };
        this.seekInfo.set(el, info);
        const now = performance.now();
        const rateChanged = el.dataset.rate !== String(rate);
        el.dataset.rate = String(rate);
        if (el.paused || rateChanged) {
          if (Math.abs(el.currentTime - target) > 0.05 && !el.seeking) {
            el.currentTime = ahead(info.latency);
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
            el.currentTime = ahead(info.latency);
            info.at = now;
            el.playbackRate = rate;
          } else if (Math.abs(drift) > 0.04) {
            el.playbackRate = Math.max(rate * 0.75, Math.min(rate * 1.5, rate + drift));
          } else {
            el.playbackRate = rate;
          }
        }
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - target) > 0.01 && !el.seeking) el.currentTime = target;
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
