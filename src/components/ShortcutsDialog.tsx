import { useState } from 'react';
import { ACTIONS,ACTION_IDS,chordOf,formatShortcut,keysFor,setShortcut,type ShortcutMap } from '../lib/shortcuts';
import { Dialog } from './Dialog';
interface Props { map:ShortcutMap;onChange:(map:ShortcutMap)=>void;onClose:()=>void }
export function ShortcutsDialog({map,onChange,onClose}:Props){
  const [error,setError]=useState('');
  return <Dialog title="Keyboard shortcuts" id="shortcut-title" onClose={onClose}>
    <p className="note">Focus an editable shortcut and press the new key combination. Changes apply immediately; browser-reserved shortcuts and duplicate assignments are not allowed.</p>
    {error&&<p role="alert" className="err">{error}</p>}
    <div style={{display:'grid',gridTemplateColumns:'1fr minmax(130px,1fr)',gap:8,maxHeight:'55vh',overflow:'auto',alignItems:'center'}}>
      {ACTION_IDS.map(action=><div key={action} style={{display:'contents'}}>
        <label htmlFor={'key-'+action}>{ACTIONS[action].label}</label>
        <input id={'key-'+action} className="text tc" aria-label={ACTIONS[action].label+' shortcut'} readOnly disabled={action==='sheet'||action==='clear'}
          value={keysFor(action,map).map(formatShortcut).join(' / ')}
          onKeyDown={e=>{
            if(e.key==='Tab'||e.key==='Escape')return;
            e.preventDefault();e.stopPropagation();
            const chord=chordOf(e);if(!chord)return;
            try{onChange(setShortcut(map,action,chord));setError('');}catch(err){setError((err as Error).message);}
          }}/>
      </div>)}
    </div>
    <div className="actions"><button className="btn lg" onClick={()=>{onChange({});setError('');}}>Reset shortcuts</button><button className="btn primary lg" onClick={onClose}>Done</button></div>
  </Dialog>;
}
