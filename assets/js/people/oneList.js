/**
 * One list of everyone you've met (docs/PRIVATE_CONNECTIONS_DESIGN.md §5).
 *
 * Three sources, merged and sorted newest first:
 *   standard — event relationships and claimed ghost saves (get_my_connections, get_saved_people)
 *   direct   — accepted rows in `connections` (QR/app connections), minus blocked
 *   private  — Your People handshakes kept in this browser (never sent to the server)
 *
 * Pure functions: no DOM, no network, so they can be tested.
 */

const time = (value) => {
  const t = typeof value === "number" ? value : Date.parse(value || "");
  return Number.isFinite(t) ? t : 0;
};

const otherSide = (edge, ownId) => (edge.requester_profile_id === ownId ? edge.addressee_profile_id : edge.requester_profile_id);

/** Accepted direct connections, without anyone either side has blocked. */
export function directPeople(ownId, acceptedEdges = [], blockedEdges = [], profiles = []) {
  const blocked = new Set(blockedEdges.map((e) => otherSide(e, ownId)));
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const seen = new Set();
  const rows = [];
  for (const edge of acceptedEdges) {
    const id = otherSide(edge, ownId);
    if (!id || id === ownId || blocked.has(id) || seen.has(id)) continue;
    const profile = byId.get(id);
    if (!profile) continue;
    seen.add(id);
    rows.push({ profile_id: id, name: profile.name, avatar_url: profile.avatar_url, connected_at: edge.updated_at });
  }
  return rows;
}

const PRIVATE_STATUS = {
  connected: (p) => (p.upgrade?.state === "asked-you" ? "Wants to connect your Nearify accounts"
    : p.via?.name ? `Introduced by ${p.via.name}`
      : p.met?.name ? `Met at ${p.met.name}` : "Met in person"),
  request: () => "Wants to connect with you",
  offered: (p) => (p.via?.name ? `${p.via.name} wants to introduce you` : "Introduction waiting"),
  sent: () => "Waiting for them to say yes",
  accepted: () => "Waiting for them to say yes",
};

/** Private people and notes from this browser's handshake state. */
export function privatePeople(state) {
  if (!state) return [];
  const rows = [];
  for (const [pub, p] of Object.entries(state.people || {})) {
    const describe = PRIVATE_STATUS[p.status];
    if (!describe || !p.card?.name) continue;
    rows.push({
      key: "p:" + pub,
      name: p.card.name,
      avatar_url: /^https:\/\//.test(p.card.avatar_url || "") ? p.card.avatar_url : null,
      meta: describe(p),
      needsYou: p.status === "request" || p.status === "offered" || p.upgrade?.state === "asked-you",
      standardProfile: p.standard || null,
      when: time(p.updatedAt ?? p.since),
    });
  }
  for (const [id, n] of Object.entries(state.notes || {})) {
    if (!n?.name) continue;
    rows.push({ key: "n:" + id, name: n.name, avatar_url: null, meta: n.where ? `Met: ${n.where}` : "Not on Nearify", needsYou: false, when: time(n.savedAt) });
  }
  return rows;
}

/**
 * Merge the three sources into one list of { kind, when, ... } entries.
 * A person who is both a standard and a direct connection appears once.
 * People waiting on you (private requests) come first, then newest first.
 */
export function mergePeople({ standard = [], direct = [], privateRows = [] }) {
  const entries = standard.map((conn) => ({
    kind: "standard",
    conn,
    when: time(conn.last_encounter_at || conn.confirmed_at || conn.created_at),
  }));
  const byProfile = new Map(entries.map((e) => [e.conn.profile_id, e]));
  for (const d of direct) {
    const existing = byProfile.get(d.profile_id);
    if (existing) {
      existing.conn = { ...existing.conn, direct: true };
      existing.when = Math.max(existing.when, time(d.connected_at));
      continue;
    }
    const entry = {
      kind: "standard",
      conn: { profile_id: d.profile_id, name: d.name, avatar_url: d.avatar_url, relationship_label: "direct", direct: true },
      when: time(d.connected_at),
    };
    byProfile.set(d.profile_id, entry);
    entries.push(entry);
  }
  for (const row of privateRows) {
    // Made Standard: the account connection already shows them once.
    if (row.standardProfile && byProfile.has(row.standardProfile)) continue;
    entries.push({ kind: "private", row, when: row.when });
  }
  return entries.sort((a, b) => {
    const waiting = Number(Boolean(b.row?.needsYou)) - Number(Boolean(a.row?.needsYou));
    return waiting || b.when - a.when;
  });
}
