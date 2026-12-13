import type { Clip, MediaItem } from '../types';
import { clipEnd, clipsAt } from '../lib/timeline';
import { mediaStore } from '../lib/mediaStore';
import { dbToGain } from '../lib/time';

export function drawContain(g: CanvasRenderingContext2D, src: CanvasImageSource, sw: number, sh: number, W: number, H: number) {
  if (!sw || !sh) return;
  const s = Math.min(W / sw, H / sh);
  const w = sw * s;
  const h = sh * s;
  g.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
}

/**
 * Plays the timeline in the preview canvas. Video comes from muted <video>
 * elements (one per clip), sound from decoded AudioBuffers through Web Audio,
 * which is also the clock while playing.
 */
export class PreviewEngine {
  private g: CanvasRenderingContext2D;
  private videos = new Map<string, HTMLVideoElement>();
  private clips: Clip[] = [];
  private media = new Map<string, MediaItem>();
  private ctx: AudioContext | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private gains = new Map<string, GainNode>();
  private audioKey = '';
  private playing = false;
  private starting = false;
  private startT = 0;
  private startCtx = 0;
  private startPerf = 0;
  private raf = 0;
  private time = 0;
  private length = 10;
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
      .map((c) => `${c.id}:${c.mediaId}:${c.start}:${c.in}:${c.out}:${c.muted}:${mediaStore.get(c.mediaId)?.audio ? 1 : 0}`)
      .join('|');
  }

  setData(clips: Clip[], media: MediaItem[], length: number) {
    this.clips = clips;
    this.media = new Map(media.map((m) => [m.id, m]));
    this.length = length;
    const ids = new Set(clips.map((c) => c.id));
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
      if (this.scheduleKey(clips) !== this.audioKey) this.restartAudio();
      else for (const c of clips) this.gains.get(c.id)?.gain.setTargetAtTime(dbToGain(c.volumeDb), this.ctx!.currentTime, 0.02);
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
      this.draw(t);
      this.onTime(t);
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
    for (const g of this.gains.values()) g.disconnect();
    this.gains.clear();
    this.audioKey = '';
  }

  private restartAudio() {
    this.stopAudio();
    const ctx = this.ctx;
    if (!ctx) return;
    const t = this.currentTime();
    const now = ctx.currentTime;
    // keep the clock in step with the new schedule
    this.startT = t;
    this.startCtx = now;
    this.startPerf = performance.now();
    this.audioKey = this.scheduleKey(this.clips);
    for (const c of this.clips) {
      if (c.muted) continue;
      const end = clipEnd(c);
      if (end <= t) continue;
      const m = this.media.get(c.mediaId);
      const buf = m && mediaStore.get(m.id)?.audio;
      if (!buf) continue;
      const from = Math.max(t, c.start);
      const offset = c.in + (from - c.start);
      if (offset >= buf.duration) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const gain = ctx.createGain();
      gain.gain.value = dbToGain(c.volumeDb);
      src.connect(gain).connect(ctx.destination);
      src.start(now + (from - t), offset, end - from);
      this.sources.push(src);
      this.gains.set(c.id, gain);
    }
  }

  private videoFor(c: Clip): HTMLVideoElement | null {
    const rt = mediaStore.get(c.mediaId);
    if (!rt) return null;
    let el = this.videos.get(c.id);
    if (!el) {
      el = document.createElement('video');
      el.muted = true;
      el.playsInline = true;
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      el.dataset.src = rt.url;
      el.src = rt.url;
      el.addEventListener('seeked', () => {
        if (!this.playing) this.draw(this.time);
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

  /** Draws the frame at t (Video 1 first, Video 2 on top). */
  draw(t: number) {
    const { g, canvas } = this;
    const W = canvas.width;
    const H = canvas.height;
    const vclips = this.clips.filter((c) => c.track[0] === 'V');
    const active = clipsAt(vclips, t);
    active.sort((a, b) => (a.track === 'V1' ? -1 : 1) - (b.track === 'V1' ? -1 : 1));
    const activeIds = new Set(active.map((c) => c.id));
    // get the next clips ready so cuts don't flash black; free elements far from the playhead
    const soon = new Set<string>();
    for (const c of vclips) {
      if (activeIds.has(c.id)) continue;
      if (c.start > t && c.start - t < 1.5) {
        soon.add(c.id);
        const el = this.videoFor(c);
        const at = this.origin(c) + c.in;
        if (el && !el.seeking && Math.abs(el.currentTime - at) > 0.05) el.currentTime = at;
      }
    }
    for (const [id, el] of this.videos) {
      if (activeIds.has(id) || soon.has(id)) continue;
      if (!el.paused) el.pause();
      const c = vclips.find((x) => x.id === id);
      if (!c || t < c.start - 10 || t > clipEnd(c) + 10 || this.videos.size > 12) this.release(id);
    }
    const els = active.map((c) => [c, this.videoFor(c)] as const);
    // while playing, keep the last picture until every visible clip has a frame
    if (this.playing && els.some(([, el]) => el && el.readyState < 2 && !el.error)) {
      for (const [c, el] of els) if (el) this.sync(c, el, t);
      return;
    }
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    for (const [c, el] of els) {
      if (!el) continue;
      this.sync(c, el, t);
      if (el.readyState >= 2) drawContain(g, el, el.videoWidth, el.videoHeight, W, H);
    }
  }

  private origin(c: Clip) {
    return this.media.get(c.mediaId)?.origin ?? 0;
  }

  private sync(c: Clip, el: HTMLVideoElement, t: number) {
    {
      const target = this.origin(c) + c.in + (t - c.start);
      if (this.playing) {
        if (el.paused) {
          if (Math.abs(el.currentTime - target) > 0.05) el.currentTime = target;
          el.play().catch(() => {});
        } else if (Math.abs(el.currentTime - target) > 0.3) {
          el.currentTime = target;
        }
      } else {
        if (!el.paused) el.pause();
        if (Math.abs(el.currentTime - target) > 0.01 && !el.seeking) el.currentTime = target;
      }
    }
  }

  destroy() {
    this.pause();
    for (const el of this.videos.values()) {
      el.removeAttribute('src');
      el.load();
    }
    this.videos.clear();
    this.ctx?.close();
  }
}
