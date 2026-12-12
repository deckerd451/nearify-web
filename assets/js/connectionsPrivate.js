/**
 * connectionsPrivate.js — render and manage the signed-in person's private contacts.
 * These are separate from event saves and direct connections; owner-only.
 */
import { supabase, getSessionCached } from "./supabaseClient.js";
import { createAccountStore, makePerson } from "./localPeople.js?v=20261212-structured1";
import { reachActions, downloadVCard, downloadVCards, parseVCards } from "./reach.js?v=20261212-vcard1";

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
const formHeading = document.getElementById("privateContactFormHeading");
const submitButton = document.getElementById("privateContactSubmit");
const cancelButton = document.getElementById("privateContactCancel");
const formStatus = document.getElementById("privateContactFormStatus");
let accountStore = null;
let editingPerson = null;\nconst exchangeStatus = document.getElementById("privateContactsExchangeStatus");\nconst importFile = document.getElementById("privateContactsImportFile");\nconst normalized = (value) => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");

function setFormMode(person = null) {
  editingPerson = person;
  if (formHeading) formHeading.textContent = person ? "Edit private contact" : "Add a private contact";
  if (submitButton) submitButton.textContent = person ? "Save changes" : "Save contact";
  if (cancelButton) cancelButton.hidden = !person;
}

function resetForm(message = "") {
  form?.reset();
  setFormMode(null);
  if (formStatus) {
    formStatus.textContent = message;
    formStatus.hidden = !message;
  }
}

function showState(active) {
  states.forEach((id) => {
    const node = document.getElementById(id);
    if (node) node.hidden = id !== active;
  });
  if (list) list.hidden = active !== null;
  if (section) section.hidden = false;
  if (form) form.hidden = active === "privateContactsLoadingState" || active === "privateContactsAuthState" || active === "privateContactsErrorState";
}

function beginEdit(person) {
  if (!form || !accountStore) return;
  setFormMode(person);
  form.elements.name.value = person.name || "";
  form.elements.where.value = person.where || "";
  form.elements.phone.value = person.phone || "";
  form.elements.email.value = person.email || "";
  form.elements.organization.value = person.organization || "";
  form.elements.website.value = person.website || "";
  form.elements.note.value = person.note || "";
  if (formStatus) formStatus.hidden = true;
  form.hidden = false;
  form.scrollIntoView({ behavior: "smooth", block: "start" });
  form.elements.name.focus({ preventScroll: true });
}

async function removeContact(person, button) {
  if (!accountStore || !window.confirm(`Remove ${person.name} from your private contacts?`)) return;
  button.disabled = true;
  button.textContent = "Removing…";
  try {
    await accountStore.remove(person.id);
    if (editingPerson?.id === person.id) resetForm("Contact removed.");
    else if (formStatus) {
      formStatus.textContent = "Contact removed.";
      formStatus.hidden = false;
    }
    await showPrivateContacts();
  } catch (error) {
    console.warn("[Private contacts] Could not remove contact:", error?.message || error);
    button.disabled = false;
    button.textContent = "Remove";
    if (formStatus) {
      formStatus.textContent = "Couldn’t remove this contact. Please try again.";
      formStatus.hidden = false;
    }
  }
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
      const details = [person.phone, person.email, person.organization, person.website].filter(Boolean);
      if (details.length) li.append(el("p", "private-contact-met", details.join(" · ")));
      const actions = el("div", "private-contact-actions");
      const editButton = el("button", "btn", "Edit");
      editButton.type = "button";
      editButton.addEventListener("click", () => beginEdit(person));
      const removeButton = el("button", "btn", "Remove");
      removeButton.type = "button";
      removeButton.addEventListener("click", () => removeContact(person, removeButton));
      actions.append(editButton, removeButton);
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
      actions.append(contactButton);
      li.append(actions, feedback);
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
  const validated = makePerson({
    name: values.get("name"), where: values.get("where"),
    phone: values.get("phone"), email: values.get("email"),
    organization: values.get("organization"), website: values.get("website"),
    note: values.get("note")
  });
  if (!validated) { form.elements.name.focus(); return; }
  const person = editingPerson
    ? { ...validated, id: editingPerson.id, savedAt: editingPerson.savedAt }
    : validated;
  submitButton.disabled = true;
  submitButton.textContent = editingPerson ? "Saving…" : "Saving…";
  if (cancelButton) cancelButton.disabled = true;
  if (formStatus) formStatus.hidden = true;
  try {
    await accountStore.add(person);
    resetForm(editingPerson ? "Changes saved privately." : "Contact saved privately.");
    await showPrivateContacts();
  } catch (error) {
    console.warn("[Private contacts] Could not save contact:", error?.message || error);
    if (formStatus) {
      formStatus.textContent = error?.message?.includes("database update")
        ? "The contact database update is needed before these fields can be saved. Your existing contacts are safe."
        : "Couldn’t save this contact. Please try again.";
      formStatus.hidden = false;
    }
  } finally {
    submitButton.disabled = false;
    if (cancelButton) cancelButton.disabled = false;
    submitButton.textContent = editingPerson ? "Save changes" : "Save contact";
  }
});

