import {mountPostEventReview} from './postEventReview.js?v=20261106-review1';
import { supabase, getSessionCached } from "./supabaseClient.js";
import { logger } from "./logger.js";
import {
  CONNECTION_STATE,
  stateFromLabel,
  performSave,
  excludeOwnProfile,
} from "./connectionState.js";
import { loadState, vaultLink } from "./handshake/store.js?v=20261230-signout1";
import { directPeople, privatePeople, mergePeople } from "./people/oneList.js?v=20261221-standard1";

function getInitials(name) {
  if (!name) return "?";
  return name
    .trim()
    .split(/\s+/)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .slice(0, 2)
    .join("");
}

function stateLabelText(state) {
  switch (state) {
    case CONNECTION_STATE.CONNECTED: return "You both saved";
    case CONNECTION_STATE.SAVE_BACK: return "Saved you";
    // A passive "Saved" badge adds no information on a page already titled
    // "My Connections", so we don't show a chip for the plain SAVED state.
    case CONNECTION_STATE.SAVED:     return "";
    default:                          return "";
  }
}

// Build the "Save back" control shown when the other person saved the current
// user first. Reuses the canonical confirm_relationship write path, using the
// row's own source_event_id (required, non-null on the relationships table).
function buildSaveBackControl(conn, chipEl) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "connection-save-btn btn primary";
  btn.textContent = "Save back";

  const err = document.createElement("span");
  err.className = "connection-save-error";
  err.setAttribute("role", "alert");
  err.style.display = "none";

  let inFlight = false;

  btn.addEventListener("click", async () => {
    btn.setAttribute("aria-busy", "true");
    btn.textContent = "Saving…";
    err.style.display = "none";
    err.textContent = "";

    const outcome = await performSave({
      supabase,
      otherProfileId: conn.profile_id,
      eventId: conn.source_event_id,
      isInFlight: () => inFlight,
      setInFlight: (v) => {
        inFlight = v;
        btn.disabled = v;   // prevent double submission
      },
    });

    if (outcome.blocked) return;

    if (!outcome.ok) {
      logger.warn("[Connections] Save back failed:", outcome.error?.message || outcome.error);
      btn.removeAttribute("aria-busy");
      btn.textContent = "Save back";
      err.textContent = "Couldn't save — try again.";
      err.style.display = "";
      return;
    }

    if (chipEl) chipEl.textContent = stateLabelText(outcome.state) || "Saved";
    btn.replaceWith(document.createTextNode(""));
  });

  const wrap = document.createElement("div");
  wrap.className = "connection-save-back";
  wrap.appendChild(btn);
  wrap.appendChild(err);
  return wrap;
}

function buildAvatarNode(name, avatarUrl) {
  const initials = getInitials(name);
  if (avatarUrl) {
    const wrap = document.createDocumentFragment();
    const img = document.createElement("img");
    img.className = "intel-avatar";
    img.src = avatarUrl;
    img.alt = "";
    img.loading = "lazy";
    const placeholder = document.createElement("span");
    placeholder.className = "intel-avatar intel-avatar-placeholder";
    placeholder.style.display = "none";
    placeholder.setAttribute("aria-hidden", "true");
    placeholder.textContent = initials;
    // Fallback: if the image fails, hide it and reveal the initials placeholder.
    img.addEventListener("error", () => {
      img.style.display = "none";
      placeholder.style.display = "flex";
    });
    wrap.appendChild(img);
    wrap.appendChild(placeholder);
    return wrap;
  }
  const placeholder = document.createElement("span");
  placeholder.className = "intel-avatar intel-avatar-placeholder";
  placeholder.setAttribute("aria-hidden", "true");
  placeholder.textContent = initials;
  return placeholder;
}

