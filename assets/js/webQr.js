// Resolve only supported Nearify QR routes. Never navigate to arbitrary scanned URLs.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function resolveWebQr(value) {
  try {
    const url = new URL(String(value).trim());
    if (url.username || url.password || url.port) return null;
    // A person's Your people (Handshakes) card: the invite lives in the #
    // part, which browsers never send to a server. Rebuild it from checked parts.
    if (url.protocol === 'https:' && ['nearify.org','www.nearify.org'].includes(url.hostname) && ['/handshake/','/handshake'].includes(url.pathname)) {
      if (url.search) return null;
      const p = new URLSearchParams(url.hash.slice(1));
      const keys = [...p.keys()];
      // b (building) and a (photo) are optional card fields; u (profile link) is
      // only on cards made before profile links moved behind both people's yes.
      if (keys.length !== new Set(keys).size || keys.some(k => !['v','k','r','n','b','a','u'].includes(k))) return null;
      const k = p.get('k') || '', r = p.get('r') || '', n = (p.get('n') || '').trim();
      if (p.get('v') !== '1' || !/^[A-Za-z0-9_-]{87}$/.test(k) || !/^[A-Za-z0-9_-]{43}$/.test(r) || !n || n.length > 40) return null;
      const card = new URLSearchParams({v:'1',k,r,n});
      // The handshake page cleans these again; pass on only https links and short text.
      const b = (p.get('b') || '').trim();
      if (b && b.length <= 80) card.set('b', b);
      const a = p.get('a') || '';
      if (/^https:\/\//.test(a) && a.length <= 1000) card.set('a', a);
      return '/handshake/#' + card;
    }
    if (url.hash) return null;
    if (url.protocol === 'beacon:' && url.hostname === 'event' && !url.search) {
      const event = url.pathname.slice(1);
      return UUID.test(event) ? `/join/?event=${encodeURIComponent(event)}&web=1` : null;
    }
    if (url.protocol !== 'https:' || !['nearify.org','www.nearify.org'].includes(url.hostname) || url.port) return null;
    if (['/join/', '/join', '/join/index.html'].includes(url.pathname)) {
      for(const key of ['event','profile','guest'])if(url.searchParams.getAll(key).length>1)return null;
      const event = url.searchParams.get('event');
      const guest = url.searchParams.get('guest');
      const profile = url.searchParams.get('profile');
      if (!UUID.test(event || '') || (url.searchParams.has('guest') && !/^[a-f0-9]{64}$/.test(guest||'')) || (url.searchParams.has('profile') && !UUID.test(profile||'')) || (url.searchParams.has('guest') && url.searchParams.has('profile'))) return null;
      const clean = new URLSearchParams({event,web:'1'});
      if (guest) clean.set('guest',guest);
      if (profile) clean.set('profile',profile);
      return '/join/?' + clean;
    }
    // Short-lived profile QR: 32 random hex characters, resolved by the profile page.
    const profileCode = url.pathname.match(/^\/p\/([0-9a-f]{32})\/?$/);
    if (profileCode && !url.search) return `/p/${profileCode[1]}/`;
    const profilePath = url.pathname.match(/^\/profile\/([^/?#]+)\/?$/);
    if (profilePath && UUID.test(profilePath[1]) && !url.search) {
      return `/profile/${profilePath[1]}/`;
    }
    if (url.pathname === '/events/event.html') {
      const id = url.searchParams.get('id');
      const slug = url.searchParams.get('slug');
      if (id && UUID.test(id)) return '/events/event.html?' + new URLSearchParams({id,web:'1'});
      if (slug && /^[a-z0-9][a-z0-9_-]{0,199}$/i.test(slug)) return '/events/event.html?' + new URLSearchParams({slug,web:'1'});
    }
  } catch (_) { /* Invalid QR data is displayed as an error, never evaluated. */ }
  return null;
}

// Sharing a person and sharing an event are different actions. Event-bound
// connections must never be silently recorded against the caller's current event.
export function classifyWebQr(value, currentEventId) {
  const route = resolveWebQr(value);
  if (!route) return {kind:'invalid'};
  if (route.startsWith('/handshake/')) return {kind:'handshake',route};
  if (route.startsWith('/p/')) return {kind:'profile_code',value:route.slice(3,35),route};
  const url = new URL(route, 'https://nearify.org');
  const profilePath = url.pathname.match(/^\/profile\/([0-9a-f-]{36})\/$/i);
  if (profilePath && UUID.test(profilePath[1])) return {kind:'profile',value:profilePath[1],route};
  const eventId = url.searchParams.get('event');
  const guest = url.searchParams.get('guest');
  const profile = url.searchParams.get('profile');
  if (!guest && !profile) return {kind:'event',route};
  if (eventId.toLowerCase() !== String(currentEventId).toLowerCase()) return {kind:'different_event',route};
  return {kind:guest ? 'guest' : 'member',value:guest || profile,route};
}
