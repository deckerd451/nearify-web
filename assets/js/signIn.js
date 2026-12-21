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

/** Start signing in with a provider, coming back to `redirectTo` (a full URL on this site). */
export async function signIn(provider, redirectTo = globalThis.location?.href) {
  if (!SIGN_IN_PROVIDERS.includes(provider)) throw new Error("Unsupported sign-in provider.");
  const { supabase } = await import("./supabaseClient.js");
  const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo } });
  if (error) throw error;
}