function renderConnection(conn) {
  const state      = stateFromLabel(conn.relationship_label);
  const profileUrl = `/profile/${encodeURIComponent(conn.profile_id)}?from=connections`;

  // Keep the list focused on identity and the event that provides context.
  // Repeat encounters and dates remain available in the person's profile history.
  const metaParts = conn.first_encounter_event_name
    ? ["Met at " + conn.first_encounter_event_name]
    : [];

  const li = document.createElement("li");
  li.setAttribute("role", "listitem");

  const link = document.createElement("a");
  link.href = profileUrl;
  link.className = "connection-row";

  link.appendChild(buildAvatarNode(conn.name, conn.avatar_url));

  const body = document.createElement("div");
  body.className = "connection-row-body";
  const nameEl = document.createElement("div");
  nameEl.className = "connection-row-name";
  nameEl.textContent = conn.name || "Unknown";
  body.appendChild(nameEl);

  if (metaParts.length) {
    const metaEl = document.createElement("div");
    metaEl.className = "connection-row-meta";
    metaParts.forEach((part, i) => {
      const span = document.createElement("span");
      if (i === 0 && conn.first_encounter_event_name) {
        span.className = "connection-row-event";
      }
      span.textContent = part;
      metaEl.appendChild(span);
    });
    body.appendChild(metaEl);
  }
  link.appendChild(body);

  const arrow = document.createElement("span");
  arrow.className = "connection-row-arrow";
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "›";
  link.appendChild(arrow);

  li.appendChild(link);

  // Show the durable event-save relationship, not messaging approval.
  // Messaging permission is separate and must not imply a mutual connection.
  // Direct (QR/app) connections were accepted by both people.
  const directOnly = conn.direct && state !== CONNECTION_STATE.CONNECTED && state !== CONNECTION_STATE.SAVE_BACK;
  const labelText = directOnly ? "Connected" : stateLabelText(state);
  if (labelText) {
    const aside = document.createElement("div");
    aside.className = "connection-row-aside";

    const chip = document.createElement("span");
    chip.className = "connection-state-chip connection-state-" + (directOnly ? CONNECTION_STATE.CONNECTED : state);
    chip.textContent = labelText;
    aside.appendChild(chip);

    if (state === CONNECTION_STATE.SAVE_BACK) {
      aside.appendChild(buildSaveBackControl(conn, chip));
    }
    li.appendChild(aside);
  }

  return li;
}

// Claimed guest saves remain visible even before the other guest signs up.
// Only account-linked targets can open a profile; unclaimed guests are cards.
function renderRecoveredGuest(conn) {
  const li = document.createElement("li");
  li.setAttribute("role", "listitem");
  const target = conn.target_profile_id;
  const row = document.createElement(target ? "a" : "div");
  row.className = "connection-row";
  if (target) row.href = "/profile/" + encodeURIComponent(target) + "?from=connections";
  row.appendChild(buildAvatarNode(conn.guest_name, null));
  const body = document.createElement("div");
  body.className = "connection-row-body";
  const name = document.createElement("div");
  name.className = "connection-row-name";
  name.textContent = conn.guest_name || "Guest";
  body.appendChild(name);
  const meta = document.createElement("div");
  meta.className = "connection-row-meta";
  meta.textContent = (conn.event_name ? "Met at " + conn.event_name + " · " : "") +
    (target ? "Joined Nearify" : "Saved guest connection");
  body.appendChild(meta);
  row.appendChild(body);
  li.appendChild(row);
  return li;
}

// Private people live only in this browser (Your People handshakes). Their
// replies, introductions and contact details are on the Private connections page.
function renderPrivate(row) {
  const li = document.createElement("li");
  li.setAttribute("role", "listitem");
  const link = document.createElement("a");
  link.href = "/handshake/";
  link.className = "connection-row";
  link.appendChild(buildAvatarNode(row.name, row.avatar_url));
  const body = document.createElement("div");
  body.className = "connection-row-body";
  const nameEl = document.createElement("div");
  nameEl.className = "connection-row-name";
  nameEl.textContent = row.name;
  const meta = document.createElement("div");
  meta.className = "connection-row-meta";
  meta.textContent = row.meta;
  body.append(nameEl, meta);
  const arrow = document.createElement("span");
  arrow.className = "connection-row-arrow";
  arrow.setAttribute("aria-hidden", "true");
  arrow.textContent = "›";
  link.append(body, arrow);
  li.appendChild(link);
  const aside = document.createElement("div");
  aside.className = "connection-row-aside";
  const chip = document.createElement("span");
  chip.className = "connection-state-chip connection-state-private";
  chip.textContent = row.needsYou ? "Private · Your reply" : "Private";
  chip.title = "Kept privately. Nearify can't see this connection.";
  aside.appendChild(chip);
  li.appendChild(aside);
  return li;
}

