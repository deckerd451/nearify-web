/**
 * intelligence.js — DOM rendering and Supabase data layer
 *
 * Pure computation lives in intelligence-algo.js (no DOM, fully testable).
 * This module owns: card rendering, CTA wiring, data fetching.
 */
import { supabase } from "./supabaseClient.js";
import { getCurrentUser } from "./appState.js";
import { normalizeIntent, computeIntentAlignment } from "./intelligence-algo.js?v=20261230-past1";
import { logger } from "./logger.js";

// ---------------------------------------------------------------------------
// DOM utilities (rendering-only helpers)
// ---------------------------------------------------------------------------

const DIRECTION_LABELS = {
  incoming: "They connected with you",
  outgoing: "You connected with them",
};

const STRENGTH_LEVELS = [
  { min: 75, dots: 3, label: "Strong connection" },
  { min: 45, dots: 2, label: "Worth remembering" },
  { min: 0,  dots: 1, label: "Early connection" },
];

function scoreToStrength(score) {
  return STRENGTH_LEVELS.find((l) => score >= l.min) ?? STRENGTH_LEVELS[2];
}

function renderStrengthDots(dots) {
  return [1, 2, 3]
    .map((i) => `<span class="intel-dot ${i <= dots ? "filled" : "empty"}"></span>`)
    .join("");
}

