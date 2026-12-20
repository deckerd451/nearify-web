import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { clubhouseReturnUrl, isCharlestonHacksEvent, renderClubhouseReturn } from '../assets/js/clubhouseEvent.js';

const id = '5b36eeb2-2d37-4d0e-b357-bdb7d0752144';
const event = { id, name: 'Show & Tell', slug: 'charlestonhacks-show-and-tell', starts_at: '2026-12-20T20:00:00Z', ends_at: '2026-12-20T22:00:00Z' };
const now = iso => Date.parse(iso);

describe('CharlestonHacks event return to Clubhouse', () => {
  it('recognizes explicit branding, not an unrelated event mentioning Charleston', () => {
    expect(isCharlestonHacksEvent(event)).toBe(true);
    expect(isCharlestonHacksEvent({ name: 'CharlestonHacks Presents: Show & Tell' })).toBe(true);
    expect(isCharlestonHacksEvent({ name: 'Meetup', organizer_name: 'Charleston Hacks' })).toBe(true);
    expect(isCharlestonHacksEvent({ name: 'Charleston Tech Meetup', slug: 'show-and-tell', description: 'CharlestonHacks' })).toBe(false);
  });
  it('recognizes real imported Show & Tell metadata and exact organizer sources', () => {
    const imported = { ...event, slug: 'show-tell-2026-11-17', name: 'Show & Tell', description: 'CharlestonHacks is bringing creatives, technologists, entrepreneurs, builders, designers, artists, and curious people together' };
    expect(clubhouseReturnUrl(imported, now('2026-12-21T00:00:00Z'))).toContain('#event=' + id);
    expect(isCharlestonHacksEvent({ name: 'HarborHack 2026', description: 'CharlestonHacks presents HarborHack 2026' })).toBe(true);
    expect(isCharlestonHacksEvent({ name: 'Show & Tell', source: 'meetup_charlestonhacks' })).toBe(true);
    expect(isCharlestonHacksEvent({ name: 'Creatives + Tech', description: 'CharlestonHacks\nInspired by conversations' })).toBe(true);
    expect(isCharlestonHacksEvent({ name: 'Other', source_url: 'https://www.meetup.com/charlestonhacks/events/317477137/' })).toBe(true);
    expect(isCharlestonHacksEvent({ name: 'Other', source_url: 'https://example.com/charlestonhacks/events/317477137/' })).toBe(false);
    expect(isCharlestonHacksEvent({ name: 'Other', description: 'TechYeet invites CharlestonHacks members to attend' })).toBe(false);
    expect(isCharlestonHacksEvent({ name: 'Other', description: 'CharlestonHacks fans are welcome.' })).toBe(false);
    expect(isCharlestonHacksEvent({ ...imported, source: 'meetup_techyeet' })).toBe(false);
  });
  it('places the public invitation ahead of the sign-in gate inside event details', () => {
    const html = readFileSync(new URL('../events/event.html', import.meta.url), 'utf8');
    expect(html.indexOf('id="eventClubhouseReturn"')).toBeGreaterThan(html.indexOf('id="eventHeroCopy"'));
    expect(html.indexOf('id="eventClubhouseReturn"')).toBeLessThan(html.indexOf('id="eventIntelSignInGate"'));
    expect(html).toMatch(/id="eventClubhouseReturn"[^>]* hidden/);
  });
  it('shows the return only when an event has ended', () => {
    expect(clubhouseReturnUrl(event, now('2026-12-20T19:59:00Z'))).toBeNull();
    expect(clubhouseReturnUrl(event, now('2026-12-20T21:59:59Z'))).toBeNull();
    expect(clubhouseReturnUrl(event, now('2026-12-20T22:00:00Z'))).toBe('https://charlestonhacks.com/clubhouse/#event=' + id + '&slug=charlestonhacks-show-and-tell');
    expect(clubhouseReturnUrl({ ...event, ends_at: null }, now('2026-12-20T21:30:00Z'))).toBeNull();
    expect(clubhouseReturnUrl({ ...event, ends_at: null }, now('2026-12-20T22:30:00Z'))).toContain('#event=' + id);
  });
  it('exchanges public IDs only, never attendance or profile metadata', () => {
    const url = clubhouseReturnUrl({ ...event, guest_token: 'PRIVATE', user_id: 'PRIVATE', attendees: ['PRIVATE'], email: 'PRIVATE' }, now('2026-12-21T00:00:00Z'));
    expect(url).not.toContain('PRIVATE');
    expect(new URL(url).search).toBe('');
    expect(clubhouseReturnUrl({ ...event, id: 'not-an-id' }, now('2026-12-21T00:00:00Z'))).toBeNull();
    expect(clubhouseReturnUrl({ ...event, name: 'Other event', slug: 'other-event' }, now('2026-12-21T00:00:00Z'))).toBeNull();
    expect(clubhouseReturnUrl({ ...event, starts_at: null }, now('2026-12-21T00:00:00Z'))).toBeNull();
  });
  it('keeps the optional link hidden unless the metadata qualifies', () => {
    const panel = { hidden: true };
    const link = { href: '', removeAttribute() { this.href = ''; } };
    const doc = { getElementById: id => id === 'eventClubhouseReturn' ? panel : link };
    renderClubhouseReturn(event, doc, now('2026-12-21T00:00:00Z'));
    expect(panel.hidden).toBe(false);
    expect(link.href).toContain('#event=' + id);
    renderClubhouseReturn(event, doc, now('2026-12-20T20:30:00Z'));
    expect(panel.hidden).toBe(true);
    expect(link.href).toBe('');
  });
});
