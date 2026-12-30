/**
 * /handshake/ — meet someone, tap Connect, and only then can you reach
 * each other. Introductions need both people to say yes.
 * All text is set with textContent; nothing from a card is parsed as HTML.
 */
import * as P from "./protocol.js?v=20261230-met1";
import { encryptBackup, decryptBackup } from "./crypto.js";
import { mailbox, count } from "./mailbox.js";
import { reachActions, downloadVCard } from "../reach.js?v=20261212-contactcard3";
import { browserSaved, clearBrowserSaved, connectAccount, accountUnreachable } from "./account.js?v=20261230-met1";
import { loadState, saveState, deleteEverything, askToKeep, vaultLink } from "./store.js?v=20261230-signout1";
import { createVaultSync } from "./vaultSync.js?v=20261230-newcode1";
import { browserPasskey } from "./passkey.js?v=20261221-vault1";
import { exportState, importState, mergeContent, normalizeRecoveryCode } from "./vault.js?v=20261221-vault1";
import { metAt } from "../eventTime.js?v=20261230-met1";
import { codeMatches, lossWarning } from "./recovery.js?v=20261221-keep1";
import { accountLine } from "../signIn.js?v=20261222-oneaccount1";

const $ = (id) => document.getElementById(id);

// ── Where you met ────────────────────────────────────────────────────────────
let joinedEvents = [];
const notThere = new Set(); // pubs whose suggested event was removed before connecting

/** Where to note that I met this person: the event I joined that was on at `time`. */
const metSuggestion = (pub, time) => (notThere.has(pub) ? null : metAt(joinedEvents, time));

function metRow(pub, time) {
  const met = metSuggestion(pub, time);
  if (!met) return null;
  return el("div", { class: "hs-met" },
    el("p", { class: "hs-note", text: `Met at ${met.name}. Only you can see this.` }),
    el("button", { type: "button", class: "hs-link", text: "Remove", "aria-label": `Remove ${met.name}`, on: { click: () => { notThere.add(pub); render(); } } }));
}
let state;
let pendingInvite = null;
let inviteLink = "";
let timer = null;
let busy = false;
let cardFlipGeneration = 0;

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "text") node.textContent = v;
    else if (k === "on") for (const [ev, fn] of Object.entries(v)) node.addEventListener(ev, fn);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids) if (kid) node.append(kid);
  return node;
}

function say(text) { $("hsStatus").textContent = text; }

// ── Keeping people with the account (private vault) ─────────────────────────
let vault = null;          // vaultSync, when signed in
let vaultStatus = null;    // { kind: "none" | "locked" | "linked", ... }
let vaultCode = null;      // recovery code to show once, right after setup
let syncTimer = null;
let syncing = false;
let edits = 0;

/** Save on this device, then sync to the account soon after. */
async function persist() {
  edits++;
  await saveState(state);
  scheduleSync();
}

function scheduleSync(delay = 1500) {
  if (!vault || vaultStatus?.kind !== "linked") return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, delay);
}

async function runSync() {
  if (!vault || vaultStatus?.kind !== "linked" || !state?.me) return;
  if (syncing || busy) return scheduleSync(1000);
  syncing = true;
  const before = edits;
  try {
    const result = await vault.sync(state);
    if (result.mismatch) {
      vaultStatus = await vault.status();
      say("The people kept with your account belong to a different card than this browser's. Nothing was changed. Unlock them below to use them here.");
    } else if (result.unlinked) {
      vaultStatus = { kind: "none" };
      say("Your people are no longer kept with your account. They're still here in this browser.");
    } else if (result.changed) {
      // Something changed here while syncing: fold it in rather than lose it.
      state = edits === before ? result.state : await importState(mergeContent(await exportState(state), await exportState(result.state)));
      await saveState(state);
      if (edits !== before) scheduleSync();
      fillEdit();
      render();
    }
    if (vaultStatus?.kind === "linked") vaultStatus.syncedAt = Date.now();
  } catch (_) {
    /* offline or busy server: the next change or visit tries again */
  } finally {
    syncing = false;
    renderVault();
  }
}

async function refreshVault() {
  if (!vault) return;
  try { vaultStatus = await vault.status(); } catch (_) { vaultStatus = null; }
  await refreshCodeInfo();
  render();
  if (vaultStatus?.kind === "linked") runSync();
}

const OFFER_DISMISSED = "nearify-vault-offer-dismissed";
const offerDismissed = () => { try { return localStorage.getItem(OFFER_DISMISSED) === "1"; } catch (_) { return false; } };

// ── Not losing your people (docs/PRIVATE_CONNECTIONS_DESIGN.md) ──────────────
let passkeysHere = false;
browserPasskey.maybeSupported().then((ok) => { passkeysHere = Boolean(ok); renderVault(); }).catch(() => {});

function downloadCode(code) {
  const text = `Nearify recovery code for private connections\n\n${code}\n\nKeep this safe. Nearify can't see it or reset it.\nUse it at https://nearify.org/handshake/ to open your private connections on a new device.\n`;
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = el("a", { href: url, download: "nearify-recovery-code.txt" });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  say("Downloaded. Keep the file somewhere you'll find it, like your password manager or cloud drive.");
}

