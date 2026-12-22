import type { Clip,Doc,Track,TrackKind } from '../types';
import { expandSelection } from './editing';
import { addTrack,clipEnd,clipLen,contentEnd,isLocked,MIN_CLIP,normalize,uid } from './timeline';

const EPS=1e-8;
const MAX_DEPTH=32;
type TransitionLike={leftId:string;rightId:string;kind:string;duration:number};
const transitions=(doc:Doc)=>(doc as Doc&{transitions?:TransitionLike[]}).transitions??[];
const withTransitions=(doc:Doc,items:TransitionLike[])=>({...doc,transitions:items}) as Doc;
export const compoundDuration=(doc:Doc)=>Math.max(MIN_CLIP,contentEnd(doc.clips));

export function canCompound(doc:Doc,ids:string[]):boolean{
  const selected=new Set(expandSelection(doc,ids)),clips=doc.clips.filter(c=>selected.has(c.id));
  return clips.length>=2&&clips.every(c=>!isLocked(doc,c.track))&&!transitions(doc).some(t=>selected.has(t.leftId)!==selected.has(t.rightId));
}
export function makeCompound(doc:Doc,ids:string[],name='Compound clip'):{doc:Doc;id:string|null}{
  if(!canCompound(doc,ids))return{doc,id:null};
  const wanted=new Set(expandSelection(doc,ids));
  const clips=doc.clips.filter(c=>wanted.has(c.id));
  const start=Math.min(...clips.map(c=>c.start)),end=Math.max(...clips.map(clipEnd));
  const usedTracks=new Set(clips.map(c=>c.track));
  const tracks=doc.tracks.filter(t=>usedTracks.has(t.id));
  const kind:TrackKind=tracks.every(t=>t.kind==='audio')?'audio':'video';
  const rest=doc.clips.filter(c=>!wanted.has(c.id));
  // Reuse the highest selected compatible track only if the bounding interval is free.
  // Otherwise create a new compound lane, leaving every unselected clip untouched.
  let d=doc;
  let lane=tracks.length===1?tracks.find(t=>t.kind===kind&&!rest.some(c=>c.track===t.id&&c.start<end-EPS&&clipEnd(c)>start+EPS)):undefined;
  const reuse=!!lane;
  if(!lane){
    d=addTrack(doc,kind);
    lane=d.tracks.find(t=>!doc.tracks.some(x=>x.id===t.id));
    if(lane){
      const created={...lane,solo:tracks.some(t=>t.solo)};
      const reordered=doc.tracks.slice();
      const first=doc.tracks.findIndex(t=>usedTracks.has(t.id));
      reordered.splice(first,0,created);
      d={...d,tracks:reordered};
      lane=created;
    }
  }
  if(!lane)return{doc,id:null};
  const child=withTransitions({...doc,tracks:tracks.map(t=>({...t,locked:false,...(reuse?{muted:false,hidden:false,solo:false}:{})})),clips:clips.map(c=>({...c,start:c.start-start})),length:Math.max(10,Math.ceil(end-start)),range:null,markers:[]},transitions(doc).filter(t=>wanted.has(t.leftId)&&wanted.has(t.rightId)));
  const id=uid('compound-');
  const wrapper:Clip={id,mediaId:'',track:lane.id,start,in:0,out:end-start,volumeDb:0,muted:false,compound:{name,doc:child}};
  return{doc:normalize(withTransitions({...d,clips:[...rest,wrapper]},transitions(doc).filter(t=>!wanted.has(t.leftId)&&!wanted.has(t.rightId)))),id};
}

