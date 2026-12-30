/**
 * Keeps Your People in step with the account's private vault.
 * Design: docs/PRIVATE_CONNECTIONS_DESIGN.md §4.
 *
 * Everything that touches the server or the browser is passed in, so this
 * can be tested without either:
 *   rpc(name, params)  → { data, error }   (Supabase, signed in)
 *   local.load/save/clear                  (this device's link: vault key + version)
 *   passkey.create/get                     (passkey.js)
 */
import * as V from "./vault.js?v=20261221-vault1";

const subtle = globalThis.crypto.subtle;

async function fingerprint(content) {
  const bytes = new TextEncoder().encode(JSON.stringify(content));
  return Array.from(new Uint8Array(await subtle.digest("SHA-256", bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
}

class VaultConflict extends Error {}

export function createVaultSync({ rpc, local, passkey = null, userId, iterations = V.RECOVERY_ITERATIONS }) {
  async function remote() {
    const { data, error } = await rpc("get_private_vault");
    if (error) throw new Error("Couldn't reach your account. Check your connection.");
    const row = Array.isArray(data) ? data[0] : data;
    return row ? { ...row, version: Number(row.version) } : null;
  }

  async function put(expected, ciphertext, unlockers) {
    const { data, error } = await rpc("put_private_vault", { p_expected_version: expected, p_ciphertext: ciphertext, p_unlockers: unlockers });
    if (error) {
      if (/vault changed/i.test(error.message || "")) throw new VaultConflict("vault changed");
      throw new Error("Couldn't save to your account. Check your connection.");
    }
    return Number(data);
  }

  /** This device's link, only if it belongs to the signed-in account. */
  async function link() {
    const saved = await local.load();
    if (!saved?.key) return null;
    if (saved.userId !== userId) { await local.clear(); return null; }
    return saved;
  }

  /** `pub`: the private card the account's copy belongs to. A device never uploads a different one. */
  async function saveLink(key, version, content, code = {}) {
    await local.save({ key, version, userId, pub: content.me.pub, fingerprint: await fingerprint(content), ...code });
  }

  /**
   * Change what this device remembers, starting from what is there now, so work
   * that began earlier can't undo a newer change. Nothing if it was removed meanwhile.
   */
  async function updateLink(change) {
    const now = await link();
    if (now) await local.save({ ...now, ...change });
  }

  /**
   * Another device can make a new recovery code, which ends the one remembered
   * here. Never show a code that opens nothing. Slow, so only when it changed.
   */
  async function forgetReplacedCode(here, row) {
    if (!here.recoveryCode) return;
    const current = row.unlockers.filter((u) => u.kind === "recovery");
    const codeSalt = current.map((u) => u.salt).join(",");
    if (here.codeSalt === codeSalt) return;
    const works = await V.unwrapVaultKey(current, { code: here.recoveryCode }).then(() => true, () => false);
    if ((await link())?.recoveryCode !== here.recoveryCode) return;
    await updateLink(works ? { codeSalt } : { codeSalt: undefined, recoveryCode: undefined, codeSaved: undefined, codeReplaced: true });
  }

  /** "7K3M9QPX…" as "7K3M-9QPX-…". */
  const grouped = (code) => code.match(/.{1,4}/g).join("-");

  async function maybeAddPasskey(raw, unlockers, { addPasskey, userName }) {
    if (!addPasskey || !passkey) return { unlockers, passkeyAdded: false };
    try {
      const prfSalt = V.newPrfSalt();
      const made = await passkey.create(userName, prfSalt);
      if (!made?.prfOutput) return { unlockers, passkeyAdded: false };
      return { unlockers: [await V.passkeyUnlocker(raw, made.id, prfSalt, made.prfOutput), ...unlockers].slice(0, 10), passkeyAdded: true };
    } catch (_) {
      return { unlockers, passkeyAdded: false }; // cancelled or unsupported: the recovery code still works
    }
  }

  const api = {
    /** The recovery code if this device knows it, and whether to remind to save it. */
    async recoveryCode() {
      const here = await link();
      if (here?.codeReplaced) return { replaced: true };
      return here?.recoveryCode ? { code: here.recoveryCode, needsSaving: here.codeSaved === false } : null;
    },

    /** The person typed the code back: stop reminding. */
    async confirmCodeSaved() {
      const here = await link();
      if (here) await local.save({ ...here, codeSaved: true });
    },

    /** "none": nothing in the account; "locked": in the account, not on this device; "linked": syncing here. */
    async status() {
      const here = await link();
      const row = await remote();
      if (!row) {
        if (here) await local.clear();
        return { kind: "none" };
      }
      const hasPasskey = row.unlockers.some((u) => u.kind === "passkey");
      if (!here) return { kind: "locked", hasPasskey };
      await forgetReplacedCode(here, row);
      return { kind: "linked", updatedAt: row.updated_at, hasPasskey };
    },

    /** Start keeping this device's people with the account. Returns the recovery code to show once. */
    async setUp(state, { addPasskey = false, userName = "" } = {}) {
      if (await remote()) throw new Error("Your account already keeps people. Unlock them on this device instead.");
      const raw = V.newVaultKey();
      const code = V.newRecoveryCode();
      const added = await maybeAddPasskey(raw, [await V.recoveryUnlocker(raw, code, iterations)], { addPasskey, userName });
      const key = await V.vaultCryptoKey(raw);
      const content = await V.exportState(state);
      const version = await put(0, await V.sealContent(key, content), added.unlockers);
      // The code is kept on this device so Settings can show it again.
      await saveLink(key, version, content, { recoveryCode: code, codeSaved: false });
      return { code, passkeyAdded: added.passkeyAdded };
    },

    /**
     * Open the account's people on this device with a recovery code ({ code })
     * or a passkey ({ credentialId, prfOutput }). Merges with anything already here.
     * Returns { state, kept } — kept: people from another identity kept as notes.
     */
    async unlock(localState, secret, { addPasskey = false, userName = "" } = {}) {
      const row = await remote();
      if (!row) throw new Error("Nothing is kept with your account yet.");
      const raw = await V.unwrapVaultKey(row.unlockers, secret);
      const key = await V.vaultCryptoKey(raw);
      const theirs = await V.openContent(key, row.ciphertext);
      let content = theirs;
      let kept = 0;
      if (localState?.me?.privateKey) {
        const mine = await V.exportState(localState);
        if (mine.me.pub === theirs.me.pub) content = V.mergeContent(mine, theirs);
        else ({ content, kept } = V.adoptVault(mine, theirs));
      }
      const added = await maybeAddPasskey(raw, row.unlockers, { addPasskey: addPasskey && Boolean(secret.code), userName });
      let version = row.version;
      try {
        version = await put(row.version, await V.sealContent(key, content), added.unlockers);
      } catch (err) {
        if (!(err instanceof VaultConflict)) throw err;
        // Another device wrote meanwhile; the next sync merges it in.
      }
      const typed = secret.code ? V.normalizeRecoveryCode(secret.code) : null;
      await saveLink(key, version, content, typed ? { recoveryCode: grouped(typed), codeSaved: true } : {});
      return { state: await V.importState(content), kept, passkeyAdded: added.passkeyAdded };
    },

    /** Unlock with any of the account's passkeys on this device. */
    async unlockWithPasskey(localState) {
      const row = await remote();
      const credentials = (row?.unlockers || []).filter((u) => u.kind === "passkey").map((u) => ({ id: u.id, prfSalt: u.prfSalt }));
      if (!credentials.length || !passkey) throw new Error("No passkey is set up for your people. Use your recovery code.");
      const got = await passkey.get(credentials);
      if (!got) throw new Error("That passkey couldn't unlock your people. Use your recovery code.");
      return api.unlock(localState, got);
    },

    /**
     * Push this device's changes and pull other devices'. Safe to call often.
     * Returns { state, changed, unlinked, mismatch }. If this device's private
     * card isn't the account copy's (mismatch), nothing is uploaded: the link is
     * dropped so the person unlocks again, which keeps the account's copy.
     */
    async sync(state) {
      const here = await link();
      if (!here || !state?.me?.privateKey) return { state, changed: false };
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = await remote();
        if (!row) { await local.clear(); return { state, changed: false, unlinked: true }; }
        let content = await V.exportState(state);
        let changed = false;
        let theirs = null;
        // Links made before cards were recorded learn the account copy's card once.
        if (row.version !== here.version || !here.pub) {
          try { theirs = await V.openContent(here.key, row.ciphertext); } catch (_) {
            // The account's vault was replaced (new key): this link is stale.
            await local.clear();
            return { state, changed: false, unlinked: true };
          }
        }
        const accountPub = theirs ? theirs.me.pub : here.pub;
        if (content.me.pub !== accountPub) {
          // Never replace the account's copy with a different private card.
          await local.clear();
          return { state, changed: false, unlinked: true, mismatch: true };
        }
        if (!here.pub) { here.pub = accountPub; await updateLink({ pub: accountPub }); }
        if (row.version !== here.version) {
          content = V.mergeContent(content, theirs);
          changed = true;
        }
        const print = await fingerprint(content);
        if (!changed && print === here.fingerprint) return { state, changed: false };
        try {
          const version = await put(row.version, await V.sealContent(here.key, content), row.unlockers);
          await updateLink({ version, fingerprint: print });
          return { state: changed ? await V.importState(content) : state, changed };
        } catch (err) {
          if (!(err instanceof VaultConflict)) throw err;
          here.version = -1; // force a merge with the newer copy next time round
        }
      }
      throw new Error("Couldn't save to your account. Try again in a moment.");
    },

    /** Delete the account's copy and stop syncing here. */
    async remove() {
      const { error } = await rpc("delete_private_vault");
      if (error) throw new Error("Couldn't delete from your account. Check your connection.");
      await local.clear();
    },
  };
  return api;
}
