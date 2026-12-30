import { goToSignIn } from "./signIn.js?v=20261230-signin1";
import { renderClubhouseReturn } from './clubhouseEvent.js?v=20261221-event2';
import {showEventGoalSummary,toggleEventGoalPicker} from './eventGoalSummary.js?v=20261114-compact1';
import {withCleanDescription,descriptionParts,plainDescription} from './eventText.js?v=20261230-past1';
import {hasEnded,isHappening} from './eventTime.js?v=20261230-met1';
import {focusEventPreparation} from './eventPreparationEntry.js?v=20261114-prepare1';
import { supabase, getSessionCached } from "./supabaseClient.js";
import { setCurrentEventId } from "./appState.js";
import { fetchIntelligence } from "./intelligence.js?v=20261230-past2";
import { nextEvent, privatePeopleMetAt, readPrivatePeople, renderNextEvent, renderPeopleMet } from "./pastEvent.js?v=20261230-past2";
import { getMyProfileId } from "./personalConnect.js?v=20261221-oneqr1";
import { trackPageView, wireAppCtaTracking } from "./analytics.js?v=20261105-funnel1";
import { trackGuestFunnel } from "./guestFunnel.js";
import { patchAppStoreLinks } from "./config.js";
import { escapeHtml } from "./utils.js";
import { logger } from "./logger.js";
import { canManageEvent, fetchPublicEvents } from "./events.js";
import { fetchIsAdmin } from "./adminAccess.js";
import { loadOrganizerInsights } from "./organizerInsights.js";
import { renderShareButton, buildEventShareUrl, buildEventShareText } from "./share.js?v=20261118-brief1";
import { VALID_INTENTS, INTENT_LABELS } from "./constants/intents.js?v=20261114-prepare1";
import { getGuestIntentStorageKey } from "./guestIntent.js";
import {
  CONNECTION_STATE,
  performSave,
  buildConnectionStateMap,
} from "./connectionState.js";

// Guest preparation is browser-local, but each event needs its own saved goal.
function intentStorageKey(eventId = currentEvent?.id) {
  return getGuestIntentStorageKey(eventId);
}
const ATTENDEE_AUTH_KEY = "nearify_attendee_auth_return";
const ATTENDEE_JOIN_KEY = "nearify_attendee_join_pending";
const INTENT_OPTIONS = VALID_INTENTS;

let currentEvent = null;
let currentUser = null;
let selectedIntent = null;

function formatDateTime(iso) {
  if (!iso) return null;
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short", month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit"
  });
}

function getDeepLink(eventId) {
  return `beacon://event/${encodeURIComponent(eventId)}`;
}

function isMobile() {
  return /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
}

function getWebJoinUrl(eventId) {
  return `/join/?event=${encodeURIComponent(eventId)}&web=1`;
}

function parseStoredJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function fetchEvent() {
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const params = new URLSearchParams(window.location.search);
  const slug = params.get("slug");
  const rawId = params.get("id");
  const id = rawId && UUID_RE.test(rawId) ? rawId : null;

  if (!slug && !id) return null;

  let query = supabase
    .from("events")
    .select("*")
    .is("deleted_at", null);

  query = slug ? query.eq("slug", slug) : query.eq("id", id);

  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  return withCleanDescription(data);
}

async function fetchCurrentUser() {
  const { data } = await getSessionCached();
  return data?.session?.user ?? null;
}

async function fetchAttendeeIntent(userId, eventId) {
  if (!userId || !eventId) return null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("id")
    .eq("user_id", userId)
    .maybeSingle();
  if (!profile?.id) return null;
  const { data } = await supabase
    .from("event_attendees")
    .select("intent_primary")
    .eq("event_id", eventId)
    .eq("profile_id", profile.id)
    .maybeSingle();
  return data?.intent_primary || null;
}

function updateIntentUI() {
  const chips = document.querySelectorAll("[data-intent]");
  chips.forEach((chip) => {
    const isActive = chip.dataset.intent === selectedIntent;
    chip.classList.toggle("active", isActive);
    chip.setAttribute("aria-pressed", String(isActive));
  });
  if(selectedIntent)showEventGoalSummary(selectedIntent);
}

function setIntentStatus(message = "") {
  const status = document.getElementById("eventIntentStatus");
  if (!status) return;
  status.textContent = message;
}

async function persistIntent(intent) {
  if (!INTENT_OPTIONS.includes(intent)) return;
  selectedIntent = intent;
  updateIntentUI();
  setIntentStatus("Saving…");

  if (!currentUser?.id || !currentEvent?.id) {
    try { localStorage.setItem(intentStorageKey(), intent); } catch (_) {}
    setIntentStatus("Saved in this browser for this event.");
    setTimeout(() => setIntentStatus(""), 4000);
    return;
  }

  const { error } = await supabase.rpc("update_attendee_intent", {
    p_event_id: currentEvent.id,
    p_intent_primary: intent,
  });

  if (error) {
    logger.warn("[EventDetail] update_attendee_intent failed", error);
    try { localStorage.setItem(intentStorageKey(), intent); } catch (_) {}
    setIntentStatus("Saved locally — sync will complete when you open the app.");
  } else {
    if(selectedIntent===intent)showEventGoalSummary(intent,{saved:true});
    setIntentStatus("Saved — Nearify will use this in the app.");
  }
  setTimeout(() => setIntentStatus(""), 3000);
}

// Links and bold in imported descriptions become elements; everything else stays text.
function renderEventDescription(target, value) {
  target.replaceChildren();
  String(value ?? "").split(/\r?\n/).forEach((line, i) => {
    if (i) target.append(document.createElement("br"));
    for (const { text, href, bold } of descriptionParts(line)) {
      if (href) {
        const a = document.createElement("a");
        a.href = href;
        a.target = "_blank";
        a.rel = "noopener noreferrer nofollow";
        a.textContent = text;
        target.append(a);
      } else if (bold) {
        const strong = document.createElement("strong");
        strong.textContent = text;
        target.append(strong);
      } else target.append(text);
    }
  });
}

function renderMetaGrid(event, isPast) {
  const grid = document.getElementById("eventMetaGrid");
  if (!grid) return;

  const cards = [];
  if (event.starts_at) cards.push({ label: "Date & time", value: formatDateTime(event.starts_at) });
  if (event.location) cards.push({ label: "Location", value: event.location });
  const organizerName = event.organizer_name || event.organizer || event.host || event.host_name;
  if (organizerName) cards.push({ label: "Organizer", value: organizerName });

  grid.innerHTML = cards.map((c) =>
    `<div class="event-meta-card">
      <div class="meta-label">${escapeHtml(c.label)}</div>
      <div class="meta-value">${escapeHtml(c.value)}</div>
    </div>`
  ).join("");
}

