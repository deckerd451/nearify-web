import {mountProfileEventContext} from './profileEventContext.js?v=20261114-context1';
import { supabase } from "./supabaseClient.js";
import { APP_STORE_URL, patchAppStoreLinks } from "./config.js";
import { trackPageView, trackAppCtaClick } from "./analytics.js";
import { getCurrentUser } from "./appState.js";
import { mountProfileFollowUp } from "./profileFollowUp.js?v=20261212-actions1";
import { logger } from "./logger.js";
import { fetchProfileCard, renderCardFacts } from "./profileCard.js?v=20261118-card1";
import { summarizeRelationshipEvents, relationshipEventLabel } from "./relationshipEventHistory.js";
import { INTENT_LABELS, buildRelationshipNarrative } from "./profileNarrative.js";
import { downloadVCard } from "./reach.js?v=20261212-contactcard3";

function getInitials(name) {
  if (!name) return "?";
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

function escapeHtml(str) {
  const d = document.createElement("div");
  d.textContent = String(str ?? "");
  return d.innerHTML;
}

function showState(id) {
  ["profileSkeleton", "profileContent", "profileNotFound", "profileExpired"].forEach((s) => {
    const el = document.getElementById(s);
    if (el) el.hidden = s !== id;
  });
}

// Builds the "save them back" CTA shown when the viewed profile already
// proposed a relationship with the current user. Mirrors the confirm flow
// in intelligence.js's renderRelationshipFooter.
function renderConfirmRelationshipButton(profileId, eventId) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "profile-rel-confirm-btn";
  const originalText = "Save back";
  btn.textContent = originalText;

  const errorEl = document.createElement("p");
  errorEl.className = "profile-rel-context-status";
  errorEl.setAttribute("role", "alert");
  errorEl.hidden = true;

  btn.addEventListener("click", async () => {
    if (btn.disabled) return;
    btn.disabled = true;
    btn.textContent = "Saving…";
    errorEl.hidden = true;
    errorEl.textContent = "";

    try {
      const { data: result, error } = await supabase.rpc("confirm_relationship", {
        p_other_profile_id: profileId,
        p_source_event_id: eventId ?? null,
        p_source_intel_id: null,
      });

      if (error) throw error;

      const newStatus = result?.status === "confirmed" ? "confirmed" : "proposed_by_me";
      const statusEl = document.createElement("p");
      statusEl.className = "profile-rel-context-status";
      statusEl.textContent = newStatus === "confirmed"
        ? "Saved in Event connections"
        : "You saved them — waiting for them to save you back";
      btn.replaceWith(statusEl);
      errorEl.remove();
    } catch (err) {
      logger.warn("[Profile] Could not save relationship:", err?.message || err);
      btn.disabled = false;
      btn.textContent = originalText;
      errorEl.textContent = "Couldn't save. Please try again.";
      errorEl.hidden = false;
    }
  });

  const wrap = document.createElement("div");
  wrap.append(btn, errorEl);
  return wrap;
}

function renderEncounterEvents(events) {
  const el = document.getElementById("profileRelContext");
  if (!el || !Array.isArray(events) || !events.length) return;
  const heading = document.createElement("h3");
  heading.textContent = "Events linked to this connection";
  heading.style.marginTop = "1.5rem";
  const list = document.createElement("ul");
  list.style.paddingLeft = "1.3rem";
  for (const event of events) {
    const item = document.createElement("li");
    item.style.marginBottom = ".65rem";
    item.textContent = relationshipEventLabel(event);
    list.appendChild(item);
  }
  el.append(heading, list);
}

