import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountUnreachable, connectAccount } from "../assets/js/handshake/account.js";

// One private card per account: a signed-in device that can't reach the account
// must be told apart from a signed-out one, so it doesn't make a second card.
describe("whether the account could be checked", () => {
  const store = new Map();
  let before;
  beforeEach(() => {
    before = globalThis.localStorage;
    store.clear();
    Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: { getItem: (k) => store.get(k) ?? null } });
  });
  afterEach(() => { Object.defineProperty(globalThis, "localStorage", { configurable: true, writable: true, value: before }); });

  const client = (result) => async () => ({ supabase: {}, getSessionCached: async () => result });

  it("signed out: nothing to check, and the network isn't touched", async () => {
    let loaded = false;
    expect(await connectAccount(async () => { loaded = true; })).toBeNull();
    expect(loaded).toBe(false);
    expect(accountUnreachable()).toBe(false);
  });

  it("signed in but the client can't load: unreachable", async () => {
    store.set("nearify-auth", "x");
    expect(await connectAccount(async () => { throw new TypeError("Failed to fetch"); })).toBeNull();
    expect(accountUnreachable()).toBe(true);
  });

  it("signed in but the session can't refresh offline: unreachable", async () => {
    store.set("nearify-auth", "x");
    await connectAccount(client({ data: { session: null }, error: { name: "AuthRetryableFetchError" } }));
    expect(accountUnreachable()).toBe(true);
  });

  it("the session has ended: signed out, not unreachable", async () => {
    store.set("nearify-auth", "x");
    await connectAccount(client({ data: { session: null }, error: null }));
    expect(accountUnreachable()).toBe(false);
  });

  it("reachable again clears it", async () => {
    store.set("nearify-auth", "x");
    await connectAccount(async () => { throw new Error("offline"); });
    const account = await connectAccount(client({ data: { session: { user: { id: "u1" } } }, error: null }));
    expect(account.userId).toBe("u1");
    expect(accountUnreachable()).toBe(false);
  });
});