// Concise 2–3 line description preview beneath the event details. "Read more"
// expands the complete description + available logistics inline in this same
// location (no separate section); "Show less" restores the clamped preview.
// Content is rendered safely (textContent only) and is unchanged when expanded.
function renderSummaryPreview(event) {
  const wrap = document.getElementById("eventSummaryPreview");
  const text = document.getElementById("eventSummaryPreviewText");
  const details = document.getElementById("eventSummaryDetails");
  const logistics = document.getElementById("eventSummaryLogistics");
  const more = document.getElementById("eventSummaryReadMore");
  if (!wrap || !text) return;

  const desc = String(event.description || "").trim();

  // Available logistics — only fields that already exist on the event.
  const rows = [];
  if (event.parking) rows.push(["Parking", event.parking]);
  if (event.ends_at) rows.push(["Ends", formatDateTime(event.ends_at)]);

  // Nothing to show at all → keep the preview hidden.
  if (!desc && !rows.length) {
    wrap.style.display = "none";
    return;
  }

  renderEventDescription(text, desc); // CSS clamps to ~3 lines while collapsed
  wrap.style.display = "";

  if (logistics) {
    logistics.innerHTML = "";
    rows.forEach(([label, value]) => {
      const dt = document.createElement("dt");
      dt.textContent = label;
      const dd = document.createElement("dd");
      dd.textContent = value;
      logistics.appendChild(dt);
      logistics.appendChild(dd);
    });
  }

  // Only offer expansion when there is more to reveal than the clamped preview
  // (a long description, or extra logistics beyond what the summary shows).
  const hasMore = desc.length > 200 || rows.length > 0;
  if (more) {
    more.hidden = !hasMore;
    if (hasMore) {
      more.addEventListener("click", () => {
        const expanded = more.getAttribute("aria-expanded") === "true";
        const next = !expanded;
        text.classList.toggle("is-expanded", next);
        if (details) details.hidden = !next;
        more.setAttribute("aria-expanded", String(next));
        more.textContent = next ? "Show less" : "Read more";
      });
    }
  }
}

function showNotFound(message = "") {
  const skeleton = document.getElementById("eventSkeleton");
  const notFound = document.getElementById("eventNotFound");
  const sections = document.getElementById("eventSections");
  if (skeleton) skeleton.style.display = "none";
  if (sections) sections.style.display = "none";
  if (notFound) {
    if (message) {
      const msg = notFound.querySelector(".event-not-found-message");
      if (msg) msg.textContent = message;
    }
    notFound.style.display = "";
  }
}

function showJoinFallback() {
  const fallback = document.getElementById("eventAppFallback");
  if (fallback) fallback.style.display = "";
}

function hideJoinFallback() {
  const fallback = document.getElementById("eventAppFallback");
  if (fallback) fallback.style.display = "none";
}

function attemptDeepLink(deepLink) {
  if (!deepLink) return;

  hideJoinFallback();
  const start = Date.now();
  let hidden = false;

  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      hidden = true;
    }
  };

  document.addEventListener("visibilitychange", onVisibility, { once: true });
  window.location.href = deepLink;

  window.setTimeout(() => {
    const elapsed = Date.now() - start;
    if (!hidden && document.visibilityState === "visible" && elapsed >= 900) {
      showJoinFallback();
    }
  }, 950);
}

function beginJoinFlow(source = "join") {
  if (!currentEvent?.id) return;

  if (!isMobile() || new URLSearchParams(window.location.search).get("web") === "1") {
    // Explicit web requests and desktop: navigate to the web join page — no beacon:// attempt
    window.location.href = getWebJoinUrl(currentEvent.id);
    return;
  }

  const deepLink = getDeepLink(currentEvent.id);

  try {
    localStorage.setItem(ATTENDEE_JOIN_KEY, JSON.stringify({
      eventId: currentEvent.id,
      source,
      intent: selectedIntent || null,
      startedAt: Date.now(),
    }));
  } catch (_) {}

  attemptDeepLink(deepLink);
}

function beginAttendeeSignIn() {
  if (!currentEvent?.id) return;

  try {
    localStorage.setItem(ATTENDEE_AUTH_KEY, JSON.stringify({
      eventId: currentEvent.id,
      returnTo: window.location.href,
      continueJoin: true,
      intent: selectedIntent || null,
      startedAt: Date.now(),
    }));
  } catch (_) {}

  goToSignIn();
}

// Records the current user's attendance for the event via the join_event RPC.
// Requires an authenticated session with a profile. Returns true on success.
async function recordAttendance(eventId) {
  if (!eventId) return false;
  const { data, error } = await supabase.rpc("join_event", { p_event_id: eventId });
  if (error) {
    logger.error("[EventDetail] recordAttendance failed:", error);
    return false;
  }
  logger.log("[EventDetail] attendance recorded:", eventId, data);
  return true;
}

function wireIntentCapture() {
  const section = document.getElementById("eventIntentSection");
  if (!section) return;

  section.style.display = "";
  const chips = section.querySelectorAll("[data-intent]");
  chips.forEach((chip) => {
    chip.addEventListener("click", async () => {
      const intent = chip.dataset.intent;
      if (!intent) return;
      await persistIntent(intent);
    });
  });
}