async function loadPrivateRows() {
  try { return privatePeople(await loadState()); } catch (_) { return []; }
}

async function loadDirectRows(ownProfileId) {
  if (!ownProfileId) return [];
  try {
    const mine = "requester_profile_id.eq." + ownProfileId + ",addressee_profile_id.eq." + ownProfileId;
    const [accepted, blocked] = await Promise.all([
      supabase.from("connections").select("requester_profile_id,addressee_profile_id,updated_at").eq("status", "accepted").or(mine).order("updated_at", { ascending: false }),
      supabase.from("connections").select("requester_profile_id,addressee_profile_id").eq("status", "blocked").or(mine),
    ]);
    if (accepted.error || blocked.error) throw accepted.error || blocked.error;
    const ids = [...new Set((accepted.data || []).flatMap((e) => [e.requester_profile_id, e.addressee_profile_id]))].filter((id) => id && id !== ownProfileId);
    if (!ids.length) return [];
    const { data: profiles, error } = await supabase.from("profiles").select("id,name,avatar_url").in("id", ids);
    if (error) throw error;
    return directPeople(ownProfileId, accepted.data || [], blocked.data || [], profiles || []);
  } catch (err) {
    logger.warn("[Connections] Could not load direct connections:", err?.message || err);
    return [];
  }
}

/** Private people kept with the account but not unlocked in this browser yet. */
async function showVaultBanner(listEl) {
  try {
    if ((await vaultLink.load())?.key) return;
    const { data } = await supabase.rpc("get_private_vault");
    if (!(Array.isArray(data) ? data.length : data)) return;
    const banner = document.createElement("p");
    banner.className = "connections-private-banner";
    banner.append("You have private connections kept with your account. ");
    const link = document.createElement("a");
    link.href = "/handshake/";
    link.textContent = "Unlock them on this device";
    banner.append(link, ".");
    listEl.parentNode.insertBefore(banner, listEl);
  } catch (_) { /* optional hint */ }
}

function renderEntries(listEl, entries) {
  for (const entry of entries) {
    listEl.appendChild(entry.kind === "private" ? renderPrivate(entry.row) : renderConnection(entry.conn));
  }
}

function mountConnectionSearch(listEl, total) {
  listEl.parentNode.querySelector(".connections-search")?.remove();
  if (total < 5) return;
  const wrapper = document.createElement("div");
  wrapper.className = "connections-search";
  const label = document.createElement("label");
  label.htmlFor = "connectionSearch";
  label.textContent = "Find someone";
  const input = document.createElement("input");
  input.id = "connectionSearch";
  input.type = "search";
  input.placeholder = "Search names or events";
  input.autocomplete = "off";
  const status = document.createElement("p");
  status.className = "connections-search-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  wrapper.append(label, input, status);
  listEl.parentNode.insertBefore(wrapper, listEl);

  const rows = Array.from(listEl.children);
  const update = () => {
    const query = input.value.trim().toLocaleLowerCase();
    let visible = 0;
    rows.forEach((row) => {
      const matches = !query || row.textContent.toLocaleLowerCase().includes(query);
      row.hidden = !matches;
      if (matches) visible++;
    });
    status.textContent = query
      ? visible + (visible === 1 ? " person found" : " people found")
      : total + (total === 1 ? " person" : " people");
  };
  input.addEventListener("input", update);
  update();
}

