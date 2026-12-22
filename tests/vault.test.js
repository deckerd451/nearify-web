import { describe, it, expect } from "vitest";
import * as P from "../assets/js/handshake/protocol.js";
import * as V from "../assets/js/handshake/vault.js";
import { b64url, fromB64url } from "../assets/js/handshake/crypto.js";

const FAST = 1000; // PBKDF2 iterations for tests; production uses 600k.

async function person(name, reach) {
  return P.setUp(P.emptyState(), { name }, reach);
}

describe("vault content", () => {
  it("seals and reopens the whole handshake state, including a working identity key", async () => {
    const alex = await person("Alex", "alex@example.org");
    alex.people.x = { card: { name: "Sam" }, status: "connected", since: 1 };
    const raw = V.newVaultKey();
    const key = await V.vaultCryptoKey(raw);
    const sealed = await V.sealContent(key, await V.exportState(alex));
    expect(sealed).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(sealed).not.toContain("Alex");
    const back = await V.importState(await V.openContent(key, sealed));
    expect(back.me.pub).toBe(alex.me.pub);
    expect(back.me.card).toEqual({ name: "Alex" });
    expect(back.people.x.card.name).toBe("Sam");
    // The re-imported key still makes the same invite identity.
    expect(P.parseInvite(new URL(P.createInvite(back, "https://nearify.org")).hash).pub).toBe(alex.me.pub);
  });

  it("refuses content that was altered or sealed with another key", async () => {
    const alex = await person("Alex");
    const key = await V.vaultCryptoKey(V.newVaultKey());
    const sealed = await V.sealContent(key, await V.exportState(alex));
    const bytes = fromB64url(sealed);
    bytes[bytes.length - 1] ^= 1;
    await expect(V.openContent(key, b64url(bytes))).rejects.toThrow();
    await expect(V.openContent(await V.vaultCryptoKey(V.newVaultKey()), sealed)).rejects.toThrow();
  });

  it("keeps the vault key non-extractable on this device", async () => {
    const key = await V.vaultCryptoKey(V.newVaultKey());
    expect(key.extractable).toBe(false);
  });
});

describe("recovery codes", () => {
  it("makes readable 24-character codes and accepts them however they're typed", () => {
    const code = V.newRecoveryCode();
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){5}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(V.normalizeRecoveryCode(code.toLowerCase().replace(/-/g, " "))).toBe(code.replace(/-/g, ""));
    expect(V.normalizeRecoveryCode("O".repeat(24))).toBe("0".repeat(24));
    expect(V.normalizeRecoveryCode("short")).toBeNull();
    expect(V.normalizeRecoveryCode("U".repeat(24))).toBeNull();
  });

  it("unlocks with the right code and nothing else", async () => {
    const raw = V.newVaultKey();
    const code = V.newRecoveryCode();
    const unlocker = await V.recoveryUnlocker(raw, code, FAST);
    expect(JSON.stringify(unlocker)).not.toContain(code.replace(/-/g, ""));
    expect(await V.unwrapVaultKey([unlocker], { code: code.toLowerCase() })).toEqual(raw);
    await expect(V.unwrapVaultKey([unlocker], { code: V.newRecoveryCode() })).rejects.toThrow(/didn't unlock/);
  });

  it("defaults to 600,000 PBKDF2 iterations", () => {
    expect(V.RECOVERY_ITERATIONS).toBe(600000);
  });
});

describe("passkey unlockers", () => {
  it("unlocks with the matching passkey's PRF output only", async () => {
    const raw = V.newVaultKey();
    const prf = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const salt = V.newPrfSalt();
    const unlocker = await V.passkeyUnlocker(raw, "cred-1", salt, prf);
    expect(unlocker).toMatchObject({ kind: "passkey", id: "cred-1", prfSalt: salt });
    expect(await V.unwrapVaultKey([unlocker], { credentialId: "cred-1", prfOutput: prf })).toEqual(raw);
    await expect(V.unwrapVaultKey([unlocker], { credentialId: "cred-2", prfOutput: prf })).rejects.toThrow();
    await expect(V.unwrapVaultKey([unlocker], { credentialId: "cred-1", prfOutput: new Uint8Array(32) })).rejects.toThrow();
  });

  it("finds the right unlocker among several", async () => {
    const raw = V.newVaultKey();
    const code = V.newRecoveryCode();
    const prf = globalThis.crypto.getRandomValues(new Uint8Array(32));
    const list = [await V.passkeyUnlocker(raw, "cred-1", V.newPrfSalt(), prf), await V.recoveryUnlocker(raw, code, FAST)];
    expect(await V.unwrapVaultKey(list, { code })).toEqual(raw);
    expect(await V.unwrapVaultKey(list, { credentialId: "cred-1", prfOutput: prf })).toEqual(raw);
  });
});