function renderRelationshipContext(ctx, options = {}) {
  const el = document.getElementById("profileRelContext");
  if (!el) return;

  const status = ctx.relationship_status;
  const count  = ctx.encounter_count ?? 0;
  const first  = ctx.first_encounter_event_name;
  const last   = ctx.last_encounter_event_name;
  const relationshipMode = options.relationshipMode === true;
  el.innerHTML = "";
  el.classList.toggle("profile-rel-context-history", relationshipMode);

  if (!status && count === 0 && !ctx.shared_intent) { el.hidden = true; return; }

  const statusLabels = {
    confirmed:         "Saved in Event connections",
    proposed_by_me:    "You saved them — waiting for them to save you back",
    proposed_by_them:  "They saved you and want to stay in touch",
    ghost_claimed:     "You saved each other at this event",
  };
  const statusText = statusLabels[status] ?? null;

  const details = [];
  if (options.eventRecords && count > 0) {
    details.push(`${count} linked event ${count === 1 ? "record" : "records"}`);
    if (last) details.push(`Latest recorded activity: ${last}`);
  } else if (count === 1 && first) {
    details.push(`Met at ${first}`);
  } else if (count > 1) {
    details.push(`${count} events together`);
    if (first) details.push(`First: ${first}`);
    if (last && last !== first) details.push(`Most recent: ${last}`);
  }
  if (ctx.shared_intent && INTENT_LABELS[ctx.shared_intent]) {
    details.push(`You were both ${INTENT_LABELS[ctx.shared_intent]}`);
  }

  if (!statusText && !details.length) { el.hidden = true; return; }

  if (relationshipMode) {
    const list = document.createElement("dl");
    list.className = "profile-rel-history-list";

    const addHistoryItem = (label, value) => {
      if (!value) return;
      const item = document.createElement("div");
      item.className = "profile-rel-history-item";

      const term = document.createElement("dt");
      term.textContent = label;
      const description = document.createElement("dd");
      description.textContent = value;

      item.append(term, description);
      list.appendChild(item);
    };

    addHistoryItem("Connection", statusText);
    // The detailed event list below is the source of truth when available;
    // avoid repeating its count and first/last activity in summary rows.
    if (!options.eventRecords) {
      addHistoryItem("First meeting", first || (count > 0 ? "Recorded in your Nearify history" : null));
      addHistoryItem("Last encounter", last || (count > 0 ? first : null));
      addHistoryItem("Events together", count > 0 ? `${count} ${count === 1 ? "event" : "events"}` : null);
    }
    addHistoryItem("Shared intent", ctx.shared_intent && INTENT_LABELS[ctx.shared_intent] ? INTENT_LABELS[ctx.shared_intent] : null);

    if (list.children.length) el.appendChild(list);
  } else {
    if (statusText) {
      const statusEl = document.createElement("p");
      statusEl.className = "profile-rel-context-status";
      statusEl.textContent = statusText;
      el.appendChild(statusEl);
    }
    details.forEach((d) => {
      const p = document.createElement("p");
      p.className = "profile-rel-context-detail";
      p.textContent = d;
      el.appendChild(p);
    });
  }

  if (status === "proposed_by_them" && options.profileId) {
    el.appendChild(renderConfirmRelationshipButton(options.profileId, options.eventId));
  }

  const narrativeEl = document.getElementById("profileRelNarrative");
  if (narrativeEl) {
    // People profiles already show structured history and/or linked event
    // records. A second narrative repeats the same facts.
    narrativeEl.textContent = "";
    narrativeEl.hidden = relationshipMode;
    if (!relationshipMode) {
      const sentences = buildRelationshipNarrative(ctx);
      if (sentences.length) {
        narrativeEl.textContent = sentences.join(" ");
        narrativeEl.hidden = false;
      }
    }
  }

  el.hidden = false;
}

