import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { eventEnd, hasEnded, isHappening } from "../assets/js/eventTime.js";
import { descriptionParts, plainDescription } from "../assets/js/eventText.js";

const at = (s) => Date.parse(s);

describe("when an event is over", () => {
  const showAndTell = { starts_at: "2027-01-18T22:00:00Z", ends_at: null };

  it("isn't over when it starts; three hours later without an end time, like the app", () => {
    expect(isHappening(showAndTell, at("2027-01-18T21:59:00Z"))).toBe(false);
    expect(hasEnded(showAndTell, at("2027-01-18T22:01:00Z"))).toBe(false);
    expect(isHappening(showAndTell, at("2027-01-18T22:01:00Z"))).toBe(true);
    expect(hasEnded(showAndTell, at("2027-01-19T00:59:00Z"))).toBe(false);
    expect(hasEnded(showAndTell, at("2027-01-19T01:00:00Z"))).toBe(true);
  });

  it("uses the end time when there is a sensible one", () => {
    expect(eventEnd({ starts_at: "2027-01-18T22:00:00Z", ends_at: "2027-01-20T22:00:00Z" })).toBe(at("2027-01-20T22:00:00Z"));
    expect(eventEnd({ starts_at: "2027-01-18T22:00:00Z", ends_at: "2027-01-01T00:00:00Z" })).toBe(at("2027-01-19T01:00:00Z"));
  });

  it("never ends without a start time", () => {
    for (const event of [{}, null, { starts_at: "soon" }]) {
      expect(hasEnded(event)).toBe(false);
      expect(isHappening(event)).toBe(false);
    }
  });

  it("no page compares the start time with now by itself", () => {
    for (const f of ["assets/js/eventDetail.js", "assets/js/dashboard.js", "events/index.html"]) {
      expect(fs.readFileSync(new URL("../" + f, import.meta.url), "utf8"), f).not.toMatch(/new Date\((event|ev)\.starts_at\) *[<>]=? *(now|new Date)/);
    }
  });
});

describe("imported descriptions", () => {
  it("turns links and bold into parts, and leaves the rest alone", () => {
    expect(descriptionParts("At [Edmund's Oast](https://maps.app.goo.gl/x), channel ***#area***. 2 * 3 [note]")).toEqual([
      { text: "At " }, { text: "Edmund's Oast", href: "https://maps.app.goo.gl/x" }, { text: ", channel " },
      { text: "#area", bold: true }, { text: ". 2 * 3 [note]" },
    ]);
    expect(descriptionParts("")).toEqual([]);
  });
  it("makes no link from anything but http(s)", () => {
    expect(descriptionParts("[x](javascript:alert(1))").some((p) => p.href)).toBe(false);
  });
  it("gives plain words for previews", () => {
    expect(plainDescription("**Hi** at [here](https://a.b)")).toBe("Hi at here");
    expect(plainDescription(null)).toBe("");
  });
});
