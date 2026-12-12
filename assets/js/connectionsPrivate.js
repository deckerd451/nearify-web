/**
 * connectionsPrivate.js — render the signed-in person's private contacts.
 * These are separate from event saves and direct connections; owner-only.
 */
import { supabase, getSessionCached } from "./supabaseClient.js";
import { createAccountStore } from "./localPeople.js?v=20261118-reach1";
import { reachActions, downloadVCard } from "./reach.js?v=20261212-contactcard3";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

async function showPrivateContacts() {
  const section = document.getElementById("privateContactsSection");
  const list = document.getElementById("privateContactsList");
  if (!section || !list) return;
  try {
    const { data } = await getSessionCached();
    if (!data?.session?.user) {
      section.hidden = false;
      section.querySelector('#privateContactsAuthState')?.removeAttribute('hidden');
      return;
    }
    const people = await createAccountStore(supabase).list();
    if (!people.length) {
      section.hidden = false;
      section.querySelector('#privateContactsEmptyState')?.removeAttribute('hidden');
      return;
    }
    list.replaceChildren(...people.map((person) => {
      const li = el("li", "private-contact");
      li.setAttribute("role", "listitem");
      li.append(el("h3", "private-contact-name", person.name));
      const d = new Date(person.savedAt);
      const met = [person.where, Number.isNaN(d.getTime()) ? "" : "saved " + d.toLocaleDateString(undefined, { month: "short", day: "numeric" })]
        .filter(Boolean).join(", ");
      if (met) li.append(el("p", "private-contact-met", met));
      if (person.note) li.append(el("p", "private-contact-note", person.note));
      const [action] = reachActions(person);
      if (action) {
        const link = el("a", "private-contact-reach", action.label);
        link.href = action.href;
        if (action.external) { link.target = "_blank"; link.rel = "noopener noreferrer"; }
        li.append(link);
      } else if (person.reach) {
        li.append(el("p", "private-contact-met", person.reach));
      }
      const contactButton = el("button", "btn primary", "Download contact card");
      contactButton.type = "button";
      const feedback = el("p", "private-contact-status", "");
      feedback.setAttribute("role", "status");
      feedback.setAttribute("aria-live", "polite");
      feedback.hidden = true;
      contactButton.addEventListener("click", () => {
        downloadVCard(person);
        feedback.textContent = "Contact card ready. Open the downloaded file to add this person to Contacts. If they're already saved, choose Add to Existing Contact.";
        feedback.hidden = false;
      });
      li.append(contactButton, feedback);
      return li;
    }));
    section.hidden = false;
  } catch (_) {
    // Optional section: the rest of the page works without it.
  }
}

showPrivateContacts();
