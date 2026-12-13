import { ALL_FORMATS, AudioBufferSink, BlobSource, Input } from 'mediabunny';
import { PEAKS_PER_SEC } from './mediaStore';
import { encodeWav } from './wav';

export const WAV_RATE = 44100;

/** Decodes the sound of an audio or video file. Returns null when it has no sound. */
export async function decodeAudio(blob: Blob, preferContainer: boolean): Promise<AudioBuffer | null> {
  const viaContext = async () => {
    const ctx = new OfflineAudioContext(2, 1, 48000);
    return await ctx.decodeAudioData(await blob.arrayBuffer());
  };
  const viaContainer = async () => {
    const input = new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });
    try {
      const track = await input.getPrimaryAudioTrack();
      if (!track) return null;
      if (!(await track.canDecode())) throw new Error('Cannot decode this audio codec');
      const sink = new AudioBufferSink(track);
      const parts: { buffer: AudioBuffer; timestamp: number }[] = [];
      for await (const w of sink.buffers()) parts.push({ buffer: w.buffer, timestamp: w.timestamp });
      if (!parts.length) return null;
      const rate = parts[0].buffer.sampleRate;
      const chs = Math.min(2, Math.max(...parts.map((p) => p.buffer.numberOfChannels)));
      const t0 = Math.max(0, await input.getFirstTimestamp());
      const last = parts[parts.length - 1];
      const frames = Math.ceil((last.timestamp - t0) * rate) + last.buffer.length;
      const out = new AudioBuffer({ length: Math.max(1, frames), numberOfChannels: chs, sampleRate: rate });
      for (const p of parts) {
        const off = Math.max(0, Math.round((p.timestamp - t0) * rate));
        for (let c = 0; c < chs; c++) {
          const src = p.buffer.getChannelData(Math.min(c, p.buffer.numberOfChannels - 1));
          const n = Math.min(src.length, out.length - off);
          if (n > 0) out.copyToChannel(src.subarray(0, n), c, off);
        }
      }
      return out;
    } finally {
      input.dispose();
    }
  };
  if (preferContainer) {
    try {
      return await viaContainer();
    } catch {
      return await viaContext();
    }
  }
  try {
    return await viaContext();
  } catch (e) {
    try {
      return await viaContainer();
    } catch {
      throw e;
    }
  }
}

export function computePeaks(buf: AudioBuffer): Float32Array {
  const step = Math.max(1, Math.floor(buf.sampleRate / PEAKS_PER_SEC));
  const n = Math.ceil(buf.length / step);
  const peaks = new Float32Array(n);
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) {
      let m = peaks[i];
      const end = Math.min(d.length, (i + 1) * step);
      for (let j = i * step; j < end; j++) {
        const v = d[j] < 0 ? -d[j] : d[j];
        if (v > m) m = v;
      }
      peaks[i] = m;
    }
  }
  return peaks;
}

/** Resamples to 44.1 kHz stereo and encodes a 16-bit WAV. */
export async function toWav(buf: AudioBuffer): Promise<Blob> {
  const frames = Math.max(1, Math.ceil(buf.duration * WAV_RATE));
  const ctx = new OfflineAudioContext(2, frames, WAV_RATE);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination); // mono is up-mixed to both channels
  src.start();
  const out = await ctx.startRendering();
  return new Blob([encodeWav([out.getChannelData(0), out.getChannelData(1)], WAV_RATE)], { type: 'audio/wav' });
}