// Format a Date as a UTC iCalendar timestamp (YYYYMMDDTHHMMSSZ).
function toIcsUtc(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

// Escape text per RFC 5545 (commas, semicolons, backslashes, newlines).
function escapeIcsText(value) {
  return String(value || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

// Build an .ics (iCalendar) document for the event. Reuses existing event
// fields only — no new data or queries. Works with Apple/Google/Outlook.
function buildEventIcs(event) {
  if (!event?.starts_at) return null;
  const start = new Date(event.starts_at);
  if (isNaN(start)) return null;

  // Default to a 2-hour block when no end time is present.
  const end = event.ends_at && !isNaN(new Date(event.ends_at))
    ? new Date(event.ends_at)
    : new Date(start.getTime() + 2 * 60 * 60 * 1000);

  const uid = `${event.slug || event.id || Date.now()}@nearify.org`;
  const url = (typeof buildEventShareUrl === "function" && buildEventShareUrl(event)) || window.location.href;

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Nearify//Event//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${toIcsUtc(new Date())}`,
    `DTSTART:${toIcsUtc(start)}`,
    `DTEND:${toIcsUtc(end)}`,
    `SUMMARY:${escapeIcsText(event.name || "Nearify Event")}`,
  ];
  const planLine = url ? `Before you go, see who you've met: ${planUrl(url)}` : "";
  const description = [planLine, event.description].filter(Boolean).join("\n\n");
  if (description) lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
  if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`);
  if (url) lines.push(`URL:${escapeIcsText(url)}`);
  lines.push("END:VEVENT", "END:VCALENDAR");

  return lines.join("\r\n");
}

function downloadEventIcs(event) {
  const ics = buildEventIcs(event);
  if (!ics) return;
  const base = String(event.name || "nearify-event")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "nearify-event";
  const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `${base}.ics`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

// The event page's plan section, where "People you might see" appears.
function planUrl(url) {
  try { const u = new URL(url, window.location.href); u.hash = "prepare"; return u.toString(); } catch (_) { return url; }
}

// Build a Google Calendar "add event" URL from existing event fields. Uses the
// same 2-hour default end as the .ics when no end time is present.
function buildGoogleCalendarUrl(event) {
  if (!event?.starts_at) return null;
  const start = new Date(event.starts_at);
  if (isNaN(start)) return null;
  const end = event.ends_at && !isNaN(new Date(event.ends_at))
    ? new Date(event.ends_at)
    : new Date(start.getTime() + 2 * 60 * 60 * 1000);

  const url = (typeof buildEventShareUrl === "function" && buildEventShareUrl(event)) || window.location.href;
  const details = [url ? `Before you go, see who you've met: ${planUrl(url)}` : "", event.description, url ? `Details: ${url}` : ""]
    .filter(Boolean).join("\n\n");

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.name || "Nearify Event",
    dates: `${toIcsUtc(start)}/${toIcsUtc(end)}`,
  });
  if (details) params.set("details", details);
  if (event.location) params.set("location", event.location);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

// Presentation wiring for the simplified flow: the "Add to Calendar" summary
// button (downloads an .ics), the goal "Change" control (reveals the existing
// picker), and the compact "Show my QR" disclosure. None of these change
// persistence, queries, QR values, or the TestFlight destination.
function wirePlanControls() {
  const prepareCta = document.getElementById("eventPrepareCta");
  const prepareBtn = document.getElementById("eventPrepareBtn");
  // "Attend" — record attendance, then reveal calendar options. Only when the
  // event has a start time. Calendar options: Google Calendar (opens a tab)
  // and Apple/Outlook (.ics).
  if (prepareCta && prepareBtn && currentEvent?.starts_at) {
    prepareCta.style.display = currentUser ? "" : "none";

    const googleLink = document.getElementById("eventCalendarGoogle");
    const icsBtn = document.getElementById("eventCalendarIcs");

    const googleUrl = buildGoogleCalendarUrl(currentEvent);
    if (googleLink) {
      if (googleUrl) googleLink.href = googleUrl;
      else googleLink.hidden = true;
    }

    let attendanceConfirmedThisVisit = false;
    prepareBtn.addEventListener("click", async () => {
      const options = document.getElementById("eventCalendarOptions");

      // If already expanded, treat the click as a collapse toggle.
      if (prepareBtn.getAttribute("aria-expanded") === "true") {
        if (options) options.hidden = true;
        prepareBtn.setAttribute("aria-expanded", "false");
        return;
      }

      // Not signed in — attendance requires a profile. Route through the
      // existing attendee sign-in flow, which returns to this page.
      if (!currentUser) {
        await beginAttendeeSignIn();
        return;
      }

      // A confirmed join should not submit another join_event RPC just to reopen calendars.
      if (attendanceConfirmedThisVisit) {
        if (options) options.hidden = false;
        prepareBtn.setAttribute("aria-expanded", "true");
        return;
      }

      // Signed in — record attendance, then reveal calendar options.
      const orig = prepareBtn.textContent;
      prepareBtn.disabled = true;
      prepareBtn.textContent = "Saving…";

      const ok = await recordAttendance(currentEvent.id);

      prepareBtn.disabled = false;
      if (!ok) {
        prepareBtn.textContent = orig;
        alert("Could not save that you joined this event. Please try again.");
        return;
      }

      attendanceConfirmedThisVisit = true;
      prepareBtn.textContent = "Joined ✓";
      document.dispatchEvent(new CustomEvent("nearify:attending", { detail: { event: currentEvent } }));
      if (options) options.hidden = false;
      prepareBtn.setAttribute("aria-expanded", "true");
    });

    if (icsBtn) {
      icsBtn.addEventListener("click", () => {
        downloadEventIcs(currentEvent);
      });
    }
  } else if (prepareCta) {
    prepareCta.style.display = "none";
  }

  // Goal "Change" — reveal the existing picker; behavior of the picker itself
  // (persistence/selected-state) is unchanged. The picker is hidden by
  // the goal summary when a goal is already selected; Change toggles it back on.
  const changeBtn = document.getElementById("eventIntentChangeBtn");
  const picker = document.getElementById("eventIntentPicker");
  if (changeBtn && picker) {
    changeBtn.addEventListener("click", () => {
      toggleEventGoalPicker();
    });
  }

}

function wireJoinActions() {
  const continueBtn = document.getElementById("eventContinueWithoutSignInBtn");
  const signInBtn = document.getElementById("eventAttendeeSignInBtn");
  const retryBtn = document.getElementById("eventOpenAppRetryBtn");

  if (continueBtn) {
    continueBtn.addEventListener("click", (e) => {
      e.preventDefault();
      // Guests must always be able to continue into the browser join flow.
      // Their selected goal is already stored under this event's local key.
      if (currentEvent?.id) window.location.href = getWebJoinUrl(currentEvent.id);
    });
  }

  if (signInBtn) {
    signInBtn.addEventListener("click", async (e) => {
      e.preventDefault();
      signInBtn.disabled = true;
      signInBtn.classList.add("loading");
      try {
        await beginAttendeeSignIn();
      } catch (error) {
        logger.error("[EventDetail] attendee sign-in failed", error);
        signInBtn.disabled = false;
        signInBtn.classList.remove("loading");
      }
    });
  }

  if (retryBtn) {
    retryBtn.addEventListener("click", (e) => {
      e.preventDefault();
      beginJoinFlow("retry_open_app");
    });
  }
}

function updateAuthPositioning() {
  const prompt = document.getElementById("eventAttendeeAuthPrompt");
  const signedInNote = document.getElementById("eventSignedInNote");
  if (!prompt || !signedInNote) return;

  if (currentUser) {
    prompt.style.display = "none";
    signedInNote.style.display = "";
  } else {
    prompt.style.display = "";
    signedInNote.style.display = "none";
  }
}

async function hydrateIntent() {
  if (!currentUser?.id) {
    // Ghost / unauthenticated: localStorage only, no RPC available
    const localIntent = localStorage.getItem(intentStorageKey());
    selectedIntent = INTENT_OPTIONS.includes(localIntent) ? localIntent : null;
    updateIntentUI();
    if (selectedIntent) {
      showEventGoalSummary(selectedIntent, { saved: true });
      const continueBtn = document.getElementById("eventContinueWithoutSignInBtn");
      if (continueBtn) continueBtn.textContent = "Review your saved goal";
    }
    return;
  }

  // Source of truth: event_attendees.intent_primary for this event
  const attendeeIntent = await fetchAttendeeIntent(currentUser.id, currentEvent?.id);
  if (attendeeIntent && INTENT_OPTIONS.includes(attendeeIntent)) {
    // Intent already set (from iOS or a previous web session) — show read-only
    selectedIntent = attendeeIntent;
    updateIntentUI();
    showEventGoalSummary(attendeeIntent,{saved:true});
    return;
  }

  // Attendee exists but no intent set — show editable picker
  // Surface any localStorage pre-selection without persisting it
  const localIntent = localStorage.getItem(intentStorageKey());
  if (localIntent && INTENT_OPTIONS.includes(localIntent)) {
    selectedIntent = localIntent;
    updateIntentUI();
    showEventGoalSummary(localIntent, { saved: true });
  }
}

async function maybeContinueAfterAuth() {
  const authState = parseStoredJson(ATTENDEE_AUTH_KEY);
  if (!authState || !currentUser || !currentEvent?.id) return;
  if (authState.eventId !== currentEvent.id || authState.continueJoin !== true) return;

  if (authState.intent && INTENT_OPTIONS.includes(authState.intent)) {
    await persistIntent(authState.intent);
  }

  localStorage.removeItem(ATTENDEE_AUTH_KEY);

  // Only attempt the app deep link on mobile — desktop stays on the event page
  if (isMobile() && new URLSearchParams(window.location.search).get("web") !== "1") {
    beginJoinFlow("after_attendee_sign_in");
  }
}

async function loadIntelligence(event) {
  const intelSection = document.getElementById("eventIntelSection");
  const signInGate = document.getElementById("eventIntelSignInGate");
  const signInDesc = document.getElementById("eventIntelSignInDesc");
  const intelContainer = document.getElementById("eventIntelContainer");

  if (!intelSection) return;
  intelSection.style.display = "";

  if (!currentUser) {
    if (signInDesc) {
      signInDesc.textContent =
        `Sign in to see who you met at ${event.name}.`;
    }
    if (signInGate) signInGate.style.display = "";

    const signInBtn = document.getElementById("eventIntelSignInBtn");
    if (signInBtn) {
      signInBtn.addEventListener("click", () => goToSignIn());
    }
    return;
  }

  if (!intelContainer) return;

  const [recorded, mine] = await Promise.all([
    fetchIntelligence(event.id).then(({ data }) => data || []).catch((err) => {
      logger.error("[EventDetail] intelligence load error:", err);
      return null;
    }),
    readPrivatePeople({ rpc: (name, params) => supabase.rpc(name, params), userId: currentUser.id })
      .catch(() => ({ people: {}, locked: false })),
  ]);
  renderPeopleMet(intelContainer, {
    privateRows: privatePeopleMetAt(mine.people, event.id), locked: mine.locked, recorded, eventId: event.id,
  });
}

/** After an event is over: the next one, with Join. */
async function loadNextEvent(event) {
  const container = document.getElementById("eventNextSection");
  if (!container) return;
  try {
    const next = nextEvent(await fetchPublicEvents(), event.id);
    const profileId = next && currentUser ? await getMyProfileId().catch(() => null) : null;
    const joined = profileId ? await getOwnEventAttendance(next.id, profileId) : false;
    renderNextEvent(container, next, { joined, join: profileId ? () => recordAttendance(next.id) : null });
  } catch (err) {
    logger.warn("[EventDetail] next event:", err);
  }
}

// ---------------------------------------------------------------------------
// Attendee discovery
// ---------------------------------------------------------------------------

function getInitials(name) {
  if (!name) return "?";
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

function getTagArray(value, limit = 3) {
  if (!value) return [];
  const arr = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  return arr.slice(0, limit).map((s) => String(s).trim()).filter(Boolean);
}

// The RPC enforces membership and event-specific opt-in on the server.
// Never query the unfiltered event_attendees/profiles roster in this path.
let attendeeDiscoveryUnavailable = false;
async function fetchEventAttendees(eventId) {
  attendeeDiscoveryUnavailable = false;
  if (!currentUser?.id) return [];
  const { data, error } = await supabase.rpc("get_event_connection_people", {
    p_event: eventId,
  });
  if (error) {
    attendeeDiscoveryUnavailable = true;
    logger.error("[EventDetail] consented discovery unavailable:", error);
    return [];
  }
  return (data || []).map((a) => ({
    profileId: a.profile_id,
    name: a.name || "Attendee",
    avatarUrl: a.avatar_url || null,
    intent: a.intent_primary || null,
    intent_primary: a.intent_primary || null,
    intent_secondary: a.intent_secondary || null,
    interests: a.interests || null,
    skills: a.skills || null,
  }));
}

// Only read the caller's own attendance. A consent-filtered roster cannot
// establish whether the caller is a member, since their consent may be off.
async function getOwnEventAttendance(eventId, profileId) {
  if (!currentUser?.id || !profileId) return false;
  const { data, error } = await supabase
    .from("event_attendees")
    .select("id,status")
    .eq("event_id", eventId)
    .eq("profile_id", profileId)
    .in("status", ["joined", "inEvent"])
    .limit(1);
  if (error) {
    logger.error("[EventDetail] own attendance lookup failed:", error);
    return false;
  }
  return !!data?.length;
}

// Insert/update only the caller's own event preference. RLS must enforce
// ownership and current membership regardless of this client-side gating.
async function renderDiscoveryConsentControl(eventId, profileId, isAttendee, isPast) {
  const section = document.getElementById("attendeeDiscoverySection");
  if (!section) return;
  let control = document.getElementById("eventDiscoveryConsentControl");
  if (!control) {
    control = document.createElement("div");
    control.id = "eventDiscoveryConsentControl";
    control.className = "attendee-discovery-consent";
    const summary=section.querySelector('summary');
    if(summary)summary.after(control);else section.prepend(control);
  }
  control.replaceChildren();
  if (!currentUser?.id || !profileId) {
    control.style.display = "none";
    return;
  }
  control.style.display = "";
  const { data: enabled, error } = await supabase.rpc(
    "get_my_event_discovery_preference", { p_event_id: eventId }
  );
  if (error) {
    logger.error("[EventDetail] discovery preference unavailable:", error);
    control.textContent = "Discovery preference is currently unavailable.";
    return;
  }

  // A former attendee must still be able to withdraw. The database
  // permits deleting/updating their own preference without active membership.
  // Enabling discovery remains restricted to active attendees.
  if (!isAttendee && enabled !== true) {
    control.style.display = "none";
    return;
  }
  const label = document.createElement("label");
  const input = document.createElement("input");
  input.type = "checkbox";
  input.checked = enabled === true;
  input.disabled = !isAttendee;
  label.append(input, document.createTextNode(
    " Let other people who joined this event discover my name, photo, interests, skills and event goals."
  ));
  const note = document.createElement("p");
  note.textContent = isAttendee
    ? "Off by default. You can withdraw at any time. Only signed-in people who joined can see opted-in people."
    : "You are no longer marked as joined. You can still withdraw your previous discovery consent below.";
  const feedback = document.createElement("p");
  feedback.setAttribute("role", "status");
  control.append(label, note, feedback);
  if (!isAttendee && enabled === true) {
    const withdraw = document.createElement("button");
    withdraw.type = "button";
    withdraw.textContent = "Withdraw discovery consent";
    control.append(withdraw);
    withdraw.addEventListener("click", async () => {
      withdraw.disabled = true;
      const { error: withdrawError } = await supabase
        .from("event_discovery_preferences")
        .delete()
        .eq("event_id", eventId)
        .eq("profile_id", profileId);
      if (withdrawError) {
        feedback.textContent = "Withdrawal failed. Please try again.";
        withdraw.disabled = false;
        logger.error("[EventDetail] consent withdrawal failed:", withdrawError);
      } else {
        feedback.textContent = "Discovery consent withdrawn.";
        input.checked = false;
        withdraw.remove();
      }
    });
    return;
  }
  input.addEventListener("change", async () => {
    const next = input.checked;
    input.disabled = true;
    feedback.textContent = "Saving preference…";
    const { error: saveError } = await supabase
      .from("event_discovery_preferences")
      .upsert({ event_id: eventId, profile_id: profileId, discoverable: next },
        { onConflict: "event_id,profile_id" });
    if (saveError) {
      input.checked = !next;
      feedback.textContent = "Could not save your preference. Please try again.";
      logger.error("[EventDetail] discovery preference save failed:", saveError);
    } else {
      feedback.textContent = next ? "Discovery enabled for this event." : "Discovery disabled for this event.";
      await loadAttendeeDiscovery(eventId, false);
    }
    input.disabled = false;
  });
}

async function fetchMyConnections() {
  if (!currentUser) return [];

  // Fetch every relationship state (proposed_by_me, proposed_by_them,
  // confirmed, ghost_claimed) so the optional full list can render a durable
  // Save / Saved / Save back / Connected state. Suggestions use the separate
  // server-authorized preparation and opted-in listing reads.
  const { data, error } = await supabase.rpc("get_my_connections", { p_status: "all" });
  if (error) {
    logger.warn("[PeopleYouKnow] get_my_connections failed", error);
    return [];
  }

  return Array.isArray(data) ? data : [];
}

function renderWhyAttend(reasons = []) {
  const section = document.getElementById("whyAttendSection");
  const list = document.getElementById("whyAttendList");
  if (!section || !list) return;

  const meaningful = reasons
    .map((reason) => ({
      title: String(reason?.title || reason?.reason || "").trim(),
      description: String(reason?.description || "").trim(),
    }))
    .filter((reason) => reason.title)
    .slice(0, 3);

  if (!meaningful.length) {
    section.style.display = "none";
    list.innerHTML = "";
    return;
  }

  list.innerHTML = "";
  meaningful.forEach((reason) => {
    const item = document.createElement("li");
    const icon = document.createElement("span");
    const text = document.createElement("span");
    icon.className = "why-attend-check";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "✓";

    const title = document.createElement("span");
    title.textContent = reason.title;
    text.appendChild(title);

    if (reason.description) {
      const description = document.createElement("small");
      description.textContent = reason.description;
      text.appendChild(description);
    }

    item.appendChild(icon);
    item.appendChild(text);
    list.appendChild(item);
  });

  section.style.display = "";
}

function buildAttendeeCard(attendee, showDetails, cardState = CONNECTION_STATE.SAVE, eventId = null) {
  const initials    = getInitials(attendee.name);
  const intentLabel = attendee.intent ? (INTENT_LABELS[attendee.intent] || attendee.intent) : null;
  const tags        = showDetails
    ? (getTagArray(attendee.interests).length ? getTagArray(attendee.interests) : getTagArray(attendee.skills))
    : [];

  const card = document.createElement("div");
  card.className = "attendee-card";

  const avatarEl = document.createElement("div");
  avatarEl.className = "attendee-avatar";
  // Only show real photos to signed-in users. Anonymous visitors always get
  // the initials placeholder — user photos are not exposed when logged out.
  if (attendee.avatarUrl && currentUser) {
    const img = document.createElement("img");
    img.className = "attendee-avatar-img";
    img.src = attendee.avatarUrl;
    img.alt = initials;
    img.loading = "lazy";
    avatarEl.appendChild(img);
  } else {
    const placeholder = document.createElement("div");
    placeholder.className = "attendee-avatar-placeholder";
    placeholder.textContent = initials;
    avatarEl.appendChild(placeholder);
  }

  const infoEl = document.createElement("div");
  infoEl.className = "attendee-info";

  const nameEl = document.createElement("div");
  nameEl.className = "attendee-name";
  nameEl.textContent = attendee.name;
  infoEl.appendChild(nameEl);

  if (intentLabel) {
    const goalEl = document.createElement("div");
    goalEl.className = "attendee-goal";
    goalEl.textContent = "Goal: " + intentLabel;
    infoEl.appendChild(goalEl);
  }

  if (tags.length) {
    const tagsEl = document.createElement("div");
    tagsEl.className = "attendee-interests";
    tags.forEach((tag) => {
      const pill = document.createElement("span");
      pill.className = "attendee-interest-pill";
      pill.textContent = tag;
      tagsEl.appendChild(pill);
    });
    infoEl.appendChild(tagsEl);
  }

  card.appendChild(avatarEl);
  card.appendChild(infoEl);

  // Opening a profile does not send an invitation or exchange personal details.
  if (showDetails && eventId && attendee.profileId) {
    const connect = document.createElement("a");
    connect.className = "btn secondary";
    connect.textContent = "View profile & connect";
    connect.href = "/profile.html?id=" + encodeURIComponent(attendee.profileId);
    card.appendChild(connect);
  }

  return card;
}

/**
 * Build the Save / Saved / Save back / Connected control for an attendee card.
 * Reuses the canonical confirm_relationship write path. Static states render as
 * a label; actionable states render an accessible button.
 */
function buildAttendeeSaveControl(profileId, cardState, eventId) {
  const wrap = document.createElement("div");
  wrap.className = "attendee-save";

  if (cardState === CONNECTION_STATE.SAVED) {
    wrap.appendChild(buildSaveStatusLabel("Saved"));
    return wrap;
  }
  if (cardState === CONNECTION_STATE.CONNECTED) {
    wrap.appendChild(buildSaveStatusLabel("Connected"));
    return wrap;
  }

  const isSaveBack = cardState === CONNECTION_STATE.SAVE_BACK;
  const originalText = isSaveBack ? "Save back" : "Save";

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "attendee-save-btn btn primary";
  btn.textContent = originalText;

  const err = document.createElement("p");
  err.className = "attendee-save-error";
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
      otherProfileId: profileId,
      eventId,
      isInFlight: () => inFlight,
      setInFlight: (v) => {
        inFlight = v;
        btn.disabled = v;   // disable while running; prevents double submission
      },
    });

    if (outcome.blocked) return;

    if (!outcome.ok) {
      logger.warn("[AttendeeSave] confirm_relationship failed", outcome.error);
      btn.removeAttribute("aria-busy");
      btn.textContent = originalText;
      err.textContent = "Couldn't save — try again.";
      err.style.display = "";
      return;
    }

    const label = buildSaveStatusLabel(
      outcome.state === CONNECTION_STATE.CONNECTED ? "Connected" : "Saved"
    );
    btn.replaceWith(label);
  });

  wrap.appendChild(btn);
  wrap.appendChild(err);
  return wrap;
}

