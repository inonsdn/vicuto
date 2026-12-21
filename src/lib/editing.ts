import type { Clip, Doc, MediaItem, TrackId } from '../types';
import { addClip, addTrack, clipEnd, clipLen, clipSpeed, setClipSpeed, getTrack, isLocked, MIN_CLIP, normalize, removeRange, splitClip, trackClips, trimEnd, trimStart, uid } from './timeline';

const EPS = 1e-8;
const rate = clipSpeed;
const still = (c: Clip) => !!c.still;
export type DropMode = 'fit' | 'insert' | 'overwrite';
export type EditTool = 'select' | 'range' | 'roll' | 'slip';
type Duration = (c: Clip) => number;
export const sourceLimit = (c: Clip, media: ReadonlyMap<string, MediaItem>) => c.text || still(c) ? Infinity : media.get(c.mediaId)?.duration ?? c.out;

export function expandSelection(doc: Doc, ids: readonly string[]): string[] {
  const selected = new Set(ids.filter(id => doc.clips.some(c => c.id === id)));
  const links = new Set(doc.clips.filter(c => selected.has(c.id) && c.linkId).map(c => c.linkId));
  for (const c of doc.clips) if (c.linkId && links.has(c.linkId)) selected.add(c.id);
  return [...selected];
}
const group = (doc: Doc, c: Clip): Clip[] => c.linkId ? doc.clips.filter(x => x.linkId === c.linkId) : [c];
const editable = (doc: Doc, c: Clip) => group(doc,c).every(x => !isLocked(doc,x.track));
const overlaps = (a: Clip,b: Clip) => a.track === b.track && a.start < clipEnd(b)-EPS && b.start < clipEnd(a)-EPS;
function preservesLinkOffsets(doc: Doc, clips: Clip[]): boolean {
  const displacement = new Map<string, number>();
  for (const c of clips) {
    if (!c.linkId) continue;
    const before = doc.clips.find(x => x.id === c.id);
    if (!before) continue;
    const delta = c.start-before.start, old = displacement.get(c.linkId);
    if (old !== undefined && Math.abs(delta-old)>EPS) return false;
    displacement.set(c.linkId,delta);
  }
  return true;
}

