import {expect,it} from 'vitest';
import type {Clip,Doc} from '../../src/types';
import {initialTracks} from '../../src/types';
import {audibleClips,clipLen,visualClips,splitClip} from '../../src/lib/timeline';
import {canCompound,makeCompound,flattenCompounds,leafClips,nestedDoc,replaceNested,renameCompound} from '../../src/lib/compound';
import {parseProject} from '../../src/lib/storage';
const c=(id:string,start:number,track='V1',sourceIn=0):Clip=>({id,mediaId:'m',track,start,in:sourceIn,out:sourceIn+3,muted:false,volumeDb:0});
const d=(...clips:Clip[]):Doc=>({tracks:initialTracks(),clips,length:60,range:null});
it('groups selected clips with relative offsets while preserving untouched clips',()=>{
  const root=d(c('a',5),c('b',10),c('other',20));
  const r=makeCompound(root,['a','b']);
  expect(r.id).toBeTruthy();
  const wrapper=r.doc.clips.find(x=>x.id===r.id)!;
  expect(wrapper.start).toBe(5);expect(clipLen(wrapper)).toBe(8);
  expect(wrapper.compound?.doc.clips.map(x=>x.start)).toEqual([0,5]);
  expect(r.doc.clips.find(x=>x.id==='other')).toBe(root.clips[2]);
  expect(flattenCompounds(r.doc).clips.map(x=>x.start).sort((a,b)=>a-b)).toEqual([5,10,20]);
  expect(leafClips(r.doc)).toHaveLength(3);
});
it('opens, edits, renames and persists a compound without altering outer history',()=>{
  const r=makeCompound(d(c('a',0),c('b',3)),['a','b']),id=r.id!;
  const child=nestedDoc(r.doc,[id])!;
  const shorter={...child,clips:child.clips.slice(0,1)};
  const next=replaceNested(r.doc,[id],shorter)!;
  expect(clipLen(next.clips[0])).toBe(3);expect(clipLen(r.doc.clips[0])).toBe(6);
  const renamed=renameCompound(next,id,'Scene 1');
  expect(renamed.clips[0].compound?.name).toBe('Scene 1');
  expect(parseProject(JSON.stringify({name:'Project',doc:renamed,media:[]}))?.doc).toEqual(renamed);
});
it('flattens a cropped or split compound into correctly offset unique source clips',()=>{
  const r=makeCompound(d(c('a',0),c('b',3,'V1',2)),['a','b']);
  const blades=splitClip(r.doc,r.id!,4).doc;
  const flat=flattenCompounds(blades);
  expect(flat.clips.map(x=>[x.start,x.in,x.out])).toEqual([[0,0,3],[3,2,3],[4,3,5]]);
  expect(new Set(flat.clips.map(x=>x.id)).size).toBe(3);
});
it('keeps mixed audio and picture on independent virtual lanes and honors parent mute/hide',()=>{
  const r=makeCompound(d(c('v',0),c('a',0,'A1')),['v','a']);
  const flat=flattenCompounds(r.doc);
  expect(visualClips(flat.clips,flat.tracks)).toHaveLength(1);
  expect(audibleClips(flat.clips,flat.tracks)).toHaveLength(2);
  const muted={...r.doc,tracks:r.doc.tracks.map(t=>t.id===r.doc.clips[0].track?{...t,muted:true,hidden:true}:t)};
  const m=flattenCompounds(muted);
  expect(visualClips(m.clips,m.tracks)).toHaveLength(0);
  expect(audibleClips(m.clips,m.tracks)).toHaveLength(0);
});
it('rejects locked selections and growth across neighboring clips',()=>{
  const root=d(c('a',0),c('b',3),c('next',7));
  root.tracks.find(t=>t.id==='V1')!.locked=true;
  expect(canCompound(root,['a','b'])).toBe(false);
  root.tracks.find(t=>t.id==='V1')!.locked=false;
  const r=makeCompound(root,['a','b']);
  const child=nestedDoc(r.doc,[r.id!])!;
  expect(replaceNested(r.doc,[r.id!],{...child,clips:[...child.clips,c('extra',6)]})).toBeNull();
});
