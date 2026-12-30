import { describe, expect, it, vi } from "vitest";
vi.mock("../assets/js/intelligence.js", () => ({ renderIntelCard: () => null }));
vi.mock("../assets/js/intelligence.js?v=20261230-past2", () => ({ renderIntelCard: () => null }));
const { nextEvent, privatePeopleMetAt, readPrivatePeople, recordedPeople } = await import("../assets/js/pastEvent.js");
import * as P from "../assets/js/handshake/protocol.js";
import * as V from "../assets/js/handshake/vault.js";
import { privatePeople } from "../assets/js/people/oneList.js";

const SHOW = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
const met = (event) => ({ event, name: "Show & Tell" });

describe("people you met here", () => {
  it("only people noted at this event, connected or waiting", () => {
    const rows = privatePeopleMetAt({
      a: { card: { name: "Zoe" }, status: "connected", met: met(SHOW) },
      b: { card: { name: "Ana", building: "Tides" }, status: "sent", met: met(SHOW) },
      c: { card: { name: "Elsewhere" }, status: "connected", met: met(OTHER) },
      d: { card: { name: "Unknown" }, status: "connected" },
      e: { card: { name: "Undecided" }, status: "request", met: met(SHOW) },
    }, SHOW.toUpperCase());
    expect(rows.map((r) => [r.name, r.waiting])).toEqual([["Ana", true], ["Zoe", false]]);
  });
  it("lists each person once, and never someone who wasn't met", () => {
    const priv = privatePeopleMetAt({ a: { card: { name: "Sam", profile_url: `https://nearify.org/profile/${OTHER}/` }, status: "connected", met: met(SHOW) } }, SHOW);
    const items = [{ type: "follow_up", target_profile_id: OTHER }, { type: "recommended", target_profile_id: "k" }, { type: "follow_up", target_profile_id: "k" }, { type: "missed", target_profile_id: "m" }];
    expect(recordedPeople(items, priv).map((i) => i.target_profile_id)).toEqual(["k"]);
    expect(recordedPeople(null, [])).toEqual([]);
  });
  it("People says where you met them", () => {
    expect(privatePeople({ people: { a: { card: { name: "Sam" }, status: "connected", met: met(SHOW) } } })[0].meta).toBe("Met at Show & Tell");
  });
});

describe("reading private people", () => {
  async function setup() {
    const state = await P.setUp(P.emptyState(), { name: "Me" });
    const key = await V.vaultCryptoKey(V.newVaultKey());
    const newer = await V.exportState(state);
    newer.people = { kim: { card: { name: "Kim" }, status: "connected", since: 5, met: met(SHOW) } };
    const row = { version: 2, ciphertext: await V.sealContent(key, newer) };
    const calls = [];
    const rpc = async (name) => { calls.push(name); return { data: [row], error: null }; };
    return { state, key, row, rpc, calls };
  }
  const local = (state, link) => ({ loadState: async () => state, loadLink: async () => link });

  it("includes someone another device added, and saves nothing", async () => {
    const { state, key, rpc, calls } = await setup();
    const got = await readPrivatePeople({ rpc, userId: "u" }, local(state, { key, version: 1, userId: "u" }));
    expect(privatePeopleMetAt(got.people, SHOW).map((p) => p.name)).toEqual(["Kim"]);
    expect(state.people).toEqual({});
    expect(calls).toEqual(["get_private_vault"]);
  });
  it("says when they're locked, and never shows another account's", async () => {
    const { state, key, rpc } = await setup();
    expect((await readPrivatePeople({ rpc, userId: "u" }, local(state, null))).locked).toBe(true);
    state.people = { x: { card: { name: "Theirs" }, status: "connected" } };
    expect((await readPrivatePeople({ rpc, userId: "u" }, local(state, { key, version: 1, userId: "someone" }))).people).toEqual({});
  });
  it("still shows this browser's people offline", async () => {
    const { state, key } = await setup();
    state.people = { x: { card: { name: "Here" }, status: "connected" } };
    const rpc = async () => { throw new Error("offline"); };
    expect(Object.keys((await readPrivatePeople({ rpc, userId: "u" }, local(state, { key, version: 1, userId: "u" }))).people)).toEqual(["x"]);
  });
});

describe("next event", () => {
  const now = Date.parse("2027-01-18T23:00:00Z");
  const e = (id, starts_at) => ({ id, starts_at });
  it("is the soonest that isn't over and isn't this one", () => {
    expect(nextEvent([e("late", "2027-03-01T00:00:00Z"), e("over", "2027-01-01T00:00:00Z"), e("this", "2027-01-18T22:00:00Z"), e("soon", "2027-02-01T00:00:00Z"), e("undated", null)], "this", now).id).toBe("soon");
    expect(nextEvent([e("this", "2027-02-01T00:00:00Z")], "this", now)).toBeNull();
    expect(nextEvent(null, "this", now)).toBeNull();
  });
});