function buildSaveStatusLabel(text) {
  const el = document.createElement("span");
  el.className = "attendee-save-status";
  el.textContent = text;
  return el;
}

function renderAttendeeDiscovery(attendees, myProfileId, isFullAccess, stateMap = new Map(), eventId = null) {
  const grid    = document.getElementById("attendeeDiscoveryGrid");
  const gate    = document.getElementById("attendeeDiscoveryGate");
  const section = document.getElementById("attendeeDiscoverySection");
  if (!grid || !section) return;

  const others  = attendees.filter((a) => a.profileId !== myProfileId);
  if (!others.length) return;

  // Option B — co-attendee gating: only attendees of THIS event may see the
  // roster of other attendees (names/photos/intent). Non-attendees (whether
  // signed in or anonymous) see no stranger cards — just the gate message.
  const visible = isFullAccess ? others : [];
  const gated   = !isFullAccess && others.length > 0;

  grid.innerHTML = "";
  visible.forEach((a) => {
    const cardState = stateMap.get(a.profileId) || CONNECTION_STATE.SAVE;
    grid.appendChild(buildAttendeeCard(a, isFullAccess, cardState, eventId));
  });

  if (gated && gate) {
    const msg = gate.querySelector(".attendee-gate-message");
    if (msg) {
      msg.textContent = currentUser
        ? "Join this event to see who else has joined and what they're here for."
        : "Sign in and join this event to see who else has joined and what they're here for.";
    }
    gate.style.display = "";
  } else if (gate) {
    gate.style.display = "none";
  }

  section.style.display = "";
}

