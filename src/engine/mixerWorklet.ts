import type { TrackAudio } from '../types';
import { MixerDSP } from '../lib/mixer';
declare const sampleRate:number;
declare function registerProcessor(name:string,processor:new(options:{processorOptions:{settings:TrackAudio}})=>AudioWorkletProcessor):void;
declare class AudioWorkletProcessor{constructor(options?:unknown);}
class CutlineMixer extends AudioWorkletProcessor{
 private dsp:MixerDSP;
 constructor(options:{processorOptions:{settings:TrackAudio}}){super(options);this.dsp=new MixerDSP(options.processorOptions.settings,sampleRate);}
 process(inputs:Float32Array[][],outputs:Float32Array[][]):boolean{
  const input=inputs[0],[left,right]=outputs[0];
  if(!left||!right)return true;
  left.fill(0);right.fill(0);
  if(input?.length){left.set(input[0]);right.set(input[1]??input[0]);}
  this.dsp.process(left,right);return true;
 }
}
registerProcessor('cutline-mixer',CutlineMixer);
