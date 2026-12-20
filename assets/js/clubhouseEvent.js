/** Optional CharlestonHacks partner handoff. Public event metadata only:
 * no attendee, profile, relationship, session or tracking data.
 */
const CLUBHOUSE = 'https://charlestonhacks.com/clubhouse/';
const BRAND = /^charleston[\s-]*hacks(?:$|[\s:–—-])/i;
const ORGANIZER = /^charleston[\s-]*hacks$/i;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,127}$/i;
const DEFAULT_DURATION = 2 * 60 * 60 * 1000; // same default as the Clubhouse calendar

export function isCharlestonHacksEvent(event) {
  if (!event) return false;
  return [event.organizer_name, event.organizer, event.host, event.host_name, event.source]
    .some(value => typeof value === 'string' && ORGANIZER.test(value.trim()))
    || [event.name, event.slug].some(value => typeof value === 'string' && BRAND.test(value.trim()));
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
