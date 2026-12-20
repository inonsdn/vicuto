import type { Clip } from '../types';
import { clipPieces, interpolatePiece, type TransitionWindow } from '../lib/transitions';
import { dbToGain } from '../lib/time';

/** Schedule exactly the same source-time mapping and fade ramps for preview and MP4. */
export function scheduleClipAudio(ctx: BaseAudioContext, c: Clip, buf: AudioBuffer,
  windows: readonly TransitionWindow[], from: number, to: number, when: number, mediaDuration = buf.duration) {
  const scheduled: { src: AudioBufferSourceNode; gain: GainNode }[] = [];
  for (const p of clipPieces(c, windows, mediaDuration)) {
    const s = Math.max(from,p.start), e = Math.min(to,p.end);
    if (e <= s) continue;
    const sourceStart = Math.max(0,c.in + interpolatePiece(p,s,p.virtualStart,p.virtualEnd)-c.start);
    const sourceEnd = Math.min(buf.duration,c.in + interpolatePiece(p,e,p.virtualStart,p.virtualEnd)-c.start);
    const rate = (p.virtualEnd-p.virtualStart)/(p.end-p.start);
    if (sourceStart >= sourceEnd || !Number.isFinite(rate) || rate <= 0) continue;
    const at = when+s-from;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const volume = dbToGain(c.volumeDb);
    gain.gain.setValueAtTime(volume*interpolatePiece(p,s,p.gainStart,p.gainEnd),at);
    gain.gain.linearRampToValueAtTime(volume*interpolatePiece(p,e,p.gainStart,p.gainEnd),at+e-s);
    src.connect(gain).connect(ctx.destination);
    src.start(at,sourceStart,sourceEnd-sourceStart);
    scheduled.push({src,gain});
  }
  return scheduled;
}
