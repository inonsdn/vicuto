import { expect,it } from 'vitest';
import { initialTracks,type Doc } from '../../src/types';
import { addMarker,updateMarker,removeMarker,nextEdit,parseTimecode,zoomFitIndex,MARKER_COLORS } from '../../src/lib/navigation';
const empty:Doc={tracks:initialTracks(),clips:[],length:60,range:null};
it('adds, sorts, edits and removes persistent timeline markers',()=>{
  const r=addMarker(empty,10),s=addMarker(r.doc,3);
  expect(s.doc.markers?.map(m=>m.time)).toEqual([3,10]);
  expect(addMarker(s.doc,3).doc).toBe(s.doc);
  const n=updateMarker(s.doc,r.id,{name:'Intro',color:MARKER_COLORS[1]});
  expect(n.markers?.[1].name).toBe('Intro');
  expect(n.markers?.[1].color).toBe(MARKER_COLORS[1]);
  expect(removeMarker(n,r.id).markers).toHaveLength(1);
});
it('navigates between marker and edit times',()=>{
  const d=addMarker({...empty,clips:[{id:'c',mediaId:'m',track:'V1',start:4,in:0,out:5,volumeDb:0,muted:false}]},6).doc;
  expect(nextEdit(d,0,1)).toBe(4);expect(nextEdit(d,4,1)).toBe(6);
  expect(nextEdit(d,6,1)).toBe(9);expect(nextEdit(d,9,-1)).toBe(6);
});
it('parses seconds and timecode and selects fitting zoom',()=>{
  expect(parseTimecode('01:02:03.125')).toBe(3723.125);
  expect(parseTimecode('1:10.5')).toBe(70.5);
  expect(parseTimecode('12.25')).toBe(12.25);
  expect(parseTimecode('1:99')).toBe(null);
  expect(parseTimecode('bad')).toBe(null);
  expect(zoomFitIndex([1,2,4,8],100,20)).toBe(2);
});
