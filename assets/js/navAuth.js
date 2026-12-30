import { supabase } from "./supabaseClient.js";
import { fetchIsAdmin, resetAdminCache } from "./adminAccess.js";
import { signOutHere } from "./signOut.js?v=20261230-thisdevice1";

// ---------------------------------------------------------------------------
// Hamburger / nav-drawer toggle (wired here since this module loads on every page)
// ---------------------------------------------------------------------------

// Keep one People destination in the primary navigation for everyone.
function addPeopleLink() {
  for (const menu of document.querySelectorAll(".nav-links, #navDrawer")) {
    if (menu.querySelector('a[href="/people/"]')) continue;
    const link = document.createElement("a");
    link.href = "/people/";
    link.textContent = "People";
    if (window.location.pathname.startsWith("/people")) link.setAttribute("aria-current", "page");
    menu.appendChild(link);
  }
}

function initHamburger() {
  addPeopleLink();
  const hamburger = document.getElementById("navHamburger");
  const drawer    = document.getElementById("navDrawer");
  if (!hamburger || !drawer) return;

  hamburger.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = drawer.classList.toggle("open");
    hamburger.classList.toggle("open", isOpen);
    hamburger.setAttribute("aria-expanded", isOpen ? "true" : "false");
  });

  document.addEventListener("click", (e) => {
    if (!drawer.contains(e.target) && !hamburger.contains(e.target)) {
      drawer.classList.remove("open");
      hamburger.classList.remove("open");
      hamburger.setAttribute("aria-expanded", "false");
    }
  });
}

// ---------------------------------------------------------------------------
// Profile fetch
// ---------------------------------------------------------------------------

async function fetchProfile(userId) {
  const { data } = await supabase
    .from("profiles")
    .select("name, avatar_url")
    .eq("user_id", userId)
    .maybeSingle();
  return data ?? null;
}

// ---------------------------------------------------------------------------
// Nav pill (desktop .nav-links)
// ---------------------------------------------------------------------------

function getInitials(name) {
  if (!name) return "?";
  return name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
}

function buildPill(profile, email) {
  const name     = profile?.name || email?.split("@")[0] || "Account";
  const initials = getInitials(name);

  const wrapper = document.createElement("div");
  wrapper.className = "nav-user-wrapper";

  const btn = document.createElement("button");
  btn.className = "nav-user";
  // Keep the signed-in identity readable on every screen, including mobile.
  btn.style.display = "inline-flex";
  btn.style.alignItems = "center";
  btn.style.flexShrink = "0";
  btn.setAttribute("aria-label", `Account: ${name}`);
  btn.type = "button";
  btn.setAttribute("aria-haspopup", "true");
  btn.setAttribute("aria-expanded", "false");

  if (profile?.avatar_url) {
    const img = document.createElement("img");
    img.className = "nav-avatar";
    img.src = profile.avatar_url;
    img.alt = name;
    btn.appendChild(img);
  } else {
    const ph = document.createElement("div");
    ph.className = "nav-avatar-placeholder";
    ph.textContent = initials;
    btn.appendChild(ph);
  }

  const nameEl = document.createElement("span");
  nameEl.className = "nav-user-name";
  nameEl.textContent = name;
  nameEl.style.display = "inline-block";
  nameEl.style.visibility = "visible";
  nameEl.style.opacity = "1";
  nameEl.style.color = "#ffffff";
  nameEl.style.maxWidth = "110px";
  nameEl.style.overflow = "hidden";
  nameEl.style.textOverflow = "ellipsis";
  nameEl.style.whiteSpace = "nowrap";
  btn.appendChild(nameEl);

  const chevron = document.createElement("span");
  chevron.className = "nav-user-chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.textContent = "▾";
  btn.appendChild(chevron);

  const dropdown = document.createElement("div");
  dropdown.className = "nav-dropdown";
  dropdown.setAttribute("role", "menu");

  const emailEl = document.createElement("div");
  emailEl.className = "nav-dropdown-email";
  emailEl.textContent = email || "";
  dropdown.appendChild(emailEl);

  // People is already a primary navigation destination; keep the account
  // menu focused on account-specific actions and avoid a duplicate entry.

  const cardLink = document.createElement("a");
  cardLink.href = "/card/";
  cardLink.textContent = "Your card";
  cardLink.className = "nav-dropdown-delete";
  cardLink.setAttribute("role", "menuitem");
  dropdown.appendChild(cardLink);

  const messagesLink = document.createElement("a");
  messagesLink.href = "/messages/";
  messagesLink.textContent = "Messages";
  messagesLink.className = "nav-dropdown-delete nav-messages-link";
  messagesLink.setAttribute("role", "menuitem");
  dropdown.appendChild(messagesLink);

  // Account management (signed-in only). Uses the existing destination; the
  // deletion workflow itself is unchanged.
  const deleteLink = document.createElement("a");
  deleteLink.className = "nav-dropdown-delete";
  deleteLink.href = "https://nearify.org/delete-account.html";
  deleteLink.textContent = "Delete Account";
  deleteLink.setAttribute("role", "menuitem");
  dropdown.appendChild(deleteLink);

  // Keep Sign out clearly separated from account management.
  const signOutBtn = document.createElement("button");
  signOutBtn.className = "nav-dropdown-signout";
  signOutBtn.type = "button";
  signOutBtn.textContent = "Sign out";
  signOutBtn.addEventListener("click", handleSignOut);
  dropdown.appendChild(signOutBtn);

  wrapper.appendChild(btn);
  wrapper.appendChild(dropdown);

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = wrapper.classList.toggle("open");
    btn.setAttribute("aria-expanded", isOpen ? "true" : "false");
  });

  document.addEventListener("click", () => {
    wrapper.classList.remove("open");
    btn.setAttribute("aria-expanded", "false");
  });

  return wrapper;
}

