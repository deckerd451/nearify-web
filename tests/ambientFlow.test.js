import {describe,it,expect} from 'vitest';
import fs from 'node:fs';
import {resolveWebQr} from '../assets/js/webQr.js';
import {chooseAmbientHome,previewHomeContext} from '../assets/js/ambientHomePolicy.js';
const routes=JSON.parse(fs.readFileSync(new URL('./fixtures/nearify-qr-contract.json',import.meta.url),'utf8'));
describe('shared web/iOS QR route contract',()=>{
 for(const row of routes)it('classifies '+row.kind+' '+row.url.slice(-30),()=>{
  const path=resolveWebQr(row.url);
  if(row.kind==='invalid'){expect(path).toBeNull();return;}
  const url=new URL(path,'https://nearify.org');
  if(row.kind==='profile'){
   expect(url.pathname).toBe('/profile/22222222-2222-4222-8222-222222222222/');
   expect(url.search).toBe('');
  }else{
   expect(url.searchParams.get('web')).toBe('1');
   expect(url.searchParams.has('guest')?'guest':url.searchParams.has('profile')?'member':'event').toBe(row.kind);
  }
 });
});
const now=Date.now(), id='person';
const context={profile_id:id,note:'Private',can_message:true,updated_at:new Date(now-1000).toISOString()};
const ready={ready:true,inbox:{threads:[],requests:[],detail_requests:[]},contexts:[],extras:{dismissed_people:[],review:null},now};
describe('one useful Home action',()=>{
 it('prioritizes an unread message even when other reads fail',()=>expect(chooseAmbientHome({...ready,ready:false,inbox:{threads:[{id:'thread',unread:true}]}}).kind).toBe('unread'));
 it('prioritizes invitation and sharing review over optional event review',()=>{
  expect(chooseAmbientHome({...ready,inbox:{requests:[{profile_id:id}]},extras:{review:{event_id:'event'}}}).kind).toBe('invitation');
  expect(chooseAmbientHome({...ready,inbox:{detail_requests:[{profile_id:id}]},extras:{review:{}}}).kind).toBe('details');
 });
 it('leads with a specific saved reminder before a generic review prompt',()=>expect(chooseAmbientHome({...ready,contexts:[context],extras:{review:{event_id:'event'}}}).kind).toBe('context'));
 it('keeps review reachable when no relevant private reminder exists',()=>expect(chooseAmbientHome({...ready,extras:{review:{event_id:'event'}}}).kind).toBe('review'));
 it('does not manufacture an all-clear on failed optional reads',()=>expect(chooseAmbientHome({...ready,ready:false,event:{id:'event'}}).kind).toBe('unavailable'));
 it('uses context before an event, and suppresses sent/snoozed/hidden/completed context',()=>{
  expect(chooseAmbientHome({...ready,contexts:[context],event:{id:'event'}}).kind).toBe('context');
  for(const patch of [{latest_outbound_at:new Date(now).toISOString()},{snoozed_until:new Date(now+1000).toISOString()},{intention_completed:true}])expect(chooseAmbientHome({...ready,contexts:[{...context,...patch}]}).kind).toBe('idle');
  expect(chooseAmbientHome({...ready,contexts:[context],extras:{dismissed_people:[id]}}).kind).toBe('idle');
 });
 it('uses a known event when no follow-up is pending',()=>expect(chooseAmbientHome({...ready,event:{id:'event'}}).kind).toBe('event'));
 it('keeps a verified empty state quiet',()=>expect(chooseAmbientHome(ready)).toEqual({kind:'idle'}));
});

describe('a readable first-screen reminder',()=>{
 it('preserves a short real detail',()=>expect(previewHomeContext('  Ask about the project.  ')).toBe('Ask about the project.'));
 it('bounds long notes without fabricating a summary',()=>{const note='Remember the conversation about a community project. '.repeat(20);const preview=previewHomeContext(note);expect(preview.length).toBeLessThanOrEqual(181);expect(preview.endsWith('…')).toBe(true);expect(note.startsWith(preview.slice(0,-1))).toBe(true);});
});
