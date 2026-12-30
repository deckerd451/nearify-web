/**
 * Handshakes and a Nearify account.
 *
 * Handshakes keeps people on this phone. A Nearify account is still used for
 * events. When someone is signed in, this lets Handshakes:
 *   - start their card from their Nearify profile (name, what they're building);
 *   - move people they saved to their account into this phone, then delete
 *     the account copies.
 * The Supabase client is only loaded for people who are signed in.
 */
import { LOCAL_PEOPLE_KEY, parsePeople, createAccountStore } from "../localPeople.js";

const AUTH_KEY = "nearify-auth";

function signedInHere() {
  try { return Boolean(localStorage.getItem(AUTH_KEY)); } catch (_) { return false; }
}

let unreachable = false;

/** Someone is signed in here, but the last connectAccount() couldn't check their account. */
export const accountUnreachable = () => unreachable;

/** People saved on this browser with the old "Save someone" page. */
export function browserSaved() {
  try { return parsePeople(localStorage.getItem(LOCAL_PEOPLE_KEY)); } catch (_) { return []; }
}

export function clearBrowserSaved() {
  try { localStorage.removeItem(LOCAL_PEOPLE_KEY); } catch (_) { /* nothing to clear */ }
}

export async function connectAccount(loadClient = () => import("../supabaseClient.js")) {
  unreachable = false;
  if (!signedInHere()) return null;
  try {
    const { supabase, getSessionCached } = await loadClient();
    const { data, error } = await getSessionCached();
    const userId = data?.session?.user?.id;
    if (!userId) {
      unreachable = error?.name === "AuthRetryableFetchError"; // offline, not signed out
      return null;
    }
    // The ways this account signs in (Google, GitHub, Apple): shown with private connections.
    const methods = (data.session.user.identities || []).map((i) => i.provider).filter(Boolean);
    const saved = createAccountStore(supabase);
    return {
      async profile() {
        const { data: row } = await supabase.from("profiles").select("id, name, avatar_url, building").eq("user_id", userId).maybeSingle();
        return row ? { ...row, profile_url: row.id ? `https://nearify.org/profile/${encodeURIComponent(row.id)}/` : "" } : null;
      },
      /** Events I joined, to suggest where I met someone. Asks nothing about them. */
      async joinedEvents(profileId) {
        const { data: rows } = await supabase.from("event_attendees").select("event_id, status").eq("profile_id", profileId);
        const ids = [...new Set((rows || []).filter((r) => r.status !== "left").map((r) => r.event_id).filter(Boolean))];
        if (!ids.length) return [];
        const { data } = await supabase.from("events").select("id, name, starts_at, ends_at").in("id", ids).is("deleted_at", null);
        return data || [];
      },
      listSaved: () => saved.list(),
      removeSaved: (id) => saved.remove(id),
      // Make Standard (protocol.js): account connections between two profiles.
      ...accountConnections(supabase),
      // For the private vault (vaultSync.js). Signed-in calls only; the
      // mailbox never uses these, so it stays anonymous.
      userId,
      methods,
      rpc: (name, params) => supabase.rpc(name, params),
    };
  } catch (_) {
    unreachable = true;
    return null;
  }
}

/**
 * Account connections for Make Standard. `connections` allows duplicate
 * app-level rows (event_id is null), so always look for an existing row
 * between the pair first. Only the recipient can accept (server trigger).
 */
export function accountConnections(supabase) {
  async function myProfileId() {
    const { data } = await supabase.rpc("current_profile_id");
    return data || null;
  }
  async function between(me, them) {
    const { data, error } = await supabase.from("connections")
      .select("id,requester_profile_id,addressee_profile_id,status")
      .or(`and(requester_profile_id.eq.${me},addressee_profile_id.eq.${them}),and(requester_profile_id.eq.${them},addressee_profile_id.eq.${me})`);
    if (error) throw error;
    return data || [];
  }
  return {
    /** Their public name and photo, to show before saying yes. */
    async publicProfile(profileId) {
      const { data, error } = await supabase.rpc("get_public_profile_brief", { p_profile_id: profileId });
      if (error || !data?.length) return null;
      return { id: profileId, name: data[0].name || "", avatar_url: data[0].avatar_url || "" };
    },
    /**
     * Ask for an account connection to `them`. Returns "accepted" if we're
     * already connected (or they had asked me, which this accepts), else "pending".
     */
    async requestConnection(them) {
      const me = await myProfileId();
      if (!me || me === them) throw new Error("Sign in to connect accounts.");
      const rows = await between(me, them);
      if (rows.some((r) => r.status === "blocked")) throw new Error("You can't connect accounts with this person.");
      if (rows.some((r) => r.status === "accepted")) return "accepted";
      const theirs = rows.find((r) => r.status === "pending" && r.requester_profile_id === them);
      if (theirs) {
        const { error } = await supabase.from("connections").update({ status: "accepted" }).eq("id", theirs.id);
        if (error) throw error;
        return "accepted";
      }
      if (rows.some((r) => r.status === "pending" && r.requester_profile_id === me)) return "pending";
      const { error } = await supabase.from("connections").insert({ requester_profile_id: me, addressee_profile_id: them, status: "pending" });
      if (error) throw error;
      return "pending";
    },
    /** Accept their pending request. True once we're connected either way. */
    async acceptConnection(them) {
      const me = await myProfileId();
      if (!me) throw new Error("Sign in to connect accounts.");
      const rows = await between(me, them);
      if (rows.some((r) => r.status === "blocked")) throw new Error("You can't connect accounts with this person.");
      const theirs = rows.find((r) => r.status === "pending" && r.requester_profile_id === them);
      if (theirs) {
        const { error } = await supabase.from("connections").update({ status: "accepted" }).eq("id", theirs.id);
        if (error) throw error;
        return true;
      }
      return rows.some((r) => r.status === "accepted");
    },
  };
}
