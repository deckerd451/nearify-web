const INTENT_STORAGE_KEY = "intent_primary";

// Keep the event-page writer and guest-join reader on the same event-scoped key.
export function getGuestIntentStorageKey(eventId) {
  return eventId ? `${INTENT_STORAGE_KEY}:${eventId}` : INTENT_STORAGE_KEY;
}

// Prefer this event's goal; retain the legacy generic key for older browser sessions.
export function readSavedGuestIntent(storage, eventId) {
  try {
    const eventSaved = eventId ? storage.getItem(getGuestIntentStorageKey(eventId)) : null;
    return eventSaved || storage.getItem(INTENT_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}
