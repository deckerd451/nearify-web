import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { safeNext, SIGN_IN_PROVIDERS, signIn, signInPath } from "../assets/js/signIn.js";

const ORIGIN = "https://nearify.org";

describe("web sign-in", () => {
  it("offers the same providers as the iOS app that the web can use", () => {
    expect(SIGN_IN_PROVIDERS).toEqual(["google", "github"]);
  });

  it("only returns to a path on this site after signing in", () => {
    expect(safeNext("/handshake/", ORIGIN)).toBe("/handshake/");
    expect(safeNext("/connections/?from=x#top", ORIGIN)).toBe("/connections/?from=x#top");
    for (const bad of ["https://evil.example/", "//evil.example/x", "/\\evil.example", "javascript:alert(1)", "", null, undefined, "handshake"]) {
      expect(safeNext(bad, ORIGIN)).toBe("/");
    }
  });

  it("comes back to where the person was", () => {
    expect(signInPath("/messages/?conversation=1&x=2")).toBe("/signin/?next=%2Fmessages%2F%3Fconversation%3D1%26x%3D2");
    expect(new URLSearchParams(new URL(signInPath("/join/?event=a&ghost_reclaim=1"), ORIGIN).search).get("next")).toBe("/join/?event=a&ghost_reclaim=1");
    expect(signInPath("https://evil.example/")).toBe("/signin/?next=%2F");
  });

  it("no page for visitors offers only one way to sign in", () => {
    const root = new URL("../", import.meta.url);
    const admin = ["externalEvents.js", "funnelDashboard.js"]; // organizers only
    for (const f of fs.readdirSync(new URL("assets/js/", root)).filter((f) => f.endsWith(".js") && f !== "signIn.js" && !admin.includes(f))) {
      expect(fs.readFileSync(new URL("assets/js/" + f, root), "utf8"), f).not.toMatch(/signInWithOAuth|Sign in with Google/);
    }
    for (const f of ["index.html", "card/index.html", "events/event.html", "join/index.html", "messages/index.html"]) {
      expect(fs.readFileSync(new URL(f, root), "utf8"), f).not.toContain("Sign in with Google");
    }
  });

  it("refuses providers it doesn't support", async () => {
    await expect(signIn("myspace", "https://nearify.org/")).rejects.toThrow(/Unsupported/);
  });

  it("puts GitHub on the sign-in page and links People and the home page to it", () => {
    const page = fs.readFileSync(new URL("../signin/index.html", import.meta.url), "utf8");
    expect(page).toContain('data-provider="github"');
    expect(page).toContain('data-provider="google"');
    expect(page).toContain("safeNext(");
    expect(fs.readFileSync(new URL("../connections/index.html", import.meta.url), "utf8")).toContain('href="/signin/?next=/connections/"');
    expect(fs.readFileSync(new URL("../index.html", import.meta.url), "utf8")).toContain('href="/signin/?next=/index.html"');
  });
});

describe("one account, the same way every time", () => {
  const memory = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };

  it("remembers how this browser signed in last", async () => {
    const { rememberSignIn, lastSignIn } = await import("../assets/js/signIn.js");
    const storage = memory();
    expect(lastSignIn(storage)).toBeNull();
    rememberSignIn("github", storage);
    expect(lastSignIn(storage)).toBe("github");
    rememberSignIn("not-a-provider", storage);
    expect(lastSignIn(storage)).toBe("github");
  });

  it("names the account and its ways in", async () => {
    const { accountLine } = await import("../assets/js/signIn.js");
    expect(accountLine("Doug Hamilton", ["github", "apple"])).toBe("Doug Hamilton · GitHub and Apple");
    expect(accountLine("Ana", ["google"])).toBe("Ana · Google");
    expect(accountLine("Ana", ["google", "google"])).toBe("Ana · Google");
    expect(accountLine("", [])).toBe("Your account");
  });

  it("the sign-in page points to the way used last time", () => {
    const html = fs.readFileSync("signin/index.html", "utf8");
    expect(html).toContain("lastSignIn()");
    expect(html).toContain("Last time, you signed in here with");
  });
});
