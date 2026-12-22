import { describe, it, expect } from "vitest";
import * as P from "../assets/js/handshake/protocol.js";

function memoryMailbox() {
  const boxes = new Map();
  return {
    boxes,
    async post(box, payload) { if (!boxes.has(box)) boxes.set(box, []); boxes.get(box).push(payload); },
    async take(ids) {
      const out = [];
      for (const box of ids) { for (const payload of boxes.get(box) || []) out.push({ box, payload }); boxes.delete(box); }
      return out;
    },
    dump() { return JSON.stringify([...boxes]); },
  };
}

const ALEX_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SAM_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

async function connected() {
  const mail = memoryMailbox();
  const alex = await P.setUp(P.emptyState(), { name: "Alex" });
  const sam = await P.setUp(P.emptyState(), { name: "Sam" });
  await P.answerInvite(sam, mail, P.parseInvite(new URL(P.createInvite(alex, "https://nearify.org")).hash));
  await P.check(alex, mail);
  await P.acceptRequest(alex, mail, sam.me.pub);
  await P.check(sam, mail);
  return { mail, alex, sam, a2s: sam.me.pub, s2a: alex.me.pub };
}

describe("Make Standard", () => {
  it("runs ask → yes → accept → done, with profile ids only ever sealed", async () => {
    const { mail, alex, sam, a2s, s2a } = await connected();

    await P.askUpgrade(alex, mail, a2s, ALEX_ID);
    expect(alex.people[a2s].upgrade.state).toBe("asked");
    expect(mail.dump()).not.toContain(ALEX_ID);

    expect(await P.check(sam, mail)).toBe(true);
    expect(sam.people[s2a].upgrade).toMatchObject({ state: "asked-you", profile: ALEX_ID });

    // Sam's page requests the account connection, then says yes.
    await P.answerUpgrade(sam, mail, s2a, SAM_ID);
    expect(sam.people[s2a].upgrade).toMatchObject({ state: "waiting", profile: ALEX_ID });
    expect(mail.dump()).not.toContain(SAM_ID);

    expect(await P.check(alex, mail)).toBe(true);
    expect(alex.people[a2s].upgrade).toMatchObject({ state: "accept-needed", profile: SAM_ID });

    // Alex's page accepts Sam's pending request, then completes.
    await P.completeUpgrade(alex, mail, a2s);
    expect(alex.people[a2s].standard).toBe(SAM_ID);
    expect(alex.people[a2s].upgrade).toBeUndefined();

    expect(await P.check(sam, mail)).toBe(true);
    expect(sam.people[s2a].standard).toBe(ALEX_ID);
    expect(sam.people[s2a].upgrade).toBeUndefined();

    // The private link still works afterwards.
    expect(sam.people[s2a].status).toBe("connected");
    expect(alex.people[a2s].status).toBe("connected");
  });

  it("sends nothing when they say no", async () => {
    const { mail, alex, sam, a2s, s2a } = await connected();
    await P.askUpgrade(alex, mail, a2s, ALEX_ID);
    await P.check(sam, mail);
    P.dropUpgrade(sam, s2a);
    expect(sam.people[s2a].upgrade).toBeUndefined();
    expect(await P.check(alex, mail)).toBe(false);
    expect(alex.people[a2s].upgrade.state).toBe("asked");
  });

  it("ignores a yes nobody asked for, and malformed profile ids", async () => {
    const { mail, alex, sam, a2s, s2a } = await connected();
    // Sam forges a yes without an ask: Alex ignores it.
    sam.people[s2a] = { ...sam.people[s2a], upgrade: { state: "asked-you", profile: ALEX_ID, at: Date.now() } };
    await P.answerUpgrade(sam, mail, s2a, SAM_ID);
    expect(await P.check(alex, mail)).toBe(false);
    expect(alex.people[a2s].upgrade).toBeUndefined();
    await expect(P.askUpgrade(alex, mail, a2s, "not-a-profile")).rejects.toThrow(/Sign in/);
  });

  it("finishes when both ask at the same time", async () => {
    const { mail, alex, sam, a2s, s2a } = await connected();
    await P.askUpgrade(alex, mail, a2s, ALEX_ID);
    await P.askUpgrade(sam, mail, s2a, SAM_ID);
    await P.check(alex, mail);
    await P.check(sam, mail);
    expect(alex.people[a2s].upgrade.state).toBe("asked-you");
    expect(sam.people[s2a].upgrade.state).toBe("asked-you");
    // Both say yes.
    await P.answerUpgrade(alex, mail, a2s, ALEX_ID);
    await P.answerUpgrade(sam, mail, s2a, SAM_ID);
    await P.check(alex, mail);
    await P.check(sam, mail);
    expect(alex.people[a2s].upgrade.state).toBe("accept-needed");
    expect(sam.people[s2a].upgrade.state).toBe("accept-needed");
    await P.completeUpgrade(alex, mail, a2s);
    await P.completeUpgrade(sam, mail, s2a);
    await P.check(alex, mail);
    await P.check(sam, mail);
    expect(alex.people[a2s].standard).toBe(SAM_ID);
    expect(sam.people[s2a].standard).toBe(ALEX_ID);
  });

  it("only works for people I'm connected with", async () => {
    const { mail, alex } = await connected();
    alex.people.stranger = { card: { name: "X" }, status: "request", since: 1 };
    await P.askUpgrade(alex, mail, "stranger", ALEX_ID);
    expect(alex.people.stranger.upgrade).toBeUndefined();
  });

  it("marks upgrade changes with updatedAt so they win when devices merge", async () => {
    const { mail, alex, a2s } = await connected();
    await P.askUpgrade(alex, mail, a2s, ALEX_ID, 12345);
    expect(alex.people[a2s].updatedAt).toBe(12345);
  });
});

