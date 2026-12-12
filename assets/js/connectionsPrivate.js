/**
 * connectionsPrivate.js — render the signed-in person's private contacts.
 * These are separate from event saves and direct connections; owner-only.
 */
import { supabase, getSessionCached } from "./supabaseClient.js";
import { createAccountStore, makePerson } from "./localPeople.js?v=20261118-reach1";
import { reachActions, downloadVCard } from "./reach.js?v=20261212-contactcard3";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const section = document.getElementById("privateContactsSection");
const list = document.getElementById("privateContactsList");
const states = ["privateContactsLoadingState", "privateContactsAuthState", "privateContactsEmptyState", "privateContactsErrorState"];
const form = document.getElementById("privateContactForm");
const submitButton = document.getElementById("privateContactSubmit");
const formStatus = document.getElementById("privateContactFormStatus");
let accountStore = null;

function showState(active) {
  states.forEach((id) => {
    const node = document.getElementById(id);
    if (node) node.hidden = id !== active;
  });
  if (list) list.hidden = active !== null;
  if (section) section.hidden = false;
  if (form) form.hidden = active === "privateContactsLoadingState" || active === "privateContactsAuthState" || active === "privateContactsErrorState";
}

async function showPrivateContacts() {
  if (!section || !list) return;
  showState("privateContactsLoadingState");
  try {
    const { data } = await getSessionCached();
    if (!data?.session?.user) {
      showState("privateContactsAuthState");
      return;
    }
    accountStore = createAccountStore(supabase);
    const people = await accountStore.list();
    if (!people.length) {
      showState("privateContactsEmptyState");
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
    showState(null);
  } catch (error) {
    console.warn("[Private contacts] Could not load contacts:", error?.message || error);
    showState("privateContactsErrorState");
  }
}

form?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!accountStore || !form) return;
  const values = new FormData(form);
  const person = makePerson({ name: values.get("name"), where: values.get("where"), reach: values.get("reach"), note: values.get("note") });
  if (!person) { form.elements.name.focus(); return; }
  submitButton.disabled = true;
  submitButton.textContent = "Saving…";
  formStatus.hidden = true;
  try {
    await accountStore.add(person);
    form.reset();
    formStatus.textContent = "Contact saved privately.";
    formStatus.hidden = false;
    await showPrivateContacts();
  } catch (error) {
    console.warn("[Private contacts] Could not save contact:", error?.message || error);
    formStatus.textContent = "Couldn’t save this contact. Please try again.";
    formStatus.hidden = false;
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Save contact";
  }
});

document.getElementById("privateContactsRetry")?.addEventListener("click", showPrivateContacts);
showPrivateContacts();
