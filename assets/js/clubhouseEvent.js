/** Optional CharlestonHacks partner handoff. Public event metadata only:
 * no attendee, profile, relationship, session or tracking data.
 */
const CLUBHOUSE = 'https://charlestonhacks.com/clubhouse/';
const BRAND = /^charleston[\s-]*hacks(?:$|[\s:–—-])/i;
const ORGANIZER = /^charleston[\s-]*hacks$/i;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,127}$/i;
const DEFAULT_DURATION = 2 * 60 * 60 * 1000; // same default as the Clubhouse calendar

// Keep this public-metadata rule in sync with Clubhouse's nearify-archive.js.
// Exact organizer/source evidence outranks the title. Imported Meetup
// descriptions also carry a first-line organizer label or an explicit
// organizer declaration; a passing mention elsewhere is not attribution.
const PARTNER_SOURCE = /^(?:meetup_charlestonhacks|charleston[\s-]*hacks(?: meetup)?)$/i;
const SOURCE_ATTRIBUTION = /^(?:\*\*)?charleston[ \t-]*hacks(?:\*\*)?(?:[ \t]+charleston[ \t-]*hacks)?(?:[ \t]*(?:\r?\n|:[ \t])|[ \t]+(?:is (?:bringing|hosting|organizing|presenting|inviting|proud to host|proud to present)|presents|hosts|invites|welcomes)\b)/i;

function officialMeetup(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && ['meetup.com', 'www.meetup.com'].includes(u.hostname)
      && !u.username && !u.password && /^\/charlestonhacks\/events\/\d+\/?$/i.test(u.pathname);
  } catch (_) { return false; }
}

export function isCharlestonHacksEvent(event) {
  if (!event) return false;
  const source = typeof event.source === 'string' ? event.source.trim() : '';
  if (PARTNER_SOURCE.test(source)) return true;
  // A known different Meetup source must not be treated as a partner event.
  if (/^meetup_/i.test(source)) return false;
  const organizers = [event.organizer_name, event.organizer, event.host, event.host_name];
  if (organizers.some(v => typeof v === 'string' && ORGANIZER.test(v.trim()))) return true;
  if ([event.source_url, event.external_url, event.registration_url].some(officialMeetup)) return true;
  return [event.name, event.slug].some(v => typeof v === 'string' && BRAND.test(v.trim()))
    || (typeof event.description === 'string' && SOURCE_ATTRIBUTION.test(event.description.trim()));
}

export function clubhouseReturnUrl(event, now = Date.now()) {
  if (!isCharlestonHacksEvent(event) || !ID.test(event.id || '')) return null;
  const start = Date.parse(event.starts_at);
  if (!Number.isFinite(start) || start > now) return null;
  const end = Date.parse(event.ends_at);
  // Don't show the after-event invitation as soon as the event starts.
  // Some imported events have no end time, so use the calendar's two-hour default.
  if (now < (Number.isFinite(end) && end > start ? end : start + DEFAULT_DURATION)) return null;
  const params = new URLSearchParams({ event: event.id.toLowerCase() });
  if (SLUG.test(event.slug || '')) params.set('slug', event.slug.toLowerCase());
  return CLUBHOUSE + '#' + params.toString();
}

export function renderClubhouseReturn(event, doc = document, now = Date.now()) {
  const panel = doc.getElementById('eventClubhouseReturn');
  const link = doc.getElementById('eventClubhouseLink');
  if (!panel || !link) return;
  const url = clubhouseReturnUrl(event, now);
  panel.hidden = !url;
  if (url) link.href = url;
  else link.removeAttribute('href');
}