function renderAddToContacts(profile, profileId, card, context = {}) {
  const actions = document.querySelector(".profile-actions");
  if (!actions || actions.querySelector("#profileAddToContacts")) return;
  const contact = {
    name: profile.name || "Nearify member",
    building: card?.building || "",
    note: card?.looking_for ? `Looking for: ${card.looking_for}` : "",
    avatar_url: profile.avatar_url || "",
    profile_url: `https://nearify.org/profile/${encodeURIComponent(profileId)}/`,
    where: context.first_encounter_event_name ? `met at ${context.first_encounter_event_name}` : "",
  };
  const button = document.createElement("button");
  button.type = "button";
  button.id = "profileAddToContacts";
  button.className = "btn primary";
  button.textContent = "Download contact card";
  const feedback = document.createElement("p");
  feedback.className = "profile-contact-feedback";
  feedback.setAttribute("role", "status");
  feedback.setAttribute("aria-live", "polite");
  feedback.hidden = true;
  button.addEventListener("click", () => {
    downloadVCard(contact);
    feedback.textContent = "Contact card ready. Open the downloaded file to add this person to Contacts. If they're already saved, choose Add to Existing Contact.";
    feedback.hidden = false;
  });
  actions.insertBefore(feedback, actions.firstChild);
  actions.insertBefore(button, actions.firstChild);
}

function renderProfile(profile, eventId, eventName, options = {}) {
  const name     = profile.name || "Attendee";
  const initials = getInitials(name);

  const avatarEl = document.getElementById("profileAvatar");
  if (avatarEl) {
    avatarEl.innerHTML = profile.avatar_url
      ? `<img class="profile-avatar-img" src="${escapeHtml(profile.avatar_url)}" alt="${escapeHtml(initials)}" />`
      : `<div class="profile-avatar-placeholder">${escapeHtml(initials)}</div>`;
  }

  const relationshipMode = options.relationshipMode === true;

  const nameEl = document.getElementById("profileName");
  if (nameEl) {
    nameEl.textContent = name;
    nameEl.classList.toggle("profile-name-relationship", relationshipMode);
  }

  const contextEl = document.getElementById("profileContext");
  if (contextEl) {
    contextEl.textContent = relationshipMode
      ? ""
      : eventName ? `Attending ${eventName}` : "Nearify member — save people you meet and remember why they matter";
    contextEl.hidden = relationshipMode;
  }

  const openAppBtn = document.getElementById("profileOpenAppBtn");
  const getAppLink = document.getElementById("profileGetAppLink");

  if (openAppBtn && eventId) {
    const deepLink = `beacon://event/${encodeURIComponent(eventId)}`;
    openAppBtn.addEventListener("click", () => {
      trackAppCtaClick("profile_open_app", { eventId });
      window.location.href = deepLink;
      setTimeout(() => {
        const fallback = document.getElementById("profileGetAppFallback");
        if (fallback && document.visibilityState === "visible") fallback.hidden = false;
      }, 1200);
    });
  } else if (openAppBtn) {
    openAppBtn.addEventListener("click", () => {
      trackAppCtaClick("profile_get_app");
      window.location.href = APP_STORE_URL;
    });
    openAppBtn.textContent = "Get the App";
    if (getAppLink) getAppLink.hidden = true;
  }

  showState("profileContent");
}

