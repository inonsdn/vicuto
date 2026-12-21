import { describe, expect, it } from 'vitest';
import { clipGainAt, clipVolumeDbAt, scheduleClipGain, setAudioFade, setVolumeKey, removeVolumeKey, visibleVolumeKeys } from '../../src/lib/audioEnvelope';
import { initialTracks, type Clip, type Doc } from '../../src/types';

const clip: Clip = {id: 'c', mediaId:'a', track:'A1', start:2, in:1, out:5, volumeDb:0, muted:false};
const doc: Doc = {clips:[clip], tracks:initialTracks(), length:10, range:null};
describe('shared preview and export audio envelopes', () => {
  it('applies linear fades at the clip boundaries, including overlaps and mute', () => {
    const c = {...clip, fadeIn:1, fadeOut:2};
    expect(clipGainAt(c, 2)).toBe(0);
    expect(clipGainAt(c, 2.5)).toBeCloseTo(.5);
    expect(clipGainAt(c, 3)).toBeCloseTo(1);
    expect(clipGainAt(c, 5)).toBeCloseTo(.5);
    expect(clipGainAt(c, 6)).toBe(0);
    expect(clipGainAt({...c, muted:true}, 3)).toBe(0);
    expect(clipGainAt({...c,fadeIn:4,fadeOut:4},4)).toBeCloseTo(.25);
  });
  it('interpolates dB by source time and follows moved/trimmed clips', () => {
    let d = setVolumeKey(doc, 'c', 2, -12);
    d = setVolumeKey(d, 'c', 6, 0);
    const c = d.clips[0];
    expect(clipVolumeDbAt(c,4)).toBeCloseTo(-6);
    expect(clipGainAt(c,4)).toBeCloseTo(.501187);
    expect(clipVolumeDbAt({...c,start:8},10)).toBeCloseTo(-6);
    const trimmed = {...c,in:3,start:4};
    expect(clipVolumeDbAt(trimmed,4)).toBeCloseTo(-6);
    expect(visibleVolumeKeys(trimmed)).toHaveLength(1);
    d = removeVolumeKey(d,'c',2);
    d = removeVolumeKey(d,'c',6);
    expect(d.clips[0].volumeKeys).toBeUndefined();
    expect(d.clips[0].volumeDb).toBe(0);
  });
  it('clamps edits and respects locked tracks', () => {
    expect(setAudioFade(doc,'c','in',100).clips[0].fadeIn).toBe(4);
    expect(setVolumeKey(doc,'c',3,50).clips[0].volumeKeys?.[0].db).toBe(12);
    const d = {...doc,tracks:doc.tracks.map(t=>t.id==='A1'? {...t,locked:true}:t)};
    expect(setAudioFade(d,'c','in',1)).toBe(d);
    expect(setVolumeKey(d,'c',3,0)).toBe(d);
  });
  it('schedules exact gain for the start and end of a clipped export interval', () => {
    const calls: [number,number][] = [];
    const param = {setValueAtTime: (v:number,t:number) => calls.push([v,t]), linearRampToValueAtTime: (v:number,t:number) => calls.push([v,t])} as unknown as AudioParam;
    const c = {...clip,fadeIn:1,fadeOut:1,volumeKeys:[{time:1,db:-6},{time:5,db:0}]};
    scheduleClipGain(param,c,2.5,5.5,7);
    expect(calls[0][0]).toBeCloseTo(clipGainAt(c,2.5));
    expect(calls[0][1]).toBe(7);
    expect(calls.at(-1)?.[0]).toBeCloseTo(clipGainAt(c,5.5));
    expect(calls.at(-1)?.[1]).toBe(10);
    for (const [gain,time] of calls) expect(gain).toBeCloseTo(clipGainAt(c,time-7+2.5),5);
  });
});

describe('integrated transitions and retiming',()=>{
 it('multiplies the crossfade by the clip envelope on virtual clip time',()=>{
   const calls:[number,number][]=[];
   const param={setValueAtTime:(v:number,t:number)=>calls.push([v,t]),linearRampToValueAtTime:(v:number,t:number)=>calls.push([v,t])} as unknown as AudioParam;
   const c={...clip,fadeIn:1};
   scheduleClipGain(param,c,1.5,2.5,10,{virtualStart:2,virtualEnd:3,transitionStart:0,transitionEnd:1});
   expect(calls[0][0]).toBe(0);expect(calls.at(-1)?.[0]).toBeCloseTo(1);
   for(const [gain,time] of calls)expect(gain).toBeCloseTo((time-10)**2,5);
 });
 it('retimes envelope source keys with constant clip speed',()=>{
   const c={...clip,speed:2,volumeKeys:[{time:1,db:-12},{time:5,db:0}]};
   expect(clipVolumeDbAt(c,3)).toBeCloseTo(-6);
   expect(clipVolumeDbAt(c,4)).toBeCloseTo(0);
 });
});