/** Resolve a breadcrumb; null if undo removed a parent wrapper. */
export function nestedDoc(root:Doc,path:readonly string[]):Doc|null{
  let d=root;
  for(const id of path){const child=d.clips.find(c=>c.id===id)?.compound?.doc;if(!child)return null;d=child;}
  return d;
}
export function replaceNested(root:Doc,path:readonly string[],next:Doc):Doc|null{
  if(!path.length)return next;
  const c=root.clips.find(x=>x.id===path[0]);
  if(!c?.compound||isLocked(root,c.track))return null;
  const child=replaceNested(c.compound.doc,path.slice(1),next);
  if(!child)return null;
  if(child===c.compound.doc)return root;
  const oldDuration=compoundDuration(c.compound.doc), newDuration=compoundDuration(child);
  // An untrimmed wrapper grows with its sequence. A cropped wrapper retains its window.
  const out=c.out>=oldDuration-EPS?newDuration:Math.min(c.out,newDuration);
  const inPoint=Math.max(0,Math.min(c.in,out-MIN_CLIP));
  const changed={...c,in:inPoint,out,compound:{...c.compound,doc:child}};
  if(root.clips.some(x=>x.id!==c.id&&x.track===c.track&&changed.start<clipEnd(x)-EPS&&clipEnd(changed)>x.start+EPS))return null;
  return normalize({...root,clips:root.clips.map(x=>x.id===c.id?changed:x)});
}
export function renameCompound(doc:Doc,id:string,name:string):Doc{
  const c=doc.clips.find(x=>x.id===id),clean=name.trim().slice(0,80);
  if(!c?.compound||!clean||isLocked(doc,c.track)||clean===c.compound.name)return doc;
  return{...doc,clips:doc.clips.map(x=>x.id===id?{...x,compound:{...c.compound!,name:clean}}:x)};
}
export function leafClips(doc:Doc):Clip[]{
  return doc.clips.flatMap(c=>c.compound?leafClips(c.compound.doc):[c]);
}

/** Render a nested clip's time window as independent source clips on private lanes.
 * IDs are qualified by parent clip so copied or split compounds never share render state.
 * Mute/solo/hide is evaluated independently per sequence and combined with outer controls. */
export function flattenCompounds(doc:Doc):Doc{
  if(!doc.clips.some(c=>c.compound))return doc;
  const clips:Clip[]=[],tracks:Track[]=[],fx:TransitionLike[]=[];
  const walk=(d:Doc,prefix:string,offset:number,lo:number,hi:number,muted:boolean,hidden:boolean,gain:number,depth:number)=>{
    if(depth>MAX_DEPTH)return;
    const solo=d.tracks.some(t=>t.kind!=='text'&&t.solo);
    const outputIds=new Set<string>();
    for(const tr of d.tracks){
      const trackId=prefix+tr.id,trackMuted=muted||tr.muted||(solo&&!tr.solo),trackHidden=hidden||tr.hidden;
      tracks.push({...tr,id:trackId,muted:trackMuted,solo:false,hidden:trackHidden});
      for(const c of d.clips.filter(x=>x.track===tr.id)){
        const a=Math.max(lo,c.start),b=Math.min(hi,clipEnd(c));
        if(b-a<EPS)continue;
        const id=prefix+c.id;
        if(c.compound){
          const childLo=c.in+a-c.start,childHi=c.in+b-c.start;
          walk(c.compound.doc,id+'/',offset+c.start-c.in,childLo,childHi,trackMuted||c.muted,trackHidden,gain+c.volumeDb,depth+1);
        }else{
          const rate=(c.out-c.in)/clipLen(c);
          clips.push({...c,id,track:trackId,start:offset+a,in:c.in+(a-c.start)*rate,out:c.in+(b-c.start)*rate,volumeDb:c.volumeDb+gain});
          outputIds.add(c.id);
        }
      }
    }
    for(const t of transitions(d))if(outputIds.has(t.leftId)&&outputIds.has(t.rightId))fx.push({...t,leftId:prefix+t.leftId,rightId:prefix+t.rightId});
  };
  walk(doc,'',0,0,Infinity,false,false,0,0);
  return withTransitions({...doc,tracks,clips},fx);
}
