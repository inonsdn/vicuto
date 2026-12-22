import type { Clip, Doc, VolumeKey } from '../types';
import { clipEnd, clipLen, isLocked } from './timeline';
import { dbToGain } from './time';

const EPS = 0.0005;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const clampDb = (db: number) => clamp(db, -30, 12);
const timeAt = (c: Clip, t: number) => c.in + clamp((t - c.start) / Math.max(1e-9, clipLen(c)), 0, 1) * (c.out - c.in);
export const volumeKeyTimelineTime = (c: Clip, time: number) => c.start + (time - c.in) / Math.max(1e-9, c.out - c.in) * clipLen(c);
export const fadeLength = (c: Clip, edge: 'in' | 'out') => clamp(edge === 'in' ? c.fadeIn ?? 0 : c.fadeOut ?? 0, 0, clipLen(c));
export const hasAudioAutomation = (c: Clip) => !!(c.fadeIn || c.fadeOut || c.volumeKeys?.length);

export function clipVolumeDbAt(c: Clip, t: number): number {
  const keys = c.volumeKeys;
  if (!keys?.length) return c.volumeDb;
  const time = timeAt(c, t);
  if (time <= keys[0].time) return keys[0].db;
  const last = keys[keys.length - 1];
  if (time >= last.time) return last.db;
  const right = keys.findIndex((key) => key.time >= time);
  const a = keys[right - 1], b = keys[right];
  return a.db + (b.db - a.db) * clamp((time - a.time) / Math.max(1e-9, b.time - a.time), 0, 1);
}

export function clipGainAt(c: Clip, t: number): number {
  if (c.muted) return 0;
  const a = fadeLength(c, 'in'), b = fadeLength(c, 'out');
  const fadeIn = a ? clamp((t - c.start) / a, 0, 1) : 1;
  const fadeOut = b ? clamp((clipEnd(c) - t) / b, 0, 1) : 1;
  return dbToGain(clipVolumeDbAt(c, t)) * fadeIn * fadeOut;
}

/** Preview and OfflineAudioContext export share this exact automation schedule. */
export interface GainMapping {virtualStart:number;virtualEnd:number;transitionStart:number;transitionEnd:number}
export function scheduleClipGain(param: AudioParam, c: Clip, from: number, to: number, ctxStart: number, mapping?:GainMapping) {
  const span=to-from;
  const v0=mapping?.virtualStart??from,v1=mapping?.virtualEnd??to;
  const g0=mapping?.transitionStart??1,g1=mapping?.transitionEnd??1;
  const at=(t:number)=>{
    const f=span>0?clamp((t-from)/span,0,1):0;
    return clipGainAt(c,v0+(v1-v0)*f)*(g0+(g1-g0)*f);
  };
  param.setValueAtTime(at(from),ctxStart);
  if(span<=0)return;
  const toActual=(v:number)=>Math.abs(v1-v0)>1e-9?from+(v-v0)/(v1-v0)*span:from;
  const bounds=[from,to,...[c.start,c.start+fadeLength(c,'in'),clipEnd(c)-fadeLength(c,'out'),clipEnd(c),
    ...(c.volumeKeys??[]).map(key=>volumeKeyTimelineTime(c,key.time))].map(toActual)]
    .filter(t=>t>=from&&t<=to).sort((a,b)=>a-b);
  for(let i=1;i<bounds.length;i++){
    const a=bounds[i-1],b=bounds[i];if(b-a<1e-8)continue;
    const ga=at(a),gb=at(b),mid=at((a+b)/2);
    const nonlinear=Math.abs(mid-(ga+gb)/2)>1e-6;
    const steps=nonlinear?Math.min(1024,Math.max(2,Math.ceil((b-a)/.015))):1;
    for(let n=1;n<=steps;n++){const t=a+(b-a)*n/steps;param.linearRampToValueAtTime(at(t),ctxStart+t-from);}
  }
}

function edit(doc: Doc, id: string, fn: (c: Clip) => Clip): Doc {
  const c = doc.clips.find((x) => x.id === id);
  if (!c || c.text || isLocked(doc, c.track)) return doc;
  const next = fn(c);
  return next === c ? doc : { ...doc, clips: doc.clips.map((x) => x.id === id ? next : x) };
}

export function setAudioFade(doc: Doc, id: string, edge: 'in' | 'out', duration: number): Doc {
  if (!Number.isFinite(duration)) return doc;
  return edit(doc, id, (c) => {
    const d = Math.round(clamp(duration, 0, clipLen(c)) * 1000) / 1000;
    if (fadeLength(c, edge) === d) return c;
    return edge === 'in' ? { ...c, fadeIn: d } : { ...c, fadeOut: d };
  });
}

const rounded = (v: number) => Math.round(v * 1000) / 1000;
export function volumeKeyAt(c: Clip, t: number): VolumeKey | undefined {
  const time = rounded(timeAt(c, t));
  return c.volumeKeys?.find((key) => Math.abs(key.time - time) < EPS);
}

export function setVolumeKey(doc: Doc, id: string, t: number, db: number): Doc {
  if (!Number.isFinite(t) || !Number.isFinite(db)) return doc;
  return edit(doc, id, (c) => {
    const time = rounded(timeAt(c, t)), value = clampDb(db);
    const existing = c.volumeKeys?.find((key) => Math.abs(key.time - time) < EPS);
    if (existing?.db === value && !c.muted) return c;
    const volumeKeys = [...(c.volumeKeys ?? []).filter((key) => Math.abs(key.time - time) >= EPS), { time, db: value }].sort((a, b) => a.time - b.time);
    return { ...c, volumeKeys, muted: false };
  });
}

export function removeVolumeKey(doc: Doc, id: string, t: number): Doc {
  return edit(doc, id, (c) => {
    const key = volumeKeyAt(c, t);
    if (!key) return c;
    const volumeKeys = (c.volumeKeys ?? []).filter((k) => k !== key);
    return { ...c, volumeKeys: volumeKeys.length ? volumeKeys : undefined, volumeDb: volumeKeys.length ? c.volumeDb : key.db };
  });
}

/** Volume slider edits the active automation only if keys already exist. */
export function setClipVolumeAt(doc: Doc, id: string, t: number, db: number): Doc {
  if (!Number.isFinite(db) || !Number.isFinite(t)) return doc;
  const c = doc.clips.find((x) => x.id === id);
  if (c?.volumeKeys?.length) return setVolumeKey(doc, id, t, db);
  return edit(doc, id, (clip) => clip.volumeDb === clampDb(db) && !clip.muted ? clip : { ...clip, volumeDb: clampDb(db), muted: false });
}

export function visibleVolumeKeys(c: Clip): VolumeKey[] {
  return (c.volumeKeys ?? []).filter((key) => key.time >= c.in - EPS && key.time <= c.out + EPS);
}
