/**
 * reach.js — turning "how to reach them" into safe, one-tap actions, a
 * contact card (.vcf), and a ready-to-send "here's my card" message.
 *
 * Only https:, mailto:, sms: and tel: links are ever produced. Nothing here
 * sends anything: links open the person's own Messages, Mail or browser with
 * text they can edit before sending.
 */

export const REACH_MAX = 120;

const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[a-z]{2,}$/i;
const SOCIAL = {
  "linkedin.com": "LinkedIn",
  "instagram.com": "Instagram",
  "x.com": "X",
  "twitter.com": "X",
  "github.com": "GitHub",
  "threads.net": "Threads",
  "bsky.app": "Bluesky",
  "facebook.com": "Facebook",
};

function siteName(host) {
  const bare = host.replace(/^www\./, "").replace(/^m\./, "");
  for (const [domain, name] of Object.entries(SOCIAL)) {
    if (bare === domain || bare.endsWith("." + domain)) return name;
  }
  return null;
}

/**
 * Reads what someone typed and returns what it is:
 *   { kind: "phone", value, digits }    a phone number (7–15 digits)
 *   { kind: "email", value }
 *   { kind: "link", value, url, site }  https URL; site is e.g. "LinkedIn" or null
 *   { kind: "text", value }             anything else, shown as written
 * Returns null for empty input.
 */
export function parseReach(input) {
  const value = typeof input === "string" ? input.replace(/\s+/g, " ").trim().slice(0, REACH_MAX).trim() : "";
  if (!value) return null;

  if (EMAIL.test(value)) return { kind: "email", value };

  if (/^[+()\d][\d\s().-]*$/.test(value)) {
    const digits = value.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) {
      return { kind: "phone", value, digits: (value.trim().startsWith("+") ? "+" : "") + digits };
    }
  }

  // A web address, with or without https://. Never anything but https.
  const candidate = /^https?:\/\//i.test(value) ? value : (/^[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(value) ? "https://" + value : null);
  if (candidate) {
    try {
      const url = new URL(candidate);
      if ((url.protocol === "https:" || url.protocol === "http:") && url.hostname.includes(".")) {
        url.protocol = "https:";
        return { kind: "link", value, url: url.toString(), site: siteName(url.hostname) };
      }
    } catch (_) { /* not a URL */ }
  }

  return { kind: "text", value };
}

function firstName(name) {
  return (name || "").trim().split(/\s+/)[0] || "there";
}

/**
 * The message a person sends to someone they just saved. With a card URL
 * (signed in) it links to their Nearify card; without one it simply gives
 * the other person their number or email by being sent from it.
 */
export function cardMessage({ theirName, where, myName, myCardUrl, via }) {
  const hi = `Hi ${firstName(theirName)}, great meeting you${where ? ` at ${where}` : ""}!`;
  if (myCardUrl) return `${hi} Here’s my card so you have my details: ${myCardUrl}`;
  const me = myName ? ` It’s ${myName.trim()}.` : "";
  return via === "email" ? `${hi}${me} Now you have my email.` : `${hi}${me} Now you have my number.`;
}

/**
 * One-tap actions for a saved person.
 * Returns [{ label, href, primary? }] using only safe schemes.
 */
export function reachActions(person, { myName, myCardUrl } = {}) {
  const structuredPhone = person?.phone ? parseReach(person.phone) : null;
  const structuredEmail = person?.email ? parseReach(person.email) : null;
  const structuredWebsite = person?.website ? parseReach(person.website) : null;
  const reach = structuredPhone?.kind === "phone" ? structuredPhone
    : structuredEmail?.kind === "email" ? structuredEmail
    : structuredWebsite?.kind === "link" ? structuredWebsite
    : parseReach(person?.reach);
  if (!reach) return [];
  const first = firstName(person.name);
  if (reach.kind === "phone") {
    const body = cardMessage({ theirName: person.name, where: person.where, myName, myCardUrl, via: "sms" });
    return [
      { label: `Send ${first} your card`, href: `sms:${reach.digits}?&body=${encodeURIComponent(body)}`, primary: true },
      { label: "Call", href: `tel:${reach.digits}` },
    ];
  }
  if (reach.kind === "email") {
    const body = cardMessage({ theirName: person.name, where: person.where, myName, myCardUrl, via: "email" });
    const subject = "Great meeting you";
    return [{ label: `Email ${first} your card`, href: `mailto:${encodeURIComponent(reach.value)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`, primary: true }];
  }
  if (reach.kind === "link") {
    return [{ label: reach.site ? `Open ${reach.site}` : "Open their link", href: reach.url, primary: true, external: true }];
  }
  return [];
}

// ── Contact card (.vcf, vCard 3.0) ───────────────────────────────────────────

