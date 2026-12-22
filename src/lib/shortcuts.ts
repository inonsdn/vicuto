export const ACTIONS = {
  undo:{label:'Undo',keys:['Mod+Z']},
  redo:{label:'Redo',keys:['Mod+Shift+Z','Mod+Y']},
  copy:{label:'Copy clip',keys:['Mod+C']},
  paste:{label:'Paste clip',keys:['Mod+V']},
  play:{label:'Play / pause',keys:['Space']},
  blade:{label:'Blade all tracks',keys:['S','Mod+B']},
  remove:{label:'Remove selection',keys:['Delete','Backspace']},
  ripple:{label:'Ripple delete',keys:['Shift+Delete','Shift+Backspace']},
  rangeIn:{label:'Set export range in',keys:['I']},
  rangeOut:{label:'Set export range out',keys:['O']},
  previous:{label:'Previous edit or marker',keys:['ArrowUp']},
  next:{label:'Next edit or marker',keys:['ArrowDown']},
  start:{label:'Go to start',keys:['Home']},
  end:{label:'Go to end',keys:['End']},
  rangeTool:{label:'Range tool',keys:['R']},
  selectTool:{label:'Select tool',keys:['A']},
  addText:{label:'Add text',keys:['T']},
  clear:{label:'Clear selection',keys:['Escape']},
  sheet:{label:'Keyboard shortcuts',keys:['?']},
} as const;
export type ShortcutAction=keyof typeof ACTIONS;
export type ShortcutMap=Partial<Record<ShortcutAction,string>>;
export const ACTION_IDS=Object.keys(ACTIONS) as ShortcutAction[];
export const keysFor=(action:ShortcutAction,overrides:ShortcutMap):readonly string[]=>overrides[action]?[overrides[action]!]:ACTIONS[action].keys;
export function findAction(chord:string,overrides:ShortcutMap):ShortcutAction|undefined{
  return ACTION_IDS.find(a=>keysFor(a,overrides).includes(chord));
}
type KeyEvent=Pick<KeyboardEvent,'key'|'ctrlKey'|'metaKey'|'altKey'|'shiftKey'>;
export function chordOf(e:KeyEvent):string|null{
  if(['Control','Meta','Alt','Shift','AltGraph','Dead','Unidentified'].includes(e.key))return null;
  if((e.key==='?'||(e.key==='/'&&e.shiftKey))&&!e.ctrlKey&&!e.metaKey&&!e.altKey)return '?';
  const key=e.key===' '?'Space':e.key.length===1?e.key.toUpperCase():e.key;
  return [e.ctrlKey||e.metaKey?'Mod':'',e.altKey?'Alt':'',e.shiftKey?'Shift':'',key].filter(Boolean).join('+');
}
export function setShortcut(map:ShortcutMap,action:ShortcutAction,chord:string):ShortcutMap{
  if(action==='sheet'||action==='clear')throw Error('This navigation shortcut is reserved.');
  if(!/^(Mod\+)?(Alt\+)?(Shift\+)?([A-Z0-9]|Space|Delete|Backspace|Home|End|ArrowUp|ArrowDown|F[2-9]|F10)$/.test(chord))throw Error('Choose a letter, number, navigation key or F2–F10, optionally with modifiers.');
  if(/^(Mod\+(L|T|W|R|N|P|Q|F|D|O)|Alt\+F[24]|(Mod\+)?Tab)$/.test(chord))throw Error('That shortcut is reserved by the browser.');
  const conflict=findAction(chord,map)??ACTION_IDS.find(a=>a!==action&&(ACTIONS[a].keys as readonly string[]).includes(chord));
  if(conflict&&conflict!==action)throw Error('Already assigned to '+ACTIONS[conflict].label+'.');
  return{...map,[action]:chord};
}
const KEY='cutline.shortcuts.v1';
export function loadShortcuts():ShortcutMap{
  try{
    const raw=JSON.parse(localStorage.getItem(KEY)??'{}') as ShortcutMap;
    let map:ShortcutMap={};
    for(const a of ACTION_IDS)if(typeof raw[a]==='string')try{map=setShortcut(map,a,raw[a]!);}catch{/* discard invalid data */}
    return map;
  }catch{return {};}
}
export function saveShortcuts(map:ShortcutMap):boolean{
  try{localStorage.setItem(KEY,JSON.stringify(map));return true;}catch{return false;}
}
export const formatShortcut=(chord:string)=>chord.replace('Mod','Ctrl/Cmd').replace('ArrowUp','↑').replace('ArrowDown','↓').replace('ArrowLeft','←').replace('ArrowRight','→');
