import { describe, it, expect } from "vitest";
import { directPeople, privatePeople, mergePeople } from "../assets/js/people/oneList.js";

const ME = "me";

describe("direct connections", () => {
  it("takes the other side of each accepted edge, once, and drops blocked people", () => {
    const accepted = [
      { requester_profile_id: ME, addressee_profile_id: "a", updated_at: "2026-12-01" },
      { requester_profile_id: "b", addressee_profile_id: ME, updated_at: "2026-12-02" },
      { requester_profile_id: "a", addressee_profile_id: ME, updated_at: "2026-12-03" },
      { requester_profile_id: ME, addressee_profile_id: "c", updated_at: "2026-12-04" },
    ];
    const blocked = [{ requester_profile_id: "c", addressee_profile_id: ME }];
    const profiles = [{ id: "a", name: "Ana" }, { id: "b", name: "Bo" }, { id: "c", name: "Cy" }];
    const rows = directPeople(ME, accepted, blocked, profiles);
    expect(rows.map((r) => r.name)).toEqual(["Ana", "Bo"]);
  });

  it("skips edges whose profile can't be read", () => {
    expect(directPeople(ME, [{ requester_profile_id: ME, addressee_profile_id: "gone" }], [], [])).toEqual([]);
  });
});

describe("private people", () => {
  it("describes each status and notes, and only keeps https photos", () => {
    const rows = privatePeople({
      people: {
        k1: { card: { name: "Sam", avatar_url: "https://cdn.example.org/s.jpg" }, status: "connected", since: 5 },
        k2: { card: { name: "Kim", avatar_url: "javascript:alert(1)" }, status: "request", since: 6 },
        k3: { card: { name: "Lee" }, status: "offered", via: { name: "Sam" }, since: 7 },
        k4: { card: { name: "Mo" }, status: "sent", since: 8 },
        k5: { card: { name: "Ivy" }, status: "connected", via: { name: "Sam" }, since: 9 },
      },
      notes: { n1: { name: "Ana", where: "coffee", savedAt: 10 }, n2: { name: "Bo", savedAt: 11 } },
    });
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(byName.Sam).toMatchObject({ meta: "Met in person", avatar_url: "https://cdn.example.org/s.jpg", needsYou: false });
    expect(byName.Kim).toMatchObject({ meta: "Wants to connect with you", avatar_url: null, needsYou: true });
    expect(byName.Lee).toMatchObject({ meta: "Sam wants to introduce you", needsYou: true });
    expect(byName.Mo.meta).toBe("Waiting for them to say yes");
    expect(byName.Ivy.meta).toBe("Introduced by Sam");
    expect(byName.Ana.meta).toBe("Met: coffee");
    expect(byName.Bo.meta).toBe("Not on Nearify");
  });

  it("handles no handshake state", () => {
    expect(privatePeople(null)).toEqual([]);
    expect(privatePeople({ me: null, people: {}, notes: {} })).toEqual([]);
  });
});

describe("one list", () => {
  it("merges all three sources, newest first, with each person once", () => {
    const standard = [
      { profile_id: "a", name: "Ana", last_encounter_at: "2026-12-10T00:00:00Z" },
      { profile_id: "b", name: "Bo", last_encounter_at: "2026-11-01T00:00:00Z" },
    ];
    const direct = [
      { profile_id: "b", name: "Bo", connected_at: "2026-12-20T00:00:00Z" },
      { profile_id: "c", name: "Cy", connected_at: "2026-12-15T00:00:00Z" },
    ];
    const privateRows = [{ key: "p:x", name: "Sam", when: Date.parse("2026-12-12T00:00:00Z"), needsYou: false }];
    const list = mergePeople({ standard, direct, privateRows });
    expect(list.map((e) => e.conn?.name || e.row.name)).toEqual(["Bo", "Cy", "Sam", "Ana"]);
    expect(list.find((e) => e.conn?.profile_id === "b").conn.direct).toBe(true);
    expect(list.find((e) => e.conn?.profile_id === "c").conn.relationship_label).toBe("direct");
    expect(list.filter((e) => e.conn?.profile_id === "b")).toHaveLength(1);
  });

  it("puts private requests waiting on you first", () => {
    const list = mergePeople({
      standard: [{ profile_id: "a", name: "Ana", last_encounter_at: "2026-12-30" }],
      privateRows: [{ key: "p:k", name: "Kim", when: 1, needsYou: true }],
    });
    expect(list[0].row.name).toBe("Kim");
  });
});

describe("Make Standard in the one list", () => {
  it("shows a person made Standard once, as the account connection", () => {
    const privateRows = privatePeople({ people: { k: { card: { name: "Sam" }, status: "connected", since: 1, standard: "s" } } });
    const list = mergePeople({ direct: [{ profile_id: "s", name: "Sam", connected_at: "2026-12-20" }], privateRows });
    expect(list).toHaveLength(1);
    expect(list[0].kind).toBe("standard");
  });
  it("keeps the private row if the account connection isn't loaded", () => {
    const privateRows = privatePeople({ people: { k: { card: { name: "Sam" }, status: "connected", since: 1, standard: "s" } } });
    expect(mergePeople({ privateRows })).toHaveLength(1);
  });
  it("puts an ask to connect accounts with the people waiting on you", () => {
    const [row] = privatePeople({ people: { k: { card: { name: "Sam" }, status: "connected", since: 1, upgrade: { state: "asked-you" } } } });
    expect(row).toMatchObject({ needsYou: true, meta: "Wants to connect your Nearify accounts" });
  });
});
