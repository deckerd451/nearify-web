/**
 * When an event is over. The same rule as the iPhone app (ExploreEvent):
 * its end time, or three hours after the start when none is set. Most
 * imported events have no end time.
 */
export const DEFAULT_LENGTH_MS = 3 * 60 * 60 * 1000;

/** Epoch ms when the event ends, or null without a start time. */
export function eventEnd(event) {
  const start = Date.parse(event?.starts_at);
  if (!Number.isFinite(start)) return null;
  const end = Date.parse(event.ends_at);
  return Number.isFinite(end) && end > start ? end : start + DEFAULT_LENGTH_MS;
}

export function hasEnded(event, now = Date.now()) {
  const end = eventEnd(event);
  return end !== null && end <= now;
}

export function isHappening(event, now = Date.now()) {
  return Date.parse(event?.starts_at) <= now && !hasEnded(event, now);
}
