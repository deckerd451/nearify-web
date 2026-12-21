import { describe, it, expect } from "vitest";
import { accountConnections } from "../assets/js/handshake/account.js";

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

// A tiny stand-in for Supabase with the same rule as guard_connection_approval:
// only the addressee can move a pending row to accepted.
function fakeSupabase(me, rows = []) {
  let nextId = 1;
  const db = { rows: rows.map((r) => ({ id: "r" + nextId++, ...r })) };
  const between = () => db.rows.filter((r) => [r.requester_profile_id, r.addressee_profile_id].includes(me));
  return {
    db,
    rpc: async (name, params) => {
      if (name === "current_profile_id") return { data: me, error: null };
      if (name === "get_public_profile_brief") return { data: params.p_profile_id === B ? [{ name: "Sam", avatar_url: "" }] : [], error: null };
      throw new Error(name);
    },
    from: () => ({
      select: () => ({ or: async () => ({ data: between(), error: null }) }),
      insert: async (row) => {
        if (row.requester_profile_id !== me) return { error: { message: "rls" } };
        db.rows.push({ id: "r" + nextId++, ...row });
        return { error: null };
      },
      update: (patch) => ({
        eq: async (_k, id) => {
          const row = db.rows.find((r) => r.id === id);
          if (patch.status === "accepted" && (row.status !== "pending" || row.addressee_profile_id !== me)) return { error: { message: "Recipient approval required" } };
          Object.assign(row, patch);
          return { error: null };
        },
      }),
    }),
  };
}

describe("account connections for Make Standard", () => {
  it("requests a connection once, then the other side accepts it", async () => {
    const sam = fakeSupabase(B);
    expect(await accountConnections(sam).requestConnection(A)).toBe("pending");
    expect(await accountConnections(sam).requestConnection(A)).toBe("pending");
    expect(sam.db.rows).toHaveLength(1);
    const alex = fakeSupabase(A, sam.db.rows);
    expect(await accountConnections(alex).acceptConnection(B)).toBe(true);
    expect(alex.db.rows[0].status).toBe("accepted");
  });

  it("accepts their pending request instead of adding a second one", async () => {
    const alex = fakeSupabase(A, [{ requester_profile_id: B, addressee_profile_id: A, status: "pending" }]);
    expect(await accountConnections(alex).requestConnection(B)).toBe("accepted");
    expect(alex.db.rows).toHaveLength(1);
    expect(alex.db.rows[0].status).toBe("accepted");
  });

  it("treats an existing accepted connection as done", async () => {
    const alex = fakeSupabase(A, [{ requester_profile_id: A, addressee_profile_id: B, status: "accepted" }]);
    expect(await accountConnections(alex).requestConnection(B)).toBe("accepted");
    expect(await accountConnections(alex).acceptConnection(B)).toBe(true);
  });

  it("refuses when either side has blocked the other", async () => {
    const alex = fakeSupabase(A, [{ requester_profile_id: B, addressee_profile_id: A, status: "blocked" }]);
    await expect(accountConnections(alex).requestConnection(B)).rejects.toThrow(/can't connect/);
    await expect(accountConnections(alex).acceptConnection(B)).rejects.toThrow(/can't connect/);
  });

  it("reports nothing to accept when no request exists", async () => {
    expect(await accountConnections(fakeSupabase(A)).acceptConnection(B)).toBe(false);
  });

  it("looks up a public name to show before saying yes", async () => {
    const api = accountConnections(fakeSupabase(A));
    expect(await api.publicProfile(B)).toMatchObject({ id: B, name: "Sam" });
    expect(await api.publicProfile(A)).toBeNull();
  });
});