async function loadAttendeeDiscovery(eventId, isPast = false) {
  let myProfileId = null;
  if (currentUser?.id) {
    const { data: p } = await supabase
      .from("profiles").select("id").eq("user_id", currentUser.id).maybeSingle();
    myProfileId = p?.id ?? null;
  }
  const isAttendee = await getOwnEventAttendance(eventId, myProfileId);
  const isFullAccess = !!currentUser && isAttendee;
  await renderDiscoveryConsentControl(eventId, myProfileId, isAttendee, isPast);

  // Never fetch a roster for guests or non-attendees, even for display gating.
  const attendees = isFullAccess ? await fetchEventAttendees(eventId) : [];
  // This count is opt-in discovery participation, NOT total event attendance.
  if (!isPast) renderMomentumIndicator(attendees);

  const connections = (!isPast && isFullAccess) ? await fetchMyConnections() : [];
  renderWhyAttend([]); // An opted-in listing does not establish future attendance.

  document.getElementById("eventPeopleSearch")?.remove();
  const grid = document.getElementById("attendeeDiscoveryGrid");
  const gate = document.getElementById("attendeeDiscoveryGate");
  if (grid) grid.replaceChildren();
  if (gate) gate.style.display = "none";
  const peopleCopy = document.getElementById("eventPlanPeopleCopy");
  const discoverySection=document.getElementById("attendeeDiscoverySection");
  if(discoverySection)discoverySection.style.display="";
  if (!isFullAccess && isPast) {
    if (peopleCopy) peopleCopy.textContent = currentUser
      ? "Only people who joined this event can see who else did."
      : "If you joined this event, sign in to see who else did.";
    if (discoverySection) discoverySection.style.display = "none";
    return;
  }
  if (!isFullAccess) {
    if (peopleCopy) peopleCopy.textContent = currentUser
      ? "Join this event to discover people who choose to be visible."
      : "Guests connect by QR. To discover people who choose to be visible, sign in and join this event.";
    if (gate) {
      const msg = gate.querySelector(".attendee-gate-message");
      if (msg) msg.textContent = currentUser
        ? "Join this event to discover people who choose to be visible."
        : "Sign in and join this event to discover people who choose to be visible.";
      gate.style.display = "";
    }
    return;
  }
  if (attendeeDiscoveryUnavailable) {
    if (peopleCopy) peopleCopy.textContent = "People couldn't load. Please try again.";
    if (grid) {
      const retry = document.createElement("button"); retry.type = "button";
      retry.className = "btn secondary"; retry.textContent = "Try again";
      retry.onclick = () => { retry.disabled = true; loadAttendeeDiscovery(eventId, isPast); };
      grid.appendChild(retry);
    }
    return;
  }
  if (!attendees.some((attendee) => attendee.profileId !== myProfileId)) {
    if (peopleCopy) peopleCopy.textContent = isPast
      ? "Nobody else who joined chose to be visible."
      : "No other people who joined have opted into discovery yet. You can still connect in person using Nearify QR codes.";
    // What is left inside is this person's own choice to be visible.
    const summary = discoverySection?.querySelector("summary");
    if (isPast && summary) summary.textContent = "Your visibility";
    return;
  }
  if (grid) {
    let search = document.getElementById("eventPeopleSearch");
    if (!search) {
      search = document.createElement("input"); search.id = "eventPeopleSearch";
      search.type = "search"; search.placeholder = "Find a name";
      search.setAttribute("aria-label", "Find a person at this event");
      search.addEventListener("input", () => {
        const query = search.value.trim().toLocaleLowerCase();
        grid.querySelectorAll(".attendee-card").forEach(card => {
          card.hidden = !card.querySelector(".attendee-name")?.textContent.toLocaleLowerCase().includes(query);
        });
      });
      grid.before(search);
    }
    search.value = "";
  }
  const stateMap = buildConnectionStateMap(connections);
  renderAttendeeDiscovery(attendees, myProfileId, true, stateMap, eventId);
}