describe("merging two devices' copies", () => {
  async function pair() {
    const alex = await person("Alex");
    const a = await V.exportState(alex);
    const b = JSON.parse(JSON.stringify(a));
    return { a, b };
  }

  it("keeps people added on either device", async () => {
    const { a, b } = await pair();
    a.people.p1 = { card: { name: "Sam" }, status: "connected", since: 10 };
    b.people.p2 = { card: { name: "Kim" }, status: "connected", since: 20 };
    const m = V.mergeContent(a, b);
    expect(Object.keys(m.people).sort()).toEqual(["p1", "p2"]);
  });

  it("never moves a connection backwards", async () => {
    const { a, b } = await pair();
    a.people.p1 = { card: { name: "Sam" }, status: "connected", since: 10 };
    b.people.p1 = { card: { name: "Sam S." }, status: "sent", since: 50 };
    const m = V.mergeContent(a, b);
    expect(m.people.p1.status).toBe("connected");
    expect(m.people.p1.card.name).toBe("Sam S.");
  });

  it("makes removals stick, unless they reconnected after", async () => {
    const { a, b } = await pair();
    b.people.p1 = { card: { name: "Sam" }, status: "connected", since: 10 };
    b.people.p2 = { card: { name: "Kim" }, status: "connected", since: 10 };
    a.tombstones = { "p:p1": 20, "p:p2": 5 };
    const m = V.mergeContent(a, b);
    expect(m.people.p1).toBeUndefined();
    expect(m.people.p2).toBeDefined();
  });

  it("records a tombstone when someone is forgotten or a note removed", async () => {
    const alex = await person("Alex");
    alex.people.p1 = { card: { name: "Sam" }, status: "request", since: 1 };
    P.forget(alex, "p1", 99);
    const id = P.addNote(alex, { name: "Kim" });
    P.removeNote(alex, id, 100);
    expect(alex.tombstones).toEqual({ "p:p1": 99, ["n:" + id]: 100 });
  });

  it("merges notes and keeps the five newest invites", async () => {
    const { a, b } = await pair();
    a.notes = { n1: { name: "Ana", savedAt: 1 } };
    b.notes = { n2: { name: "Bo", savedAt: 2 } };
    a.invites = [1, 2, 3].map((i) => ({ r: "a" + i, createdAt: i }));
    b.invites = [4, 5, 6].map((i) => ({ r: "b" + i, createdAt: i }));
    const m = V.mergeContent(a, b);
    expect(Object.keys(m.notes).sort()).toEqual(["n1", "n2"]);
    expect(m.invites.map((i) => i.r)).toEqual(["a2", "a3", "b4", "b5", "b6"]);
  });

  it("refuses to merge two different identities", async () => {
    const a = await V.exportState(await person("Alex"));
    const b = await V.exportState(await person("Alex"));
    expect(() => V.mergeContent(a, b)).toThrow(/Different identities/);
  });

  it("adopting the vault keeps this device's connections as notes", async () => {
    const local = await V.exportState(await person("Alex"));
    local.people.p1 = { card: { name: "Sam" }, status: "connected", since: 7, reach: "sam@example.org" };
    local.people.p2 = { card: { name: "Pending" }, status: "sent", since: 8 };
    local.notes = { n1: { name: "Ana", savedAt: 1 } };
    const remote = await V.exportState(await person("Alex"));
    remote.people.r1 = { card: { name: "Kim" }, status: "connected", since: 3 };
    const { content, kept } = V.adoptVault(local, remote);
    expect(content.me.pub).toBe(remote.me.pub);
    expect(content.people.r1.card.name).toBe("Kim");
    expect(kept).toBe(2);
    const names = Object.values(content.notes).map((n) => n.name).sort();
    expect(names).toEqual(["Ana", "Sam"]);
    expect(Object.values(content.notes).find((n) => n.name === "Sam").reach).toBe("sam@example.org");
  });

  it("doesn't make notes for people also connected on Nearify (they're already in the list)", async () => {
    const local = await V.exportState(await person("Alex"));
    local.people.p1 = { card: { name: "Sam" }, status: "connected", since: 7, standard: "11111111-1111-4111-8111-111111111111" };
    local.people.p2 = { card: { name: "Kim" }, status: "connected", since: 8 };
    const remote = await V.exportState(await person("Alex"));
    const { content, kept } = V.adoptVault(local, remote);
    expect(kept).toBe(1);
    expect(Object.values(content.notes).map((n) => n.name)).toEqual(["Kim"]);
  });
});

describe("byte formats (iOS must match)", () => {
  it("seals as base64url(12-byte IV | AES-GCM ciphertext+tag) with labelled associated data", async () => {
    const raw = new Uint8Array(32).fill(7);
    const key = await V.vaultCryptoKey(raw);
    const sealed = await V.sealContent(key, { v: 1, hello: "world" });
    const bytes = fromB64url(sealed);
    const iv = bytes.slice(0, 12);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode("nearify-vault-v1:content") },
      await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]),
      bytes.slice(12));
    expect(JSON.parse(new TextDecoder().decode(plain))).toEqual({ v: 1, hello: "world" });
  });

  it("derives the passkey wrapping key with HKDF-SHA256(salt 'nearify-vault-v1', info 'nearify-vault-v1:passkey')", async () => {
    const raw = new Uint8Array(32).fill(1);
    const prf = new Uint8Array(32).fill(2);
    const u = await V.passkeyUnlocker(raw, "c", "s", prf);
    const base = await crypto.subtle.importKey("raw", prf, "HKDF", false, ["deriveKey"]);
    const k = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode("nearify-vault-v1"), info: new TextEncoder().encode("nearify-vault-v1:passkey") },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const bytes = fromB64url(u.wrapped);
    const out = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: new TextEncoder().encode("nearify-vault-v1:passkey") }, k, bytes.slice(12));
    expect(new Uint8Array(out)).toEqual(raw);
  });
});
