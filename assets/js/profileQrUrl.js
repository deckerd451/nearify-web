const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function persistentProfileUrl(profileId) {
  if (typeof profileId !== "string" || !UUID.test(profileId)) return null;
  return `https://nearify.org/profile/${profileId}/`;
}
