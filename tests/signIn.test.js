import { describe, it, expect } from "vitest";
import fs from "node:fs";
import { safeNext, SIGN_IN_PROVIDERS, signIn } from "../assets/js/signIn.js";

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
