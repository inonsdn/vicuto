import { useState } from 'react';
import type { Doc, TrackAudio } from '../types';
import { audioOf, updateTrackAudio } from '../lib/mixer';
import { Dialog } from './Dialog';

const controls: {key:'volumeDb'|'pan'|'lowDb'|'midDb'|'highDb'|'reduction'|'thresholdDb'|'ratio'|'duckDb'; label:string;min:number;max:number;step:number;unit:string}[]=[
  {key:'volumeDb',label:'Track volume',min:-60,max:12,step:1,unit:' dB'},
  {key:'pan',label:'Track pan',min:-1,max:1,step:.05,unit:''},
  {key:'lowDb',label:'Low EQ',min:-12,max:12,step:1,unit:' dB'},
  {key:'midDb',label:'Mid EQ',min:-12,max:12,step:1,unit:' dB'},
  {key:'highDb',label:'High EQ',min:-12,max:12,step:1,unit:' dB'},
  {key:'reduction',label:'Noise reduction',min:0,max:1,step:.05,unit:''},
  {key:'thresholdDb',label:'Compressor threshold',min:-60,max:0,step:1,unit:' dB'},
  {key:'ratio',label:'Compressor ratio',min:1,max:20,step:1,unit:':1'},
  {key:'duckDb',label:'Ducking under voice',min:-36,max:0,step:1,unit:' dB'},
];
export function MixerDialog({doc,onChange,onClose}:{doc:Doc;onChange:(doc:Doc)=>void;onClose:()=>void}){
  const tracks=doc.tracks.filter(t=>t.kind!=='text');
  const [id,setId]=useState(tracks[0]?.id??'');
  const track=tracks.find(t=>t.id===id)??tracks[0],a=audioOf(track);
  function patch(p:Partial<TrackAudio>){if(track)onChange(updateTrackAudio(doc,track.id,p));}
  return <Dialog title="Audio mixer" id="audio-mixer-title" onClose={onClose}>
    {!track?<p>No audio or video tracks.</p>:<div className="mixer-panel">
      <label>Channel <select aria-label="Mixer track" value={track.id} onChange={e=>setId(e.target.value)}>
        {tracks.map(t=><option value={t.id} key={t.id}>{t.name}</option>)}
      </select></label>
      {track.locked&&<p className="sub">Unlock this track to edit the mix.</p>}
      <fieldset disabled={track.locked}>
        {controls.map(c=><label className="mixer-slider" key={c.key}>
          <span>{c.label}</span><input type="range" min={c.min} max={c.max} step={c.step} value={a[c.key]} aria-label={c.label}
          onChange={e=>patch({[c.key]:Number(e.target.value)})}/>
          <output>{Number(a[c.key].toFixed(2))}{c.unit}</output>
        </label>)}
        <label><input type="checkbox" checked={a.gateDb!==null} onChange={e=>patch({gateDb:e.target.checked?-50:null})}/> Enable noise gate</label>
        {a.gateDb!==null&&<label className="mixer-slider"><span>Gate threshold</span><input type="range" min="-80" max="-15" value={a.gateDb} aria-label="Gate threshold" onChange={e=>patch({gateDb:Number(e.target.value)})}/><output>{a.gateDb} dB</output></label>}
        <label><input type="checkbox" checked={a.compressor} onChange={e=>patch({compressor:e.target.checked})}/> Enable compressor</label>
        <label><input type="checkbox" checked={a.voice} onChange={e=>patch({voice:e.target.checked})}/> Voice channel (triggers ducking)</label>
      </fieldset>
      <p className="sub">Noise reduction is a low-level expander. Voice channels duck other channels during overlapping clips.</p>
    </div>}
  </Dialog>;
}
export function MasterMeter({peak,rms}:{peak:number;rms:number}){
 const db=(n:number)=>n>0?Math.max(-60,20*Math.log10(n)):-60;
 const pct=(n:number)=>Math.min(100,Math.max(0,(db(n)+60)/60*100));
 return <div className="master-meter" aria-label="Master audio meter" title={`Peak ${db(peak).toFixed(1)} dBFS · RMS ${db(rms).toFixed(1)} dBFS`}>
  <span>Master</span><div className="meter-bar"><div style={{width:`${pct(rms)}%`}}/><i style={{left:`${pct(peak)}%`}}/></div><span data-testid="master-peak">{peak>0?`${db(peak).toFixed(0)} dB`:'−∞ dB'}</span>
 </div>;
}
