import type { Clip, Doc, Track, TrackAudio } from '../types';
import { clipEnd, isLocked } from './timeline';
import { dbToGain } from './time';

const clamp = (n:number,min:number,max:number,fallback:number) => Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback;
export const DEFAULT_AUDIO: TrackAudio={volumeDb:0,pan:0,lowDb:0,midDb:0,highDb:0,gateDb:null,reduction:0,compressor:false,thresholdDb:-18,ratio:4,voice:false,duckDb:0};
export function audioOf(track:Track|undefined):TrackAudio{
 const a={...DEFAULT_AUDIO,...track?.audio};
 return {volumeDb:clamp(a.volumeDb,-60,12,0),pan:clamp(a.pan,-1,1,0),lowDb:clamp(a.lowDb,-12,12,0),midDb:clamp(a.midDb,-12,12,0),highDb:clamp(a.highDb,-12,12,0),gateDb:a.gateDb===null?null:clamp(a.gateDb,-80,-15,-50),reduction:clamp(a.reduction,0,1,0),compressor:!!a.compressor,thresholdDb:clamp(a.thresholdDb,-60,0,-18),ratio:clamp(a.ratio,1,20,4),voice:!!a.voice,duckDb:clamp(a.duckDb,-36,0,0)};
}
export function updateTrackAudio(doc:Doc,id:string,patch:Partial<TrackAudio>):Doc{
 const track=doc.tracks.find(t=>t.id===id);
 if(!track||track.locked||track.kind==='text')return doc;
 const audio=audioOf({...track,audio:{...audioOf(track),...patch}});
 if(JSON.stringify(audio)===JSON.stringify(audioOf(track)))return doc;
 return {...doc,tracks:doc.tracks.map(t=>t.id===id?{...t,audio}:t)};
}
export function hasDsp(a:TrackAudio):boolean{return !!(a.lowDb||a.midDb||a.highDb||a.gateDb!==null||a.reduction||a.compressor||a.pan||a.volumeDb);}
export const normalizationGain=(c:Clip)=>dbToGain(clamp(c.normalizeDb??0,-40,30,0));
export function peakNormalize(buf:Pick<AudioBuffer,'sampleRate'|'length'|'numberOfChannels'|'getChannelData'>,from:number,to:number,targetDb=-1):number{
 const start=Math.max(0,Math.floor(from*buf.sampleRate)),end=Math.min(buf.length,Math.ceil(to*buf.sampleRate));
 let peak=0;
 for(let ch=0;ch<buf.numberOfChannels;ch++){const data=buf.getChannelData(ch);for(let i=start;i<end;i++)peak=Math.max(peak,Math.abs(data[i]));}
 return peak<1e-7?0:clamp(targetDb-20*Math.log10(peak),-40,30,0);
}
export function setNormalization(doc:Doc,id:string,value:number):Doc{
 const c=doc.clips.find(x=>x.id===id);
 if(!c||c.text||isLocked(doc,c.track)||!Number.isFinite(value))return doc;
 return {...doc,clips:doc.clips.map(x=>x.id===id?{...c,normalizeDb:clamp(value,-40,30,0)}:x)};
}
/** Smooth 100ms ducking boundaries for overlapping voice-channel clips. */
export function duckFactor(a:TrackAudio,voices:Clip[],t:number):number{
 if(!a.duckDb||a.voice)return 1;
 let level=0;
 for(const c of voices){const end=clipEnd(c);level=Math.max(level,Math.max(0,Math.min(1,(t-c.start+.1)/.1,(end+.1-t)/.1)));}
 return dbToGain(a.duckDb*level);
}
export function voiceClips(clips:Clip[],tracks:Track[]):Clip[]{
 const voice=new Set(tracks.filter(t=>audioOf(t).voice).map(t=>t.id));
 return clips.filter(c=>voice.has(c.track)&&!c.muted&&!c.text);
}
/** Portable stereo processing used by AudioWorklet and chunked export. Complementary
 * first-order EQ, simple low-amplitude noise expander, gate and linked dynamics. */
export class MixerDSP{
 private lo=[0,0];private hi=[0,0];private level=0;private dynamics=1;
 private readonly lowAlpha:number;private readonly highAlpha:number;private readonly attack:number;private readonly release:number;
 private readonly loGain:number;private readonly midGain:number;private readonly hiGain:number;private readonly levelGain:number;private readonly gate:number;private readonly threshold:number;private readonly panL:number;private readonly panR:number;
 private readonly a:TrackAudio;
 constructor(a:TrackAudio,sr:number){
  this.a=a;
  this.lowAlpha=1-Math.exp(-2*Math.PI*250/sr);this.highAlpha=1-Math.exp(-2*Math.PI*3500/sr);
  this.attack=1-Math.exp(-1/(.008*sr));this.release=1-Math.exp(-1/(.12*sr));
  this.loGain=dbToGain(a.lowDb);this.midGain=dbToGain(a.midDb);this.hiGain=dbToGain(a.highDb);this.levelGain=dbToGain(a.volumeDb);this.gate=a.gateDb===null?0:dbToGain(a.gateDb);this.threshold=dbToGain(a.thresholdDb);
  this.panL=a.pan>0?Math.cos(a.pan*Math.PI/2):1;this.panR=a.pan<0?Math.cos(-a.pan*Math.PI/2):1;
 }
 private band(ch:number,x:number):number{
  this.lo[ch]+=(x-this.lo[ch])*this.lowAlpha;this.hi[ch]+=(x-this.hi[ch])*this.highAlpha;
  return (this.lo[ch]*this.loGain+(this.hi[ch]-this.lo[ch])*this.midGain+(x-this.hi[ch])*this.hiGain)*this.dynamics*this.levelGain;
 }
 process(left:Float32Array,right:Float32Array):void{
  const a=this.a;
  for(let i=0;i<left.length;i++){
   const l=left[i],r=right[i],peak=Math.max(Math.abs(l),Math.abs(r));
   this.level+=(peak-this.level)*(peak>this.level?this.attack:this.release);let gain=1;
   if(this.gate&&this.level<this.gate)gain*=.02;
   if(a.reduction&&this.level<.025)gain*=1-a.reduction*(1-Math.min(1,this.level/.025));
   if(a.compressor&&this.level>this.threshold)gain*=Math.pow(this.level/this.threshold,1/a.ratio-1);
   this.dynamics+=(gain-this.dynamics)*(gain<this.dynamics?this.attack:this.release);
   left[i]=this.band(0,l)*this.panL;right[i]=this.band(1,r)*this.panR;
  }
 }
}
export function meter(samples:Float32Array):{peak:number;rms:number}{
 let peak=0,sum=0;for(const s of samples){peak=Math.max(peak,Math.abs(s));sum+=s*s;}return {peak,rms:Math.sqrt(sum/Math.max(1,samples.length))};
}