async function loadConnections() {
  const loadingEl = document.getElementById("connectionsLoadingState");
  const authEl    = document.getElementById("connectionsAuthState");
  const emptyEl   = document.getElementById("connectionsEmptyState");
  const errorEl   = document.getElementById("connectionsErrorState");
  const listEl    = document.getElementById("connectionsList");

  function showOnly(el) {
    [loadingEl, authEl, emptyEl, errorEl, listEl].forEach((e) => {
      if (e) e.style.display = e === el ? "" : "none";
    });
    const searchEl = listEl?.parentNode?.querySelector(".connections-search");
    if (searchEl) searchEl.style.display = el === listEl ? "" : "none";
  }

  try {
    showOnly(loadingEl);
    listEl.parentNode.querySelector(".connections-private-banner")?.remove();
    const privateRows = await loadPrivateRows();
    const { data: { session } } = await getSessionCached();
    if (!session) {
      if (!privateRows.length) {
        showOnly(authEl);
        return;
      }
      // Signed out: show the private people kept in this browser, and offer sign-in for the rest.
      listEl.innerHTML = "";
      renderEntries(listEl, mergePeople({ privateRows }));
      mountConnectionSearch(listEl, listEl.children.length);
      showOnly(listEl);
      authEl.style.display = "";
      return;
    }

    // Resolve the Nearify profile ID for this auth user. The two IDs are not
    // interchangeable, so keep both as defensive exclusions.
    const { data: ownProfile, error: ownProfileError } = await supabase
      .from("profiles")
      .select("id")
      .eq("user_id", session.user.id)
      .maybeSingle();
    if (ownProfileError) {
      logger.warn("[Connections] Could not resolve own profile for self-filter:", ownProfileError.message);
    }
    const ownProfileIds = new Set([session.user.id, ownProfile?.id].filter(Boolean));

    const [regular, recovered, saved, direct] = await Promise.all([
      supabase.rpc("get_my_connections", { p_status: "all" }),
      supabase.rpc("get_my_claimed_guest_connections"),
      supabase.rpc("get_saved_people"),
      loadDirectRows(ownProfile?.id),
    ]);
    const { data, error } = regular;

    if (error || recovered.error || saved.error) {
      logger.warn("[Connections] RPC error:", error?.message || recovered.error?.message || saved.error?.message);
      showOnly(errorEl || emptyEl);
      return;
    }

    const connections = excludeOwnProfile(Array.isArray(data) ? data : [], ownProfileIds);
    const savedRows = excludeOwnProfile(Array.isArray(saved.data) ? saved.data : [], ownProfileIds);
    const approvals = new Map(savedRows.map(person => [person.profile_id, person.messaging_approved]));
    connections.forEach(person => person.messaging_approved = !!approvals.get(person.profile_id));
    const known = new Set(connections.map(person => person.profile_id));
    for (const person of savedRows) {
      if (!known.has(person.profile_id)) {
        connections.push({ ...person, relationship_label: "proposed_by_me" });
        known.add(person.profile_id);
      }
    }

    const recoveredGuests = excludeOwnProfile(
      Array.isArray(recovered.data) ? recovered.data : [],
      ownProfileIds
    );
    const regularProfileIds = new Set(connections.map(conn => conn.profile_id));
    const seenTargets = new Set();
    const distinctGuests = recoveredGuests.filter(conn => {
      if (conn.target_profile_id) {
        if (regularProfileIds.has(conn.target_profile_id) || seenTargets.has(conn.target_profile_id)) return false;
        seenTargets.add(conn.target_profile_id);
      }
      return true;
    });

    const entries = mergePeople({
      standard: connections,
      direct: excludeOwnProfile(direct, ownProfileIds),
      privateRows,
    });
    if (!privateRows.length) showVaultBanner(listEl);

    if (entries.length === 0 && distinctGuests.length === 0) {
      showOnly(emptyEl);
      return;
    }

    listEl.innerHTML = "";
    renderEntries(listEl, entries);
    distinctGuests.forEach(conn => listEl.appendChild(renderRecoveredGuest(conn)));
    mountConnectionSearch(listEl, listEl.children.length);
    showOnly(listEl);
  } catch (err) {
    logger.warn("[Connections] Could not load Event connections:", err?.message || err);
    showOnly(errorEl || emptyEl);
  }
}

document.getElementById("connectionsRetryBtn")?.addEventListener("click", () => {
  loadConnections();
});

mountPostEventReview();
loadConnections();