// ---------------------------------------------------------------------------
// Nav-drawer sign-out entry (mobile hamburger menu)
// ---------------------------------------------------------------------------

function buildDrawerSignOut() {
  const btn = document.createElement("button");
  btn.className = "nav-drawer-signout";
  btn.type = "button";
  btn.textContent = "Sign out";
  btn.addEventListener("click", handleSignOut);
  return btn;
}

// Delete Account entry for the mobile drawer (signed-in only). Uses the
// existing destination; the deletion workflow itself is unchanged.
function buildDrawerDeleteAccount() {
  const link = document.createElement("a");
  link.className = "nav-auth-link nav-drawer-delete";
  link.href = "https://nearify.org/delete-account.html";
  link.textContent = "Delete Account";
  return link;
}

// ---------------------------------------------------------------------------
// Home link (signed-in primary nav) — links to the personalized dashboard and
// shows the active-page state when the user is on "/" or "/index.html".
// ---------------------------------------------------------------------------

function buildHomeLink() {
  const link = document.createElement("a");
  link.href = "/index.html";
  link.textContent = "Home";
  link.className = "nav-auth-link nav-home-link";
  const path = window.location.pathname;
  if (path === "/" || path === "/index.html") {
    link.setAttribute("aria-current", "page");
  }
  return link;
}

// ---------------------------------------------------------------------------
// Sign-out
// ---------------------------------------------------------------------------

async function handleSignOut(e) {
  const btn = e.currentTarget;
  btn.disabled = true;
  btn.textContent = "Signing out…";
  if (await signOutHere(supabase)) {
    window.location.href = window.location.origin + "/";
    return;
  }
  btn.disabled = false;
  btn.textContent = "Sign out";
}

// ---------------------------------------------------------------------------
// Inject / remove
// ---------------------------------------------------------------------------

