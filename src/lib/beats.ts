import type { Clip, Doc, TimelineMarker } from '../types';
import { uid } from './timeline';

interface AudioSamples {
  sampleRate: number;
  length: number;
  numberOfChannels: number;
  getChannelData(channel: number): Float32Array;
}

/** Finds transient audio onsets, a useful starting point for beat-synchronised edits.
 * Threshold adapts to the selected material; minimum spacing avoids double-triggering.
 * Results are source-time seconds (not relative to the trimmed clip).
 */
export function detectBeats(audio: AudioSamples, from = 0, to = audio.length / audio.sampleRate, sensitivity = 0.5): number[] {
  const rate = audio.sampleRate;
  if (!Number.isFinite(rate) || rate <= 0 || audio.length <= 0 || audio.numberOfChannels <= 0) return [];
  const lo = Math.max(0, Math.round(from * rate));
  const hi = Math.min(audio.length, Math.round(to * rate));
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return [];
  const hop = Math.max(1, Math.round(rate * 0.01));
  const stride = Math.max(1, Math.floor(rate / 12000));
  const channels = Array.from({ length: audio.numberOfChannels }, (_, c) => audio.getChannelData(c));
  const count = Math.ceil((hi - lo) / hop);
  const energy = new Float32Array(count);
  const rms = (start: number, end: number) => {
    let sum = 0, n = 0;
    for (const ch of channels) {
      for (let i = Math.max(0, start); i < end; i += stride) { sum += ch[i] * ch[i]; n++; }
    }
    return n ? Math.sqrt(sum / n) : 0;
  };
  let max = 0;
  for (let i = 0; i < count; i++) {
    energy[i] = rms(lo + i * hop, Math.min(hi, lo + (i + 1) * hop));
    max = Math.max(max, energy[i]);
  }
  if (max < 0.0001) return [];
  const flux = new Float32Array(count);
  let previous = rms(Math.max(0, lo - hop), lo);
  for (let i = 0; i < count; i++) {
    const v = energy[i];
    flux[i] = Math.max(0, v - previous);
    previous = v;
  }
  const sens = Math.max(0, Math.min(1, Number.isFinite(sensitivity) ? sensitivity : 0.5));
  const window = Math.max(1, Math.round(rate / hop));
  const minGap = Math.ceil(0.18 * rate / hop);
  const beats: { frame: number; strength: number }[] = [];
  let average = 0;
  for (let i = 0; i < count; i++) {
    const threshold = Math.max(max * (0.032 - 0.024 * sens), average / Math.max(1, Math.min(i, window)) * (4.5 - 3 * sens));
    const v = flux[i];
    if (v > threshold && v >= (flux[i - 1] ?? 0) && v >= (flux[i + 1] ?? 0)) {
      const last = beats.at(-1);
      if (!last || i - last.frame >= minGap) beats.push({ frame: i, strength: v });
      else if (v > last.strength) beats[beats.length - 1] = { frame: i, strength: v };
    }
    average += v - (flux[i - window] ?? 0);
  }
  return beats.map(({ frame }) => (lo + frame * hop) / rate);
}

export function validMarkers(value: unknown): TimelineMarker[] {
  if (!Array.isArray(value)) return [];
  const ids = new Set<string>();
  const valid: TimelineMarker[] = [];
  for (const marker of value) {
    if (!marker || typeof marker.id !== 'string' || !marker.id || ids.has(marker.id) ||
      typeof marker.time !== 'number' || !Number.isFinite(marker.time) || marker.time < 0 ||
      typeof marker.name !== 'string' || typeof marker.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(marker.color)) continue;
    ids.add(marker.id);
    valid.push({ id: marker.id, time: marker.time, name: marker.name, color: marker.color });
  }
  return valid.sort((a, b) => a.time - b.time);
}

/** Creates markers at the clip's timeline times. Reanalysis and out-of-trim
 * source positions never add redundant markers.
 */
export function addBeatMarkers(doc: Doc, clip: Clip, sourceTimes: number[]): { doc: Doc; added: number } {
  const markers = validMarkers(doc.markers);
  let next = markers.reduce((n, m) => Math.max(n, Number(/^Beat (\d+)$/.exec(m.name)?.[1] ?? 0)), 0) + 1;
  let added = 0;
  // Constant-rate clips store original source in/out; convert source beats to timeline time.
  const rate = (clip as Clip & { speed?: number }).speed ?? 1;
  const playbackRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  for (const source of [...sourceTimes].sort((a, b) => a - b)) {
    if (!Number.isFinite(source) || source < clip.in || source >= clip.out) continue;
    const time = Math.round((clip.start + (source - clip.in) / playbackRate) * 1000) / 1000;
    if (markers.some((m) => Math.abs(m.time - time) < 0.025)) continue;
    markers.push({ id: uid('beat'), time, name: `Beat ${next++}`, color: '#E7B75A' });
    added++;
  }
  if (!added) return { doc, added };
  return { doc: { ...doc, markers: markers.sort((a, b) => a.time - b.time) }, added };
}
