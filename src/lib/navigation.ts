import type { Doc, TimelineMarker } from '../types';
import { clipEnd, timelineLength, uid } from './timeline';

export const MARKER_COLORS=['#f6b73c','#60a5fa','#34d399','#f472b6','#a78bfa','#f87171'];
export function addMarker(doc:Doc,time:number):{doc:Doc;id:string}{
  const markers=doc.markers??[];
  const t=Math.min(timelineLength(doc),Math.max(0,time));
  if(!Number.isFinite(t))throw new Error('Invalid marker time');
  const existing=markers.find(m=>Math.abs(m.time-t)<1e-5);
  if(existing)return {doc,id:existing.id};
  const id=uid('marker-');
  const marker:TimelineMarker={id,time:t,name:'Marker '+(markers.length+1),color:MARKER_COLORS[0]};
  return{doc:{...doc,markers:[...markers,marker].sort((a,b)=>a.time-b.time)},id};
}
export function updateMarker(doc:Doc,id:string,patch:Partial<Pick<TimelineMarker,'name'|'color'>>):Doc{
  const marker=doc.markers?.find(m=>m.id===id);
  if(!marker)return doc;
  const next={...marker,...patch};
  next.name=next.name.trim().slice(0,80)||'Marker';
  if(!MARKER_COLORS.includes(next.color))next.color=marker.color;
  if(next.name===marker.name&&next.color===marker.color)return doc;
  return{...doc,markers:doc.markers!.map(m=>m.id===id?next:m)};
}
export function removeMarker(doc:Doc,id:string):Doc{
  return doc.markers?.some(m=>m.id===id)?{...doc,markers:doc.markers.filter(m=>m.id!==id)}:doc;
}
export function navigationPoints(doc:Doc):number[]{
  const length=timelineLength(doc);
  return [...new Set([0,length,...doc.clips.flatMap(c=>[c.start,clipEnd(c)]),...(doc.markers??[]).map(m=>m.time)])].filter(t=>t>=0&&t<=length).sort((a,b)=>a-b);
}
export function nextEdit(doc:Doc,playhead:number,dir:1|-1):number{
  const pts=navigationPoints(doc);
  return dir===1?pts.find(t=>t>playhead+1e-5)??pts.at(-1)!:pts.filter(t=>t<playhead-1e-5).at(-1)??0;
}
export function parseTimecode(value:string):number|null{
  const v=value.trim();
  if(!/^\d+(?::\d{1,2}){0,2}(?:\.\d{1,3})?$/.test(v))return null;
  const n=v.split(':').map(Number);
  if(n.slice(1).some(x=>x>=60))return null;
  const result=n.reduce((total,x)=>total*60+x,0);
  return Number.isFinite(result)?result:null;
}
export function zoomFitIndex(zooms:number[],width:number,duration:number):number{
  const maximum=Math.max(0,width)/Math.max(1,duration);
  const i=zooms.findLastIndex(z=>z<=maximum+1e-8);
  return Math.max(0,i);
}