function injectSignedIn(profile, email, user) {
  document.querySelectorAll(".nav-user-wrapper").forEach((el) => el.remove());
  document.querySelectorAll(".nav-drawer-signout").forEach((el) => el.remove());
  document.querySelectorAll(".nav-auth-link").forEach((el) => el.remove());

  const navLinks = document.querySelector(".nav-links");
  if (navLinks) {
    // Home is the personalized dashboard. Signed-in users get it as the first
    // primary nav item, linking to /index.html.
    const homeLink = buildHomeLink();
    navLinks.insertBefore(homeLink, navLinks.firstChild);


    navLinks.appendChild(buildPill(profile, email));
  }

  const drawer = document.getElementById("navDrawer");
  if (drawer) {
    const drawerHome = buildHomeLink();
    drawer.insertBefore(drawerHome, drawer.firstChild);

    const drawerCard = document.createElement("a");
    drawerCard.href = "/card/";
    drawerCard.textContent = "Your card";
    drawerCard.className = "nav-auth-link";
    drawer.appendChild(drawerCard);


    const messagesLink = document.createElement("a");
    messagesLink.href = "/messages/";
    messagesLink.textContent = "Messages";
    messagesLink.className = "nav-auth-link nav-messages-link";
    drawer.appendChild(messagesLink);

    drawer.appendChild(buildDrawerDeleteAccount());
    drawer.appendChild(buildDrawerSignOut());
  }

  refreshInboxBadge();

  // Admin link is added only after the SERVER confirms admin membership, so it
  // never flashes for non-admins. Cache is keyed by user id; we also re-check
  // the current user id when the promise resolves so a fast account switch
  // cannot inject an admin link for the wrong (now signed-in) user.
  const injectedForUserId = user?.id ?? null;
  fetchIsAdmin(supabase, injectedForUserId).then((admin) => {
    if (!admin) return;
    if (_currentUserId !== injectedForUserId) return; // account changed mid-flight
    if (navLinks) {
      // Idempotent: drop any admin link a prior (possibly still-pending) auth
      // event already inserted, so overlapping events can't stack copies.
      navLinks.querySelectorAll(".nav-admin-link").forEach((el) => el.remove());
      const adminLink = document.createElement("a");
      adminLink.href = "/admin/";
      adminLink.textContent = "Admin";
      adminLink.className = "nav-auth-link nav-admin-link";
      // Keep the account pill last.
      const pill = navLinks.querySelector(".nav-user-wrapper");
      navLinks.insertBefore(adminLink, pill || null);
    }
    const d = document.getElementById("navDrawer");
    if (d) {
      d.querySelectorAll(".nav-admin-link").forEach((el) => el.remove());
      const drawerAdmin = document.createElement("a");
      drawerAdmin.href = "/admin/";
      drawerAdmin.textContent = "Admin";
      drawerAdmin.className = "nav-auth-link nav-admin-link";
      const signOut = d.querySelector(".nav-drawer-signout");
      d.insertBefore(drawerAdmin, signOut || null);
    }
  }).catch(() => { /* fail closed: no admin link */ });
}

function removeSignedIn() {
  document.querySelectorAll(".nav-user-wrapper").forEach((el) => el.remove());
  document.querySelectorAll(".nav-drawer-signout").forEach((el) => el.remove());
  document.querySelectorAll(".nav-auth-link").forEach((el) => el.remove());
}

// ---------------------------------------------------------------------------
// Init
// ---------------------------------------------------------------------------

function initNavAuth() {
  initHamburger();

  supabase.auth.onAuthStateChange((event, session) => {
    const nextUserId = session?.user?.id ?? null;
    // On any change of authenticated user (sign-in, sign-out, or account
    // switch), drop the cached admin result so it can never leak across users.
    if (nextUserId !== _currentUserId) {
      resetAdminCache();
      _currentUserId = nextUserId;
    }

    if (session?.user) {
      const user = session.user;
      fetchProfile(user.id)
        .then((profile) => injectSignedIn(profile, user.email, user))
        .catch(() => injectSignedIn(null, user.email, user));
    } else {
      removeSignedIn();
    }
  });
}

// Tracks the currently authenticated user id so async admin checks can detect
// an account switch that happened while they were in flight.
let _currentUserId = null;

initNavAuth();

// Count server-backed unread threads and incoming requests without fetching text.
let inboxRefreshBusy = false;
async function refreshInboxBadge() {
  if (!_currentUserId || inboxRefreshBusy || document.hidden) return;
  const forUser = _currentUserId;
  inboxRefreshBusy = true;
  try {
    const {data,error} = await supabase.rpc('web_inbox_badge');
    if (!error && forUser === _currentUserId) setInboxBadge(Number(data)||0);
  } catch { /* Navigation remains usable if messaging is unavailable. */ }
  finally { inboxRefreshBusy = false; }
}
function updateInboxBadge(data) {
  const count=(data?.threads||[]).filter(thread=>thread.unread).length+(data?.requests||[]).length+(data?.detail_requests||[]).length;
  setInboxBadge(count);
}
function setInboxBadge(count) {
  document.querySelectorAll('.nav-messages-link').forEach(link=>{link.textContent=count ? `Messages (${count})` : 'Messages';});
}
document.addEventListener('nearify:inbox',event=>updateInboxBadge(event.detail));
document.addEventListener('visibilitychange',refreshInboxBadge);
setInterval(refreshInboxBadge,30000);
