import type { Clip } from '../types';
import { clipPieces, interpolatePiece, type TransitionWindow } from '../lib/transitions';
import { clipSourceTime, clipSpeed } from '../lib/timeline';
import { scheduleClipGain } from '../lib/audioEnvelope';

/** Schedule exactly the same source-time mapping and fade ramps for preview and MP4. */
export function scheduleClipAudio(ctx: BaseAudioContext, c: Clip, buf: AudioBuffer,
  windows: readonly TransitionWindow[], from: number, to: number, when: number, mediaDuration = buf.duration, stretched=false) {
  const scheduled: { src: AudioBufferSourceNode; gain: GainNode }[] = [];
  for (const p of clipPieces(c, windows, mediaDuration)) {
    const s = Math.max(from,p.start), e = Math.min(to,p.end);
    if (e <= s) continue;
    const sourceStart = Math.max(0,stretched ? s-c.start : clipSourceTime(c,interpolatePiece(p,s,p.virtualStart,p.virtualEnd)));
    const sourceEnd = Math.min(buf.duration,stretched ? e-c.start : clipSourceTime(c,interpolatePiece(p,e,p.virtualStart,p.virtualEnd)));
    const rate = stretched ? 1 : clipSpeed(c)*(p.virtualEnd-p.virtualStart)/(p.end-p.start);
    if (sourceStart >= sourceEnd || !Number.isFinite(rate) || rate <= 0) continue;
    const at = when+s-from;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const virtualStart=interpolatePiece(p,s,p.virtualStart,p.virtualEnd);
    const virtualEnd=interpolatePiece(p,e,p.virtualStart,p.virtualEnd);
    const transitionStart=interpolatePiece(p,s,p.gainStart,p.gainEnd);
    const transitionEnd=interpolatePiece(p,e,p.gainStart,p.gainEnd);
    scheduleClipGain(gain.gain,c,s,e,at,{virtualStart,virtualEnd,transitionStart,transitionEnd});
    src.connect(gain).connect(ctx.destination);
    src.start(at,sourceStart,sourceEnd-sourceStart);
    scheduled.push({src,gain});
  }
  return scheduled;
}
