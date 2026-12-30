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

/**
 * The one event where two people met at `time`, from the events this person
 * joined: { event, name }, or null. With two events on at once it could be
 * either, so it doesn't guess.
 */
export function metAt(events, time = Date.now()) {
  const on = (events || []).filter((e) => isHappening(e, time));
  return on.length === 1 ? { event: on[0].id, name: on[0].name } : null;
}
