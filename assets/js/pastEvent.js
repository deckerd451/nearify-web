/**
 * The page of an event that is over: who you met there, and what's next.
 *
 * Who you met comes from two places: what Nearify recorded, and the people you
 * noted meeting there when connecting by QR ("Met at …"). The second lives in
 * this browser and in the account's sealed copy; it is only ever read here.
 */
import { loadState, vaultLink } from "./handshake/store.js?v=20261230-signout1";
import { exportState, mergeContent, openContent } from "./handshake/vault.js?v=20261221-vault1";
import { renderIntelCard } from "./intelligence.js?v=20261230-past2";
import { hasEnded, isHappening } from "./eventTime.js?v=20261230-met1";

const PROFILE_URL = /^https:\/\/nearify\.org\/profile\/([0-9a-f-]{36})\/?$/i;

/** Private people noted as met at this event. Requests and introductions aren't meetings yet. */
export function privatePeopleMetAt(people, eventId) {
  const id = String(eventId || "").toLowerCase();
  return Object.values(people || {})
    .filter((p) => p?.card?.name && p.met?.event === id && (p.status === "connected" || p.status === "sent"))
    .sort((a, b) => a.card.name.localeCompare(b.card.name))
    .map((p) => ({
      name: p.card.name,
      building: p.card.building || "",
      avatar: /^https:\/\//.test(p.card.avatar_url || "") ? p.card.avatar_url : null,
      waiting: p.status === "sent",
      standard: p.standard || null,
      profileId: p.standard || PROFILE_URL.exec(p.card.profile_url || "")?.[1]?.toLowerCase() || null,
    }));
}

/** Recorded meetings, without anyone already listed privately. "missed" people weren't met. */
export function recordedPeople(items, privateRows) {
  const listed = new Set(privateRows.map((p) => p.profileId).filter(Boolean));
  const seen = new Set();
  return (items || []).filter((item) => {
    if (item.type === "missed" || listed.has(item.target_profile_id) || seen.has(item.target_profile_id)) return false;
    seen.add(item.target_profile_id);
    return true;
  });
}

/** The next event to go to: the soonest one, other than this, that isn't over. */
export function nextEvent(events, currentId, now = Date.now()) {
  return (events || [])
    .filter((e) => e.id !== currentId && Number.isFinite(Date.parse(e.starts_at)) && !hasEnded(e, now))
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))[0] || null;
}

/**
 * This browser's private people, with anything newer another device added to the
 * account's copy (you connected on your iPhone, and look here on a computer).
 * Reads only: nothing is saved or sent. `locked`: kept with the account, not opened here.
 */
export async function readPrivatePeople({ rpc, userId }, local = { loadState, loadLink: vaultLink.load }) {
  const link = await local.loadLink();
  if (link?.key && link.userId !== userId) return { people: {}, locked: false }; // someone else's
  const state = await local.loadState();
  const mine = state?.people || {};
  try {
    const { data, error } = await rpc("get_private_vault");
    if (error) return { people: mine, locked: false };
    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return { people: mine, locked: false };
    if (!link?.key) return { people: mine, locked: true };
    if (Number(row.version) === link.version) return { people: mine, locked: false };
    const theirs = await openContent(link.key, row.ciphertext);
    if (!state?.me?.privateKey) return { people: theirs.people, locked: false };
    if (theirs.me.pub !== state.me.pub) return { people: mine, locked: false };
    return { people: mergeContent(await exportState(state), theirs).people, locked: false };
  } catch (_) {
    return { people: mine, locked: false }; // offline, or the account's copy was replaced
  }
}

function make(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function privateCard(person) {
  const card = make("a", "attendee-card past-met-card");
  card.href = person.standard ? `/profile/${encodeURIComponent(person.standard)}/?from=connections` : "/handshake/";
  if (person.avatar) {
    const img = make("img", "attendee-avatar-img");
    img.src = person.avatar;
    img.alt = "";
    card.append(img);
  } else {
    const initials = person.name.trim().split(/\s+/).slice(0, 2).map((w) => Array.from(w)[0]).join("").toUpperCase();
    const blank = make("div", "attendee-avatar-placeholder", initials);
    blank.setAttribute("aria-hidden", "true");
    card.append(blank);
  }
  const info = make("div", "attendee-info");
  info.append(make("div", "attendee-name", person.name));
  const about = person.waiting ? "Waiting for them to say yes" : person.building;
  if (about) info.append(make("div", "attendee-goal", about));
  info.append(make("div", "past-met-private", "Private"));
  card.append(info);
  return card;
}

/** recorded: rows, or null if they couldn't be loaded. */
export function renderPeopleMet(container, { privateRows, locked, recorded, eventId }) {
  const heading = make("div", "section-heading");
  heading.append(make("h2", "", "People you met here"));
  container.replaceChildren(heading);
  container.style.display = "";
  const known = recordedPeople(recorded, privateRows);
  if (privateRows.length) {
    heading.append(make("p", "", "Only you can see the people marked Private."));
    const grid = make("div", "attendee-discovery-grid");
    grid.append(...privateRows.map(privateCard));
    container.append(grid);
  }
  if (known.length) {
    const cards = make("div", "intel-cards");
    cards.append(...known.map((item) => renderIntelCard(item, { eventId, isAuthenticated: true })));
    container.append(cards);
  }
  if (locked) {
    const note = make("p", "past-met-note", "Your private connections aren't unlocked in this browser, so anyone you met here may be missing. ");
    const link = make("a", "", "Unlock them");
    link.href = "/handshake/";
    note.append(link, ".");
    container.append(note);
  }
  if (recorded === null) {
    container.append(make("p", "past-met-note", "Some of who you met couldn't load. Refresh to try again."));
  } else if (!privateRows.length && !known.length && !locked) {
    heading.append(make("p", "", "Nearify has no record of who you met at this event. Anyone you connected with is in People."));
    const link = make("a", "btn secondary", "Open People");
    link.href = "/people/";
    container.append(link);
  }
}

/** join: async () => boolean, or null for someone signed out. */
export function renderNextEvent(container, event, { joined, join }) {
  container.replaceChildren();
  container.hidden = !event;
  if (!event) return;
  const url = `/events/event.html?${event.slug ? `slug=${encodeURIComponent(event.slug)}` : `id=${encodeURIComponent(event.id)}`}&web=1`;
  const heading = make("div", "section-heading");
  heading.append(make("h2", "", isHappening(event) ? "Happening now" : "Next event"));
  const name = make("a", "past-next-name", event.name);
  name.href = url;
  const when = new Date(event.starts_at).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  const card = make("div", "past-next-card");
  card.append(name, make("p", "past-next-meta", [when, event.location].filter(Boolean).join(" · ")));
  const actions = make("div", "past-next-actions");
  const status = make("p", "past-next-status", joined ? "You've joined." : "");
  status.setAttribute("role", "status");
  const view = make("a", joined || !join ? "btn primary" : "btn secondary", "View event");
  view.href = url;
  if (join && !joined) {
    const button = make("button", "btn primary", "Join event");
    button.type = "button";
    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "Joining…";
      if (await join()) {
        button.remove();
        view.className = "btn primary";
        status.textContent = "You've joined.";
        view.focus();
      } else {
        button.disabled = false;
        button.textContent = "Join event";
        status.textContent = "Couldn't join. Check your connection and try again.";
      }
    });
    actions.append(button);
  }
  actions.append(view);
  card.append(actions, status);
  container.append(heading, card);
}
