/**
 * Handshakes: everything lives in this browser's IndexedDB. The private
 * key is a CryptoKey object stored as-is; it never leaves the device
 * except inside a passphrase-protected backup the person downloads.
 */
import { emptyState } from "./protocol.js";

const DB = "nearify-handshakes";
const STORE = "state";
const KEY = "v1";
// Changes every time this browser is emptied. A page opened before that still has
// everyone in memory, and must not write them (or the vault key) back.
const EMPTIED = "emptied";
let seen; // undefined until this page first reads or writes

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run(mode, fn) {
  return openDb().then((db) => new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(req?.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  }));
}

async function read(key) {
  const marker = await run("readonly", (s) => s.get(EMPTIED));
  if (seen === undefined) seen = marker ?? null;
  return run("readonly", (s) => s.get(key));
}

/** Write unless this browser was emptied since this page opened. Checked and written in one transaction. */
async function write(key, value) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    let stale = false;
    const check = store.get(EMPTIED);
    check.onsuccess = () => {
      const now = check.result ?? null;
      if (seen === undefined) seen = now;
      stale = seen !== now;
      if (!stale) store.put(value, key);
    };
    tx.oncomplete = () => { db.close(); stale ? reject(new Error("You signed out in another tab. Reload this page.")) : resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}

function empty(marker) {
  return run("readwrite", (s) => { s.delete(VAULT_LINK); s.delete(KEY); return s.put(marker, EMPTIED); });
}

export async function loadState() {
  return (await read(KEY)) || emptyState();
}

export function saveState(state) {
  return write(KEY, state);
}

/** Empty this browser and carry on using this page. */
export async function deleteEverything() {
  const marker = globalThis.crypto.randomUUID();
  await empty(marker);
  seen = marker;
}

/**
 * Empty this browser because the person signed out. This page can't save
 * anything back, and other open tabs reload so they stop showing people.
 */
export async function emptyForSignOut() {
  if (seen === undefined) seen = null;
  await empty(globalThis.crypto.randomUUID());
  channel?.postMessage({ from: tab });
}

// Tell other tabs. Pages can load this file more than once, so a tab ignores itself.
const tab = globalThis.window ? (window.nearifyTab ||= globalThis.crypto.randomUUID()) : "";
const channel = globalThis.window && "BroadcastChannel" in window ? new BroadcastChannel("nearify-signed-out") : null;
if (channel) channel.onmessage = (e) => { if (e.data?.from !== tab) location.reload(); };

// This device's link to the account's private vault (vaultSync.js): the vault
// key as a non-extractable CryptoKey, the last synced version and its account.
const VAULT_LINK = "vault-link";
export const vaultLink = {
  load: async () => (await read(VAULT_LINK)) || null,
  save: (link) => write(VAULT_LINK, link),
  clear: () => run("readwrite", (s) => s.delete(VAULT_LINK)),
};

/** Ask the browser not to clear this storage on its own. */
export async function askToKeep() {
  try { return (await navigator.storage?.persist?.()) || false; } catch (_) { return false; }
}