/** Signed-in attendees get a link to their one QR (short-lived, /handshake/). */
async function renderPersonalConnectSection(eventId) {
  const section = document.getElementById("personalConnectSection");
  if (!section || !eventId || hasEnded(currentEvent)) return;
  try {
    if (await getMyProfileId()) section.style.display = "";
  } catch (error) {
    logger.error("[PersonalConnect] Failed to render", error);
  }
}



let html2canvasLoader = null;

function slugifyPosterFileName(eventName) {
  const base = String(eventName || "nearify-event")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "nearify-event";
  return `nearify-${base}-poster.png`;
}

function loadHtml2Canvas() {
  if (window.html2canvas) return Promise.resolve(window.html2canvas);
  if (html2canvasLoader) return html2canvasLoader;

  html2canvasLoader = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js";
    script.async = true;
    script.onload = () => resolve(window.html2canvas);
    script.onerror = () => reject(new Error("Failed to load html2canvas"));
    document.head.appendChild(script);
  });

  return html2canvasLoader;
}

async function downloadPosterCard(event) {
  const button = document.getElementById("eventDownloadPosterBtn");
  const posterCard = document.getElementById("eventPosterCard");
  if (!button || !posterCard) return;

  const originalText = button.textContent;
  button.disabled = true;
  button.textContent = "Preparing...";

  try {
    const html2canvas = await loadHtml2Canvas();
    const scale = Math.min(3, Math.max(2, window.devicePixelRatio || 2));
    const canvas = await html2canvas(posterCard, {
      backgroundColor: null,
      scale,
      useCORS: true,
      logging: false,
    });

    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = slugifyPosterFileName(event?.name);
    document.body.appendChild(link);
    link.click();
    link.remove();
  } catch (error) {
    logger.error("[EventDetail] poster download error:", error);
    button.textContent = "Download failed";
    setTimeout(() => {
      button.textContent = originalText;
      button.disabled = false;
    }, 1500);
    return;
  }

  button.textContent = originalText;
  button.disabled = false;
}
function resolvePosterImage(event) {
  const candidates = [
    event.poster_url,
    event.poster_image_url,
    event.image_url,
    event.cover_image_url,
    event.banner_url,
    event.image,
    event.poster,
  ];
  return candidates.find((value) => typeof value === "string" && value.trim()) || null;
}

function renderPosterCard(event) {
  const media = document.getElementById("eventPosterMedia");
  const image = document.getElementById("eventPosterImage");
  const fallback = document.getElementById("eventPosterFallback");
  const title = document.getElementById("eventPosterTitle");
  const date = document.getElementById("eventPosterDate");
  const location = document.getElementById("eventPosterLocation");
  const description = document.getElementById("eventPosterDescription");
  const actions = document.getElementById("eventPosterActions");
  const downloadBtn = document.getElementById("eventDownloadPosterBtn");

  if (title) title.textContent = event.name || "Nearify Event";
  if (date) date.textContent = event.starts_at ? formatDateTime(event.starts_at) : "Date to be announced";
  if (location) location.textContent = event.location || "Location to be announced";
  if (description) description.textContent = event.description || "Join this event in Nearify for live attendee recommendations.";

  const posterUrl = resolvePosterImage(event);
  if (posterUrl && media && image && fallback) {
    image.src = posterUrl;
    image.alt = `${event.name || "Event"} poster`;
    media.style.display = "";
  }

  if (actions) {
    actions.innerHTML = "";
    if (downloadBtn) {
      actions.appendChild(downloadBtn);
      downloadBtn.onclick = () => downloadPosterCard(event);
    }
  }
}

