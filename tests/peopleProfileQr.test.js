import { describe, it, expect } from "vitest";
import { persistentProfileUrl } from "../assets/js/peopleProfileQr.js";

describe("persistent web profile QR", () => {
  it("builds the same canonical profile URL used by iOS", () => {
    expect(persistentProfileUrl("22222222-2222-4222-8222-222222222222"))
      .toBe("https://nearify.org/profile/22222222-2222-4222-8222-222222222222/");
  });
  it("rejects malformed or missing profile IDs", () => {
    expect(persistentProfileUrl("not-a-uuid")).toBeNull();
    expect(persistentProfileUrl("")).toBeNull();
    expect(persistentProfileUrl(null)).toBeNull();
  });
});