/** Find a single collision-free offset, preserving internal clip spacing. */
export function moveSelection(doc: Doc, ids: readonly string[], anchorId: string, desiredStart: number, targetTrack: TrackId): Doc {
  const wanted = new Set(expandSelection(doc,[...ids,anchorId]));
  const clips = doc.clips.filter(c => wanted.has(c.id));
  const anchor = clips.find(c => c.id === anchorId);
  if (!anchor || !Number.isFinite(desiredStart) || clips.some(c => isLocked(doc,c.track))) return doc;
  const from = doc.tracks.findIndex(t => t.id===anchor.track), to = doc.tracks.findIndex(t => t.id===targetTrack);
  const shift = to-from;
  if (to<0 || from<0) return doc;
  const moved: Clip[] = [];
  for (const c of clips) {
    const row = doc.tracks.findIndex(t => t.id===c.track), target = doc.tracks[row+shift];
    if (!target || target.locked || target.kind!==getTrack(doc,c.track)?.kind) return doc;
    moved.push({...c,track:target.id});
  }
  const fixed = doc.clips.filter(c => !wanted.has(c.id));
  const min = -Math.min(...moved.map(c => c.start)), desired = Math.max(min,desiredStart-anchor.start);
  const candidates = [desired,min];
  for (const c of moved) for (const x of fixed) if (c.track===x.track) candidates.push(x.start-clipEnd(c),clipEnd(x)-c.start);
  const fits = (d: number) => d>=min-EPS && moved.every(c => !fixed.some(x => overlaps({...c,start:c.start+d},x)));
  const offset = candidates.filter(fits).sort((a,b)=>Math.abs(a-desired)-Math.abs(b-desired))[0];
  if (offset===undefined || (Math.abs(offset)<EPS && !shift)) return doc;
  const updates = new Map(moved.map(c => [c.id,{...c,start:Math.max(0,c.start+offset)}]));
  return normalize({...doc,clips:doc.clips.map(c=>updates.get(c.id)??c)});
}
export function deleteSelection(doc: Doc, ids: readonly string[], ripple = false): Doc {
  const expanded = new Set(expandSelection(doc,ids));
  const removed = doc.clips.filter(c => expanded.has(c.id) && editable(doc,c));
  if (!removed.length) return doc;
  const clips = doc.clips.filter(c => !removed.includes(c)).map(c => {
    if (!ripple) return c;
    const delta = removed.filter(x => x.track===c.track && clipEnd(x)<=c.start+EPS).reduce((sum,x)=>sum+clipLen(x),0);
    return delta>EPS?{...c,start:Math.max(0,c.start-delta)}:c;
  });
  return preservesLinkOffsets(doc,clips)?{...doc,clips}:doc;
}
export function closeGap(doc: Doc,id: string): Doc {
  const c=doc.clips.find(x=>x.id===id);
  if (!c||!editable(doc,c)) return doc;
  const delta=c.start-Math.max(0,...trackClips(doc.clips,c.track,id).filter(x=>clipEnd(x)<=c.start+EPS).map(clipEnd));
  if(delta<EPS)return doc;
  const clips=doc.clips.map(x=>x.track===c.track&&x.start>=c.start-EPS?{...x,start:Math.max(0,x.start-delta)}:x);
  return preservesLinkOffsets(doc,clips)?{...doc,clips}:doc;
}
export function editRange(doc: Doc,tracks: TrackId[],a: number,b: number,ripple=false): Doc {
  const lo=Math.max(0,Math.min(a,b)),hi=Math.max(a,b),enabled=tracks.filter(t=>!isLocked(doc,t));
  if(!enabled.length||hi-lo<=EPS||!Number.isFinite(hi))return doc;
  if(doc.clips.some(c=>c.linkId&&enabled.includes(c.track)&&c.start<hi-EPS&&clipEnd(c)>lo+EPS))return doc;
  const removed=removeRange(doc,enabled,lo,hi);
  if(!ripple)return removed;
  const clips=removed.clips.map(c=>enabled.includes(c.track)&&c.start>=hi-EPS?{...c,start:Math.max(0,c.start-(hi-lo))}:c);
  return preservesLinkOffsets(doc,clips)?{...removed,clips}:doc;
}
export function bladeAt(doc: Doc,time: number,ids?: readonly string[]): {doc:Doc;rightIds:string[]} {
  const wanted=new Set(ids?expandSelection(doc,ids):doc.clips.map(c=>c.id)),processed=new Set<string>();
  const rightIds:string[]=[];let next=doc;
  const canSplit=(c:Clip)=>time>=c.start+MIN_CLIP&&time<=clipEnd(c)-MIN_CLIP;
  for(const c of doc.clips){
    if(!wanted.has(c.id)||processed.has(c.id))continue;
    const members=group(doc,c);members.forEach(m=>processed.add(m.id));
    if(!editable(doc,c)||!members.every(canSplit))continue;
    const rights:string[]=[];
    for(const member of members){const r=splitClip(next,member.id,time);next=r.doc;if(r.rightId)rights.push(r.rightId);}
    if(c.linkId&&rights.length){const linkId=uid('link-');next={...next,clips:next.clips.map(x=>rights.includes(x.id)?{...x,linkId}:x)};}
    rightIds.push(...rights);
  }
  return {doc:next,rightIds};
}
function slice(c:Clip,lo:number,hi:number,id=c.id):Clip {
  return {...c,id,start:lo,in:c.in+(lo-c.start)*rate(c),out:c.in+(hi-c.start)*rate(c)};
}
export function dropMedia(doc:Doc,media:MediaItem,track:TrackId,time:number,mode:DropMode):{doc:Doc;id:string}{
  const added=addClip(doc,media,track,time);
  if(mode==='fit')return added;
  const incoming={...added.doc.clips.find(c=>c.id===added.id)!,start:Math.max(0,time)};
  const start=incoming.start,end=clipEnd(incoming),len=clipLen(incoming);
  if(!Number.isFinite(start))throw Error('Invalid drop time');
  const willChange=(c:Clip)=>c.track===track&&clipEnd(c)>start+EPS&&(mode==='insert'||c.start<end-EPS);
  if(doc.clips.some(c=>c.linkId&&willChange(c)))throw Error('Unlink nearby video/audio before inserting or overwriting here.');
  const clips=doc.clips.flatMap(c=>{
    if(!willChange(c))return[c];
    if(mode==='insert'){
      if(c.start>=start-EPS)return[{...c,start:c.start+len}];
      return[(start-c.start>=MIN_CLIP?slice(c,c.start,start):null), (clipEnd(c)-start>=MIN_CLIP?{...slice(c,start,clipEnd(c),uid('c')),start:start+len}:null)].filter((x):x is Clip=>!!x);
    }
    const pieces:Clip[]=[];
    if(start-c.start>=MIN_CLIP)pieces.push(slice(c,c.start,start));
    if(clipEnd(c)-end>=MIN_CLIP)pieces.push(slice(c,end,clipEnd(c),pieces.length?uid('c'):c.id));
    return pieces;
  });
  return{doc:normalize({...doc,clips:[...clips,incoming]}),id:incoming.id};
}
export function slipTrim(doc:Doc,id:string,delta:number,duration:number):Doc{
  const c=doc.clips.find(x=>x.id===id);
  if(!c||c.text||still(c)||c.linkId||isLocked(doc,c.track)||!Number.isFinite(delta)||!Number.isFinite(duration))return doc;
  const change=Math.max(-c.in,Math.min(duration-c.out,delta*rate(c)));
  if(Math.abs(change)<EPS)return doc;
  return{...doc,clips:doc.clips.map(x=>x.id===id?{...x,in:x.in+change,out:x.out+change}:x)};
}
export function rollTrim(doc:Doc,id:string,side:'l'|'r',time:number,duration:Duration):Doc{
  const c=doc.clips.find(x=>x.id===id);
  if(!c||isLocked(doc,c.track)||!Number.isFinite(time))return doc;
  const others=trackClips(doc.clips,c.track,id);
  const left=side==='r'?c:others.find(x=>Math.abs(clipEnd(x)-c.start)<EPS);
  const right=side==='l'?c:others.find(x=>Math.abs(x.start-clipEnd(c))<EPS);
  if(!left||!right||left.linkId||right.linkId)return doc;
  const lr=rate(left),rr=rate(right),lo=Math.max(MIN_CLIP-clipLen(left),still(right)?-Infinity:-right.in/rr);
  const hi=Math.min(clipLen(right)-MIN_CLIP,(duration(left)-left.out)/lr);
  if(lo>hi)return doc;
  const change=Math.min(hi,Math.max(lo,time-right.start));
  if(Math.abs(change)<EPS)return doc;
  const nextIn=right.in+change*rr;
  const rightClip=nextIn<0&&still(right)?{...right,start:right.start+change,in:0,out:right.out-nextIn}:{...right,start:right.start+change,in:nextIn};
  return{...doc,clips:doc.clips.map(x=>x.id===left.id?{...x,out:x.out+change*lr}:x.id===right.id?rightClip:x)};
}
export function trimLinked(doc:Doc,id:string,side:'l'|'r',time:number,duration:Duration):Doc{
  const anchor=doc.clips.find(c=>c.id===id);
  if(!anchor||!editable(doc,anchor))return doc;
  const all=group(doc,anchor),edge=(c:Clip)=>side==='l'?c.start:clipEnd(c);
  const apply=(d:Doc,c:Clip,delta:number)=>side==='l'?trimStart(d,c.id,edge(c)+delta):trimEnd(d,c.id,edge(c)+delta,duration(c));
  let delta=time-edge(anchor);
  for(const c of all){const trial=apply(doc,c,delta).clips.find(x=>x.id===c.id)!;const achieved=edge(trial)-edge(c);delta=Math.sign(delta)!==Math.sign(achieved)?0:Math.sign(delta)*Math.min(Math.abs(delta),Math.abs(achieved));}
  return all.reduce((d,c)=>apply(d,c,delta),doc);
}
export function separateAudio(doc:Doc,id:string,media:MediaItem):{doc:Doc;audioId:string|null}{
  const c=doc.clips.find(x=>x.id===id);
  if(!c||c.mediaId!==media.id||!media.hasAudio||getTrack(doc,c.track)?.kind!=='video'||isLocked(doc,c.track)||c.audioDetached||c.linkId)return{doc,audioId:null};
  let d=doc;
  let lane=d.tracks.find(t=>t.kind==='audio'&&!t.locked&&!d.clips.some(x=>overlaps({...c,track:t.id},x)));
  if(!lane){d=addTrack(d,'audio');lane=d.tracks.find(t=>!doc.tracks.some(x=>x.id===t.id));}
  if(!lane)return{doc,audioId:null};
  const linkId=uid('link-'),audio:Clip={...c,id:uid('c'),track:lane.id,tf:undefined,text:undefined,audioDetached:undefined,linkId};
  const clips=d.clips.map(x=>x.id===id?{...x,audioDetached:true,linkId}:x);
  return{doc:{...d,clips:[...clips,audio]},audioId:audio.id};
}
export function canLink(doc:Doc,ids:readonly string[]):boolean{
  const clips=doc.clips.filter(c=>ids.includes(c.id));
  return clips.length===2&&clips.every(c=>!c.linkId&&!isLocked(doc,c.track))&&clips.some(c=>getTrack(doc,c.track)?.kind==='video')&&clips.some(c=>getTrack(doc,c.track)?.kind==='audio');
}
export function linkSelection(doc:Doc,ids:readonly string[]):Doc{
  if(!canLink(doc,ids))return doc;
  const linkId=uid('link-');return{...doc,clips:doc.clips.map(c=>ids.includes(c.id)?{...c,linkId}:c)};
}
export function unlinkSelection(doc:Doc,ids:readonly string[]):Doc{
  const selected=new Set(expandSelection(doc,ids));
  if(doc.clips.some(c=>selected.has(c.id)&&isLocked(doc,c.track))||!doc.clips.some(c=>selected.has(c.id)&&c.linkId))return doc;
  return{...doc,clips:doc.clips.map(c=>selected.has(c.id)&&c.linkId?{...c,linkId:undefined}:c)};
}

/** Speed changes maintain linked media synchronization and do not ripple one half of other pairs. */
export function setLinkedSpeed(doc:Doc,id:string,rate:number):Doc{
  const c=doc.clips.find(x=>x.id===id);
  if(!c||!editable(doc,c))return doc;
  const all=group(doc,c);
  if(all.some(x=>x.still||x.text))return doc;
  const next=all.reduce((d,x)=>setClipSpeed(d,x.id,rate),doc);
  return preservesLinkOffsets(doc,next.clips)?next:doc;
}
