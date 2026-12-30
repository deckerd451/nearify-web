/**
 * Signing out on the web. Private connections are kept in this browser, so
 * signing out removes them too: whoever uses this browser next can't see them.
 * The copy kept with the account, sealed, isn't touched.
 */
const loadLeaving = () => import("./handshake/leaving.js?v=20261230-newcode1");

/** True once signed out here. False if the person chose to stay or it didn't work. */
export async function signOutHere(supabase, { load = loadLeaving, ask = (m) => window.confirm(m), tell = (m) => window.alert(m) } = {}) {
  const failed = "Couldn't sign out. Check your connection and try again.";
  try {
    const { leavingCheck, leavingMessage, emptyForSignOut } = await load();
    const { data } = await supabase.auth.getSession();
    const leaving = await leavingCheck({ rpc: (name, params) => supabase.rpc(name, params), userId: data?.session?.user?.id });
    const message = leavingMessage(leaving);
    if (message && !ask(message)) return false;
    // This browser only. The default ends the person's sessions on every device.
    const { error } = await supabase.auth.signOut({ scope: "local" });
    // Still signed in: remove nothing.
    if (error) { tell(failed); return false; }
    try { await emptyForSignOut(); } catch (_) {
      if (leaving.kind !== "nothing") tell("You're signed out, but your private connections couldn't be removed from this browser. To remove them, clear this site's data in your browser settings.");
    }
    return true;
  } catch (_) {
    tell(failed);
    return false;
  }
}