cancelButton?.addEventListener("click", () => resetForm());
document.getElementById("privateContactsRetry")?.addEventListener("click", showPrivateContacts);
showPrivateContacts();


document.getElementById("privateContactsExport")?.addEventListener("click", () => {
  const people = window.__nearifyPrivatePeople || [];
  if (!people.length) {
    if (exchangeStatus) { exchangeStatus.textContent = "There are no private contacts to export yet."; exchangeStatus.hidden = false; }
    return;
  }
  downloadVCards(people);
  if (exchangeStatus) { exchangeStatus.textContent = `Ready to open in Contacts: ${people.length} private contact${people.length === 1 ? "" : "s"} in one file.`; exchangeStatus.hidden = false; }
});

document.getElementById("privateContactsImportButton")?.addEventListener("click", () => importFile?.click());
importFile?.addEventListener("change", async () => {
  const file = importFile.files?.[0];
  importFile.value = "";
  if (!file || !accountStore) return;
  if (file.size > 2 * 1024 * 1024) {
    if (exchangeStatus) { exchangeStatus.textContent = "That contact file is too large. Choose a file under 2 MB."; exchangeStatus.hidden = false; }
    return;
  }
  try {
    const imported = parseVCards(await file.text());
    if (!imported.length) throw new Error("No readable contacts were found in that file.");
    const existing = await accountStore.list();
    const seen = new Set();
    const keyFor = (p) => {
      const email = normalized(p.email);
      const phone = normalized(p.phone);
      return email ? "e:" + email : phone.length >= 7 ? "p:" + phone : "";
    };
    existing.forEach((p) => { const key = keyFor(p); if (key) seen.add(key); });
    const additions = [];
    let duplicates = 0, invalid = 0;
    for (const item of imported) {
      const person = makePerson(item);
      if (!person) { invalid++; continue; }
      const key = keyFor(person);
      if (key && seen.has(key)) { duplicates++; continue; }
      if (key) seen.add(key);
      additions.push(person);
    }
    if (additions.length) await accountStore.importAll(additions);
    await showPrivateContacts();
    if (exchangeStatus) {
      exchangeStatus.textContent = `Imported ${additions.length} contact${additions.length === 1 ? "" : "s"}; skipped ${duplicates} likely duplicate${duplicates === 1 ? "" : "s"} and ${invalid} without a name. Existing contacts and private notes were not overwritten.`;
      exchangeStatus.hidden = false;
    }
  } catch (error) {
    console.warn("[Private contacts] Import failed:", error?.message || error);
    if (exchangeStatus) { exchangeStatus.textContent = error?.message || "Couldn’t read that contact file."; exchangeStatus.hidden = false; }
  }
});
