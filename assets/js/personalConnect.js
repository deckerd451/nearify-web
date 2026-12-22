import { supabase, getSessionCached } from "./supabaseClient.js";

export async function getMyProfileId() {
  const { data: sessionData } = await getSessionCached();
  const userId = sessionData?.session?.user?.id;
  if (!userId) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select("id, name, email")
    .eq("user_id", userId)
    .maybeSingle();

  if (error) throw error;
  return data?.id ?? null;
}
