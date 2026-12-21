import { clipEnd } from '../lib/timeline';
import type { Clip, TrackAudio } from '../types';
import { MixerDSP, hasDsp, normalizationGain, duckFactor } from '../lib/mixer';
/** Fallback for browsers without AudioWorklet and old OfflineAudioContext export. */
export function processedBuffer(ctx:BaseAudioContext,buf:AudioBuffer,c:Clip,a:TrackAudio):AudioBuffer{
 const norm=normalizationGain(c);
 if(!hasDsp(a)&&norm===1)return buf;
 const out=ctx.createBuffer(2,buf.length,buf.sampleRate),left=out.getChannelData(0),right=out.getChannelData(1);
 left.set(buf.getChannelData(0));right.set(buf.getChannelData(Math.min(1,buf.numberOfChannels-1)));
 if(norm!==1)for(let i=0;i<left.length;i++){left[i]*=norm;right[i]*=norm;}
 if(hasDsp(a))new MixerDSP(a,buf.sampleRate).process(left,right);
 return out;
}
export function scheduleDuck(param:AudioParam,a:TrackAudio,voices:Clip[],from:number,to:number,ctxStart:number){
 param.setValueAtTime(duckFactor(a,voices,from),ctxStart);
 if(!a.duckDb||a.voice||!voices.length)return;
 // Include the precise duck boundaries, even for very long clips.
 const times=[...new Set([from,to,...voices.flatMap(c=>[c.start-.1,c.start,clipEnd(c),clipEnd(c)+.1])])].filter(t=>t>=from&&t<=to).sort((a,b)=>a-b);
 for(let i=1;i<times.length;i++){const lo=times[i-1],hi=times[i];const steps=Math.min(100,Math.max(1,Math.ceil((hi-lo)/.02)));for(let j=1;j<=steps;j++){const t=lo+(hi-lo)*j/steps;param.linearRampToValueAtTime(duckFactor(a,voices,t),ctxStart+t-from);}}
}