async function init() {
  patchAppStoreLinks();

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const params    = new URLSearchParams(window.location.search);
  const profilePathMatch = window.location.pathname.match(/^\/profile\/([^/?#]+)\/?$/);
  const rawProfileId = params.get("id") || (profilePathMatch ? decodeURIComponent(profilePathMatch[1]) : null);
  const rawEventId   = params.get("event");
  let profileId    = rawProfileId && UUID_RE.test(rawProfileId) ? rawProfileId : null;
  const eventId    = rawEventId   && UUID_RE.test(rawEventId)   ? rawEventId   : null;
  const fromConnections = params.get("from") === "connections";
  const fromPeopleList = params.get("from") === "people";
  const fromPeopleJourney = fromConnections || fromPeopleList;

  // On People profiles, explain the relationship before presenting follow-up actions.
  if (fromPeopleJourney) {
    const history = document.getElementById("profileHistory");
    const followUp = document.getElementById("profileFollowUp");
    if (history && followUp && followUp.parentNode === history.parentNode) {
      followUp.parentNode.insertBefore(history, followUp);
    }
  }

  // Short-lived profile QR (/p/<code>/ → ?code=): the code works for 30 minutes
  // and is turned into the profile id by the server. Expired codes show a message.
  const rawCode = params.get("code");
  if (!rawProfileId && rawCode !== null) {
    if (!/^[0-9a-f]{32}$/.test(rawCode)) {
      showState("profileExpired");
      return;
    }
    const { data: resolvedId, error: codeError } = await supabase.rpc("resolve_profile_qr_code", { p_code: rawCode });
    if (codeError || typeof resolvedId !== "string" || !UUID_RE.test(resolvedId)) {
      showState("profileExpired");
      return;
    }
    profileId = resolvedId;
  }

  trackPageView({ profileId: profileId ?? undefined, eventId: eventId ?? undefined });

  if (!profileId) {
    showState("profileNotFound");
    return;
  }

  const { data: rows, error } = await supabase.rpc("get_public_profile_brief", {
    p_profile_id: profileId,
  });

  if (error || !rows?.length) {
    showState("profileNotFound");
    return;
  }

  let eventName = null;
  if (eventId) {
    const { data: event } = await supabase
      .from("events")
      .select("name")
      .eq("id", eventId)
      .maybeSingle();
    eventName = event?.name ?? null;
  }

  renderProfile(rows[0], eventId, eventName, { relationshipMode: fromPeopleJourney });
  const publicCardPromise = fetchProfileCard(supabase, profileId);
  publicCardPromise.then((card) => renderCardFacts(document.getElementById("profileCardFacts"), card));

  // Load relationship context for authenticated viewers (non-blocking)
  const user = await getCurrentUser();
  mountProfileFollowUp(profileId,user?.id);
  mountProfileEventContext(profileId,user?.id,{eventId,eventName});
  if (user) {
    const { data: ctx, error: ctxErr } = await supabase.rpc("get_relationship_context", {
      p_other_profile_id: profileId,
    });
    if (!ctxErr && ctx) {
      let events = [];
      if (fromPeopleJourney) {
        const { data, error } = await supabase.rpc("get_relationship_event_history", {
          p_other_profile_id: profileId,
        });
        if (!error && Array.isArray(data)) events = data;
        else if (error) logger.warn("[Profile] Event history unavailable", error);
      }
      // Preserve existing summary if the new event-history RPC is unavailable.
      const merged = events.length ? {...ctx,...summarizeRelationshipEvents(events)} : ctx;
      renderRelationshipContext(merged, { relationshipMode: fromPeopleJourney, profileId, eventId, eventRecords:events.length>0 });
      if (fromPeopleJourney) renderEncounterEvents(events);
      const history = document.getElementById("profileHistory");
      if (history) {
        history.hidden = document.getElementById("profileRelContext").hidden;
        // People-list profiles should explain the relationship without an extra tap.
        history.open = fromPeopleJourney && !history.hidden;
      }
      const summary = document.getElementById("profileHistorySummary");
      if (summary && events.length) summary.textContent = `Connection history · ${events.length} event ${events.length === 1 ? "record" : "records"}`;
    }

    if (fromPeopleJourney) {
      const publicCard = await publicCardPromise;
      renderAddToContacts(rows[0], profileId, publicCard, ctx || {});
    }

    if (fromPeopleJourney) {
      // Swap app-install CTAs for a back link when arriving from the connections list.
      // Use style.display rather than .hidden because .btn { display: inline-block }
      // has higher specificity than the UA [hidden] attribute rule.
      const backBtn    = document.getElementById("profileBackBtn");
      if (backBtn && fromPeopleList) {
        backBtn.href = "/people/connections/";
        backBtn.textContent = "← Your connections";
      }
      const openBtn    = document.getElementById("profileOpenAppBtn");
      const getAppLink = document.getElementById("profileGetAppLink");
      const fallback   = document.getElementById("profileGetAppFallback");
      if (backBtn)    backBtn.style.display    = "";          // show (was hidden attr)
      if (openBtn)    openBtn.style.display    = "none";
      if (getAppLink) getAppLink.style.display = "none";
      if (fallback)   fallback.style.display   = "none";
      if (backBtn)    backBtn.removeAttribute("hidden");
    }
  }
}

init();
