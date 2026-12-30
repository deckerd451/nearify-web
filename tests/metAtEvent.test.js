import { describe, expect, it } from "vitest";
import * as P from "../assets/js/handshake/protocol.js";
import * as C from "../assets/js/handshake/crypto.js";
import { exportState, importState, mergeContent } from "../assets/js/handshake/vault.js";
import { metAt } from "../assets/js/eventTime.js";

const EVENT = { event: "11111111-1111-4111-8111-111111111111", name: "Show & Tell" };

function mailbox() {
  const boxes = new Map(), all = [];
  return { all,
    async post(box, payload) { all.push({ box, payload }); boxes.set(box, [...(boxes.get(box) || []), payload]); },
    async take(ids) { const out = ids.flatMap((box) => (boxes.get(box) || []).map((payload) => ({ box, payload }))); ids.forEach((b) => boxes.delete(b)); return out; } };
}
const person = (name) => P.setUp(P.emptyState(), { name });
const scan = (a) => P.parseInvite(new URL(P.createInvite(a, "https://nearify.org")).hash);

describe("where you met", () => {
  it("each side keeps its own, through to being connected", async () => {
    const mail = mailbox(), alex = await person("Alex"), sam = await person("Sam");
    await P.answerInvite(sam, mail, scan(alex), 1, { met: EVENT });
    await P.check(alex, mail);
    expect(alex.people[sam.me.pub].met).toBeUndefined();
    await P.acceptRequest(alex, mail, sam.me.pub, 2);
    await P.check(sam, mail);
    expect(sam.people[alex.me.pub]).toMatchObject({ status: "connected", met: EVENT });
    expect(alex.people[sam.me.pub].met).toBeUndefined(); // Alex noted nothing, and wasn't told
  });

  it("is in no message, even opened by the person it was sent to", async () => {
    const mail = mailbox(), alex = await person("Alex"), sam = await person("Sam");
    const invite = scan(alex);
    await P.answerInvite(sam, mail, invite, 1, { met: EVENT });
    const request = await C.openFrom(alex.me.privateKey, mail.all[0].payload);
    expect(JSON.stringify(request)).not.toMatch(/Show|11111111|met/);
    await P.check(alex, mail);
    await P.acceptRequest(alex, mail, sam.me.pub, 2, { met: EVENT });
    const secret = await C.sharedSecret(sam.me.privateKey, alex.me.pub);
    const yes = await C.open(secret, "link", mail.all.at(-1).payload);
    expect(yes.t).toBe("accept");
    expect(JSON.stringify(yes)).not.toMatch(/Show|11111111|met/);
  });

  it("survives scanning each other, connecting accounts and a new card", async () => {
    const mail = mailbox(), alex = await person("Alex"), sam = await person("Sam");
    await P.answerInvite(sam, mail, scan(alex), 1, { met: EVENT });
    await P.answerInvite(alex, mail, scan(sam), 1, { met: EVENT });
    await P.check(alex, mail); await P.check(sam, mail); await P.check(alex, mail);
    expect(alex.people[sam.me.pub]).toMatchObject({ status: "connected", met: EVENT });
    await P.askUpgrade(sam, mail, alex.me.pub, EVENT.event);
    await P.updateCard(sam, mail, { name: "Sam R" });
    await P.check(alex, mail);
    expect(alex.people[sam.me.pub]).toMatchObject({ card: { name: "Sam R" }, met: EVENT, upgrade: { state: "asked-you" } });
    expect(sam.people[alex.me.pub].met).toEqual(EVENT);
  });

  it("follows you to another device", async () => {
    const mail = mailbox(), alex = await person("Alex"), sam = await person("Sam");
    await P.answerInvite(sam, mail, scan(alex), 1, { met: EVENT });
    const other = await importState(await exportState(sam));
    expect(other.people[alex.me.pub].met).toEqual(EVENT);
    await P.check(alex, mail);
    await P.acceptRequest(alex, mail, sam.me.pub, 2);
    await P.check(other, mail, 3);
    const merged = mergeContent(await exportState(sam), await exportState(other));
    expect(merged.people[alex.me.pub]).toMatchObject({ status: "connected", met: EVENT });
  });

  it("keeps only a real event", () => {
    expect(P.cleanMet({ event: EVENT.event.toUpperCase(), name: "  Show\n& Tell " })).toEqual(EVENT);
    for (const bad of [null, {}, { event: "x", name: "y" }, { event: EVENT.event, name: " " }]) expect(P.cleanMet(bad)).toBeNull();
    expect(P.cleanMet({ event: EVENT.event, name: "x".repeat(500) }).name).toHaveLength(120);
  });
});

describe("which event to suggest", () => {
  const show = { id: EVENT.event, name: "Show & Tell", starts_at: "2027-01-18T22:00:00Z", ends_at: null };
  const at = (s) => Date.parse("2027-01-" + s + ":00Z");
  it("the joined event that was on, and nothing before or after", () => {
    expect(metAt([show], at("18T21:59"))).toBeNull();
    expect(metAt([show], at("18T22:00"))).toEqual(EVENT);
    expect(metAt([show], at("19T00:59"))).toEqual(EVENT);
    expect(metAt([show], at("19T01:01"))).toBeNull();
  });
  it("nothing when it could be two events, or none was joined", () => {
    expect(metAt([show, { ...show, id: "2", name: "Dinner" }], at("18T23:00"))).toBeNull();
    expect(metAt([], at("18T23:00"))).toBeNull();
    expect(metAt(null)).toBeNull();
  });
});
