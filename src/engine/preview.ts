import type { Clip, MediaItem, Track } from '../types';
import { audibleClips, clipEnd, clipsAt, visualClips } from '../lib/timeline';
import { mediaStore } from '../lib/mediaStore';
import { dbToGain } from '../lib/time';
import { audioOf, hasDsp, meter, normalizationGain, voiceClips } from '../lib/mixer';
import { processedBuffer, scheduleDuck } from './audioProcessing';
import mixerWorklet from './mixerWorklet?worker&url';
import { hasAudioAutomation, scheduleClipGain } from '../lib/audioEnvelope';
import { DecodedSource } from './decodedSource';
import { drawClip } from './compose';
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
  private tracks: Track[] = [];
  private master: AnalyserNode | null = null;
  private meterSamples = new Float32Array(2048);
  private workletReady: Promise<boolean> | null = null;
  private canWorklet = false;
  private audioNodes: AudioNode[] = [];
  onMeter: (value: {peak:number;rms:number})=>void=()=>{};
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
    return JSON.stringify(this.tracks.map(t=>t.audio)) + clips
      .map((c) => `${c.id}:${c.mediaId}:${c.start}:${c.in}:${c.out}:${c.muted}:${c.normalizeDb}:${JSON.stringify([c.fadeIn, c.fadeOut, c.volumeKeys, hasAudioAutomation(c) ? c.volumeDb : null])}:${mediaStore.get(c.mediaId)?.audio ? 1 : 0}`)
      .join('|');
  }

  setData(clips: Clip[], media: MediaItem[], length: number, tracks: Track[]) {
    this.tracks=tracks;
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
      else for (const c of this.audible) if (!hasAudioAutomation(c)) this.gains.get(c.id)?.gain.setTargetAtTime(dbToGain(c.volumeDb), this.ctx!.currentTime, 0.02);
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
    if (!this.master) {
      this.master=this.ctx.createAnalyser();this.master.fftSize=2048;this.master.connect(this.ctx.destination);
    }
    if(this.ctx.audioWorklet){
      this.workletReady??=this.ctx.audioWorklet.addModule(mixerWorklet).then(()=>true).catch(()=>false);
      this.canWorklet=await this.workletReady;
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
      // the rest of the page only needs ~30 updates a second; the preview itself draws every frame
      const now = performance.now();
      if (now - this.lastUi > 33) {
        this.lastUi = now;
        this.onTime(t);
        this.master?.getFloatTimeDomainData(this.meterSamples);
        this.onMeter(meter(this.meterSamples));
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
    for (const g of this.gains.values()) g.disconnect();
    this.gains.clear();
    for(const node of this.audioNodes)node.disconnect();
    this.audioNodes=[];
    this.onMeter({peak:0,rms:0});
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
    this.audioKey = this.scheduleKey(this.audible);
    const voices=voiceClips(this.audible.filter(c=>this.media.get(c.mediaId)?.hasAudio),this.tracks);
    for (const c of this.audible) {
      const end = clipEnd(c);
      if (end <= t) continue;
      const m = this.media.get(c.mediaId);
      const buf = m && mediaStore.get(m.id)?.audio;
      if (!buf) continue;
      const from = Math.max(t, c.start);
      const offset = c.in + (from - c.start);
      if (offset >= buf.duration) continue;
      const src = ctx.createBufferSource();
      const a=audioOf(this.tracks.find(track=>track.id===c.track));
      const norm=normalizationGain(c);
      src.buffer = this.canWorklet ? buf : processedBuffer(ctx,buf,c,a);
      let input:AudioNode=src;
      if(this.canWorklet&&norm!==1){
        const normalizer=ctx.createGain();normalizer.gain.value=norm;input.connect(normalizer);input=normalizer;this.audioNodes.push(normalizer);
      }
      if(this.canWorklet&&hasDsp(a)){
        const node=new AudioWorkletNode(ctx,'cutline-mixer',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],processorOptions:{settings:a}});
        input.connect(node);input=node;this.audioNodes.push(node);
      }
      const gain = ctx.createGain();
      scheduleClipGain(gain.gain, c, from, end, now + (from - t));
      const duck=ctx.createGain();scheduleDuck(duck.gain,a,voices,from,end,now+(from-t));
      input.connect(gain).connect(duck).connect(this.master??ctx.destination);
      this.audioNodes.push(duck);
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
    const vclips = this.visuals.filter((c) => !c.text);
    const visible = clipsAt(this.visuals, t);
    const active = visible.filter((c) => !c.text);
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
    const layers = active.map((c) => {
      const dec = this.decoded.get(c.mediaId);
      if (dec) {
        dec.request(this.origin(c) + c.in + (t - c.start), this.playing);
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
    g.fillStyle = '#000';
    g.fillRect(0, 0, W, H);
    const byId = new Map(layers.map((layer) => [layer.c.id, layer] as const));
    for (const c of visible) {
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
      const target = this.origin(c) + c.in + (t - c.start);
      if (this.playing) {
        const info = this.seekInfo.get(el) ?? { at: 0, latency: 0.15, started: 0 };
        this.seekInfo.set(el, info);
        const now = performance.now();
        if (el.paused) {
          if (Math.abs(el.currentTime - target) > 0.05 && !el.seeking) {
            el.currentTime = target + info.latency;
            info.at = now;
          }
          el.play().catch(() => {});
          el.playbackRate = 1;
        } else if (!el.seeking) {
          // Small differences are smoothed by playing a little faster or slower. Only a big one
          // jumps, and then ahead by the time a jump takes, so slow-to-seek footage catches up
          // instead of jumping again and again.
          const drift = target - el.currentTime;
          if (Math.abs(drift) > 1 && now - info.at > 1500) {
            el.currentTime = target + info.latency;
            info.at = now;
            el.playbackRate = 1;
          } else if (Math.abs(drift) > 0.04) {
            el.playbackRate = Math.max(0.75, Math.min(1.5, 1 + drift));
          } else {
            el.playbackRate = 1;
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
