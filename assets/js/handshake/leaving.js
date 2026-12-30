/**
 * What signing out would mean for the private connections in this browser.
 * Mirrors the app: PrivateConnectionsService.leavingCheck (nearify-ios).
 */
import { loadState, vaultLink, emptyForSignOut } from "./store.js?v=20261230-signout1";
import { createVaultSync } from "./vaultSync.js?v=20261230-newcode1";

export { emptyForSignOut };

/** People only kept privately. Someone also connected on Nearify, or asked to be, is in the account's own list. */
export function onlyPrivate(state) {
  const people = Object.values(state?.people || {}).filter((p) => !p.standard && (p.status === "connected" || !p.upgrade));
  return people.length + Object.keys(state?.notes || {}).length;
}

const within = (ms, work) => {
  let timer;
  return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error("too slow")), ms); })]).finally(() => clearTimeout(timer));
};

/**
 * Saves the latest changes to the account first when it can. Returns { kind, count }:
 *   nothing       nobody here would be lost
 *   kept          with the account, and can be opened again
 *   saveCodeFirst with the account, but nothing could open them: no passkey and the code was never saved
 *   notKept       not with this account
 *   couldntCheck  the account couldn't be reached
 */
export async function leavingCheck({ rpc, userId, load = loadState, local = vaultLink, timeout = 8000 }) {
  let state;
  try { state = await load(); } catch (_) { return { kind: "nothing", count: 0 }; } // no private storage in this browser
  const count = onlyPrivate(state);
  if (!count) return { kind: "nothing", count };
  if (!userId) return { kind: "couldntCheck", count };
  // Read this browser's link without changing it: the person may still choose to stay,
  // and an unchanged link makes the next sync merge again rather than overwrite.
  let copy;
  const reading = {
    load: async () => (copy === undefined ? (copy = await local.load()) : copy),
    save: async (link) => { copy = link; },
    clear: async () => { copy = null; },
  };
  const vault = createVaultSync({ rpc, local: reading, userId });
  try {
    return await within(timeout, (async () => {
      const status = await vault.status();
      if (status.kind !== "linked") return { kind: "notKept", count };
      if ((await vault.sync(state)).unlinked) return { kind: "notKept", count };
      if (!status.hasPasskey && (await vault.recoveryCode())?.needsSaving) return { kind: "saveCodeFirst", count };
      return { kind: "kept", count };
    })());
  } catch (_) {
    return { kind: "couldntCheck", count };
  }
}

/** The question to ask before signing out, or null when there is nothing to ask. */
export function leavingMessage({ kind, count }) {
  const one = count === 1;
  switch (kind) {
    case "kept":
      return "Sign out?\n\nYour private connections stay with your account, sealed. They're removed from this browser, and you unlock them when you sign back in.";
    case "saveCodeFirst":
      return "Sign out without saving your recovery code?\n\nYou couldn't open your private connections again. To save it first, choose Cancel, open nearify.org/handshake and choose Save code.";
    case "notKept":
      return `Sign out and lose ${one ? "1 private connection" : `${count} private connections`}?\n\n${one ? "It isn't" : "They aren't"} saved with this account, and signing out removes ${one ? "it" : "them"} from this browser for good. To keep ${one ? "it" : "them"}, choose Cancel and open nearify.org/handshake.`;
    case "couldntCheck":
      return "Sign out anyway?\n\nNearify couldn't check that your private connections are saved with your account. Signing out removes them from this browser, and anything not saved is gone for good.";
    default:
      return null;
  }
}
