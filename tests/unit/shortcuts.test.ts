import { expect,it } from 'vitest';
import { chordOf,findAction,setShortcut,keysFor } from '../../src/lib/shortcuts';
it('normalizes Ctrl/Cmd, shifted keys and question mark',()=>{
  expect(chordOf({key:'z',ctrlKey:true,metaKey:false,altKey:false,shiftKey:true})).toBe('Mod+Shift+Z');
  expect(chordOf({key:'?',ctrlKey:false,metaKey:false,altKey:false,shiftKey:true})).toBe('?');
  expect(chordOf({key:'/',ctrlKey:false,metaKey:false,altKey:false,shiftKey:true})).toBe('?');
  expect(chordOf({key:'Control',ctrlKey:true,metaKey:false,altKey:false,shiftKey:false})).toBe(null);
});
it('preserves defaults and rejects conflicting or reserved overrides',()=>{
  expect(findAction('Mod+B',{})).toBe('blade');
  expect(()=>setShortcut({},'blade','A')).toThrow(/Already assigned/);
  expect(()=>setShortcut({},'blade','Mod+W')).toThrow(/reserved/);
  const m=setShortcut({},'blade','J');
  expect(keysFor('blade',m)).toEqual(['J']);
  expect(findAction('J',m)).toBe('blade');
  expect(findAction('S',m)).toBeUndefined();
});