describe("one QR: account connection asked for when scanning", () => {
  async function scanned({ ask = true } = {}) {
    const mail = memoryMailbox();
    const alex = await P.setUp(P.emptyState(), { name: "Alex" }); // shows the QR
    const sam = await P.setUp(P.emptyState(), { name: "Sam" }); // scans it
    const invite = P.parseInvite(new URL(P.createInvite(alex, "https://nearify.org")).hash);
    await P.answerInvite(sam, mail, invite, Date.now(), ask ? { profile: SAM_ID } : {});
    return { mail, alex, sam, a2s: sam.me.pub, s2a: alex.me.pub };
  }

  it("one yes connects privately and on Nearify, with ids only ever sealed", async () => {
    const { mail, alex, sam, a2s, s2a } = await scanned();
    expect(sam.people[s2a]).toMatchObject({ status: "sent", upgrade: { state: "asked" } });
    expect(mail.dump()).not.toContain(SAM_ID);

    await P.check(alex, mail);
    expect(alex.people[a2s]).toMatchObject({ status: "request", upgrade: { state: "asked-you", profile: SAM_ID } });

    // Alex's page has already requested the account connection, then says yes.
    await P.acceptRequest(alex, mail, a2s, Date.now(), { profile: ALEX_ID });
    expect(alex.people[a2s]).toMatchObject({ status: "connected", upgrade: { state: "waiting", profile: SAM_ID } });
    expect(mail.dump()).not.toContain(ALEX_ID);

    await P.check(sam, mail);
    expect(sam.people[s2a]).toMatchObject({ status: "connected", upgrade: { state: "accept-needed", profile: ALEX_ID } });

    // Sam's page accepts on Nearify, then finishes: the usual Make Standard end.
    await P.completeUpgrade(sam, mail, s2a);
    await P.check(alex, mail);
    expect(sam.people[s2a].standard).toBe(ALEX_ID);
    expect(alex.people[a2s].standard).toBe(SAM_ID);
    expect(alex.people[a2s].upgrade).toBeUndefined();
  });

  it("connects privately when the card owner turns accounts off, and tells the scanner", async () => {
    const { mail, alex, sam, a2s, s2a } = await scanned();
    await P.check(alex, mail);
    await P.acceptRequest(alex, mail, a2s);
    expect(alex.people[a2s].upgrade).toBeUndefined();
    await P.check(sam, mail);
    expect(sam.people[s2a].status).toBe("connected");
    expect(sam.people[s2a].upgrade).toBeUndefined();
    expect(sam.people[s2a].standard).toBeUndefined();
  });

  it("is private all the way when the scanner turns accounts off", async () => {
    const { mail, alex, sam, a2s, s2a } = await scanned({ ask: false });
    expect(sam.people[s2a].upgrade).toBeUndefined();
    await P.check(alex, mail);
    expect(alex.people[a2s].upgrade).toBeUndefined();
    await P.acceptRequest(alex, mail, a2s, Date.now(), { profile: ALEX_ID });
    expect(alex.people[a2s].upgrade).toBeUndefined();
  });

  it("keeps the ask open when an older app says yes without answering it", async () => {
    const { mail, alex, sam, a2s, s2a } = await scanned();
    await P.check(alex, mail);
    delete alex.people[a2s].upgrade; // an older app never reads the ask
    await P.acceptRequest(alex, mail, a2s);
    await P.check(sam, mail);
    expect(sam.people[s2a]).toMatchObject({ status: "connected", upgrade: { state: "asked" } });
  });

  it("ignores a profile that isn't a profile id", async () => {
    const { mail, alex, sam, a2s, s2a } = await scanned({ ask: false });
    await P.answerInvite(sam, mail, P.parseInvite(new URL(P.createInvite(alex, "https://nearify.org")).hash), Date.now(), { profile: "not-an-id" });
    expect(sam.people[s2a].upgrade).toBeUndefined();
    await P.check(alex, mail);
    expect(alex.people[a2s].upgrade).toBeUndefined();
  });
});
