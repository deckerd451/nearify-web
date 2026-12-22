/**
 * Private vault: Your People, sealed so they can follow you across devices.
 * Design: docs/PRIVATE_CONNECTIONS_DESIGN.md §4.
 *
 * - A random 256-bit vault key seals the whole handshake state (AES-256-GCM).
 * - The vault key is stored only wrapped, by one or more unlockers:
 *     passkey   — WebAuthn PRF output → HKDF-SHA256 → AES-GCM
 *     recovery  — a 24-character code shown once → PBKDF2-SHA256 → AES-GCM
 * - The server keeps the sealed state and the wrapped keys. It never sees the
 *   vault key, the identity key, or anyone in the vault.
 *
 * WebCrypto only. iOS (CryptoKit) must produce the same bytes; the formats
 * below are pinned by tests/vault.test.js.
 */
import { b64url, fromB64url } from "./crypto.js";

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();
const ECDH = { name: "ECDH", namedCurve: "P-256" };

export const VAULT_VERSION = 1;
export const RECOVERY_ITERATIONS = 600000;
const PASSKEY_INFO = "nearify-vault-v1:passkey";
const PASSKEY_SALT = enc.encode("nearify-vault-v1");

// ── Keys ─────────────────────────────────────────────────────────────────────

/** A new random vault key (raw bytes). */
export function newVaultKey() {
  return globalThis.crypto.getRandomValues(new Uint8Array(32));
}

/**
 * The vault key as a non-extractable CryptoKey, safe to keep in this
 * browser's IndexedDB so the vault stays unlocked on this device.
 */
export function vaultCryptoKey(rawKey) {
  return subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function gcmSeal(key, bytes, aad) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const params = aad ? { name: "AES-GCM", iv, additionalData: enc.encode(aad) } : { name: "AES-GCM", iv };
  const ct = new Uint8Array(await subtle.encrypt(params, key, bytes));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return b64url(out);
}

async function gcmOpen(key, sealed, aad) {
  const bytes = fromB64url(sealed);
  const iv = bytes.slice(0, 12);
  const params = aad ? { name: "AES-GCM", iv, additionalData: enc.encode(aad) } : { name: "AES-GCM", iv };
  return new Uint8Array(await subtle.decrypt(params, key, bytes.slice(12)));
}

// ── Content ──────────────────────────────────────────────────────────────────

/** Handshake state → plain object (the identity key exported as JWK). */
export async function exportState(state) {
  if (!state?.me?.privateKey) throw new Error("Nothing to keep yet.");
  const { privateKey, ...me } = state.me;
  return {
    v: VAULT_VERSION,
    me: { ...me, jwk: await subtle.exportKey("jwk", privateKey) },
    invites: state.invites || [],
    people: state.people || {},
    asks: state.asks || { mine: {}, inbox: {}, relayed: {} },
    notes: state.notes || {},
    tombstones: state.tombstones || {},
  };
}

/** Plain object → handshake state (the identity key re-imported). */
export async function importState(content) {
  if (content?.v !== VAULT_VERSION || !content.me?.jwk) throw new Error("Unsupported vault.");
  const { jwk, ...me } = content.me;
  const privateKey = await subtle.importKey("jwk", jwk, ECDH, true, ["deriveBits"]);
  return {
    me: { ...me, privateKey },
    invites: content.invites || [],
    people: content.people || {},
    asks: content.asks || { mine: {}, inbox: {}, relayed: {} },
    notes: content.notes || {},
    tombstones: content.tombstones || {},
  };
}

/** Seal exported content with the vault key (CryptoKey). */
export async function sealContent(vaultKey, content) {
  return gcmSeal(vaultKey, enc.encode(JSON.stringify(content)), "nearify-vault-v1:content");
}

/** Open sealed content with the vault key (CryptoKey). Throws if it was altered. */
export async function openContent(vaultKey, ciphertext) {
  return JSON.parse(dec.decode(await gcmOpen(vaultKey, ciphertext, "nearify-vault-v1:content")));
}

// ── Recovery code ────────────────────────────────────────────────────────────

// Crockford base32: no I, L, O, U, so codes are easy to read and type.
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 24 characters (120 bits), shown as 6 groups of 4. */
export function newRecoveryCode() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
  const chars = Array.from(bytes, (b) => CODE_ALPHABET[b & 31]).join("");
  return chars.match(/.{4}/g).join("-");
}

/** Accept the code however it was typed: spaces, dashes, lower case, O for 0. */
export function normalizeRecoveryCode(code) {
  const clean = String(code ?? "").toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return /^[0-9A-HJKMNP-TV-Z]{24}$/.test(clean) ? clean : null;
}

