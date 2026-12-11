import { loadState } from "./handshake/store.js";

const $ = (id) => document.getElementById(id);

function node(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text != null) element.textContent = text;
  return element;
}

function initials(name) {
  return String(name || "").trim().split(/\s+/).slice(0, 2)
    .map((part) => Array.from(part)[0] || "").join("").toUpperCase();
}

function makeCard(card) {
  const root = $("homeNearifyCard");
  root.replaceChildren();

  const paper = node("section", "nf-paper home-nearify-card-paper");
  const header = node("div", "home-nearify-card-header");
  header.append(node("p", "home-nearify-card-eyebrow", "Your Nearify card"));
  header.append(node("span", "home-nearify-card-local", "On this device"));
  paper.append(header);

  if (card?.name) {
    const person = node("div", "home-nearify-card-person");
    person.append(node("span", "home-nearify-card-avatar", initials(card.name)));
    const identity = node("div", "home-nearify-card-identity");
    identity.append(node("h2", "nf-name home-nearify-card-name", card.name));
    person.append(identity);
    paper.append(person);

    if (card.building) {
      const facts = node("dl", "pc-facts home-nearify-card-facts");
      const row = node("div");
      row.append(node("dt", "", "Building"), node("dd", "", card.building));
      facts.append(row);
      paper.append(facts);
    }

    const actions = node("div", "home-nearify-card-actions");
    const showQr = node("a", "btn primary", "Show my QR");
    showQr.href = "/handshake/?show=qr";
    actions.append(showQr);
    const edit = node("a", "home-nearify-card-edit", "Edit card");
    edit.href = "/handshake/";
    actions.append(edit);
    paper.append(actions);
  } else {
    paper.append(
      node("h2", "home-nearify-card-empty-title", "Make your card"),
      node("p", "home-nearify-card-empty-copy", "Create a card on this device to share your QR with someone you meet. You both decide before connecting.")
    );
    const create = node("a", "btn primary", "Make my card");
    create.href = "/handshake/";
    paper.append(create);
  }

  root.append(paper);
  root.hidden = false;
}

export function mountHomeNearifyCard() {
  const root = $("homeNearifyCard");
  if (!root) return { refresh() {}, clear() {} };

  let revision = 0;
  const dashboard = $("dashboardView");
  const isVisible = () => dashboard && getComputedStyle(dashboard).display !== "none";

  async function refresh() {
    if (!isVisible()) return;
    const current = ++revision;
    try {
      const state = await loadState();
      if (current !== revision || !isVisible()) return;
      makeCard(state?.me?.card || null);
    } catch {
      if (current === revision && isVisible()) makeCard(null);
    }
  }

  function clear() {
    revision += 1;
    root.replaceChildren();
    root.hidden = true;
  }

  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) refresh();
  });

  return { refresh, clear };
}
