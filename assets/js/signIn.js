/**
 * Sign in to Nearify on the web with the same providers as the iOS app.
 * Google and GitHub use the same Supabase project, so signing in here with
 * GitHub gives the same account as signing in with GitHub in the app.
 */
export const SIGN_IN_PROVIDERS = Object.freeze(["google", "github"]);

/**
 * Where to go after signing in. Only a path on this site: never another
 * origin, never "//host", so the sign-in link can't send people elsewhere.
 */
export function safeNext(value, origin = globalThis.location?.origin || "https://nearify.org") {
  const raw = String(value ?? "");
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  try {
    const url = new URL(raw, origin);
    return url.origin === origin ? url.pathname + url.search + url.hash : "/";
  } catch (_) {
    return "/";
  }
}

/** The sign-in page, coming back to this path afterwards. */
export function signInPath(next) {
  return "/signin/?next=" + encodeURIComponent(safeNext(next));
}

/**
 * Every "Sign in" button leads here, so people can pick the way they already
 * use. A button for one provider gives everyone else a second account.
 */
export function goToSignIn(next = location.pathname + location.search) {
  // Coming back with the Back button: start fresh, not with a disabled button.
  window.addEventListener("pageshow", (e) => { if (e.persisted) location.reload(); }, { once: true });
  location.assign(signInPath(next));
}

/** Start signing in with a provider, coming back to `redirectTo` (a full URL on this site). */
export async function signIn(provider, redirectTo = globalThis.location?.href) {
  if (!SIGN_IN_PROVIDERS.includes(provider)) throw new Error("Unsupported sign-in provider.");
  const { supabase } = await import("./supabaseClient.js");
  rememberSignIn(provider); // before the page goes to the provider
  const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo } });
  if (error) throw error;
}

/** How each sign-in method is named to people. */
export const METHOD_NAMES = Object.freeze({ google: "Google", github: "GitHub", apple: "Apple", email: "email" });

const LAST_SIGN_IN = "nearify.lastSignIn";

/** Remember how this browser signed in last, so it's easy to use the same way again. */
export function rememberSignIn(provider, storage = globalThis.localStorage) {
  try { if (METHOD_NAMES[provider]) storage?.setItem(LAST_SIGN_IN, provider); } catch (_) { /* private mode */ }
}

export function lastSignIn(storage = globalThis.localStorage) {
  try {
    const value = storage?.getItem(LAST_SIGN_IN);
    return METHOD_NAMES[value] ? value : null;
  } catch (_) {
    return null;
  }
}

/**
 * "Doug Hamilton · GitHub and Apple": which account this is and the ways it
 * signs in. Signing in another way (a different email) is a different account.
 */
export function accountLine(name, methods = []) {
  const names = [...new Set(methods)].map((m) => METHOD_NAMES[m] || m);
  const ways = names.length > 1 ? names.slice(0, -1).join(", ") + " and " + names.at(-1) : names[0] || "";
  return (name || "Your account") + (ways ? ` · ${ways}` : "");
}