// ---------------------------------------------------------------------------
// Event poster is ADMIN-ONLY. The panel/Download button are hidden by default
// in the HTML; we render + reveal them only after the server-backed admin check
// (is_admin() via fetchIsAdmin) resolves GRANTED for the CURRENT user. Fails
// closed: signed-out users, non-admins, and any error keep the non-admin view
// (no poster generated, no poster wording). Idempotent + guarded against stale
// auth events so repeated auth changes can't duplicate or wrongly reveal it.
let _posterRevealToken = 0;

async function applyPosterAdminGate(event) {
  const panel = document.getElementById("eventPosterPanel");

  // Resolve who we're gating for right now; a later auth event bumps the token
  // so an in-flight check for a previous user can never reveal for a new one.
  const token = ++_posterRevealToken;
  let userId = null;
  try {
    userId = currentUser?.id ?? null;
    if (userId === null) {
      const { data } = await supabase.auth.getUser();
      userId = data?.user?.id ?? null;
    }
  } catch {
    userId = null;
  }

  // Fail closed by default: keep the admin-only Organizer tools poster hidden
  // and do not generate poster content.
  const denyView = () => {
    if (token !== _posterRevealToken) return;
    if (panel) panel.hidden = true;
  };

  if (!userId) {
    denyView();
    return;
  }

  let isAdmin = false;
  try {
    isAdmin = await fetchIsAdmin(supabase, userId);
  } catch {
    isAdmin = false; // fail closed on error
  }

  // A newer gate run (e.g. account switch / repeated auth event) supersedes us.
  if (token !== _posterRevealToken) return;

  if (!isAdmin) {
    denyView();
    return;
  }

  // Admin: render the poster and reveal the Organizer tools section.
  renderPosterCard(event);
  if (panel) panel.hidden = false;
}

// ---------------------------------------------------------------------------
// SEO: JSON-LD + Canonical
// ---------------------------------------------------------------------------

function injectJsonLd(event, isPast) {
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Event",
    "name": event.name,
    "description": plainDescription(event.description) || `Discover people who joined ${event.name} and opted in to connect.`,
    "url": `https://nearify.org/events/event.html?slug=${encodeURIComponent(event.slug || event.id)}`,
    "eventAttendanceMode": "https://schema.org/OfflineEventAttendanceMode",
    "eventStatus": "https://schema.org/EventScheduled",
    "organizer": {
      "@type": "Organization",
      "name": "Nearify",
      "url": "https://nearify.org"
    }
  };
  if (event.starts_at) jsonLd.startDate = event.starts_at;
  if (event.ends_at) jsonLd.endDate = event.ends_at;
  if (event.location) {
    jsonLd.location = { "@type": "Place", "name": event.location };
  }

  let script = document.getElementById("nearify-jsonld");
  if (!script) {
    script = document.createElement("script");
    script.id = "nearify-jsonld";
    script.type = "application/ld+json";
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(jsonLd);
}

function injectCanonical(event) {
  const slug = event.slug || event.id;
  const href = `https://nearify.org/events/event.html?slug=${encodeURIComponent(slug)}`;
  let link = document.querySelector('link[rel="canonical"]');
  if (!link) {
    link = document.createElement("link");
    link.rel = "canonical";
    document.head.appendChild(link);
  }
  link.href = href;
}

// ---------------------------------------------------------------------------
// Social proof: attendee count + momentum
// ---------------------------------------------------------------------------

function buildMomentumLine(attendees) {
  const count = attendees.length;
  if (count === 0) return null;

  // Compute intent breakdown for flavor text
  const intentCounts = {};
  attendees.forEach((a) => {
    if (a.intent) intentCounts[a.intent] = (intentCounts[a.intent] || 0) + 1;
  });

  const intentLabelsShort = {
    meet_people: "networking",
    find_cofounder: "building",
    hire: "hiring",
    explore_ideas: "exploring",
    demo_something: "demoing",
  };

  // Find top 2 intents (only if they represent meaningful portion)
  const sorted = Object.entries(intentCounts)
    .sort((a, b) => b[1] - a[1])
    .filter(([, c]) => c >= 2 && c / count >= 0.2);

  let flavor = "";
  if (sorted.length >= 2) {
    flavor = `${intentLabelsShort[sorted[0][0]] || ""} · ${intentLabelsShort[sorted[1][0]] || ""}`;
  } else if (sorted.length === 1 && sorted[0][1] >= 3) {
    flavor = intentLabelsShort[sorted[0][0]] || "";
  }

  return { count, flavor };
}

function renderMomentumIndicator(attendees) {
  const el = document.getElementById("eventMomentum");
  if (!el) return;

  const momentum = buildMomentumLine(attendees);
  if (!momentum) return;

  // This is the consented roster size, not the total event attendance.
  const countText = momentum.count === 1
    ? "1 person who joined and opted into discovery"
    : `${momentum.count} people who joined and opted into discovery`;

  let html = `<span class="momentum-count">${escapeHtml(countText)}</span>`;
  if (momentum.flavor) {
    html += `<span class="momentum-flavor">${escapeHtml(momentum.flavor)}</span>`;
  }

  el.innerHTML = html;
  el.style.display = "";
}