function vText(value) {
  return String(value || "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
}

/** A contact card the phone's Contacts app can open, with your note in it. */
export function buildVCard(person) {
  const name = (person.name || "").trim();
  const parts = name.split(/\s+/);
  const given = parts.length > 1 ? parts.slice(0, -1).join(" ") : name;
  const family = parts.length > 1 ? parts[parts.length - 1] : "";
  const reach = parseReach(person.reach);
  const phone = person.phone || (reach?.kind === "phone" ? reach.digits : "");
  const email = person.email || (reach?.kind === "email" ? reach.value : "");
  const website = person.website || (reach?.kind === "link" ? reach.url : "");
  const note = [person.where ? `Met: ${person.where}` : "", person.note || "", "Saved with Nearify"].filter(Boolean).join("\n");
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `N:${vText(family)};${vText(given)};;;`, `FN:${vText(name)}`];
  if (person.organization || person.building) lines.push(`ORG:${vText(person.organization || person.building)}`);
  if (person.avatar_url && /^https:\/\//i.test(person.avatar_url)) lines.push(`PHOTO;VALUE=URI:${person.avatar_url}`);
  if (person.profile_url && /^https:\/\/nearify\.org\//i.test(person.profile_url)) lines.push(`URL;TYPE=WORK:${person.profile_url}`);
  if (phone) lines.push(`TEL;TYPE=CELL:${parseReach(phone)?.digits || vText(phone)}`);
  if (email) lines.push(`EMAIL;TYPE=INTERNET:${vText(email)}`);
  if (website) {
    const parsedWebsite = parseReach(website);
    if (parsedWebsite?.kind === "link") lines.push(`URL:${vText(parsedWebsite.url)}`);
  }
  if (reach?.kind === "text") lines.push(`X-SOCIALPROFILE:${vText(reach.value)}`);
  if (note) lines.push(`NOTE:${vText(note)}`);
  lines.push("END:VCARD");
  // vCard 3.0 line folding: 75 UTF-8 octets, preserving complete codepoints.
  return lines.map((line) => {
    let folded = "", bytes = 0;
    for (const char of line) {
      const size = new TextEncoder().encode(char).length;
      if (bytes + size > 75) { folded += "\r\n "; bytes = 1; }
      folded += char;
      bytes += size;
    }
    return folded;
  }).join("\r\n") + "\r\n";
}

/** Starts a browser download of a contact card. The caller owns user feedback. */
export function downloadVCard(person) {
  const blob = new Blob([buildVCard(person)], { type: "text/vcard;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = vCardFileName(person);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return link.download;
}

export function vCardFileName(person) {
  const slug = (person.name || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return `${slug || "contact"}.vcf`;
}

/** How the reach line reads on a card. */
export function reachLabel(person) {
  const reach = parseReach(person?.reach);
  return reach ? reach.value : "";
}


/** Decode the escaped text used by vCard 3.0/4.0. */
function unvText(value) {
  return String(value || "").replace(/\\[nN]/g, "\\n").replace(/\\([\\,;])/g, "$1");
}

/** Parse one or more user-selected vCards without accessing the device address book. */
export function parseVCards(input) {
  const text = String(input || "").replace(/^\\uFEFF/, "");
  const unfolded = text.replace(/\\r?\\n[ \\t]/g, "");
  const cards = unfolded.split(/(?=BEGIN:VCARD\\s*\\r?\\n)/i).filter((part) => /BEGIN:VCARD/i.test(part) && /END:VCARD/i.test(part));
  return cards.map((card) => {
    const fields = {};
    for (const line of card.split(/\\r?\\n/)) {
      const colon = line.indexOf(":");
      if (colon < 1) continue;
      const left = line.slice(0, colon).split(";");
      const key = left[0].split(".").pop().toUpperCase();
      const value = line.slice(colon + 1);
      (fields[key] ||= []).push({ params: left.slice(1), value });
    }
    const first = (key) => fields[key]?.[0]?.value || "";
    const nameParts = first("N").split(";");
    const name = unvText(first("FN") || [nameParts[1], nameParts[0]].filter(Boolean).join(" "));
    if (!name.trim()) return null;
    const tel = fields.TEL?.[0]?.value || "";
    const email = fields.EMAIL?.[0]?.value || "";
    const organization = unvText(first("ORG").split(";")[0]);
    const rawUrl = first("URL");
    const website = /^https?:\\/\\//i.test(rawUrl) ? rawUrl : "";
    return {
      name,
      phone: unvText(tel),
      email: unvText(email),
      organization,
      website,
      note: unvText(first("NOTE")),
    };
  }).filter(Boolean);
}

/** Download all selected private contacts as one multi-card vCard file. */
export function downloadVCards(people) {
  const content = (people || []).map(buildVCard).join("");
  if (!content) return "";
  const blob = new Blob([content], { type: "text/vcard;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "nearify-contacts.vcf";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return link.download;
}
