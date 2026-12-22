import { describe, expect, it } from 'vitest';
import type { Clip, Doc } from '../../src/types';
import { initialTracks } from '../../src/types';
import { activeAt, adjacentTo, clipPieces, normalizeTransitions, paintPlanAt, setTransition, transitionWindows, virtualTime } from '../../src/lib/transitions';
import { historyReducer } from '../../src/state/history';

const clip = (id:string,start:number, track='V1'): Clip => ({id,mediaId:id,start,in:0,out:2,track,volumeDb:0,muted:false});
const a=clip('a',0), b=clip('b',2), c=clip('c',4);
const doc: Doc = {tracks:initialTracks(),clips:[a,b,c],length:10,range:null};
describe('clip transitions',() => {
  it('clamps duration, preserves clips, and generates a centered render plan',()=>{
    const next=setTransition(doc,adjacentTo(doc.clips,'a')!,'dissolve',100);
    const [w]=transitionWindows(next.clips,next.transitions);
    expect(next.clips).toBe(doc.clips);
    expect([w.start,w.cut,w.end]).toEqual([1,2,3]);
    expect(paintPlanAt(doc.clips,[w],2)).toEqual([{transition:w}]);
    expect(activeAt(b,[w],1.5)).toBe(true);
    expect(paintPlanAt(doc.clips,[w],3)).toEqual([{clip:b}]);
  });
  it('uses handles when available and continuous edge samples otherwise',()=>{
    const next=setTransition(doc,adjacentTo(doc.clips,'a')!,'dissolve',1);
    const windows=transitionWindows(next.clips,next.transitions);
    expect(virtualTime(a,windows,1.5,2)).toBe(1.5);
    expect(virtualTime(a,windows,2.5,2)).toBe(2);
    expect(virtualTime(a,windows,2,2)).toBe(1.75);
    expect(virtualTime(a,windows,2,4)).toBe(2);
    expect(virtualTime(b,windows,1.5,2)).toBe(2);
    expect(virtualTime(b,windows,2,2)).toBe(2.25);
    expect(clipPieces(a,windows,2).at(-1)).toMatchObject({gainStart:1,gainEnd:0});
    expect(clipPieces(b,windows,2)[0]).toMatchObject({gainStart:0,gainEnd:1});
  });
  it('prevents overlapping transition windows and removes broken adjacency in one undoable edit',()=>{
    let next=setTransition(doc,adjacentTo(doc.clips,'a')!,'dissolve',2);
    next=setTransition(next,adjacentTo(next.clips,'b')!,'wipe-left',2);
    const windows=transitionWindows(next.clips,next.transitions);
    expect(windows[0].end).toBe(windows[1].start);
    const moved={...next,clips:[a,{...b,start:2.1},c]};
    const h=historyReducer({doc:next,past:[],future:[]},{type:'commit',doc:moved});
    expect(h.doc.transitions).toEqual([]);
    expect(historyReducer(h,{type:'undo'}).doc.transitions).toEqual(next.transitions);
    expect(normalizeTransitions({...doc,transitions:[{leftId:'a',rightId:'b',kind:'dissolve',duration:NaN}]}).transitions).toEqual([]);
  });
  it('does not edit a locked track or create transitions across tracks',()=>{
    const locked={...doc,tracks:doc.tracks.map(t=>t.id==='V1'?{...t,locked:true}:t)};
    expect(setTransition(locked,adjacentTo(doc.clips,'a')!,'dissolve',1)).toBe(locked);
    expect(adjacentTo([a,{...b,track:'V2'}],'a')).toBeNull();
  });
});