function getInitials(name) {
  if (!name) return "?";
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

function normalizeReason(reason) {
  if (!reason) return "";
  let r = reason
    .trim()
    .replace(/worth following up/gi, "notable interaction")
    .replace(/\bfollow[\s-]?up\b/gi, "reconnect")
    .replace(/Brief interaction — notable interaction\./gi, "Brief interaction — a signal worth noting.");
  if (!r) return "";
  if (!/[.!?]$/.test(r)) r += ".";
  return r.charAt(0).toUpperCase() + r.slice(1);
}

// ---------------------------------------------------------------------------
// Signal enrichment helpers (Relationship Visibility Sprint)
// ---------------------------------------------------------------------------

const INTENT_DISPLAY_LABELS = {
  meet_people:    "Meeting people",
  find_cofounder: "Finding collaborators",
  hire:           "Hiring",
  explore_ideas:  "Exploring ideas",
  demo:           "Demoing",
};

function renderQrBadge() {
  const el = document.createElement("span");
  el.className = "intel-qr-badge";
  el.textContent = "Connected in person";
  return el;
}

function renderIntentPill(myIntent, theirIntent) {
  const myNorm    = normalizeIntent(myIntent);
  const theirNorm = normalizeIntent(theirIntent);
  if (!myNorm || !theirNorm) return null;
  if (computeIntentAlignment(myNorm, theirNorm) < 0.6) return null;
  const myLabel    = INTENT_DISPLAY_LABELS[myNorm];
  const theirLabel = INTENT_DISPLAY_LABELS[theirNorm];
  if (!myLabel || !theirLabel) return null;
  const text = myNorm === theirNorm ? `Both: ${myLabel}` : `${myLabel} ↔ ${theirLabel}`;
  const el = document.createElement("span");
  el.className = "intel-intent-pill";
  el.textContent = text;
  return el;
}

function renderDwellHint(dwellSeconds) {
  if (!dwellSeconds || dwellSeconds < 30) return null;
  const mins = Math.round(dwellSeconds / 60);
  const text = mins < 1 ? "Less than a minute together" : `~${mins} min together`;
  const el = document.createElement("p");
  el.className = "intel-dwell-hint";
  el.textContent = text;
  return el;
}

function renderEncounterLine(encounterCount, firstEventName) {
  if (!encounterCount || encounterCount <= 0) return null;
  let text = encounterCount === 1
    ? (firstEventName ? `Met at ${firstEventName}` : "Met at a previous event")
    : `${encounterCount} events together`;
  if (encounterCount > 1 && firstEventName) text += ` · First: ${firstEventName}`;
  const el = document.createElement("p");
  el.className = "intel-encounter-line";
  el.textContent = text;
  return el;
}

function stripSignalPhrases(reason, { hasQr, hasIntentPill, hasEncounterLine }) {
  if (!reason) return "";
  let r = reason;
  if (hasQr) {
    r = r.replace(/Confirmed connection\.\s*/gi, "");
    r = r.replace(/You have a confirmed relationship[^.]*\.\s*/gi, "");
  }
  if (hasIntentPill) r = r.replace(/Shared intent:[^.]*\.\s*/gi, "");
  if (hasEncounterLine) r = r.replace(/You['']ve both attended \d+ previous events?\.\s*/gi, "");
  return r.trim();
}

// ---------------------------------------------------------------------------
// Relationship confirmation
// ---------------------------------------------------------------------------

// Card types eligible for the "Keep in touch" CTA. re_engaged is excluded —
// confirmed pairs have their own static label and no button.
const CONFIRM_ELIGIBLE_TYPES = new Set(["recommended", "follow_up", "missed"]);

// Builds the relationship footer for a card.
// Returns a DOM node (button or static label) or null when nothing should show.
// context = { eventId: string|null, isAuthenticated: boolean }
//
// Note: get_my_intelligence does not return the intelligence row id, so
// p_source_intel_id is always null here. The RPC treats it as optional provenance.
function renderRelationshipFooter(item, { eventId, isAuthenticated }) {
  if (!isAuthenticated || !item.target_profile_id || !eventId) return null;

  const status = item.relationship_status;
  const type   = item.type;

  // re_engaged rows always surface a static label — confirmed pair co-attending again.
  if (type === "re_engaged" || status === "re_engaged") {
    const el = document.createElement("p");
    el.className = "intel-rel-status";
    el.textContent = "You're connected — here again together";
    return el;
  }

  if (status === "confirmed") {
    const el = document.createElement("p");
    el.className = "intel-rel-status";
    el.textContent = "Relationship remembered";
    return el;
  }

  if (status === "proposed_by_me") {
    const el = document.createElement("p");
    el.className = "intel-rel-status";
    el.textContent = "Saved — waiting for them";
    return el;
  }

  // Only show buttons for eligible types. Rows that are none of the above
  // states but have an ineligible type (shouldn't happen in practice) are skipped.
  if (!CONFIRM_ELIGIBLE_TYPES.has(type)) return null;

  const footer = document.createElement("div");
  footer.className = "intel-card-rel-footer";

  const originalText = status === "proposed_by_them" ? "Keep in touch too" : "Keep in touch";
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "intel-rel-btn";
  btn.textContent = originalText;

  const snoozeBtn = document.createElement("button");
  snoozeBtn.type = "button";
  snoozeBtn.className = "intel-rel-snooze-btn";
  snoozeBtn.textContent = "Not now";

  btn.addEventListener("click", async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    snoozeBtn.disabled = true;
    btn.textContent = "Saving…";
    logger.log("[RelationshipConfirmation]", `click target=${item.target_profile_id}`);

    const { data: result, error } = await supabase.rpc("confirm_relationship", {
      p_other_profile_id: item.target_profile_id,
      p_source_event_id:  eventId,
      p_source_intel_id:  null,
    });

    if (error) {
      logger.log("[RelationshipConfirmation]", `error ${error.message}`);
      btn.disabled = false;
      snoozeBtn.disabled = false;
      btn.textContent = originalText;
      return;
    }

    const newStatus = result?.status === "confirmed" ? "confirmed" : "proposed_by_me";
    logger.log("[RelationshipConfirmation]", `success status=${newStatus}`);

    const statusEl = document.createElement("p");
    statusEl.className = "intel-rel-status";
    statusEl.textContent = newStatus === "confirmed" ? "Relationship remembered" : "Saved — waiting for them";
    footer.replaceWith(statusEl);
  });

  snoozeBtn.addEventListener("click", async () => {
    if (snoozeBtn.disabled) return;
    btn.disabled = true;
    snoozeBtn.disabled = true;
    snoozeBtn.textContent = "Dismissing…";
    logger.log("[RelationshipSnooze]", `click target=${item.target_profile_id}`);

    const { error } = await supabase.rpc("snooze_relationship", {
      p_other_profile_id: item.target_profile_id,
      p_source_event_id:  eventId,
    });

    if (error) {
      logger.log("[RelationshipSnooze]", `error ${error.message}`);
      btn.disabled = false;
      snoozeBtn.disabled = false;
      snoozeBtn.textContent = "Not now";
      return;
    }

    logger.log("[RelationshipSnooze]", "snoozed");
    const statusEl = document.createElement("p");
    statusEl.className = "intel-rel-status";
    statusEl.textContent = "Dismissed";
    footer.replaceWith(statusEl);
  });

  footer.append(btn, snoozeBtn);
  return footer;
}

// ---------------------------------------------------------------------------
// Card rendering
// ---------------------------------------------------------------------------

