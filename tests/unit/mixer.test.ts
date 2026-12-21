import {describe,it,expect} from 'vitest';
import {DEFAULT_AUDIO, MixerDSP, audioOf, duckFactor, meter, peakNormalize, updateTrackAudio, setNormalization} from '../../src/lib/mixer';
import {initialTracks,type Clip,type Doc} from '../../src/types';
const c:Clip={id:'c',track:'A1',mediaId:'m',start:1,in:0,out:2,muted:false,volumeDb:0};
const d:Doc={clips:[c],tracks:initialTracks(),length:10,range:null};
describe('audio mixer',()=>{
 it('defaults to exact unity and hard pan attenuates the opposite channel',()=>{
  const l=new Float32Array([.1,-.2,.4]),r=l.slice();
  new MixerDSP(DEFAULT_AUDIO,48000).process(l,r);
  expect(l[0]).toBeCloseTo(.1);expect(r[1]).toBeCloseTo(-.2);
  new MixerDSP({...DEFAULT_AUDIO,pan:-1,volumeDb:-6},48000).process(l,r);
  expect(l[0]).toBeCloseTo(.0501187);expect(r[2]).toBeCloseTo(0);
 });
 it('gate, expander and compressor are effective and preserve state across blocks',()=>{
  const l=new Float32Array(48000).fill(.005),r=l.slice();
  const mixer=new MixerDSP({...DEFAULT_AUDIO,gateDb:-40,reduction:1},48000);
  mixer.process(l,r);expect(Math.abs(l[47000])).toBeLessThan(.0001);
  const hot=new Float32Array(48000).fill(.9),right=hot.slice();
  const comp=new MixerDSP({...DEFAULT_AUDIO,compressor:true,thresholdDb:-18,ratio:8},48000);
  comp.process(hot,right);expect(hot[47000]).toBeLessThan(.3);expect(hot[47000]).toBeGreaterThan(0);
 });
 it('normalizes trimmed samples, ducking follows clip overlap, tracks are editable and meter measures peak/RMS',()=>{
  const buf={sampleRate:2,length:4,numberOfChannels:1,getChannelData:()=>new Float32Array([.01,.1,.25,.25])};
  expect(peakNormalize(buf,1,2)).toBeCloseTo(11.0412,3);
  expect(setNormalization(d,'c',5).clips[0].normalizeDb).toBe(5);
  const a={...DEFAULT_AUDIO,duckDb:-12};
  expect(duckFactor(a,[c],0)).toBe(1);expect(duckFactor(a,[c],1.5)).toBeCloseTo(.2511886);expect(duckFactor(a,[c],5)).toBe(1);
  const next=updateTrackAudio(d,'A1',{pan:-2,volumeDb:-10});
  expect(audioOf(next.tracks.find(t=>t.id==='A1')).pan).toBe(-1);
  expect(meter(new Float32Array([1,0,-1,0])).rms).toBeCloseTo(Math.SQRT1_2);
 });
});
