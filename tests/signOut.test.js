import { describe, expect, it } from "vitest";
import fs from "node:fs";
import * as P from "../assets/js/handshake/protocol.js";
import { createVaultSync } from "../assets/js/handshake/vaultSync.js";
import { leavingCheck, leavingMessage, onlyPrivate } from "../assets/js/handshake/leaving.js";
import { signOutHere } from "../assets/js/signOut.js";

function account() {
  let row = null;
  const rpc = async (name, p = {}) => {
    if (name === "get_private_vault") return { data: row ? [{ ...row }] : [], error: null };
    if (p.p_expected_version !== (row?.version ?? 0)) return { data: null, error: { message: "vault changed" } };
    row = { version: p.p_expected_version + 1, ciphertext: p.p_ciphertext, unlockers: p.p_unlockers, updated_at: "now" };
    return { data: row.version, error: null };
  };
  return { rpc, version: () => row?.version, passkey: () => { row.unlockers = [{ kind: "passkey", id: "x" }, ...row.unlockers]; } };
}

function browser() {
  let link = null;
  return { load: async () => link, save: async (l) => { link = l; }, clear: async () => { link = null; }, peek: () => link };
}

async function people(extra = {}) {
  const state = await P.setUp(P.emptyState(), { name: "Alex" });
  state.people.sam = { card: { name: "Sam" }, status: "connected", since: 1, ...extra };
  return state;
}

async function kept() {
  const server = account(), local = browser(), state = await people();
  const vault = createVaultSync({ rpc: server.rpc, local, userId: "u1", iterations: 1000 });
  await vault.setUp(state);
  return { server, local, state, vault, check: (more = {}) => leavingCheck({ rpc: server.rpc, userId: "u1", local, load: async () => state, ...more }) };
}

describe("what signing out means for private connections", () => {
  it("nobody here, or only people also connected on Nearify: nothing to ask", async () => {
    const never = async () => { throw new Error("shouldn't ask the account"); };
    for (const state of [P.emptyState(), await people({ standard: "profile" }), await people({ status: "sent", upgrade: {} })]) {
      expect(await leavingCheck({ rpc: never, userId: "u1", local: browser(), load: async () => state })).toEqual({ kind: "nothing", count: 0 });
    }
    expect(leavingMessage({ kind: "nothing", count: 0 })).toBeNull();
  });

  it("counts notes and waiting people", async () => {
    const state = await people({ status: "sent" });
    P.addNote(state, { name: "Kim" });
    expect(onlyPrivate(state)).toBe(2);
  });

  it("only in this browser: says how many are lost", async () => {
    const state = await people();
    const leaving = await leavingCheck({ rpc: account().rpc, userId: "u1", local: browser(), load: async () => state });
    expect(leaving).toEqual({ kind: "notKept", count: 1 });
    expect(leavingMessage(leaving)).toContain("lose 1 private connection?");
  });

  it("another account's private connections aren't kept with this one", async () => {
    const { check } = await kept();
    expect((await check({ userId: "someone-else" })).kind).toBe("notKept");
  });

  it("kept, but the code was never saved and there's no passkey", async () => {
    const { check } = await kept();
    expect((await check()).kind).toBe("saveCodeFirst");
  });

  it("kept once the code is saved, or with a passkey", async () => {
    const a = await kept();
    await a.vault.confirmCodeSaved();
    expect((await a.check()).kind).toBe("kept");
    const b = await kept();
    b.server.passkey();
    expect((await b.check()).kind).toBe("kept");
  });

  it("saves the latest changes first, and leaves this browser's link alone in case the person stays", async () => {
    const { check, server, local, state, vault } = await kept();
    await vault.confirmCodeSaved();
    state.people.kim = { card: { name: "Kim" }, status: "connected", since: 2 };
    const before = structuredClone(local.peek());
    await check();
    expect(server.version()).toBe(2);
    expect(local.peek().version).toBe(before.version);
    // Staying: the next sync still has everyone.
    const synced = await vault.sync(state);
    expect(Object.keys(synced.state.people).sort()).toEqual(["kim", "sam"]);
  });

  it("offline or far too slow: says it couldn't check", async () => {
    const { check } = await kept();
    expect((await check({ rpc: async () => ({ data: null, error: { message: "offline" } }) })).kind).toBe("couldntCheck");
    expect((await check({ rpc: () => new Promise(() => {}), timeout: 20 })).kind).toBe("couldntCheck");
  });
});

describe("signing out", () => {
  function setup({ kind = "kept", answer = true, error = null, broken = false } = {}) {
    const did = [];
    const supabase = { rpc() {}, auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }), signOut: async (o) => { did.push(`signOut ${o?.scope}`); return { error }; } } };
    const load = async () => ({
      leavingCheck: async () => ({ kind, count: 1 }), leavingMessage,
      emptyForSignOut: async () => { if (broken) throw new Error("no"); did.push("empty"); },
    });
    return { did, go: () => signOutHere(supabase, { load, ask: () => { did.push("ask"); return answer; }, tell: () => did.push("tell") }) };
  }

  it("asks, signs out this browser only, then removes them", async () => {
    const { did, go } = setup();
    expect(await go()).toBe(true);
    expect(did).toEqual(["ask", "signOut local", "empty"]);
  });
  it("doesn't ask when nobody would be lost, but still empties the browser", async () => {
    const { did, go } = setup({ kind: "nothing" });
    await go();
    expect(did).toEqual(["signOut local", "empty"]);
  });
  it("Cancel changes nothing", async () => {
    const { did, go } = setup({ answer: false });
    expect(await go()).toBe(false);
    expect(did).toEqual(["ask"]);
  });
  it("still signed in after an error: removes nothing and says so", async () => {
    const { did, go } = setup({ error: new Error("offline") });
    expect(await go()).toBe(false);
    expect(did).toEqual(["ask", "signOut local", "tell"]);
  });
  it("says so if they couldn't be removed", async () => {
    const { did, go } = setup({ broken: true });
    expect(await go()).toBe(true);
    expect(did).toEqual(["ask", "signOut local", "tell"]);
  });

  it("every sign-out on the site goes through here", () => {
    const direct = fs.readdirSync(new URL("../assets/js/", import.meta.url)).filter((f) => f.endsWith(".js") && f !== "signOut.js")
      .filter((f) => /auth\.signOut\(/.test(fs.readFileSync(new URL("../assets/js/" + f, import.meta.url), "utf8")));
    expect(direct).toEqual([]);
  });
});
