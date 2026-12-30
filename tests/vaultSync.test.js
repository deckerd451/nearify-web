import { describe, it, expect } from "vitest";
import * as P from "../assets/js/handshake/protocol.js";
import { createVaultSync } from "../assets/js/handshake/vaultSync.js";
import { newRecoveryCode, recoveryUnlocker, unwrapVaultKey } from "../assets/js/handshake/vault.js";
import { leavingCheck } from "../assets/js/handshake/leaving.js";

const FAST = 1000;

// Same rules as supabase/migrations/20261221b_private_vaults.sql, one account per server.
function fakeServer() {
  const rows = new Map();
  const server = {
    rows,
    rpcFor(userId) {
      return async (name, params = {}) => {
        const row = rows.get(userId);
        if (name === "get_private_vault") return { data: row ? [{ ...row }] : [], error: null };
        if (name === "delete_private_vault") { rows.delete(userId); return { data: null, error: null }; }
        if (name === "put_private_vault") {
          const { p_expected_version: v, p_ciphertext: c, p_unlockers: u } = params;
          if (v === 0 ? row : !row || row.version !== v) return { data: null, error: { message: "vault changed" } };
          const version = v + 1;
          rows.set(userId, { version, ciphertext: c, unlockers: JSON.parse(JSON.stringify(u)), updated_at: new Date().toISOString() });
          return { data: version, error: null };
        }
        throw new Error("unknown rpc " + name);
      };
    },
  };
  return server;
}

function fakeLocal() {
  let link = null;
  return { load: async () => link, save: async (l) => { link = l; }, clear: async () => { link = null; }, peek: () => link };
}

function fakePasskey() {
  const secrets = new Map();
  let n = 0;
  return {
    async create(_name, prfSalt) {
      const id = "cred-" + ++n;
      const out = globalThis.crypto.getRandomValues(new Uint8Array(32));
      secrets.set(id + ":" + prfSalt, out);
      return { id, prfOutput: out };
    },
    async get(credentials) {
      for (const c of credentials) {
        const out = secrets.get(c.id + ":" + c.prfSalt);
        if (out) return { credentialId: c.id, prfOutput: out };
      }
      return null;
    },
  };
}

const device = (server, userId = "u1", passkey = null) =>
  ({ local: fakeLocal(), sync: null, init() { this.sync = createVaultSync({ rpc: server.rpcFor(userId), local: this.local, passkey, userId, iterations: FAST }); return this; } }).init();

async function withPeople(...names) {
  const state = await P.setUp(P.emptyState(), { name: "Alex" });
  names.forEach((name, i) => { state.people["p" + i] = { card: { name }, status: "connected", since: 100 + i }; });
  return state;
}

