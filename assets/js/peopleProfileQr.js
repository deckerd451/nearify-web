import { supabase, getSessionCached } from "./supabaseClient.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function persistentProfileUrl(profileId) {
  if (typeof profileId !== "string" || !UUID.test(profileId)) return null;
  return `https://nearify.org/profile/${profileId}/`;
}

const root = document.getElementById("peopleProfileQr");
const showButton = document.getElementById("peopleShowQr");
const panel = document.getElementById("peopleQrPanel");
const codeBox = document.getElementById("peopleQrCode");
const profileLink = document.getElementById("peopleQrProfileLink");
const status = document.getElementById("peopleQrStatus");

async function initialize() {
  if (!root || !showButton || !panel || !codeBox || !profileLink || !status) return;
  const { data } = await getSessionCached();
  const userId = data?.session?.user?.id;
  if (!userId) return;
  root.hidden = false;

  showButton.addEventListener("click", async () => {
    showButton.disabled = true;
    status.textContent = "Loading your profile QR…";
    panel.hidden = false;
    try {
      const { data: profile, error } = await supabase
        .from("profiles")
        .select("id")
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      const url = persistentProfileUrl(profile?.id);
      if (!url) throw new Error("Profile unavailable");
      if (typeof window.QRCode !== "function") throw new Error("QR generator unavailable");
      codeBox.replaceChildren();
      new window.QRCode(codeBox, {
        text: url,
        width: 220,
        height: 220,
        colorDark: "#171329",
        colorLight: "#ffffff",
        correctLevel: window.QRCode.CorrectLevel.M,
      });
      profileLink.href = url;
      status.textContent = "This is your permanent Nearify profile QR. It does not change between events.";
      showButton.textContent = "Refresh my QR";
    } catch (_) {
      codeBox.replaceChildren();
      status.textContent = "Couldn't load your QR. Please try again.";
    } finally {
      showButton.disabled = false;
    }
  });
}

initialize().catch(() => {
  if (root) root.hidden = true;
});
