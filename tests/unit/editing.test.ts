import { describe, expect, it } from 'vitest';
import { initialTracks, type Clip, type Doc, type MediaItem } from '../../src/types';
import { audibleClips, clipEnd, clipLen } from '../../src/lib/timeline';
import { bladeAt, closeGap, deleteSelection, dropMedia, editRange, expandSelection, linkSelection, moveSelection, rollTrim, separateAudio, setLinkedSpeed, slipTrim, trimLinked, unlinkSelection } from '../../src/lib/editing';

const clip=(id:string,start:number,track='V1',inPoint=0,len=4):Clip=>({id,mediaId:'source',track,start,in:inPoint,out:inPoint+len,volumeDb:0,muted:false});
const doc=(...clips:Clip[]):Doc=>({tracks:initialTracks(),clips,length:60,range:null});
const media:MediaItem={id:'source',name:'source.mp4',kind:'video',duration:3,hasAudio:true,meta:'',size:1,available:true};
const byId=(d:Doc,id:string)=>d.clips.find(c=>c.id===id)!;
describe('timeline editing',()=>{
  it('moves a multi-selection using one collision-free offset',()=>{
    const d=doc(clip('a',0),clip('b',6),clip('c',12));
    const n=moveSelection(d,['a','b'],'a',5,'V1');
    expect(byId(n,'b').start-byId(n,'a').start).toBe(6);
    const sorted=n.clips.sort((a,b)=>a.start-b.start);
    expect(sorted.every((c,i)=>i===0||c.start>=clipEnd(sorted[i-1])-1e-8)).toBe(true);
  });
  it('moves a selection across compatible lanes and refuses locked lanes',()=>{
    const d=doc(clip('a',0),clip('b',6));
    expect(moveSelection(d,['a','b'],'a',2,'V2').clips.every(c=>c.track==='V2')).toBe(true);
    d.tracks.find(t=>t.id==='V2')!.locked=true;
    expect(moveSelection(d,['a','b'],'a',2,'V2')).toBe(d);
  });
  it('deletes selected clips and ripples only affected unlocked lanes',()=>{
    const d=doc(clip('a',0),clip('b',4),clip('c',10),clip('noise',0,'A1'));
    expect(deleteSelection(d,['a','b']).clips.map(c=>c.id)).toEqual(['c','noise']);
    expect(byId(deleteSelection(d,['a','b'],true),'c').start).toBe(2);
    d.tracks.find(t=>t.id==='V1')!.locked=true;
    expect(deleteSelection(d,['a','b'],true)).toBe(d);
  });
  it('closes gaps without moving prior clips',()=>{
    const d=doc(clip('a',0),clip('b',8),clip('c',14));
    const n=closeGap(d,'b');
    expect(n.clips.map(c=>c.start)).toEqual([0,4,10]);
  });
  it('ripple removes a range, retaining source ranges, and closes its interval',()=>{
    const n=editRange(doc(clip('a',0,'V1',0,10)),['V1'],2,5,true);
    expect(n.clips.map(c=>[c.start,c.in,c.out])).toEqual([[0,0,2],[2,5,10]]);
  });
  it('blades all tracks but not locked tracks',()=>{
    const d=doc(clip('a',0),clip('b',0,'A1'),clip('c',0,'V2'));
    d.tracks.find(t=>t.id==='V2')!.locked=true;
    const r=bladeAt(d,2);
    expect(r.rightIds).toHaveLength(2);
    expect(r.doc.clips).toHaveLength(5);
    expect(byId(r.doc,'a').out).toBe(2);
    expect(byId(r.doc,'c').out).toBe(4);
  });
  it('inserts with a split and shifts the following clips',()=>{
    const d=doc(clip('a',0,'V1',0,6),clip('b',6));
    const {doc:n,id}=dropMedia(d,media,'V1',2,'insert');
    expect(byId(n,id).start).toBe(2);
    expect(byId(n,'a').out).toBe(2);
    expect(byId(n,'b').start).toBe(9);
    expect(n.clips.some(c=>c.start===5&&c.in===2&&c.out===6)).toBe(true);
  });
  it('overwrites only the dropped interval, preserving outside source windows',()=>{
    const {doc:n,id}=dropMedia(doc(clip('a',0,'V1',1,8)),media,'V1',2,'overwrite');
    expect(byId(n,id).start).toBe(2);
    expect(n.clips.map(c=>[c.start,c.in,c.out])).toEqual([[0,1,3],[5,6,9],[2,0,3]]);
  });
  it('fit does not overwrite and locked tracks reject drops',()=>{
    const d=doc(clip('a',0));
    expect(byId(dropMedia(d,media,'V1',1,'fit').doc,'a')).toBe(d.clips[0]);
    d.tracks.find(t=>t.id==='V1')!.locked=true;
    expect(()=>dropMedia(d,media,'V1',1,'insert')).toThrow();
  });
  it('roll trims a shared boundary and preserves outer edges',()=>{
    const d=doc(clip('a',0,'V1',0,4),clip('b',4,'V1',2,4));
    const n=rollTrim(d,'a','r',5,()=>8);
    expect(byId(n,'a').out).toBe(5);
    expect(byId(n,'b').start).toBe(5);
    expect(byId(n,'b').in).toBe(3);
    expect(clipEnd(byId(n,'b'))).toBe(8);
    expect(rollTrim(d,'a','r',8,()=>4)).toBe(d);
  });
  it('slips source windows, clamping at source boundaries',()=>{
    const d=doc(clip('a',2,'V1',1,3));
    const n=slipTrim(d,'a',100,6);
    expect([n.clips[0].in,n.clips[0].out,n.clips[0].start,clipLen(n.clips[0])]).toEqual([3,6,2,3]);
    expect(slipTrim(d,'a',-100,6).clips[0].in).toBe(0);
  });
  it('separates audio without duplication, then moves, trims, blades and deletes linked pieces',()=>{
    const d=doc(clip('a',0,'V1',0,3));
    const r=separateAudio(d,'a',media);
    expect(r.audioId).toBeTruthy();
    const id=r.audioId!;
    expect(audibleClips(r.doc.clips,r.doc.tracks).map(c=>c.id)).toEqual([id]);
    expect(expandSelection(r.doc,['a'])).toEqual(['a',id]);
    const moved=moveSelection(r.doc,['a'],'a',5,'V1');
    expect(moved.clips.map(c=>c.start)).toEqual([5,5]);
    const trimmed=trimLinked(moved,'a','l',6,()=>3);
    expect(trimmed.clips.map(c=>c.in)).toEqual([1,1]);
    const blades=bladeAt(trimmed,7);
    expect(blades.rightIds).toHaveLength(2);
    expect(byId(blades.doc,'a').linkId).not.toBe(byId(blades.doc,blades.rightIds[0]).linkId);
    expect(deleteSelection(moved,['a']).clips).toHaveLength(0);
    moved.tracks.find(t=>t.id==='A1')!.locked=true;
    expect(deleteSelection(moved,['a'])).toBe(moved);
  });
  it('changes linked playback speed while retaining sync',()=>{
    const r=separateAudio(doc(clip('a',0,'V1',0,3)),'a',media);
    const n=setLinkedSpeed(r.doc,'a',2);
    expect(n.clips.map(c=>clipLen(c))).toEqual([1.5,1.5]);
    expect(n.clips.map(c=>c.start)).toEqual([0,0]);
  });
  it('links and unlinks video and audio explicitly',()=>{
    const d=doc(clip('v',0),clip('a',1,'A1'));
    const linked=linkSelection(d,['v','a']);
    expect(byId(linked,'v').linkId).toBeTruthy();
    expect(byId(linked,'v').linkId).toBe(byId(linked,'a').linkId);
    expect(unlinkSelection(linked,['v']).clips.every(c=>!c.linkId)).toBe(true);
  });
});
