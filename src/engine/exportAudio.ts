import { ALL_FORMATS, AudioSample, AudioSampleSink, BlobSource, Input } from 'mediabunny';
import type { Clip, MediaItem } from '../types';
import { clipEnd } from '../lib/timeline';
import { dbToGain } from '../lib/time';

export const EXPORT_SAMPLE_RATE = 48000;
export const AUDIO_CHUNK = 2;
const SR = EXPORT_SAMPLE_RATE;

/** A bounded-size, timestamp-based stereo mixer. One sample packet is decoded at a time;
 * all source data and output buffers stay in the worker. */
export class ChunkAudioMixer {
  private readers = new Map<string, { input: Input; sink: AudioSampleSink | null }>();
  private files: Map<string, File>;
  private media: Map<string, MediaItem>;
  private signal: AbortSignal;
  constructor(files: Map<string, File>, media: Map<string, MediaItem>, signal: AbortSignal) {
    this.files = files;
    this.media = media;
    this.signal = signal;
  }
  private async sinkFor(id: string) {
    if (this.readers.has(id)) return this.readers.get(id)!.sink;
    const f = this.files.get(id);
    if (!f) throw new Error('A required audio file is missing.');
    const input = new Input({ source: new BlobSource(f), formats: ALL_FORMATS });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (track && !(await track.canDecode())) throw new Error('Cannot decode audio in ' + f.name);
      const sink = track ? new AudioSampleSink(track) : null;
      this.readers.set(id, { input, sink });
      return sink;
    } catch (e) { input.dispose(); throw e; }
  }
  async mix(clips: Clip[], from: number, to: number, timestamp: number): Promise<AudioSample> {
    const n = Math.max(1, Math.round((to - from) * SR));
    const mixed = new Float32Array(n * 2);
    for (const c of clips) {
      this.signal.throwIfAborted();
      const media = this.media.get(c.mediaId);
      if (!media?.hasAudio || c.muted) continue;
      const start = Math.max(from, c.start), end = Math.min(to, clipEnd(c));
      if (end <= start) continue;
      const sink = await this.sinkFor(c.mediaId);
      if (!sink) continue;
      const speed = (c as Clip & { speed?: number }).speed ?? 1;
      const sourceStart = (media.origin ?? 0) + c.in + (start - c.start) * speed;
      const sourceEnd = sourceStart + (end - start) * speed;
      const gain = dbToGain(c.volumeDb);
      // Include the packet containing the first source timestamp and then iterate the rest.
      let first = await sink.getSample(sourceStart);
      let iteratorStart = sourceStart;
      let lastTimestamp = -Infinity;
      const accumulate = (sample: AudioSample) => {
        const sf = sample.numberOfFrames;
        const sr = sample.sampleRate;
        const packetStart = sample.timestamp;
        const packetEnd = packetStart + sf / sr;
        const lo = Math.max(0, Math.ceil((Math.max(sourceStart, packetStart) - sourceStart) / speed * SR + (start - from) * SR - 1e-6));
        const hi = Math.min(n, Math.ceil((Math.min(sourceEnd, packetEnd) - sourceStart) / speed * SR + (start - from) * SR - 1e-6));
        if (hi <= lo) return;
        for (let channel = 0; channel < 2; channel++) {
          const plane = new Float32Array(sf);
          sample.copyTo(plane, { planeIndex: Math.min(channel, sample.numberOfChannels - 1), format: 'f32-planar' });
          for (let i = lo; i < hi; i++) {
            const at = (sourceStart + (from + i / SR - start) * speed - packetStart) * sr;
            const a = Math.max(0, Math.min(sf - 1, Math.floor(at)));
            const b = Math.min(sf - 1, a + 1);
            const frac = Math.max(0, Math.min(1, at - a));
            mixed[channel * n + i] += (plane[a] + (plane[b] - plane[a]) * frac) * gain;
          }
        }
      };
      if (first) {
        try { accumulate(first); lastTimestamp = first.timestamp; iteratorStart = Math.max(sourceStart, first.timestamp + 1e-7); }
        finally { first.close(); first = null; }
      }
      for await (const sample of sink.samples(iteratorStart, sourceEnd)) {
        try { this.signal.throwIfAborted(); if (sample.timestamp > lastTimestamp + 1e-8) { accumulate(sample); lastTimestamp = sample.timestamp; } }
        finally { sample.close(); }
      }
    }
    for (let i = 0; i < mixed.length; i++) mixed[i] = Math.max(-1, Math.min(1, mixed[i]));
    return new AudioSample({ data: mixed, format: 'f32-planar', numberOfChannels: 2, sampleRate: SR, timestamp });
  }
  close() {
    for (const r of this.readers.values()) r.input.dispose();
    this.readers.clear();
  }
}
