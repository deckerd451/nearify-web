import { describe, expect, it } from 'vitest';
import { resolveWebQr, classifyWebQr } from '../assets/js/webQr.js';
import fs from 'node:fs';
const event='11111111-1111-4111-8111-111111111111';
const profile='22222222-2222-4222-8222-222222222222';
describe('browser QR routing',()=>{
 it('accepts the shared QR contract fixture in the browser',()=>{
  const routes=JSON.parse(fs.readFileSync(new URL('./fixtures/nearify-qr-contract.json',import.meta.url),'utf8'));
  for(const item of routes){
   const route=resolveWebQr(item.url);
   if(item.kind==='invalid') expect(route).toBeNull();
   else expect(route).not.toBeNull();
   if(item.kind==='profile') expect(classifyWebQr(item.url,'no-event')).toMatchObject({kind:'profile'});
  }
 });
 it('keeps personal and guest links in the browser and preserves their target',()=>{
  const member=new URL(resolveWebQr(`https://nearify.org/join/?event=${event}&profile=${profile}`),'https://nearify.org');
  expect(member.searchParams.get('web')).toBe('1');
  expect(member.searchParams.get('profile')).toBe(profile);
  const guest=new URL(resolveWebQr(`https://nearify.org/join/?event=${event}&guest=${'a'.repeat(64)}`),'https://nearify.org');
  expect(guest.searchParams.get('guest')).toBe('a'.repeat(64));
  expect(guest.searchParams.get('web')).toBe('1');
 });
 it('opens persistent profile QR links without requiring event context',()=>{
  const url=`https://nearify.org/profile/${profile}/`;
  expect(resolveWebQr(url)).toBe(`/profile/${profile}/`);
  expect(classifyWebQr(url, event)).toEqual({kind:'profile',value:profile,route:`/profile/${profile}/`});
  expect(resolveWebQr(`https://nearify.org/profile/not-a-uuid/`)).toBeNull();
  expect(resolveWebQr(`https://nearify.org/profile/${profile}/?token=secret`)).toBeNull();
 });
 it('converts the supported legacy event scheme to a web route',()=>{
  expect(resolveWebQr(`beacon://event/${event}`)).toBe(`/join/?event=${event}&web=1`);
 });
 it('opens event detail QRs using their ID or slug',()=>{
  expect(resolveWebQr(`https://nearify.org/events/event.html?id=${event}`)).toContain('web=1');
  expect(resolveWebQr('https://nearify.org/events/event.html?slug=happy-hour')).toBe('/events/event.html?slug=happy-hour&web=1');
 });
 it.each([
  'javascript:alert(1)','https://evil.example/join/?event='+event,
  'https://nearify.org.evil.example/join/?event='+event,
  'https://user:pass@nearify.org/join/?event='+event,
  'https://nearify.org:444/join/?event='+event,
  'https://nearify.org/join/?event=not-an-id',
  'https://nearify.org/join/?event='+event+'&guest=short',
  'https://nearify.org/join/?event='+event+'&guest='+'a'.repeat(64)+'&profile='+profile,
  'beacon://auth?token=secret','https://nearify.org/join/?event='+event+'#secret',
 ])('rejects unsupported or unsafe QR targets: %s',value=>expect(resolveWebQr(value)).toBeNull());
 it('drops unneeded query values rather than forwarding credentials',()=>{
  expect(resolveWebQr(`https://nearify.org/join/?event=${event}&token=secret`)).not.toContain('secret');
 });
 it('keeps both Apple association responses identical with web exclusions first',()=>{
  const association=JSON.parse(fs.readFileSync(new URL('../.well-known/apple-app-site-association',import.meta.url),'utf8'));
  expect(JSON.parse(fs.readFileSync(new URL('../apple-app-site-association',import.meta.url),'utf8'))).toEqual(association);
  const rules=association.applinks.details[0].components;
  for(const path of ['/join/*','/events/*','/profile/*','/p/*']){
   const exclusion=rules.findIndex(rule=>rule['/']===path&&rule.exclude);
   const app=rules.findIndex(rule=>rule['/']===path&&!rule.exclude);
   expect(exclusion).toBeGreaterThanOrEqual(0);
   expect(exclusion).toBeLessThan(app);
   expect(rules[exclusion]['?']).toEqual({web:'1'});
  }
 });
});


describe('event-bound guest scanning',()=>{
 const otherEvent='44444444-4444-4444-8444-444444444444';
 it('recognizes a personal QR for another event without rewriting its event',()=>{
  const result=classifyWebQr(`https://nearify.org/join/?event=${otherEvent}&profile=${profile}`,event);
  expect(result.kind).toBe('different_event');
  const target=new URL(result.route,'https://nearify.org');
  expect(target.searchParams.get('event')).toBe(otherEvent);
  expect(target.searchParams.get('profile')).toBe(profile);
  expect(target.searchParams.get('web')).toBe('1');
 });
 it('recognizes guest QRs for another event',()=>{
  expect(classifyWebQr(`https://nearify.org/join/?event=${otherEvent}&guest=${'a'.repeat(64)}`,event).kind).toBe('different_event');
 });
 it('accepts the same personal QR formats as the standalone scanner',()=>{
  expect(classifyWebQr(`https://nearify.org/join/index.html?event=${event}&profile=${profile}`,event)).toMatchObject({kind:'member',value:profile});
 });
 it('distinguishes event-only codes from personal codes',()=>{
  expect(classifyWebQr(`beacon://event/${event}`,event).kind).toBe('event');
 });
 it('still rejects unrelated hosts',()=>{
  expect(classifyWebQr(`https://evil.example/join/?event=${event}&profile=${profile}`,event)).toEqual({kind:'invalid'});
 });
});

