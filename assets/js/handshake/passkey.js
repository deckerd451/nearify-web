/**
 * Passkeys used only to unlock the private vault (never to sign in).
 * Uses the WebAuthn PRF extension: the passkey turns a stored salt into a
 * secret that only that passkey can produce. vault.js turns that secret into
 * the key that unwraps the vault key.
 *
 * Supported in Safari / iOS 18+, Chrome and Edge. Where PRF isn't available,
 * the recovery code still works.
 */
import { b64url, fromB64url } from "./crypto.js";

const random = (n) => globalThis.crypto.getRandomValues(new Uint8Array(n));

/** Passkeys made on nearify.org and www.nearify.org work on both. */
export function rpId(hostname = globalThis.location?.hostname || "") {
  return hostname === "www.nearify.org" ? "nearify.org" : hostname;
}

/** False when this browser certainly can't do PRF; true when it can or might. */
export async function passkeysMaybeSupported() {
  if (!globalThis.PublicKeyCredential || !globalThis.navigator?.credentials?.create) return false;
  try {
    const caps = await globalThis.PublicKeyCredential.getClientCapabilities?.();
    if (caps && "extension:prf" in caps) return Boolean(caps["extension:prf"]);
  } catch (_) { /* older browsers: unknown, so try */ }
  return true;
}

/**
 * Ask the browser for the PRF secret of one of these passkeys.
 * credentials: [{ id, prfSalt }] (base64url). Returns { credentialId, prfOutput } or null.
 */
export async function getPrf(credentials) {
  const evalByCredential = Object.fromEntries(credentials.map((c) => [c.id, { first: fromB64url(c.prfSalt) }]));
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge: random(32),
      rpId: rpId(),
      userVerification: "required",
      allowCredentials: credentials.map((c) => ({ type: "public-key", id: fromB64url(c.id) })),
      extensions: { prf: { evalByCredential } },
    },
  });
  const first = assertion?.getClientExtensionResults?.().prf?.results?.first;
  return first ? { credentialId: b64url(assertion.rawId), prfOutput: new Uint8Array(first) } : null;
}

/**
 * Make a new passkey for this vault and get its PRF secret for `prfSalt`.
 * Returns { id, prfOutput } — prfOutput is null if this passkey can't do PRF.
 */
export async function createPasskey(userName, prfSalt) {
  const name = String(userName || "Nearify").slice(0, 64);
  const credential = await navigator.credentials.create({
    publicKey: {
      rp: { name: "Nearify", id: rpId() },
      user: { id: random(16), name: `${name} · Your people`, displayName: `${name} · Your people` },
      challenge: random(32),
      pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      extensions: { prf: { eval: { first: fromB64url(prfSalt) } } },
    },
  });
  const id = b64url(credential.rawId);
  const prf = credential.getClientExtensionResults?.().prf;
  if (prf?.enabled === false) return { id, prfOutput: null };
  if (prf?.results?.first) return { id, prfOutput: new Uint8Array(prf.results.first) };
  // Some browsers only give PRF results when the passkey is used, not when made.
  const used = await getPrf([{ id, prfSalt }]);
  return { id, prfOutput: used?.prfOutput || null };
}

export const browserPasskey = { create: createPasskey, get: getPrf, maybeSupported: passkeysMaybeSupported };
