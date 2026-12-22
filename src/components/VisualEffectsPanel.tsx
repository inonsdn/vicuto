import { useEffect, useRef, useState } from 'react';
import { ADJUSTMENTS, EFFECTS, FILTERS, applyPreset, lookValue, numeric, parseCube, type Blend, type ClipLook } from '../lib/visualEffects';

interface Props { look?: ClipLook; onChange:(look:ClipLook|undefined)=>void; }
let availability: boolean|undefined;
function hasGPU() {
  if(availability!==undefined)return availability;
  try {availability=!!new OffscreenCanvas(1,1).getContext('webgl2');}catch{availability=false;}
  return availability;
}
export function VisualEffectsPanel({look:raw,onChange}:Props) {
  const look=raw??{};
  const alive=useRef(true);
  const latest=useRef({look,onChange});
  useEffect(()=>{alive.current=true;return ()=>{alive.current=false;};},[]);
  useEffect(()=>{latest.current={look,onChange};});
  const [error,setError]=useState('');
  const [preset,setPreset]=useState('');
  const [gpu] = useState(hasGPU);
  const change=(patch:Partial<ClipLook>)=>{setPreset('');onChange({...look,...patch});};
  const number=(label:string,value:number,min:number,max:number,commit:(value:number)=>void)=>(
    <div className="tfp-f" key={label}>
      <label htmlFor={'visual-'+label}>{label}</label>
      <div className="tfp-in">
        <input id={'visual-'+label} className="num tc" type="number" min={min} max={max} step={1} key={value}
          defaultValue={value} disabled={!gpu} onBlur={e=>{
            const n=e.currentTarget.valueAsNumber;
            if(!Number.isFinite(n)){e.currentTarget.value=String(value);return;}
            const v=Math.min(max,Math.max(min,n));e.currentTarget.value=String(v);if(v!==value)commit(v);
          }} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){e.currentTarget.value=String(value);e.currentTarget.blur();}}}/>
      </div>
    </div>);
  return <div className="tfp" aria-label="Visual effects">
    {!gpu && <p className="err" role="alert">WebGL2 is unavailable. Enable browser graphics acceleration to render visual effects.</p>}
    <details>
      <summary className="tfp-h">Color adjustments</summary>
      <div className="tfp-grid">
        <label htmlFor="visual-preset">Filter preset</label>
        <select id="visual-preset" className="btn" value={preset} disabled={!gpu} onChange={e=>{
          setPreset(e.target.value);onChange(applyPreset(look,e.target.value));
        }}><option value="" disabled>Custom</option>{Object.keys(FILTERS).map(name=><option key={name}>{name}</option>)}</select>
        {ADJUSTMENTS.map(([key,label,min,max])=>number(label,lookValue(look,key,min,max),min,max,value=>change({[key]:value})))}
      </div>
      <div className="field">
        <label htmlFor="lut-file">Import 3D LUT (.cube)</label>
        <input id="lut-file" type="file" accept=".cube" disabled={!gpu} onChange={async e=>{
          const file=e.currentTarget.files?.[0];e.currentTarget.value='';if(!file)return;
          try{if(file.size>32*1024*1024)throw new Error('LUT file is too large.');const lut=parseCube(await file.text(),file.name);if(alive.current){setPreset('');latest.current.onChange({...latest.current.look,lut});setError('');}}
          catch(err){if(alive.current)setError((err as Error).message);}
        }}/>
        {error&&<span role="alert" className="err">{error}</span>}
        {look.lut&&<><span className="sub">{look.lut.title} ({look.lut.size}³)</span>
          {number('LUT intensity',numeric(look.lutMix,0,100,100),0,100,v=>change({lutMix:v}))}
          <button className="btn sm" onClick={()=>change({lut:undefined})}>Remove LUT</button></>}
      </div>
      <button className="btn sm" onClick={()=>{setPreset('');onChange({...applyPreset(look,'Neutral'),lut:undefined});}}>Reset adjustments</button>
    </details>
    <details>
      <summary className="tfp-h">Effects and masks</summary>
      <div className="tfp-grid">
        {EFFECTS.slice(0,5).map(([key,label])=>number(label,lookValue(look,key),0,100,value=>change({[key]:value})))}
        <label htmlFor="visual-mirror">Mirror</label><input id="visual-mirror" type="checkbox" disabled={!gpu} checked={!!look.mirror} onChange={e=>change({mirror:e.target.checked})}/>
        <label htmlFor="visual-key">Chroma key (green)</label><input id="visual-key" type="checkbox" disabled={!gpu} checked={!!look.chromaKey} onChange={e=>change({chromaKey:e.target.checked})}/>
        {look.chromaKey&&EFFECTS.slice(5,7).map(([key,label],i)=>number(label,lookValue(look,key,0,100,i===0?60:50),0,100,value=>change({[key]:value})))}
        <label htmlFor="visual-blend">Blend mode</label>
        <select id="visual-blend" className="btn" value={look.blend??'source-over'} onChange={e=>change({blend:e.target.value as Blend})}>
          <option value="source-over">Normal</option><option value="multiply">Multiply</option><option value="screen">Screen</option>
          <option value="overlay">Overlay</option><option value="lighter">Add</option>
        </select>
        <label htmlFor="visual-mask">Mask</label><select id="visual-mask" className="btn" disabled={!gpu} value={look.mask??'none'} onChange={e=>change({mask:e.target.value as ClipLook['mask']})}>
          <option value="none">None</option><option value="rectangle">Rectangle</option><option value="ellipse">Ellipse</option><option value="linear">Linear</option>
        </select>
        {!!look.mask&&look.mask!=='none'&&<>
          {look.mask!=='linear'&&number('Mask X',numeric(look.maskX,0,100,50),0,100,v=>change({maskX:v}))}
          {number('Mask Y',numeric(look.maskY,0,100,50),0,100,v=>change({maskY:v}))}
          {look.mask!=='linear'&&number('Mask width',numeric(look.maskWidth,1,100,80),1,100,v=>change({maskWidth:v}))}
          {look.mask!=='linear'&&number('Mask height',numeric(look.maskHeight,1,100,80),1,100,v=>change({maskHeight:v}))}
          {number('Mask feather',lookValue(look,'maskFeather',0,100,15),0,100,v=>change({maskFeather:v}))}
          <label htmlFor="visual-invert">Invert mask</label><input id="visual-invert" type="checkbox" disabled={!gpu} checked={!!look.maskInvert} onChange={e=>change({maskInvert:e.target.checked})}/>
        </>}
      </div>
      <button className="btn sm" onClick={()=>{setPreset('');onChange(undefined);}}>Reset all visual effects</button>
    </details>
  </div>;
}
