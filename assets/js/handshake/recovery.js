/**
 * Helping people not lose their recovery code (docs/PRIVATE_CONNECTIONS_DESIGN.md).
 * The code is shown once; typing it back proves it was saved somewhere.
 */
import { normalizeRecoveryCode } from "./vault.js?v=20261221-vault1";

/** Capitals, spaces and dashes don't matter. */
export function codeMatches(typed, code) {
  const a = normalizeRecoveryCode(typed);
  return Boolean(a) && a === normalizeRecoveryCode(code);
}

/** Plain words on what is lost, and what isn't, if the code is lost. */
export function lossWarning(withPasskey) {
  return "This is the only time we'll show it. If you lose this device and this code" + (withPasskey ? " and your passkey" : "")
    + ", Nearify can't get back the people you connected with privately only. Nobody can, including us. People you also connected Nearify accounts with aren't affected.";
}
