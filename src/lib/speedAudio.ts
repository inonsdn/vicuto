/** Small, bounded WSOLA-style overlap-and-add stretch for the live preview.
 * It preserves the local waveform period rather than shifting the pitch by a resampling rate.
 * Very short clips and large buffers deliberately fall back to Web Audio resampling.
 * The export uses direct resampling to stay streamable and frame-accurate.
 */
export function stretchPreviewChannels(
  channels: readonly Float32Array[], sampleRate: number, from: number, to: number, rate: number,
): Float32Array[] | null {
  if (!channels.length || !Number.isFinite(sampleRate) || sampleRate <= 0 || !Number.isFinite(rate) || rate <= 0 || rate === 1) return null;
  const start = Math.max(0, Math.round(from * sampleRate));
  const end = Math.min(...channels.map((c) => c.length), Math.round(to * sampleRate));
  const frames = Math.round((end - start) / rate);
  const window = Math.max(16, Math.round(sampleRate * 0.03));
  const hop = Math.floor(window / 2);
  const overlap = window - hop;
  // Do not block the UI with an unbounded synchronous stretch or double long-source memory.
  if (end - start < window || frames < window || frames > sampleRate * 24 || frames * channels.length * 4 > 24 * 1024 * 1024) return null;
  const out = channels.map((channel) => {
    const result = new Float32Array(frames);
    result.set(channel.subarray(start, start + window));
    return result;
  });
  const ref = channels[0];
  const radius = Math.max(1, Math.round(sampleRate * 0.008));
  const stride = Math.max(1, Math.round(sampleRate / 6000));
  for (let pos = hop; pos < frames; pos += hop) {
    const count = Math.min(window, frames - pos);
    const shared = Math.min(overlap, count);
    const expected = Math.min(end - count, Math.max(start, start + Math.round(pos * rate)));
    const lo = Math.max(start, expected - radius);
    const hi = Math.min(end - count, expected + radius);
    let chosen = expected;
    let best = -Infinity;
    // Compare the existing output overlap to candidate source windows. Use normalized correlation
    // to avoid preferring a louder transient over the correct waveform phase.
    const score = (candidate: number) => {
      let dot = 0, a = 0, b = 0;
      for (let i = 0; i < shared; i += stride) {
        const x = out[0][pos + i], y = ref[candidate + i];
        dot += x * y;
        a += x * x;
        b += y * y;
      }
      return dot / Math.sqrt(Math.max(1e-20, a * b)) - 0.0001 * Math.abs(candidate - expected) / radius;
    };
    best = score(expected);
    for (let candidate = lo; candidate <= hi; candidate += stride) {
      const v = score(candidate);
      if (v > best) { best = v; chosen = candidate; }
    }
    // Refine around the best coarse candidate to avoid quantizing the pitch phase.
    const coarse = chosen;
    for (let candidate = Math.max(lo, coarse - stride + 1); candidate <= Math.min(hi, coarse + stride - 1); candidate++) {
      const v = score(candidate);
      if (v > best) { best = v; chosen = candidate; }
    }
    for (let ch = 0; ch < channels.length; ch++) {
      const target = out[ch], source = channels[ch];
      for (let i = 0; i < count; i++) {
        if (i < shared) {
          const mix = i / Math.max(1, shared - 1);
          target[pos + i] = target[pos + i] * (1 - mix) + source[chosen + i] * mix;
        } else target[pos + i] = source[chosen + i];
      }
    }
  }
  return out;
}

// At most two stretched renderings per decoded source, and release automatically with the source.
const cache = new WeakMap<AudioBuffer, Map<string, AudioBuffer | null>>();
export function pitchPreservedPreviewBuffer(
  buffer: AudioBuffer, from: number, to: number, rate: number, context: BaseAudioContext,
): AudioBuffer | null {
  if (rate === 1) return null;
  let entries = cache.get(buffer);
  if (!entries) { entries = new Map(); cache.set(buffer, entries); }
  const key = `${from}:${to}:${rate}`;
  if (entries.has(key)) return entries.get(key)!;
  let result: AudioBuffer | null = null;
  try {
    const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
    const data = stretchPreviewChannels(channels, buffer.sampleRate, from, to, rate);
    if (data) {
      result = context.createBuffer(data.length, data[0].length, buffer.sampleRate);
      for (let i = 0; i < data.length; i++) result.getChannelData(i).set(data[i]);
    }
  } catch {
    // The browser may not have enough memory for a stretched copy. Playback-rate fallback is safe.
    result = null;
  }
  entries.set(key, result);
  if (entries.size > 2) entries.delete(entries.keys().next().value!);
  return result;
}
