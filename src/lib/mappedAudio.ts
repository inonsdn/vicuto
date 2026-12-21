import type { Clip } from '../types';
import { clipSourceTime, hasRamp, isReversed } from './retiming';

export const usesMappedAudio = (c: Clip) => isReversed(c) || hasRamp(c);

/** Render a bounded timeline window using the shared source-time map. */
export function mapAudioChannels(channels: readonly Float32Array[], sampleRate: number, c: Clip, from: number, to: number): Float32Array[] {
  const frames = Math.max(1, Math.round((to - from) * sampleRate));
  const result = channels.map(() => new Float32Array(frames));
  const reverse = isReversed(c);
  for (let i = 0; i < frames; i++) {
    // Reverse starts at the last included sample, not the exclusive out point.
    const source = clipSourceTime(c, from + i / sampleRate) * sampleRate - (reverse ? 1 : 0);
    if (source < -1e-6) continue;
    const pos = Math.max(0, source), k = Math.floor(pos), frac = pos - k;
    for (let ch = 0; ch < channels.length; ch++) {
      const input = channels[ch];
      if (k >= input.length) continue;
      const a = input[k], b = input[Math.min(input.length - 1, k + 1)];
      result[ch][i] = a + (b - a) * frac;
    }
  }
  return result;
}

export function mappedAudioBuffer(ctx: BaseAudioContext, source: AudioBuffer, clip: Clip, from: number, to: number): AudioBuffer {
  const channels = Array.from({ length: source.numberOfChannels }, (_, i) => source.getChannelData(i));
  const mapped = mapAudioChannels(channels, source.sampleRate, clip, from, to);
  const result = ctx.createBuffer(mapped.length, mapped[0].length, source.sampleRate);
  for (let ch = 0; ch < mapped.length; ch++) result.getChannelData(ch).set(mapped[ch]);
  return result;
}