/** Linked here but only the code opens it elsewhere: add a passkey (needs the code once on the web). */
function addPasskeyForm() {
  if (!passkeysHere) return [];
  const input = el("input", { class: "hs-input hs-vault-input", id: "hsAddPasskeyCode", type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" });
  const form = el("form", { method: "dialog", novalidate: true, on: { submit: (e) => { e.preventDefault(); addPasskey(input.value); } } },
    el("p", { class: "hs-note", text: "Add a passkey (Face ID, Touch ID or Windows Hello). Then devices that share your passwords open your people without the recovery code. Enter your code once to add it." }),
    el("label", { class: "hs-label", for: "hsAddPasskeyCode", text: "Recovery code" }),
    input,
    el("div", { class: "hs-actions" }, el("button", { type: "submit", class: "hs-btn hs-btn-primary", text: "Add a passkey" })));
  return [form];
}

async function addPasskey(code) {
  if (busy || !vault) return;
  if (!normalizeRecoveryCode(code)) return say("Check the recovery code and try again.");
  busy = true;
  say("Adding a passkey…");
  try {
    const result = await vault.unlock(state, { code }, { addPasskey: true, userName: state?.me?.card?.name || accountProfile?.name || "" });
    state = result.state;
    await persist();
    vaultStatus = await vault.status();
    await refreshCodeInfo();
    say(result.passkeyAdded ? "Passkey added. Devices that share your passwords can now open your people without the code." : "No passkey was added. Your recovery code still works.");
  } catch (err) {
    say(err.message || "Couldn't add a passkey.");
  } finally {
    busy = false;
    render();
  }
}

let codeInfo = null; // { code, needsSaving } when this device knows the recovery code, { replaced } when it knew an earlier one

async function refreshCodeInfo() {
  try { codeInfo = vault ? await vault.recoveryCode() : null; } catch (_) { codeInfo = null; }
}

/** "Doug Hamilton · GitHub and Apple": the account private connections belong to. */
function whose() {
  return accountLine(accountProfile?.name, account?.methods);
}

/**
 * One private card per account: when the account already keeps private
 * connections but this device hasn't unlocked them, it unlocks before making
 * a card (otherwise it would make a second one).
 */
const mustUnlockFirst = () => vaultStatus?.kind === "locked" && !state?.me;

/**
 * Just before making a first card, ask the account whether it already keeps
 * one. If someone is signed in and the account can't be reached, don't guess:
 * a second card would have to be sorted out later. Signed out, nothing to ask.
 */
async function checkAccountFirst() {
  const offline = "Connect to the internet first, so Nearify can check whether you already have a private card. Then try again.";
  if (!account) {
    account = await connectAccount();
    accountChecked = true;
    if (!account && accountUnreachable()) throw new Error(offline);
  }
  if (!account?.userId || !account.rpc) return;
  vault ||= createVaultSync({ rpc: account.rpc, local: vaultLink, passkey: browserPasskey, userId: account.userId });
  try { vaultStatus = await vault.status(); } catch (_) { vaultStatus = null; throw new Error(offline); }
  if (mustUnlockFirst()) throw new Error("Unlock your private connections above first.");
}

/** Private-only people (not also connected on Nearify) are what the account copy protects. */
function hasPrivateOnly() {
  return Object.values(state?.people || {}).some((p) => p.status === "connected" && !p.standard) || Object.keys(state?.notes || {}).length > 0;
}

/**
 * Keep private connections with the account, sealed, with a passkey when this
 * browser can make one; the recovery code stays on this device for Settings.
 * `quiet`: after connecting privately, nothing to read or write down now.
 */
async function setUpVault({ quiet = false } = {}) {
  if (!vault || !state?.me) return;
  if (!quiet) { if (busy) return; busy = true; say("Keeping them with your account…"); }
  try {
    const { passkeyAdded } = await vault.setUp(state, { addPasskey: passkeysHere, userName: state.me.card.name });
    vaultStatus = { kind: "linked", syncedAt: Date.now(), hasPasskey: passkeyAdded };
    await refreshCodeInfo();
    if (!quiet) say(passkeyAdded ? "Kept with your account. Your passkey opens them on a new device." : "Kept with your account.");
  } catch (err) {
    if (!quiet) say(err.message || "Couldn't keep them with your account.");
  } finally {
    if (!quiet) busy = false;
    renderVault();
  }
}

/** After a private-only connection: keep them with the account, without asking. */
async function keepPrivatePeopleSafe() {
  if (!vault || !state?.me) return;
  if (!vaultStatus) { try { vaultStatus = await vault.status(); } catch (_) { return; } }
  if (vaultStatus.kind === "none") await setUpVault({ quiet: true });
}

async function unlockVault(how) {
  if (busy || !vault) return;
  busy = true;
  say("Unlocking your people…");
  try {
    let result;
    if (how === "passkey") {
      result = await vault.unlockWithPasskey(state);
    } else {
      const addPasskey = $("hsVaultAddPasskey")?.checked && await browserPasskey.maybeSupported();
      result = await vault.unlock(state, { code: $("hsVaultCode").value }, { addPasskey, userName: state?.me?.card?.name || accountProfile?.name || "" });
    }
    state = result.state;
    await saveState(state);
    vaultStatus = await vault.status().catch(() => ({ kind: "linked" }));
    vaultStatus.syncedAt = Date.now();
    await refreshCodeInfo();
    fillEdit();
    newInvite();
    const n = Object.values(state.people).filter((p) => p.status === "connected").length + Object.keys(state.notes || {}).length;
    say(`Your people are here: ${n === 1 ? "1 person" : `${n} people`}.` +
      (result.kept ? ` ${result.kept === 1 ? "1 person" : `${result.kept} people`} from this browser's own card ${result.kept === 1 ? "was" : "were"} kept as notes.` : "") +
      (result.passkeyAdded ? " This device's passkey can unlock them too." : ""));
  } catch (err) {
    say(err.message || "Couldn't unlock your people.");
  } finally {
    busy = false;
    render();
  }
}

/** The vault card at the top (set up, unlock, or the one-time recovery code) and its settings. */
function renderVault() {
  const top = $("hsVault");
  const info = $("hsVaultInfo");
  if (!top || !info) return;
  const kind = vaultStatus?.kind;
  if (accountChecked && !account) {
    // Signed out: keeping people with an account needs one. Offer every way in.
    top.hidden = true;
    top.dataset.view = "";
    info.hidden = false;
    info.replaceChildren(
      el("summary", { text: "Keep with your account" }),
      el("p", { class: "hs-note", text: "Sign in to keep your people with your Nearify account, sealed so only you can open them. Use the same way you sign in on the app." }),
      el("div", { class: "hs-actions" }, el("a", { class: "hs-btn", href: "/signin/?next=/handshake/", text: "Sign in" })));
    return;
  }
  info.hidden = !vault || !vaultStatus;
  if (!vault || !vaultStatus) { top.hidden = true; top.dataset.view = ""; return; }

  // Rebuild the top card only when what it shows changes, so a half-typed
  // recovery code or a ticked box survives the page's regular refreshes.
  const view = vaultCode ? "code:" + vaultCode.code
    : kind === "locked" ? `locked:${vaultStatus.hasPasskey}:${Boolean(state?.me)}`
    : kind === "linked" && !vaultStatus.hasPasskey && codeInfo?.needsSaving ? "remind"
    : kind === "none" && hasPrivateOnly() && !offerDismissed() ? "offer" : "";
  if (top.dataset.view !== view) {
  top.dataset.view = view;
  top.hidden = true;
  if (vaultCode) {
    const codeBox = el("p", { class: "hs-vault-code", text: vaultCode.code });
    const typed = el("input", { class: "hs-input hs-vault-input", id: "hsVaultTypeBack", type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" });
    const mustTypeBack = vaultCode.mustTypeBack !== false;
    const done = el("button", { type: "button", class: "hs-btn hs-btn-primary", text: "Done", disabled: mustTypeBack, on: { click: async () => {
      if (mustTypeBack) { await vault.confirmCodeSaved(); codeInfo = { ...codeInfo, needsSaving: false }; }
      vaultCode = null;
      renderVault();
    } } });
    typed.addEventListener("input", () => { done.disabled = mustTypeBack && !codeMatches(typed.value, vaultCode.code); });
    top.replaceChildren(
      el("h2", { class: "hs-setup-title", text: "Your recovery code" }),
      el("p", { class: "hs-note", text: "This code opens your private connections on a new phone or computer. Keep it somewhere you'll find it, like your password manager." }),
      codeBox,
      el("div", { class: "hs-actions" },
        el("button", { type: "button", class: "hs-btn", text: "Copy code", on: { click: async () => { try { await navigator.clipboard.writeText(vaultCode.code); say("Copied. Paste it into your password manager or notes."); } catch (_) { say("Select the code and copy it."); } } } }),
        el("button", { type: "button", class: "hs-btn", text: "Download as a file", on: { click: () => downloadCode(vaultCode.code) } })),
      el("p", { class: "hs-note hs-vault-warning", text: lossWarning(vaultCode.passkeyAdded) }),
      ...(mustTypeBack ? [el("label", { class: "hs-label", for: "hsVaultTypeBack", text: "Type the code to show you've saved it" }), typed] : []),
      el("div", { class: "hs-actions" }, done,
        ...(mustTypeBack ? [el("button", { type: "button", class: "hs-btn", text: "Later", on: { click: () => { vaultCode = null; renderVault(); } } })] : [])));
    top.hidden = false;
  } else if (view === "remind") {
    top.replaceChildren(
      el("p", { class: "hs-note", text: "Save your recovery code. You'll need it to see your private connections on a new phone or computer." }),
      el("div", { class: "hs-actions" },
        el("button", { type: "button", class: "hs-btn hs-btn-primary", text: "Save code", on: { click: () => { vaultCode = { code: codeInfo.code, mustTypeBack: true }; renderVault(); } } })));
    top.hidden = false;
  } else if (kind === "locked") {
    const parts = [
      el("h2", { class: "hs-setup-title", text: "Unlock your private connections" }),
      el("p", { class: "hs-note", text: "They're kept with " + whose() + ". Unlock them once on this device, before connecting here." + (state?.me ? " Anyone you're connected with only in this browser will be kept as a note." : "") }),
    ];
    if (vaultStatus.hasPasskey) {
      parts.push(el("div", { class: "hs-actions" }, el("button", { type: "button", class: "hs-btn hs-btn-primary", text: "Unlock with passkey", on: { click: () => unlockVault("passkey") } })));
    }
    const form = el("form", { class: "hs-vault-code-form", method: "dialog", novalidate: true, on: { submit: (e) => { e.preventDefault(); unlockVault("code"); } } },
      el("label", { class: "hs-label", for: "hsVaultCode", text: "Recovery code" }),
      el("input", { class: "hs-input hs-vault-input", id: "hsVaultCode", type: "text", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" }),
      el("label", { class: "hs-check", for: "hsVaultAddPasskey" }, el("input", { type: "checkbox", id: "hsVaultAddPasskey", checked: true }), " Also set up a passkey on this device"),
      el("div", { class: "hs-actions" }, el("button", { type: "submit", class: vaultStatus.hasPasskey ? "hs-btn" : "hs-btn hs-btn-primary", text: "Unlock with code" })));
    parts.push(vaultStatus.hasPasskey
      ? el("details", { class: "hs-vault-other" }, el("summary", { text: "Use your recovery code instead" }), form)
      : form);
    top.replaceChildren(...parts);
    top.hidden = false;
  } else if (kind === "none" && state?.me && !offerDismissed()) {
    top.replaceChildren(
      el("h2", { class: "hs-setup-title", text: "Keep your private connections if you change devices" }),
      el("p", { class: "hs-note", text: "Right now they're only in this browser. Keep them with your Nearify account, sealed so only you can open them." }),
      el("div", { class: "hs-actions" },
        el("button", { type: "button", class: "hs-btn hs-btn-primary", text: "Keep them with my account", on: { click: () => setUpVault() } }),
        el("button", { type: "button", class: "hs-btn", text: "Not now", on: { click: () => { try { localStorage.setItem(OFFER_DISMISSED, "1"); } catch (_) {} renderVault(); } } })));
    top.hidden = false;
  }
  }

  // Settings and privacy → Keep with your account
  const infoParts = [el("summary", { text: "Keep with your account" })];
  if (kind === "linked") {
    const when = vaultStatus.syncedAt ? ` Last synced ${new Date(vaultStatus.syncedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.` : "";
    infoParts.push(
      el("p", { class: "hs-note", text: "Your private connections are kept with " + whose() + ", sealed so only your passkey or recovery code can open them." + when }),
      el("p", { class: "hs-note", text: "Sign in the same way on every device. Another way, like another email, is a different account." }),
      ...(vaultStatus.hasPasskey ? [] : addPasskeyForm()),
      ...(codeInfo?.code ? [el("div", { class: "hs-actions" }, el("button", { type: "button", class: "hs-btn", text: "Show recovery code", on: { click: () => { vaultCode = { code: codeInfo.code, mustTypeBack: Boolean(codeInfo.needsSaving) }; renderVault(); window.scrollTo({ top: 0, behavior: "smooth" }); } } }))] : []),
      ...(codeInfo?.replaced ? [el("p", { class: "hs-note", text: "The recovery code this browser knew was replaced on another device and no longer works. Use the newer one." })] : []),
      el("p", { class: "hs-note", text: lossWarning(true).replace("This is the only time we'll show it. ", "") }),
      el("div", { class: "hs-actions" }, el("button", { type: "button", class: "hs-btn hs-btn-danger", text: "Stop keeping with my account", on: { click: async () => {
        if (!confirm("Delete the copy kept with your Nearify account? Your people stay in this browser, but other devices stop syncing.")) return;
        try { await vault.remove(); vaultStatus = { kind: "none" }; say("The copy kept with your account was deleted. Your people are still in this browser."); } catch (err) { say(err.message); }
        renderVault();
      } } })));
  } else if (kind === "locked") {
    infoParts.push(el("p", { class: "hs-note", text: "Your account keeps people that aren't unlocked on this device yet. Use the card at the top of this page." }));
  } else if (state?.me) {
    infoParts.push(
      el("p", { class: "hs-note", text: "Keep your people with your Nearify account, sealed so only you can open them, so they follow you to new devices." }),
      el("div", { class: "hs-actions" }, el("button", { type: "button", class: "hs-btn", text: "Keep them with my account", on: { click: () => setUpVault() } })));
  } else {
    infoParts.push(el("p", { class: "hs-note", text: "Make your card first." }));
  }
  // Don't wipe a recovery code someone is typing to add a passkey.
  const infoView = `${codeInfo?.replaced ? "replaced" : ""}:${kind}:${vaultStatus?.hasPasskey}:${passkeysHere}:${Boolean(state?.me)}`;
  if (info.dataset.view === infoView && $("hsAddPasskeyCode")?.value) return;
  info.dataset.view = infoView;
  info.replaceChildren(...infoParts);
}

async function act(fn, done) {
  if (busy) return;
  busy = true;
  try {
    await fn();
    await persist();
    if (done) say(done);
  } catch (err) {
    say(err?.message?.startsWith("Mailbox") ? "Couldn't reach the server. Check your connection and try again." : err.message || "Something went wrong.");
  } finally {
    busy = false;
    render();
  }
}

function personRow(pub, person) {
  let removeRow = null;
  const row = el("li", { class: "nf-paper hs-person" });
  row.append(el("p", { class: "nf-name hs-person-name", text: person.card.name }));
  if (person.card.building) row.append(el("p", { class: "hs-person-building", text: person.card.building }));
  const actions = el("div", { class: "hs-actions" });
  const button = (label, fn, done, primary) => el("button", { type: "button", class: primary ? "hs-btn hs-btn-primary" : "hs-btn", text: label, on: { click: () => act(fn, done) } });

  if (person.status === "request") {
    row.prepend(el("p", { class: "hs-kicker", text: "Scanned your card" }));
    // Connect also connects Nearify accounts when they asked to and you're
    // signed in; "Connect privately" is the quiet alternative.
    const offerPrivate = person.upgrade?.state === "asked-you" && canUpgrade();
    const name = person.card.name;
    const connect = (wanted) => act(async () => {
      const withAccount = await confirmAccountWith(person, wanted);
      await P.acceptRequest(state, mailbox, pub, Date.now(), { ...(withAccount ? { profile: accountProfile.id } : {}), met: metSuggestion(pub, person.since) });
      count("connected");
      if (!withAccount) await keepPrivatePeopleSafe();
      say(withAccount ? `You and ${name} are connected. It shows on both your Nearify accounts in a moment.` : `You and ${name} are connected privately.`);
    });
    const where = metRow(pub, person.since);
    if (where) row.append(where);
    actions.append(
      el("button", { type: "button", class: "hs-btn hs-btn-primary", text: "Connect", on: { click: () => connect(true) } }),
      button("Not now", async () => P.forget(state, pub), "Forgotten. They aren't told."),
    );
    if (offerPrivate) {
      row.append(actions, el("button", { type: "button", class: "hs-link", text: "Connect privately (Nearify won't know)", on: { click: () => connect(false) } }));
      return row;
    }
  } else if (person.status === "offered") {
    row.prepend(el("p", { class: "hs-kicker", text: `${person.via.name} wants to introduce you` + (person.theyAccepted ? " · they've said yes" : "") }));
    if (person.about) row.append(el("p", { class: "hs-about", text: `About: ${person.about}` }));
    actions.append(
      button("Say yes", async () => { const both = person.theyAccepted; await P.acceptIntro(state, mailbox, pub); if (both) count("connected"); }, person.theyAccepted ? `You and ${person.card.name} are connected.` : `Sent. You'll be connected if ${person.card.name} says yes too.`, true),
      button("No thanks", async () => P.forget(state, pub), "Declined. Nobody is told."),
    );
  } else if (person.status === "sent" || person.status === "accepted") {
    row.prepend(el("p", { class: "hs-kicker", text: `Waiting for ${person.card.name} to say yes` }));
    actions.append(button("Cancel", async () => P.forget(state, pub), "Cancelled."));
  } else {
    row.prepend(el("p", { class: "hs-kicker", text: person.via ? `Introduced by ${person.via.name}` : person.met ? `Met at ${person.met.name}` : "Met in person" }));
    removeRow = el("div", { class: "hs-actions hs-remove-row" }, el("button", { type: "button", class: "hs-link", text: "Remove", on: { click: () => {
      if (!confirm(`Remove ${person.card.name}? They aren't told, and they can no longer reach you here.`)) return;
      act(async () => P.forget(state, pub), `Removed ${person.card.name}. They weren't told.`);
    } } }));
    if (person.reach) row.append(el("p", { class: "hs-reach", text: person.reach }));
    row.append(contactActions(contactFor(person)));
    const standard = upgradeBlock(pub, person);
    if (standard) row.append(standard);
    const others = Object.entries(state.people).filter(([p, o]) => p !== pub && o.status === "connected");
    if (others.length) {
      const select = el("select", { class: "hs-select", "aria-label": `Introduce ${person.card.name} to` },
        el("option", { value: "", text: `Introduce ${person.card.name} to…` }),
        ...others.map(([p, o]) => el("option", { value: p, text: o.card.name })));
      const send = el("button", { type: "button", class: "hs-btn", text: "Send", disabled: true });
      select.addEventListener("change", () => { send.disabled = !select.value; });
      send.addEventListener("click", () => {
        const other = state.people[select.value];
        const to = select.value;
        if (other) act(async () => { await P.introduce(state, mailbox, pub, to); count("intro_sent"); }, `Introduction sent. ${person.card.name} and ${other.card.name} each decide.`);
      });
      actions.append(select, send);
    }
  }
  row.append(actions);
  if (removeRow) row.append(removeRow);
  return row;
}

function contactFor(person) {
  return {
    name: person.card.name,
    reach: person.reach,
    where: person.via ? `introduced by ${person.via.name}, through Nearify` : "in person, through Nearify",
    building: person.card.building || "",
    avatar_url: person.card.avatar_url || "",
    profile_url: person.card.profile_url || "",
  };
}

function download(text, type, fileName) {
  const a = el("a", { href: URL.createObjectURL(new Blob([text], { type })), download: fileName });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function contactActions(contact) {
  const quick = el("div", { class: "hs-actions" });
  if (typeof contact.profile_url === "string" && /^https:\/\/nearify\.org\/profile\/[0-9a-f-]+\/?$/i.test(contact.profile_url)) {
    quick.append(el("a", { class: "hs-btn hs-btn-primary", href: contact.profile_url, text: "View profile" }));
  }
  for (const action of reachActions(contact, { myName: state.me.card.name })) {
    const link = el("a", { class: action.primary ? "hs-btn hs-btn-primary" : "hs-btn", href: action.href, text: action.label });
    if (action.external) { link.target = "_blank"; link.rel = "noopener noreferrer"; }
    quick.append(link);
  }
  quick.append(el("button", { type: "button", class: "hs-btn", text: "Download contact card", on: { click: () => {
    downloadVCard(contact);
    count("contact_saved");
    say(`Contact card ready. Open the downloaded file to add ${contact.name} to Contacts. If they're already saved, choose Add to Existing Contact.`);
  } } }));
  return quick;
}

function noteRow(id, note) {
  const row = el("li", { class: "nf-paper hs-person hs-note-row" });
  row.append(el("p", { class: "hs-kicker", text: "Not on Nearify · only you can see this" }), el("p", { class: "nf-name hs-person-name", text: note.name }));
  if (note.where) row.append(el("p", { class: "hs-person-building", text: `Met ${note.where}` }));
  if (note.note) row.append(el("p", { class: "hs-ask-text", text: note.note }));
  if (note.reach) row.append(el("p", { class: "hs-reach", text: note.reach }));
  row.append(contactActions({ name: note.name, reach: note.reach, where: note.where || "", note: note.note || "" }));
  row.append(el("div", { class: "hs-actions hs-remove-row" }, el("button", { type: "button", class: "hs-link", text: "Remove", on: { click: () => {
    if (confirm(`Remove your note about ${note.name}?`)) act(async () => P.removeNote(state, id), "Note removed.");
  } } })));
  return row;
}

function fillEdit() {
  $("hsEditName").value = state.me.card.name;
  $("hsEditBuilding").value = state.me.card.building || "";
  $("hsEditReach").value = state.me.reach || "";
}

const nameOf = (pub) => state.people[pub]?.card.name || "Someone";
const connectedPubs = () => Object.entries(state.people).filter(([, p]) => p.status === "connected").map(([pub]) => pub);

function askRow(kicker, text) {
  const row = el("li", { class: "nf-paper hs-person hs-ask" });
  row.append(el("p", { class: "hs-kicker", text: kicker }), el("p", { class: "hs-ask-text", text }));
  return row;
}

// ── Make Standard (protocol.js, docs/PRIVATE_CONNECTIONS_DESIGN.md §7) ───────
const confirmNames = new Map(); // pub → their profile name, when it doesn't match their card
let upgrading = false;

const sameName = (a, b) => String(a || "").trim().toLocaleLowerCase() === String(b || "").trim().toLocaleLowerCase();
/** The scan screen's "Also connect Nearify accounts" switch (on unless turned off). */
/** Connect connects Nearify accounts too when signed in; "Connect privately" doesn't. */
const inviteOptions = (privately = false) => (canUpgrade() && !privately ? { profile: accountProfile.id } : {});
const canUpgrade = () => Boolean(account?.requestConnection && P.PROFILE_ID.test(accountProfile?.id || ""));

function upgradeBlock(pub, person) {
  const box = el("div", { class: "hs-standard" });
  const name = person.card.name;
  const up = person.upgrade;
  const small = (label, fn, primary) => el("button", { type: "button", class: primary ? "hs-btn hs-btn-primary" : "hs-btn", text: label, on: { click: fn } });

  if (person.standard) {
    box.append(el("p", { class: "hs-note", text: "Connected on Nearify too. " },
      el("a", { class: "hs-inline-link", href: `/profile/${encodeURIComponent(person.standard)}/?from=connections`, text: "View their profile" })));
    return box;
  }
  if (up?.state === "asked-you") {
    box.append(el("p", { class: "hs-note hs-standard-ask", text: `${name} wants to connect your Nearify accounts. Nearify will then know you two are connected, so you both get event context and reconnection reminders. This private connection stays as it is.` }));
    if (!canUpgrade()) {
      box.append(el("p", { class: "hs-note" }, el("a", { class: "hs-inline-link", href: "/join/", text: "Sign in" }), " to answer."));
    } else {
      box.append(el("div", { class: "hs-actions" },
        small("Connect accounts", () => act(async () => {
          const profile = await account.publicProfile(up.profile);
          if (!profile) throw new Error("That Nearify profile can't be found. Nothing was changed.");
          const shown = profile.name ? `${profile.name}'s Nearify profile` : "this Nearify profile";
          if (!confirm(`Connect your Nearify account with ${shown}? Nearify will know you two are connected.`)) return;
          await account.requestConnection(profile.id);
          await P.answerUpgrade(state, mailbox, pub, accountProfile.id);
          say(`Sent. You'll be connected on Nearify when ${name}'s side finishes.`);
        }), true),
        small("Not now", () => act(async () => P.dropUpgrade(state, pub), "Okay. Nothing was sent."))));
    }
    return box;
  }
  if (up?.state === "asked") {
    box.append(el("p", { class: "hs-note", text: `You asked ${name} to connect your Nearify accounts.` }),
      el("div", { class: "hs-actions" }, el("button", { type: "button", class: "hs-link", text: "Cancel", on: { click: () => act(async () => P.dropUpgrade(state, pub), "Cancelled.") } })));
    return box;
  }
  if (up?.state === "waiting") {
    box.append(el("p", { class: "hs-note", text: `Waiting for ${name}'s side to finish connecting your Nearify accounts.` }));
    return box;
  }
  if (up?.state === "accept-needed") {
    const theirName = confirmNames.get(pub);
    if (theirName !== undefined && canUpgrade()) {
      box.append(el("p", { class: "hs-note", text: `${name} said yes. Their Nearify profile is named "${theirName || "no name"}", which doesn't match their card here.` }),
        el("div", { class: "hs-actions" },
          small(`Connect with ${theirName || "this profile"}`, () => act(async () => finishUpgrade(pub, true)), true),
          small("Not now", () => act(async () => { confirmNames.delete(pub); P.dropUpgrade(state, pub); }, "Okay. You're not connected on Nearify."))));
    } else {
      box.append(el("p", { class: "hs-note", text: `${name} said yes. Finishing connecting your Nearify accounts…` }));
    }
    return box;
  }
  if (!canUpgrade()) return null;
  box.append(el("div", { class: "hs-actions" }, el("button", { type: "button", class: "hs-link", text: "Connect Nearify accounts", on: { click: () => {
    if (!confirm(`Ask ${name} to connect your Nearify accounts? If they say yes, Nearify will know you two are connected. This private connection stays as it is.`)) return;
    act(async () => P.askUpgrade(state, mailbox, pub, accountProfile.id), `Asked. If ${name} says yes, your Nearify accounts will be connected.`);
  } } })));
  return box;
}

/**
 * Saying yes to a request that also asked for accounts: check their profile,
 * then request the account connection. Returns true if accounts go ahead.
 */
async function confirmAccountWith(person, wanted) {
  if (!wanted || !canUpgrade() || person.upgrade?.state !== "asked-you") return false;
  const profile = await account.publicProfile(person.upgrade.profile);
  if (!profile) return false;
  if (!sameName(profile.name, person.card.name)
    && !confirm(`Their Nearify profile is named "${profile.name || "no name"}", not "${person.card.name}". Connect your Nearify accounts anyway? Choose Cancel to connect privately.`)) return false;
  await account.requestConnection(profile.id);
  return true;
}

/** Their yes arrived: accept their request on Nearify, then tell them. */
async function finishUpgrade(pub, confirmed = false) {
  const person = state.people[pub];
  if (person?.upgrade?.state !== "accept-needed" || !canUpgrade()) return false;
  if (!confirmed) {
    const profile = await account.publicProfile(person.upgrade.profile);
    if (!profile) return false;
    if (!sameName(profile.name, person.card.name)) { confirmNames.set(pub, profile.name); return false; }
  }
  if (!(await account.acceptConnection(person.upgrade.profile))) {
    throw new Error(`Couldn't find ${person.card.name}'s request on Nearify yet. Try again in a moment.`);
  }
  confirmNames.delete(pub);
  await P.completeUpgrade(state, mailbox, pub);
  say(`You and ${person.card.name} are now connected on Nearify too.`);
  return true;
}

async function processUpgrades() {
  if (upgrading || busy || !canUpgrade() || !state?.me) return;
  const waiting = Object.entries(state.people).filter(([pub, p]) => p.upgrade?.state === "accept-needed" && !confirmNames.has(pub));
  if (!waiting.length) return;
  upgrading = true;
  let changed = false;
  try {
    for (const [pub] of waiting) {
      try { changed = (await finishUpgrade(pub)) || changed; } catch (_) { /* try again on the next check */ }
    }
    if (changed) await persist();
  } finally {
    upgrading = false;
    render();
  }
}

function askButton(label, fn, done, primary) {
  return el("button", { type: "button", class: primary ? "hs-btn hs-btn-primary" : "hs-btn", text: label, on: { click: () => act(fn, done) } });
}

function renderAsks() {
  const asks = state.asks || { mine: {}, inbox: {}, relayed: {} };
  const people = connectedPubs();
  const rows = [];

  for (const [id, item] of Object.entries(asks.inbox).sort(([, x], [, y]) => y.receivedAt - x.receivedAt)) {
    const who = nameOf(item.from);
    const row = askRow(item.hop === 1 ? `${who} asks` : `Someone ${who} met asks`, item.text);
    const actions = el("div", { class: "hs-actions" });
    if (item.helped) {
      actions.append(el("p", { class: "hs-done", text: item.hop === 1 ? `You told ${who} you can help.` : `${who} knows you can help and can introduce you.` }));
    } else {
      actions.append(askButton("I can help", async () => { await P.offerHelp(state, mailbox, id); count("help_offered"); }, item.hop === 1 ? `${who} will see that you can help.` : `${who} will see that you can help, and can introduce you.`, true));
    }
    actions.append(askButton("Dismiss", async () => P.dismissAsk(state, id), "Dismissed. Nobody is told."));
    row.append(actions);
    const targets = item.hop === 1 ? people.filter((p) => p !== item.from && !item.passedTo.includes(p)) : [];
    if (targets.length) {
      const pass = el("div", { class: "hs-actions" });
      const select = el("select", { class: "hs-select", "aria-label": "Pass this ask on to" },
        el("option", { value: "", text: "Pass it on to…" }), ...targets.map((p) => el("option", { value: p, text: nameOf(p) })));
      const send = el("button", { type: "button", class: "hs-btn", text: "Pass on", disabled: true });
      select.addEventListener("change", () => { send.disabled = !select.value; });
      send.addEventListener("click", () => {
        const to = select.value;
        act(async () => { await P.passOn(state, mailbox, id, to); count("ask_passed"); }, `Passed on to ${nameOf(to)}, without ${who}'s name.`);
      });
      pass.append(select, send);
      row.append(pass);
    }
    if (item.passedTo.length) row.append(el("p", { class: "hs-done", text: `Passed on to ${item.passedTo.map(nameOf).join(", ")}.` }));
    rows.push(row);
  }

  for (const [id, relay] of Object.entries(asks.relayed)) {
    if (!relay.offers.length) continue;
    const asker = nameOf(relay.origin);
    const row = askRow(`You passed on ${asker}'s ask`, relay.text);
    for (const helper of relay.offers) {
      const line = el("div", { class: "hs-actions" });
      line.append(el("p", { class: "hs-done", text: `${nameOf(helper)} can help.` }));
      if (relay.introduced.includes(helper)) line.append(el("p", { class: "hs-done", text: "Introduced." }));
      else line.append(askButton(`Introduce ${nameOf(helper)} and ${asker}`, async () => { await P.introduceHelper(state, mailbox, id, helper); count("intro_sent"); }, `Introduction sent. ${nameOf(helper)} and ${asker} each decide.`, true));
      row.append(line);
    }
    rows.push(row);
  }

  for (const [id, mine] of Object.entries(asks.mine).sort(([, x], [, y]) => y.createdAt - x.createdAt)) {
    const sentTo = mine.to.length === 1 ? "1 person" : `${mine.to.length} people`;
    const row = askRow(`Your ask · sent to ${sentTo}`, mine.text);
    row.append(el("p", { class: "hs-done", text: mine.helpers.length ? `Can help: ${mine.helpers.map(nameOf).join(", ")}. They're in your people below.` : "No offers yet. People can also pass it on, and you'll get an introduction if someone further out can help." }));
    row.append(el("div", { class: "hs-actions" }, askButton("Close ask", () => P.closeAsk(state, mailbox, id), "Ask closed. It's removed for everyone who had it.")));
    rows.push(row);
  }

  $("hsAskList").replaceChildren(...rows);
  $("hsAsks").hidden = !people.length && !rows.length;
  $("hsAskCompose").hidden = !people.length;
}

function renderQr() {
  const box = $("hsQr");
  box.replaceChildren();
  if (!inviteLink || typeof window.QRCode !== "function") return;
  new window.QRCode(box, { text: inviteLink, width: 220, height: 220, colorDark: "#1a1633", colorLight: "#f3f0ff", correctLevel: window.QRCode.CorrectLevel.M });
  box.setAttribute("aria-label", `QR code to connect with ${state.me.card.name}`);
}

function setCardSide(side, moveFocus = true) {
  const flip = $("hsCardFlip");
  const inner = $("hsCardFlipInner");
  const profile = $("hsProfileFace");
  const qr = $("hsQrFace");
  const showingQr = side === "qr";
  flip.dataset.side = showingQr ? "qr" : "profile";
  profile.setAttribute("aria-hidden", String(showingQr));
  qr.setAttribute("aria-hidden", String(!showingQr));
  profile.inert = showingQr;
  qr.inert = !showingQr;
  if (!moveFocus) return;

  const generation = ++cardFlipGeneration;
  const target = $(showingQr ? "hsShowCard" : "hsShowQr");
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    target.focus({ preventScroll: true });
    return;
  }
  const onEnd = (event) => {
    if (event.target === inner && event.propertyName === "transform" && generation === cardFlipGeneration) target.focus({ preventScroll: true });
  };
  inner.addEventListener("transitionend", onEnd, { once: true });
  window.setTimeout(() => {
    inner.removeEventListener("transitionend", onEnd);
    if (generation === cardFlipGeneration && flip.dataset.side === side) target.focus({ preventScroll: true });
  }, 520);
}

function render() {
  const ready = !!state?.me;
  renderVault();
  $("hsSetupForm").hidden = ready || mustUnlockFirst();
  $("hsMain").hidden = !ready;
  const invite = $("hsInvite");
  invite.hidden = !pendingInvite;
  if (pendingInvite) {
    $("hsInviteName").textContent = pendingInvite.card.name;
    $("hsInviteGo").textContent = ready ? `Connect with ${pendingInvite.card.name}`
      : mustUnlockFirst() ? "Unlock above, then connect" : "Make my card and connect";
    $("hsInviteGo").disabled = !ready && mustUnlockFirst();
    $("hsInvitePrivateRow").hidden = !ready || !canUpgrade();
    $("hsInviteMet").replaceChildren(...[metRow(pendingInvite.pub, Date.now())].filter(Boolean));
  }
  if (!ready) return;
  $("hsMyName").textContent = state.me.card.name;
  $("hsQrName").textContent = state.me.card.name;
  const building = state.me.card.building || "";
  $("hsMyBuilding").textContent = building;
  $("hsBuildingGroup").hidden = !building;
  const avatar = $("hsMyAvatar");
  if (accountProfile?.avatar_url && /^https:\/\//.test(accountProfile.avatar_url)) {
    const image = el("img", { src: accountProfile.avatar_url, alt: "", class: "hs-my-avatar-image" });
    avatar.replaceChildren(image);
  } else {
    avatar.textContent = state.me.card.name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] || "").join("").toUpperCase();
  }
  const order = { request: 0, offered: 1, sent: 2, accepted: 2, connected: 3 };
  const entries = Object.entries(state.people).sort(([, a], [, b]) => order[a.status] - order[b.status] || b.since - a.since);
  const notes = Object.entries(state.notes || {}).sort(([, a], [, b]) => b.savedAt - a.savedAt);
  $("hsList").replaceChildren(...entries.map(([pub, p]) => personRow(pub, p)), ...notes.map(([id, n]) => noteRow(id, n)));
  $("hsEmpty").hidden = entries.length + notes.length > 0;
  renderAsks();
  const count = entries.filter(([, p]) => p.status === "connected").length + notes.length;
  $("hsCount").textContent = count === 1 ? "1 person you've met" : `${count} people you've met`;
}

function newInvite() {
  inviteLink = P.createInvite(state, location.origin);
  renderQr();
}

// Invites stop working after INVITE_MINUTES. Swap in a fresh code a few
// minutes early so a QR left on screen never shows one that has expired.
const REFRESH_INVITE_MS = (P.INVITE_MINUTES - 5) * 60000;

function inviteIsStale(now = Date.now()) {
  const latest = state?.invites?.[state.invites.length - 1];
  return !latest || now - latest.createdAt > REFRESH_INVITE_MS;
}

async function poll() {
  clearTimeout(timer);
  if (state?.me && !document.hidden && !busy && inviteLink && inviteIsStale()) {
    newInvite();
    await persist().catch(() => {});
  }
  if (state?.me && !document.hidden && !busy) {
    try {
      if (await P.check(state, mailbox)) { await persist(); say(""); render(); processUpgrades(); }
    } catch (_) { /* offline: try again later */ }
  }
  const waiting = state?.invites?.length || Object.values(state?.people || {}).some((p) => p.status === "sent" || p.status === "accepted");
  timer = setTimeout(poll, waiting ? 4000 : 20000);
}

async function backup() {
  const pass = $("hsPass").value;
  if (pass.length < 8) return say("Use a passphrase of at least 8 characters.");
  const file = await encryptBackup(pass, state.me.privateKey, { pub: state.me.pub, card: state.me.card, reach: state.me.reach || "", people: state.people, asks: state.asks, notes: state.notes || {} });
  download(file, "application/json", "nearify-handshakes-backup.json");
  $("hsPass").value = "";
  say("Backup saved. Keep the file and the passphrase somewhere safe.");
}

async function restore() {
  const file = $("hsRestoreFile").files?.[0];
  if (!file) return say("Choose your backup file first.");
  try {
    const { privateKey, data } = await decryptBackup($("hsPass").value, await file.text());
    state = { me: { privateKey, pub: data.pub, card: data.card, reach: data.reach || "" }, invites: [], people: data.people || {}, asks: data.asks || { mine: {}, inbox: {}, relayed: {} }, notes: data.notes || {} };
    fillEdit();
    await saveState(state);
    $("hsPass").value = "";
    newInvite();
    say("Restored.");
  } catch (_) {
    say("That passphrase doesn't open this backup.");
  }
  render();
}

function readInvite() {
  if (!location.hash) return;
  pendingInvite = P.parseInvite(location.hash);
  // Take the invite out of the address bar and history straight away.
  history.replaceState(null, "", location.pathname);
  if (!pendingInvite) say("That code didn't work. Ask them to show a new one.");
}

let account = null;
let accountChecked = false; // true once we know whether someone is signed in
let accountProfile = null;

/** Brings people from the old "Save someone" page in this browser into Handshakes. */
async function moveBrowserSaved() {
  const saved = browserSaved();
  if (!saved.length) return;
  const moved = P.importSaved(state, saved);
  await saveState(state);
  clearBrowserSaved();
  if (moved) say(`${moved === 1 ? "1 person" : `${moved} people`} you saved earlier ${moved === 1 ? "is" : "are"} now here, in this browser only.`);
}

async function renderAccount() {
  const box = $("hsAccount");
  if (!account) { box.hidden = true; return; }
  let saved = [];
  try { saved = await account.listSaved(); } catch (_) { /* table missing or offline */ }
  const parts = [];
  if (saved.length) {
    const label = saved.length === 1 ? "1 person" : `${saved.length} people`;
    parts.push(el("p", { class: "hs-note", text: `You have ${label} saved to your Nearify account. Move them to this browser to use them in Your people. This removes them from your account; download a backup first if you may switch devices.` }));
    parts.push(el("div", { class: "hs-actions" }, el("button", { type: "button", class: "hs-btn hs-btn-primary", text: `Move ${label} here`, on: { click: () => {
      if (!confirm(`Move ${label} to this browser and remove them from your Nearify account? They'll be kept only here. Download a backup first if you may switch devices.`)) return;
      act(async () => {
        P.importSaved(state, saved);
        await saveState(state);
        for (const person of saved) await account.removeSaved(person.id);
        renderAccount();
      }, `Moved ${label} to this browser. They're now kept only here.`);
    } } })));
  }
  parts.push(el("p", { class: "hs-note" }, "People you're connected with through events are in ", el("a", { href: "/connections/", class: "hs-inline-link", text: "Event connections" }), "."));
  box.replaceChildren(...parts);
  box.hidden = false;
}

async function start() {
  state = await loadState();
  await moveBrowserSaved();
  readInvite();
  window.addEventListener("hashchange", () => { readInvite(); render(); });

  setCardSide("profile", false);
  $("hsShowQr").addEventListener("click", () => {
    document.documentElement.classList.add("hs-qr-only");
    document.body.classList.add("hs-qr-only");
    setCardSide("qr");
  });
  $("hsShowCard").addEventListener("click", () => {
    document.documentElement.classList.remove("hs-qr-only");
    document.body.classList.remove("hs-qr-only");
    setCardSide("profile");
  });

  $("hsSetupForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (mustUnlockFirst()) return say("Unlock your private connections above first.");
    act(async () => {
      await checkAccountFirst();
      await P.setUp(state, { name: $("hsName").value, building: $("hsBuilding").value, avatar_url: accountProfile?.avatar_url || "", profile_url: accountProfile?.profile_url || "" }, $("hsReach").value);
      count("card_made");
      fillEdit();
      askToKeep();
      newInvite();
      if (pendingInvite) {
        const invite = pendingInvite;
        await P.answerInvite(state, mailbox, invite, Date.now(), { ...inviteOptions(), met: metSuggestion(invite.pub, Date.now()) });
        pendingInvite = null;
        say(`Sent. You'll be connected when ${invite.card.name} says yes.`);
      }
    });
  });
  const answer = (privately) => {
    if (!state.me) { $("hsName").focus(); return say("Add your name below first."); }
    const invite = pendingInvite;
    act(async () => {
      const options = inviteOptions(privately);
      await P.answerInvite(state, mailbox, invite, Date.now(), { ...options, met: metSuggestion(invite.pub, Date.now()) });
      pendingInvite = null;
      if (!options.profile) await keepPrivatePeopleSafe();
    }, `Sent. You'll be connected when ${invite.card.name} says yes.`);
  };
  $("hsInviteGo").addEventListener("click", () => answer(false));
  $("hsInvitePrivate").addEventListener("click", () => answer(true));
  $("hsNoteForm").addEventListener("submit", (e) => {
    e.preventDefault();
    act(async () => {
      const name = $("hsNoteName").value;
      P.addNote(state, { name, where: $("hsNoteWhere").value, note: $("hsNoteText").value, reach: $("hsNoteReach").value });
      for (const id of ["hsNoteName", "hsNoteWhere", "hsNoteText", "hsNoteReach"]) $(id).value = "";
      $("hsAddNote").open = false;
      say(`Saved ${name.trim()}. Only you can see this.`);
    });
  });
  $("hsAskForm").addEventListener("submit", (e) => {
    e.preventDefault();
    act(async () => {
      const sent = await P.sendAsk(state, mailbox, $("hsAskText").value);
      count("ask_sent");
      $("hsAskText").value = "";
      $("hsAskCompose").open = false;
      say(`Ask sent to ${sent === 1 ? "1 person" : `${sent} people`} you've met.`);
    });
  });
  $("hsEditForm").addEventListener("submit", (e) => {
    e.preventDefault();
    let shared = 0;
    act(async () => {
      await P.updateCard(state, mailbox, { ...state.me.card, name: $("hsEditName").value, building: $("hsEditBuilding").value });
      shared = await P.setReach(state, mailbox, $("hsEditReach").value);
      newInvite();
      fillEdit();
      say(shared ? `Saved. How to reach you was updated for ${shared === 1 ? "1 person" : `${shared} people`} you're connected with.` : "Saved.");
    });
  });
  $("hsNewCode").addEventListener("click", () => act(async () => newInvite(), "New code ready. The old one stops working in 30 minutes."));
  $("hsBackup").addEventListener("click", () => act(backup));
  $("hsRestore").addEventListener("click", () => restore());
  $("hsDelete").addEventListener("click", async () => {
    const kept = vaultStatus?.kind === "linked";
    if (!confirm(kept
      ? "Delete your card and everyone you've connected with from this browser and from your Nearify account? This can't be undone."
      : "Delete your card and everyone you've connected with from this browser? This can't be undone.")) return;
    if (kept) {
      try { await vault.remove(); vaultStatus = { kind: "none" }; } catch (_) {
        return say("Couldn't delete the copy kept with your account. Check your connection and try again.");
      }
    }
    await deleteEverything();
    state = P.emptyState();
    inviteLink = "";
    setCardSide("profile", false);
    render();
    say(kept ? "Everything was deleted from this browser and your account." : "Everything was deleted from this browser.");
    renderVault();
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { poll(); scheduleSync(300); } });

  if (state.me) { newInvite(); fillEdit(); await saveState(state); }
  render();
  if (state.me && new URLSearchParams(location.search).get("show") === "qr") {
    document.body.classList.add("hs-qr-only");
    setCardSide("qr", false);
    history.replaceState(null, "", location.pathname + location.hash);
  }
  poll();
  account = await connectAccount();
  accountChecked = true;
  renderVault();
  if (account) {
    if (account.userId && account.rpc) {
      vault = createVaultSync({ rpc: account.rpc, local: vaultLink, passkey: browserPasskey, userId: account.userId });
      refreshVault();
    }
    accountProfile = await account.profile().catch(() => null);
    // Not awaited: connecting never waits for the event suggestion.
    if (accountProfile?.id) account.joinedEvents(accountProfile.id).then((events) => { joinedEvents = events; render(); }).catch(() => {});
    if (accountProfile?.name) {
      const canonical = { name: accountProfile.name, building: accountProfile.building || "", avatar_url: accountProfile.avatar_url || "", profile_url: accountProfile.profile_url || "" };
      $("hsName").value = canonical.name;
      $("hsBuilding").value = canonical.building;
      if (state.me) {
        await P.updateCard(state, mailbox, canonical);
        await saveState(state);
        newInvite();
        fillEdit();
      }
      $("hsSetupIdentity").hidden = false;
      $("hsEditIdentity").hidden = false;
      $("hsSetupIdentityNote").hidden = false;
      $("hsEditIdentityNote").hidden = false;
      $("hsSetupNameLabel").hidden = true;
      $("hsName").hidden = true;
      $("hsSetupBuildingLabel").hidden = true;
      $("hsBuilding").hidden = true;
      $("hsEditNameLabel").hidden = true;
      $("hsEditName").hidden = true;
      $("hsEditBuildingLabel").hidden = true;
      $("hsEditBuilding").hidden = true;
    }
    render();
    renderAccount();
    processUpgrades();
  }
}

start();