describe("keeping people with the account", () => {
  it("sets up, then a second device unlocks with the recovery code and gets everyone", async () => {
    const server = fakeServer();
    const phone = device(server);
    const state = await withPeople("Sam", "Kim");
    expect((await phone.sync.status()).kind).toBe("none");
    const { code } = await phone.sync.setUp(state);
    expect(code).toMatch(/^([0-9A-Z]{4}-){5}[0-9A-Z]{4}$/);
    expect((await phone.sync.status()).kind).toBe("linked");
    expect(JSON.stringify([...server.rows.values()])).not.toMatch(/Sam|Kim|Alex/);

    const laptop = device(server);
    expect((await laptop.sync.status())).toEqual({ kind: "locked", hasPasskey: false });
    const { state: opened, kept } = await laptop.sync.unlock(P.emptyState(), { code });
    expect(kept).toBe(0);
    expect(opened.me.pub).toBe(state.me.pub);
    expect(Object.values(opened.people).map((p) => p.card.name).sort()).toEqual(["Kim", "Sam"]);
    expect((await laptop.sync.status()).kind).toBe("linked");
  });

  it("unlocks with a passkey made at setup", async () => {
    const server = fakeServer();
    const passkey = fakePasskey();
    const phone = device(server, "u1", passkey);
    const { passkeyAdded } = await phone.sync.setUp(await withPeople("Sam"), { addPasskey: true, userName: "Alex" });
    expect(passkeyAdded).toBe(true);
    const laptop = device(server, "u1", passkey);
    expect(await laptop.sync.status()).toEqual({ kind: "locked", hasPasskey: true });
    const { state } = await laptop.sync.unlockWithPasskey(P.emptyState());
    expect(state.people.p0.card.name).toBe("Sam");
  });

  it("still works when the passkey is cancelled at setup", async () => {
    const server = fakeServer();
    const cancelled = { create: async () => { throw new Error("NotAllowedError"); }, get: async () => null };
    const phone = device(server, "u1", cancelled);
    const { passkeyAdded, code } = await phone.sync.setUp(await withPeople("Sam"), { addPasskey: true });
    expect(passkeyAdded).toBe(false);
    expect(code).toBeTruthy();
    expect([...server.rows.values()][0].unlockers.map((u) => u.kind)).toEqual(["recovery"]);
  });

  it("refuses a wrong recovery code and changes nothing", async () => {
    const server = fakeServer();
    await device(server).sync.setUp(await withPeople("Sam"));
    const before = JSON.stringify([...server.rows.values()]);
    await expect(device(server).sync.unlock(P.emptyState(), { code: "0000-0000-0000-0000-0000-0000" })).rejects.toThrow(/didn't unlock/);
    expect(JSON.stringify([...server.rows.values()])).toBe(before);
  });

  it("syncs changes both ways and merges when two devices save at once", async () => {
    const server = fakeServer();
    const phone = device(server);
    let phoneState = await withPeople("Sam");
    const { code } = await phone.sync.setUp(phoneState);
    const laptop = device(server);
    let laptopState = (await laptop.sync.unlock(P.emptyState(), { code })).state;

    phoneState.people.fromPhone = { card: { name: "Phone friend" }, status: "connected", since: 500 };
    laptopState.people.fromLaptop = { card: { name: "Laptop friend" }, status: "connected", since: 600 };
    await phone.sync.sync(phoneState);                       // phone writes first
    const res = await laptop.sync.sync(laptopState);          // laptop is behind: merges, then writes
    expect(res.changed).toBe(true);
    laptopState = res.state;
    expect(Object.keys(laptopState.people).sort()).toEqual(["fromLaptop", "fromPhone", "p0"]);

    const back = await phone.sync.sync(phoneState);
    expect(back.changed).toBe(true);
    expect(Object.keys(back.state.people).sort()).toEqual(["fromLaptop", "fromPhone", "p0"]);
  });

  it("doesn't write when nothing changed", async () => {
    const server = fakeServer();
    const phone = device(server);
    const state = await withPeople("Sam");
    await phone.sync.setUp(state);
    const v = [...server.rows.values()][0].version;
    expect((await phone.sync.sync(state)).changed).toBe(false);
    expect([...server.rows.values()][0].version).toBe(v);
  });

  it("makes a removal on one device stick on the other", async () => {
    const server = fakeServer();
    const phone = device(server);
    const phoneState = await withPeople("Sam", "Kim");
    const { code } = await phone.sync.setUp(phoneState);
    const laptop = device(server);
    const laptopState = (await laptop.sync.unlock(P.emptyState(), { code })).state;
    P.forget(phoneState, "p0", Date.now());
    await phone.sync.sync(phoneState);
    const res = await laptop.sync.sync(laptopState);
    expect(Object.values(res.state.people).map((p) => p.card.name)).toEqual(["Kim"]);
  });

  it("keeps a device's own different identity's connections as notes when unlocking", async () => {
    const server = fakeServer();
    const { code } = await device(server).sync.setUp(await withPeople("Sam"));
    const other = await P.setUp(P.emptyState(), { name: "Alex on laptop" });
    other.people.x = { card: { name: "Laptop-only friend" }, status: "connected", since: 1 };
    const { state, kept } = await device(server).sync.unlock(other, { code });
    expect(kept).toBe(1);
    expect(Object.values(state.notes).map((n) => n.name)).toContain("Laptop-only friend");
    expect(state.people.p0.card.name).toBe("Sam");
  });

  it("stops syncing on a device when the account's copy is deleted elsewhere", async () => {
    const server = fakeServer();
    const phone = device(server);
    const state = await withPeople("Sam");
    const { code } = await phone.sync.setUp(state);
    const laptop = device(server);
    await laptop.sync.unlock(P.emptyState(), { code });
    await laptop.sync.remove();
    expect(laptop.local.peek()).toBeNull();
    const res = await phone.sync.sync(state);
    expect(res.unlinked).toBe(true);
    expect(phone.local.peek()).toBeNull();
    expect((await phone.sync.status()).kind).toBe("none");
  });

  it("ignores a link left by another account on this browser", async () => {
    const server = fakeServer();
    const mine = device(server, "u1");
    await mine.sync.setUp(await withPeople("Sam"));
    const someoneElse = createVaultSync({ rpc: server.rpcFor("u2"), local: mine.local, userId: "u2", iterations: FAST });
    expect((await someoneElse.status()).kind).toBe("none");
    expect(mine.local.peek()).toBeNull();
  });

  it("won't set up a second vault over an existing one", async () => {
    const server = fakeServer();
    await device(server).sync.setUp(await withPeople("Sam"));
    await expect(device(server).sync.setUp(await withPeople("Kim"))).rejects.toThrow(/already keeps people/);
  });
});

describe("passkey helpers", () => {
  it("uses nearify.org for passkeys on both nearify.org and www", async () => {
    const { rpId } = await import("../assets/js/handshake/passkey.js");
    expect(rpId("www.nearify.org")).toBe("nearify.org");
    expect(rpId("nearify.org")).toBe("nearify.org");
    expect(rpId("localhost")).toBe("localhost");
  });
});

describe("not losing your people", () => {
  it("says whether a linked device's people can be opened with a passkey", async () => {
    const server = fakeServer();
    const passkey = fakePasskey();
    const phone = device(server, "u1", passkey);
    const people = await withPeople("Sam");
    const { code } = await phone.sync.setUp(people);
    expect(await phone.sync.status()).toMatchObject({ kind: "linked", hasPasskey: false });

    // Adding one on the web takes the code once (the browser can't export the vault key).
    const { passkeyAdded } = await phone.sync.unlock(people, { code }, { addPasskey: true, userName: "Alex" });
    expect(passkeyAdded).toBe(true);
    expect(await phone.sync.status()).toMatchObject({ kind: "linked", hasPasskey: true });

    // A new device opens them with the passkey alone.
    const laptop = device(server, "u1", passkey);
    expect(await laptop.sync.status()).toMatchObject({ kind: "locked", hasPasskey: true });
    const { state } = await laptop.sync.unlockWithPasskey(null);
    expect(Object.values(state.people).map((p) => p.card.name)).toContain("Sam");
  });
});

describe("never replacing the account's copy with a different card", () => {
  it("a linked device with a different card uploads nothing and asks to unlock again", async () => {
    const server = fakeServer();
    const phone = device(server);
    const original = await withPeople("Laptop Test");
    await phone.sync.setUp(original);
    const before = JSON.stringify(server.rows.get("u1"));

    // Tonight's mix-up: this device ends up with a different card while still linked.
    const other = await withPeople("Someone");
    const result = await phone.sync.sync(other);
    expect(result).toMatchObject({ unlinked: true, mismatch: true, changed: false });
    expect(JSON.stringify(server.rows.get("u1"))).toBe(before);
    expect(phone.local.peek()).toBeNull();
    expect((await phone.sync.status()).kind).toBe("locked");
  });

  it("also refuses when the account copy changed meanwhile", async () => {
    const server = fakeServer();
    const phone = device(server);
    const original = await withPeople("Laptop Test");
    const { code } = await phone.sync.setUp(original);
    const laptop = device(server);
    const { state: laptopState } = await laptop.sync.unlock(null, { code });
    laptopState.people.p9 = { card: { name: "Kim" }, status: "connected", since: 500 };
    await laptop.sync.sync(laptopState);
    const before = JSON.stringify(server.rows.get("u1"));

    const result = await phone.sync.sync(await withPeople("Someone"));
    expect(result.mismatch).toBe(true);
    expect(JSON.stringify(server.rows.get("u1"))).toBe(before);
  });

  it("learns the card for links saved before cards were recorded, then keeps syncing", async () => {
    const server = fakeServer();
    const phone = device(server);
    const state = await withPeople("Sam");
    await phone.sync.setUp(state);
    const { pub: _pub, ...oldLink } = phone.local.peek();
    await phone.local.save(oldLink);

    state.people.p5 = { card: { name: "Kim" }, status: "connected", since: 900 };
    const result = await phone.sync.sync(state);
    expect(result.mismatch).toBeUndefined();
    expect(phone.local.peek().pub).toBe(state.me.pub);
    expect(server.rows.get("u1").version).toBe(2);

    // An old link on a device with a different card is caught too.
    const again = device(server);
    await again.local.save({ ...phone.local.peek(), pub: undefined });
    expect((await again.sync.sync(await withPeople("Someone"))).mismatch).toBe(true);
  });
});

describe("the recovery code, kept on the device for Settings", () => {
  it("is remembered at setup with a gentle reminder, until typed back", async () => {
    const server = fakeServer();
    const phone = device(server);
    const state = await withPeople("Sam");
    const { code } = await phone.sync.setUp(state);
    expect(await phone.sync.recoveryCode()).toEqual({ code, needsSaving: true });
    await phone.sync.confirmCodeSaved();
    expect(await phone.sync.recoveryCode()).toEqual({ code, needsSaving: false });
    // Syncing keeps it.
    state.people.p7 = { card: { name: "Kim" }, status: "connected", since: 700 };
    await phone.sync.sync(state);
    expect((await phone.sync.recoveryCode())?.code).toBe(code);
  });

  it("is remembered when typed to unlock, but not after a passkey unlock", async () => {
    const server = fakeServer();
    const passkey = fakePasskey();
    const phone = device(server, "u1", passkey);
    const { code } = await phone.sync.setUp(await withPeople("Sam"), { addPasskey: true, userName: "Alex" });

    const laptop = device(server);
    await laptop.sync.unlock(null, { code: code.toLowerCase().replace(/-/g, " ") });
    expect(await laptop.sync.recoveryCode()).toEqual({ code, needsSaving: false });

    const tablet = device(server, "u1", passkey);
    await tablet.sync.unlockWithPasskey(null);
    expect(await tablet.sync.recoveryCode()).toBeNull();
  });

  // What "Make a recovery code" on an iPhone does (nearify-ios VaultSync.makeRecoveryCode).
  async function replaceCode(server, old) {
    const row = server.rows.get("u1");
    const raw = await unwrapVaultKey(row.unlockers, { code: old });
    const code = newRecoveryCode();
    const others = row.unlockers.filter((u) => u.kind !== "recovery");
    server.rows.set("u1", { ...row, version: row.version + 1, unlockers: [...others, await recoveryUnlocker(raw, code, FAST)] });
    return code;
  }

  it("stops being shown once another device replaced it", async () => {
    const server = fakeServer();
    const laptop = device(server);
    const state = await withPeople("Sam");
    const { code: old } = await laptop.sync.setUp(state);
    await laptop.sync.status();
    expect(await laptop.sync.recoveryCode()).toEqual({ code: old, needsSaving: true });

    const code = await replaceCode(server, old);
    expect((await laptop.sync.status()).kind).toBe("linked");
    expect(await laptop.sync.recoveryCode()).toEqual({ replaced: true });
    // Syncing goes on, and the new code opens everything elsewhere.
    state.people.p7 = { card: { name: "Kim" }, status: "connected", since: 700 };
    await laptop.sync.sync(state);
    const tablet = device(server);
    expect(Object.keys((await tablet.sync.unlock(null, { code })).state.people).sort()).toEqual(["p0", "p7"]);
    await expect(device(server).sync.unlock(null, { code: old })).rejects.toThrow();
    // Typing the new code here is remembered again.
    await laptop.sync.unlock(state, { code });
    expect(await laptop.sync.recoveryCode()).toEqual({ code, needsSaving: false });
  });

  it("signing out doesn't ask to save a code that no longer works", async () => {
    const server = fakeServer();
    const laptop = device(server);
    const state = await withPeople("Sam");
    const { code: old } = await laptop.sync.setUp(state);
    const check = () => leavingCheck({ rpc: server.rpcFor("u1"), userId: "u1", local: laptop.local, load: async () => state });
    expect((await check()).kind).toBe("saveCodeFirst");
    await replaceCode(server, old);
    expect((await check()).kind).toBe("kept");
  });
});
