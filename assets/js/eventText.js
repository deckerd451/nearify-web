/**
 * eventText.js — small text clean-ups for imported event data.
 */

// Imported descriptions sometimes start with the organizer name twice,
// e.g. "CharlestonHacks CharlestonHacks is bringing…". Keep one copy.
export function cleanEventDescription(text) {
  const value = String(text ?? "");
  return value.replace(/^(\s*)((?:\S+\s+){0,4}?\S+)\s+\2(?=\s|$)/u, "$1$2");
}

export function withCleanDescription(event) {
  if (!event || typeof event.description !== "string") return event;
  return { ...event, description: cleanEventDescription(event.description) };
}

// Links, **bold** and ***bold*** are the only Markdown imported descriptions use.
const MARKUP = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*{2,3}([^*\n]+)\*{2,3}/g;

/** One line as [{ text }, { text, href }, { text, bold: true }]. Only http(s) links. */
export function descriptionParts(line) {
  const parts = [];
  let at = 0;
  for (const m of String(line ?? "").matchAll(MARKUP)) {
    if (m.index > at) parts.push({ text: line.slice(at, m.index) });
    parts.push(m[2] ? { text: m[1], href: m[2] } : { text: m[3], bold: true });
    at = m.index + m[0].length;
  }
  if (at < String(line ?? "").length) parts.push({ text: String(line).slice(at) });
  return parts;
}

/** The description as plain words, for previews and search engines. */
export function plainDescription(text) {
  return descriptionParts(String(text ?? "")).map((p) => p.text).join("");
}