describe('Your people (Handshakes) codes in the Scan QR button', () => {
  const k = 'A'.repeat(87), r = 'b'.repeat(43);
  const code = (extra = '') => `https://nearify.org/handshake/#v=1&k=${k}&r=${r}&n=Maya%20Rivera${extra}`;
  it('opens a valid card code on the Your people page, rebuilt from checked parts', () => {
    expect(resolveWebQr(code())).toBe(`/handshake/#v=1&k=${k}&r=${r}&n=Maya+Rivera`);
    expect(classifyWebQr(code(), 'x')).toEqual({ kind: 'handshake', route: `/handshake/#v=1&k=${k}&r=${r}&n=Maya+Rivera` });
  });
  it.each([
    'https://nearify.org/handshake/',
    `https://nearify.org/handshake/?x=1#v=1&k=${'A'.repeat(87)}&r=${'b'.repeat(43)}&n=Maya`,
    `https://evil.example/handshake/#v=1&k=${'A'.repeat(87)}&r=${'b'.repeat(43)}&n=Maya`,
    `https://nearify.org/handshake/#v=2&k=${'A'.repeat(87)}&r=${'b'.repeat(43)}&n=Maya`,
    `https://nearify.org/handshake/#v=1&k=short&r=${'b'.repeat(43)}&n=Maya`,
    `https://nearify.org/handshake/#v=1&k=${'A'.repeat(87)}&r=${'b'.repeat(43)}&n=`,
    `https://nearify.org/handshake/#v=1&k=${'A'.repeat(87)}&r=${'b'.repeat(43)}&n=Maya&evil=1`,
    `https://nearify.org/handshake/#v=1&v=1&k=${'A'.repeat(87)}&r=${'b'.repeat(43)}&n=Maya`,
    `https://nearify.org/handshake/#v=1&k=${'A'.repeat(87)}&r=${'b'.repeat(43)}&n=${'x'.repeat(41)}`,
  ])('rejects %s', (bad) => {
    expect(resolveWebQr(bad)).toBeNull();
  });
});

describe('web cards with optional fields', () => {
  const k = 'A'.repeat(87), r = 'b'.repeat(43);
  it('accepts a card with a building and photo, passing them on', () => {
    const url = `https://nearify.org/handshake/#v=1&k=${k}&r=${r}&n=Descartes&b=Innovation+Hub&a=${encodeURIComponent('https://cdn.example.org/d.jpg')}`;
    const route = resolveWebQr(url);
    expect(route).not.toBeNull();
    const p = new URLSearchParams(route.split('#')[1]);
    expect(p.get('b')).toBe('Innovation Hub');
    expect(p.get('a')).toBe('https://cdn.example.org/d.jpg');
  });
  it('accepts older cards that still carry a profile link, but drops it', () => {
    const url = `https://nearify.org/handshake/#v=1&k=${k}&r=${r}&n=Descartes&u=${encodeURIComponent('https://nearify.org/profile/abc/')}`;
    const route = resolveWebQr(url);
    expect(route).not.toBeNull();
    expect(route).not.toContain('profile');
  });
  it('drops unsafe photo links', () => {
    const url = `https://nearify.org/handshake/#v=1&k=${k}&r=${r}&n=Descartes&a=${encodeURIComponent('javascript:alert(1)')}`;
    expect(new URLSearchParams(resolveWebQr(url).split('#')[1]).has('a')).toBe(false);
  });
});

describe('short-lived profile QR codes', () => {
  const code = '0123456789abcdef0123456789abcdef';
  it('routes /p/<code>/ to the profile page resolver', () => {
    expect(resolveWebQr(`https://nearify.org/p/${code}/`)).toBe(`/p/${code}/`);
    expect(resolveWebQr(`https://www.nearify.org/p/${code}`)).toBe(`/p/${code}/`);
    expect(classifyWebQr(`https://nearify.org/p/${code}/`, 'x')).toEqual({ kind: 'profile_code', value: code, route: `/p/${code}/` });
  });
  it.each([
    `http://nearify.org/p/${code}/`,
    `https://evil.example/p/${code}/`,
    `https://nearify.org/p/${code}/?x=1`,
    `https://nearify.org/p/${code}/#x`,
    `https://nearify.org/p/${code.toUpperCase()}/`,
    `https://nearify.org/p/short/`,
    `https://nearify.org/p/${code}/extra`,
  ])('rejects %s', (bad) => {
    expect(resolveWebQr(bad)).toBeNull();
  });
});


describe('passkeys in the iOS app', () => {
  it('lets Nearify iOS use nearify.org passkeys (webcredentials) in both association files', async () => {
    const fs = await import('node:fs');
    for (const file of ['../apple-app-site-association', '../.well-known/apple-app-site-association']) {
      const aasa = JSON.parse(fs.readFileSync(new URL(file, import.meta.url), 'utf8'));
      expect(aasa.webcredentials.apps).toEqual(aasa.applinks.details[0].appIDs);
    }
  });
});
