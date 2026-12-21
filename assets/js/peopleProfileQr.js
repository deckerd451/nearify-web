import { supabase, getSessionCached } from "./supabaseClient.js";
import { persistentProfileUrl } from "./profileQrUrl.js";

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
  // Closing "Public profile QR" also hides the permanent code.
  root.addEventListener("toggle", () => { if (!root.open) panel.hidden = true; });

  showButton.addEventListener("click", async () => {
    showButton.disabled = true;
    status.textContent = "Loading your public profile QR…";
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
      status.textContent = "Public and permanent: anyone with this QR can open your profile. To connect with someone you've just met, use Show my QR above.";
      showButton.textContent = "Show public QR again";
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
