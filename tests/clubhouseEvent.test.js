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
