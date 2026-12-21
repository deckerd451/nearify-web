import { describe, expect, it } from "vitest";
import { getGuestIntentStorageKey, readSavedGuestIntent } from "../assets/js/guestIntent.js";

function memoryStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
  };
}

describe("guest event goal handoff", () => {
  it("uses the same event-scoped key as the event page", () => {
    expect(getGuestIntentStorageKey("event-123")).toBe("intent_primary:event-123");
  });

  it("restores the selected goal for the current event", () => {
    const storage = memoryStorage({
      "intent_primary:event-123": "find_collaborators",
      "intent_primary:event-456": "meet_people",
    });
    expect(readSavedGuestIntent(storage, "event-123")).toBe("find_collaborators");
  });

  it("prefers the current event goal over a legacy generic goal", () => {
    const storage = memoryStorage({
      "intent_primary:event-123": "find_collaborators",
      "intent_primary": "meet_people",
    });
    expect(readSavedGuestIntent(storage, "event-123")).toBe("find_collaborators");
  });

  it("falls back to the legacy generic goal when no event goal exists", () => {
    expect(readSavedGuestIntent(memoryStorage({ intent_primary: "meet_people" }), "event-123"))
      .toBe("meet_people");
  });

  it("does not reuse another event's goal", () => {
    const storage = memoryStorage({ "intent_primary:event-456": "meet_people" });
    expect(readSavedGuestIntent(storage, "event-123")).toBeNull();
  });

  it("returns no saved goal when browser storage is unavailable", () => {
    const unavailableStorage = { getItem() { throw new Error("storage blocked"); } };
    expect(readSavedGuestIntent(unavailableStorage, "event-123")).toBeNull();
  });
});
