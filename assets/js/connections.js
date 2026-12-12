import {mountPostEventReview} from './postEventReview.js?v=20261106-review1';
import { supabase, getSessionCached } from "./supabaseClient.js";
import { logger } from "./logger.js";
import {
  CONNECTION_STATE,
  stateFromLabel,
  performSave,
  excludeOwnProfile,
} from "./connectionState.js";

function getInitials(name) {
  if (!name) return "?";
  return name
    .trim()
    .split(/\s+/)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .slice(0, 2)
    .join("");
}

function formatDate(iso) {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleDateString(undefined, {
      month: "short",
      day:   "numeric",
      year:  "numeric",
    });
  } catch {
    return null;
  }
}

function stateLabelText(state) {
  switch (state) {
    case CONNECTION_STATE.CONNECTED: return "Saved each other";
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

  const metaParts = [];
  if (conn.first_encounter_event_name) {
    metaParts.push("Met at " + conn.first_encounter_event_name);
  }
  if (conn.encounter_count > 1) {
    metaParts.push(conn.encounter_count + " events together");
  }
  if (conn.last_encounter_at) {
    const d = formatDate(conn.last_encounter_at);
    if (d) metaParts.push("Last seen " + d);
  }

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
  const labelText = stateLabelText(state);
  if (labelText) {
    const aside = document.createElement("div");
    aside.className = "connection-row-aside";

    const chip = document.createElement("span");
    chip.className = "connection-state-chip connection-state-" + state;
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

function mountConnectionSearch(listEl, total) {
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
  }

  try {
    showOnly(loadingEl);
    const { data: { session } } = await getSessionCached();
    if (!session) {
      showOnly(authEl);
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

    const [regular, recovered, saved] = await Promise.all([
      supabase.rpc("get_my_connections", { p_status: "all" }),
      supabase.rpc("get_my_claimed_guest_connections"),
      supabase.rpc("get_saved_people"),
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

    if (connections.length === 0 && distinctGuests.length === 0) {
      showOnly(emptyEl);
      return;
    }

    listEl.innerHTML = "";
    connections.forEach(conn => listEl.appendChild(renderConnection(conn)));
    distinctGuests.forEach(conn => listEl.appendChild(renderRecoveredGuest(conn)));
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