// context = { eventId, isAuthenticated } — optional; omitting disables relationship footer.
export function renderIntelCard(item, context = {}) {
  const card = document.createElement("div");
  card.className = "intel-card";

  const initials = getInitials(item.target_name);

  // Avatar — use DOM so pre-built HTML fragments never touch innerHTML
  if (item.target_avatar) {
    const img = document.createElement("img");
    img.className = "intel-avatar";
    img.src = item.target_avatar;
    img.alt = initials;
    card.appendChild(img);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "intel-avatar intel-avatar-placeholder";
    placeholder.setAttribute("aria-hidden", "true");
    placeholder.textContent = initials;
    card.appendChild(placeholder);
  }

  const body = document.createElement("div");
  body.className = "intel-card-body";

  const nameEl = document.createElement("div");
  nameEl.className = "intel-card-name";
  nameEl.textContent = item.target_name || "Attendee";
  body.appendChild(nameEl);

  // Meta row: direction label + optional QR badge
  const hasQr = !!(item.reason?.includes("Confirmed connection") || item.reason?.includes("confirmed relationship"));
  const meta = document.createElement("div");
  meta.className = "intel-card-meta";
  const dirLabel = document.createElement("span");
  dirLabel.className = `intel-direction ${item.direction === "incoming" ? "incoming" : "outgoing"}`;
  dirLabel.textContent = DIRECTION_LABELS[item.direction] ?? "Interaction";
  meta.appendChild(dirLabel);
  if (hasQr) meta.appendChild(renderQrBadge());
  body.appendChild(meta);

  // Intent alignment pill
  const intentPill = renderIntentPill(item.my_intent, item.their_intent);
  if (intentPill) body.appendChild(intentPill);

  // Reason text — strip phrases that have a dedicated visual
  const hasEncounterLine = item.encounter_count > 0;
  const cleanedReason = stripSignalPhrases(item.reason, { hasQr, hasIntentPill: !!intentPill, hasEncounterLine });
  const reasonEl = document.createElement("div");
  reasonEl.className = "intel-card-reason";
  reasonEl.textContent = normalizeReason(cleanedReason);
  body.appendChild(reasonEl);

  // Dwell hint
  const dwellHint = renderDwellHint(item.dwell_seconds);
  if (dwellHint) body.appendChild(dwellHint);

  const strength = scoreToStrength(Math.round(item.score ?? 0));
  const strengthEl = document.createElement("div");
  strengthEl.className = "intel-strength";
  const dotsSpan = document.createElement("span");
  dotsSpan.className = "intel-dots";
  dotsSpan.innerHTML = renderStrengthDots(strength.dots); // only hardcoded class names + numbers
  strengthEl.appendChild(dotsSpan);
  const strengthLabelEl = document.createElement("span");
  strengthLabelEl.className = "intel-strength-label";
  strengthLabelEl.textContent = strength.label;
  strengthEl.appendChild(strengthLabelEl);
  body.appendChild(strengthEl);

  if (item.type === "missed") {
    const hint = document.createElement("p");
    hint.className = "intel-missed-hint";
    hint.textContent = "You were at the same event but didn't connect — worth a reach-out.";
    body.appendChild(hint);
  }

  // Encounter history (shown for cards with a relationship history)
  const encounterLine = renderEncounterLine(item.encounter_count, item.first_encounter_event_name);
  if (encounterLine) body.appendChild(encounterLine);

  const relFooter = renderRelationshipFooter(item, context);
  if (relFooter) body.appendChild(relFooter);

  card.appendChild(body);
  return card;
}

// ---------------------------------------------------------------------------
// Supabase data layer
// ---------------------------------------------------------------------------

export async function fetchIntelligence(eventId) {
  const user = await getCurrentUser();
  if (!user) return { data: null, isAuthenticated: false };
  const { data, error } = await supabase.rpc("get_my_intelligence", { p_event_id: eventId });
  if (error) throw error;
  return { data, isAuthenticated: true };
}

// ---------------------------------------------------------------------------
// Main render entry point
// ---------------------------------------------------------------------------

const GROUPS = [
  ["re_engaged", "You connected again"],
  ["recommended", "Strongest interactions"],
  ["follow_up", "People you met"],
  ["missed", "Didn't connect"],
];

/**
 * Who you met at a past event: only people Nearify has a record of. Without
 * one it says so, and never guesses at a meeting from two people having joined.
 * options = { eventId, isAuthenticated } enables the "Keep in touch" buttons.
 */
export function renderIntelligenceInto(container, data, options = {}) {
  const context = { eventId: options.eventId ?? null, isAuthenticated: !!options.isAuthenticated };
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const heading = make("div", "section-heading");
  heading.append(make("h2", "", "Who you met"));
  container.replaceChildren(heading);
  container.style.display = "";

  const groups = GROUPS.map(([type, title]) => [title, (data || []).filter((item) => item.type === type)]).filter(([, items]) => items.length);
  if (!groups.length) {
    heading.append(make("p", "", "Nearify has no record of who you met at this event. Anyone you connected with is in People."));
    const link = make("a", "btn secondary", "Open People");
    link.href = "/people/";
    container.append(link);
    return;
  }
  for (const [title, items] of groups) {
    const section = make("div", "intel-section");
    const h3 = make("h3", "intel-section-title", title + " ");
    h3.append(make("span", "intel-section-count", String(items.length)));
    const cards = make("div", "intel-cards");
    cards.append(...items.map((item) => renderIntelCard(item, context)));
    section.append(h3, cards);
    container.append(section);
  }
}