async function recoveryKey(code, salt, iterations) {
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) throw new Error("That recovery code isn't complete.");
  const base = await subtle.importKey("raw", enc.encode(normalized), "PBKDF2", false, ["deriveKey"]);
  return subtle.deriveKey({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Wrap the raw vault key with a recovery code. */
export async function recoveryUnlocker(rawKey, code, iterations = RECOVERY_ITERATIONS) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const key = await recoveryKey(code, salt, iterations);
  return { kind: "recovery", id: "recovery", salt: b64url(salt), iterations, wrapped: await gcmSeal(key, rawKey, "nearify-vault-v1:recovery") };
}

// ── Passkey (WebAuthn PRF) ───────────────────────────────────────────────────

async function passkeyKey(prfOutput) {
  const base = await subtle.importKey("raw", prfOutput, "HKDF", false, ["deriveKey"]);
  return subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: PASSKEY_SALT, info: enc.encode(PASSKEY_INFO) }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** A new random PRF input to store with a passkey unlocker. */
export function newPrfSalt() {
  return b64url(globalThis.crypto.getRandomValues(new Uint8Array(32)));
}

/** Wrap the raw vault key with a passkey's PRF output for `prfSalt`. */
export async function passkeyUnlocker(rawKey, credentialId, prfSalt, prfOutput) {
  const key = await passkeyKey(prfOutput);
  return { kind: "passkey", id: credentialId, prfSalt, wrapped: await gcmSeal(key, rawKey, "nearify-vault-v1:passkey") };
}

/**
 * Unwrap the vault key with whichever secret the person has.
 * secret: { code } for a recovery code, { credentialId, prfOutput } for a passkey.
 * Returns the raw vault key, or throws if nothing matches.
 */
export async function unwrapVaultKey(unlockers, secret) {
  for (const u of unlockers || []) {
    try {
      if (u.kind === "recovery" && secret.code) {
        const key = await recoveryKey(secret.code, fromB64url(u.salt), u.iterations || RECOVERY_ITERATIONS);
        return await gcmOpen(key, u.wrapped, "nearify-vault-v1:recovery");
      }
      if (u.kind === "passkey" && secret.prfOutput && u.id === secret.credentialId) {
        return await gcmOpen(await passkeyKey(secret.prfOutput), u.wrapped, "nearify-vault-v1:passkey");
      }
    } catch (_) { /* wrong secret for this unlocker: try the next */ }
  }
  throw new Error("That didn't unlock your people. Check it and try again.");
}

// ── Merging two copies ───────────────────────────────────────────────────────

const RANK = { offered: 0, request: 0, sent: 1, accepted: 1, connected: 2 };
const personTime = (p) => p?.updatedAt ?? p?.since ?? 0;

function mergePerson(a, b) {
  if (!a) return b;
  if (!b) return a;
  const newer = personTime(b) > personTime(a) ? b : a;
  // Statuses only move forward: an older copy can't undo a connection.
  const forward = (RANK[a.status] ?? 0) >= (RANK[b.status] ?? 0) ? a : b;
  return forward.status === newer.status ? newer : { ...newer, status: forward.status, since: forward.since };
}

function mergeKeyed(local, remote, tombstones, prefix, time, mergeOne) {
  const out = {};
  for (const id of new Set([...Object.keys(local || {}), ...Object.keys(remote || {})])) {
    const merged = mergeOne(local?.[id], remote?.[id]);
    const removedAt = tombstones[prefix + id];
    if (removedAt && removedAt >= time(merged)) continue;
    out[id] = merged;
  }
  return out;
}

function mergeAsks(local = {}, remote = {}) {
  const part = (k) => ({ ...(remote[k] || {}), ...(local[k] || {}) });
  return { mine: part("mine"), inbox: part("inbox"), relayed: part("relayed") };
}

/**
 * Merge two exported copies of the same identity (this device and the vault).
 * People and notes: newest wins, statuses never go backwards, removals stick.
 */
export function mergeContent(local, remote) {
  if (local.me?.pub !== remote.me?.pub) throw new Error("Different identities: use adoptVault.");
  const tombstones = { ...(remote.tombstones || {}) };
  for (const [k, t] of Object.entries(local.tombstones || {})) tombstones[k] = Math.max(t, tombstones[k] || 0);
  const invites = [...(remote.invites || []), ...(local.invites || [])]
    .filter((i, n, all) => all.findIndex((j) => j.r === i.r) === n)
    .sort((x, y) => x.createdAt - y.createdAt)
    .slice(-5);
  return {
    v: VAULT_VERSION,
    me: local.me,
    invites,
    people: mergeKeyed(local.people, remote.people, tombstones, "p:", personTime, mergePerson),
    notes: mergeKeyed(local.notes, remote.notes, tombstones, "n:", (n) => n?.savedAt ?? 0,
      (a, b) => (!a ? b : !b ? a : (b.savedAt ?? 0) > (a.savedAt ?? 0) ? b : a)),
    asks: mergeAsks(local.asks, remote.asks),
    tombstones,
  };
}

/**
 * This device has its own identity, different from the vault's. Links are
 * tied to the key that made them, so this device's people can't move across
 * as live connections. Keep everyone it was connected with as notes (name,
 * how to reach them, where you met) and take the vault's identity.
 * Returns { content, kept } where kept is how many became notes.
 */
export function adoptVault(local, remote, now = Date.now()) {
  const content = mergeContent({ ...remote, notes: remote.notes || {} }, remote);
  let kept = 0;
  for (const person of Object.values(local?.people || {})) {
    if (person.status !== "connected" || !person.card?.name) continue;
    if (person.standard) continue; // connected on Nearify too: already in their people list
    const id = b64url(globalThis.crypto.getRandomValues(new Uint8Array(12)));
    const note = { name: person.card.name, savedAt: person.since || now };
    if (person.reach) note.reach = person.reach;
    if (person.via?.name) note.where = `introduced by ${person.via.name}`;
    content.notes[id] = note;
    kept++;
  }
  for (const [id, note] of Object.entries(local?.notes || {})) {
    if (!content.notes[id]) { content.notes[id] = note; kept++; }
  }
  return { content, kept };
}