async function populatePage(event) {
  const isPast = hasEnded(event);

  // SEO
  injectJsonLd(event, isPast);
  injectCanonical(event);

  // Better page title with location context
  const titleParts = [event.name];
  if (event.location) titleParts.push(event.location);
  titleParts.push("Nearify");
  document.title = titleParts.join(" | ");

  const setMeta = (sel, val) => {
    const el = document.querySelector(sel);
    if (el) el.setAttribute("content", val);
  };

  const ogDescription = plainDescription(event.description)
    || `Join ${event.name}${event.location ? ` at ${event.location}` : ""} — discover and connect with attendees in real time.`;

  setMeta('meta[property="og:title"]', `${event.name} | Nearify`);
  setMeta('meta[name="twitter:title"]', `${event.name} | Nearify`);
  setMeta('meta[property="og:description"]', ogDescription);
  setMeta('meta[name="twitter:description"]', ogDescription);
  setMeta('meta[property="og:url"]', `https://nearify.org/events/event.html?slug=${encodeURIComponent(event.slug || event.id)}`);

  // Dynamic OG image — points to edge function that generates per-event SVG
  const ogImageParam = event.slug ? `slug=${encodeURIComponent(event.slug)}` : `id=${encodeURIComponent(event.id)}`;
  const ogImageUrl = `https://unndeygygkgodmmdnlup.supabase.co/functions/v1/og-image?${ogImageParam}`;
  setMeta('meta[property="og:image"]', ogImageUrl);
  setMeta('meta[property="og:image:width"]', "1200");
  setMeta('meta[property="og:image:height"]', "630");
  // Twitter/X fallback to static PNG (SVG not supported on X)
  setMeta('meta[name="twitter:image"]', "https://nearify.org/assets/images/og-default.png");

  const kickerEl = document.getElementById("eventKicker");
  const titleEl = document.getElementById("eventTitle");
  const subheadEl = document.getElementById("eventSubhead");

  if (kickerEl) kickerEl.textContent = isPast ? "Past Event" : isHappening(event) ? "Happening now" : "Nearify Event";
  if (titleEl) titleEl.textContent = event.name;
  if (subheadEl) {
    // Keep the top summary concise: a short tagline, NOT the full description.
    // The full description expands inline from the summary "Read more" control.
    subheadEl.textContent = isPast
      ? "This event has ended."
      : "Meet in person. Save the connections you want to keep.";
  }

  document.body.classList.toggle("event-past", isPast);
  document.body.classList.toggle("event-guest", !currentUser && !isPast);
  renderMetaGrid(event, isPast);
  renderSummaryPreview(event);
  renderClubhouseReturn(event);
  setCurrentEventId(event.id);

  // Share button — rendered into the momentum area for both past and upcoming
  const momentumEl = document.getElementById("eventMomentum");
  if (momentumEl) {
    renderShareButton(momentumEl, {
      title: event.name + " | Nearify",
      text: buildEventShareText(event),
      url: buildEventShareUrl(event),
    }, { label: "Share", className: "btn secondary cc-action-btn", trackCta: "event_detail_share" });
  }

  if (isPast) {
    const heroActions = document.getElementById("eventHeroActions");
    const prepareCta = document.getElementById("eventPrepareCta");
    const intentSection = document.getElementById("eventIntentSection");
    const authPrompt = document.getElementById("eventAttendeeAuthPrompt");
    const signedInNote = document.getElementById("eventSignedInNote");
    const fallback = document.getElementById("eventAppFallback");

    if (heroActions) heroActions.style.display = "none";
    if (prepareCta) prepareCta.style.display = "none";
    if (authPrompt) authPrompt.style.display = "none";
    if (signedInNote) signedInNote.style.display = "none";
    if (fallback) fallback.style.display = "none";

    // Past events: no prepare/goal/install/check-in prompts. Keep only a compact
    // attendee recap (reusing the existing discovery data) inside the plan panel.
    const sections = document.getElementById("eventSections");
    const goalItem = document.getElementById("eventPlanGoalItem");
    const atEventItem = document.getElementById("eventPlanAtEventItem");
    const planHeading = document.getElementById("eventPlanHeading");
    const peopleTitle = document.getElementById("eventPlanPeopleTitle");
    const peopleCopy = document.getElementById("eventPlanPeopleCopy");
    if (sections) sections.style.display = "";
    if (intentSection) intentSection.style.display = "none";
    if (goalItem) goalItem.style.display = "none";
    if (atEventItem) atEventItem.style.display = "none";
    if (planHeading) planHeading.textContent = "Who joined";
    if (peopleTitle) peopleTitle.hidden = true; // the section heading already says it
    // Everything about getting ready, or meeting someone there, is over.
    for (const el of [document.querySelector(".event-prep-intro"), document.getElementById("eventNetworkNotesDisclosure")]) {
      if (el) el.hidden = true;
    }
    if (peopleCopy) peopleCopy.textContent = "People who joined this event and chose to be discoverable.";

    const heroEl = document.querySelector(".event-hero");
    if (heroEl) heroEl.classList.add("event-hero--past");

    await loadAttendeeDiscovery(event.id, true);
    await loadIntelligence(event);
    await loadNextEvent(event);
  } else {
    // Event poster tools are admin-only; render/reveal only after the
    // server-backed admin check resolves GRANTED (fails closed otherwise).
    await applyPosterAdminGate(event);

    const sections = document.getElementById("eventSections");
    if (sections) sections.style.display = "";

    wireIntentCapture();
    wirePlanControls();
    wireJoinActions();
    updateAuthPositioning();
    await hydrateIntent();
    await maybeContinueAfterAuth();
    await loadAttendeeDiscovery(event.id, false);
  }

  const skeleton = document.getElementById("eventSkeleton");
  const heroCopy = document.getElementById("eventHeroCopy");
  if (skeleton) skeleton.style.display = "none";
  if (heroCopy) heroCopy.style.display = "";
}

async function maybeShowOrganizerSection(event) {
  const section = document.getElementById("organizerSection");
  if (!section) return;
  const canManage = await canManageEvent(event);
  if (!canManage) return;
  section.style.display = "";
  await loadOrganizerInsights(event);
}

// ---------------------------------------------------------------------------
// Post-creation success banner
// ---------------------------------------------------------------------------

function maybeShowCreatedBanner(event) {
  const params = new URLSearchParams(window.location.search);
  if (params.get("created") !== "1") return;

  const banner = document.getElementById("eventCreatedBanner");
  if (!banner) return;

  banner.style.display = "";

  // Clean the URL (remove ?created=1) without reload
  const cleanUrl = new URL(window.location.href);
  cleanUrl.searchParams.delete("created");
  window.history.replaceState({}, "", cleanUrl.toString());

  // Wire quick actions
  const copyBtn = document.getElementById("createdCopyLink");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const slug = event.slug || event.id;
      const url = `https://nearify.org/events/event.html?slug=${encodeURIComponent(slug)}`;
      try {
        await navigator.clipboard.writeText(url);
        copyBtn.textContent = "Copied";
        setTimeout(() => { copyBtn.textContent = "Copy link"; }, 1500);
      } catch {
        copyBtn.textContent = "Failed";
        setTimeout(() => { copyBtn.textContent = "Copy link"; }, 1500);
      }
    });
  }

  const qrBtn = document.getElementById("createdShowQr");
  if (qrBtn) {
    qrBtn.addEventListener("click", () => {
      // Scroll to the Share your Nearify profile (QR) section
      const poster = document.getElementById("personalConnectSection");
      if (poster) poster.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  }

  // Auto-dismiss after 8 seconds
  setTimeout(() => {
    banner.style.opacity = "0";
    setTimeout(() => { banner.style.display = "none"; }, 300);
  }, 8000);
}

async function init() {
  try {
    currentEvent = await fetchEvent();
    if (!currentEvent) {
      showNotFound();
      return;
    }

    currentUser = await fetchCurrentUser();
    await populatePage(currentEvent);
    // Lets optional panels (eventBriefPage.js) build on the loaded event.
    window.__NEARIFY_EVENT__ = currentEvent;
    document.dispatchEvent(new CustomEvent("nearify:event-ready", { detail: { event: currentEvent } }));
    requestAnimationFrame(()=>focusEventPreparation());
    await renderPersonalConnectSection(currentEvent.id);
    await maybeShowOrganizerSection(currentEvent);

    // Show success banner if arriving from event creation
    maybeShowCreatedBanner(currentEvent);

    patchAppStoreLinks();
    trackPageView({ eventId: currentEvent.id });
    if (!currentUser) trackGuestFunnel("guest_event_opened", currentEvent.id, {}, { once: true });
    wireAppCtaTracking();
  } catch (err) {
    logger.error("[EventDetail] load error:", err);
    showNotFound("Something went wrong loading this event. Please try again.");
  }
}

init();
window.__EVENT_DETAIL_BOOTED__ = true;

window.addEventListener('hashchange',()=>focusEventPreparation());
