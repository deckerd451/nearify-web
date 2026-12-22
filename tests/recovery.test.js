import { describe, it, expect } from "vitest";
import { codeMatches, lossWarning } from "../assets/js/handshake/recovery.js";

describe("saving the recovery code", () => {
  it("finishes only when the code is typed back, in any case or spacing", () => {
    const code = "7K3M-9QPX-2V8R-TBNZ-4HC6-WJ5D";
    expect(codeMatches("7k3m 9qpx 2v8r tbnz 4hc6 wj5d", code)).toBe(true);
    expect(codeMatches(code, code)).toBe(true);
    expect(codeMatches("7K3M-9QPX-2V8R-TBNZ-4HC6-WJ5E", code)).toBe(false);
    expect(codeMatches("", code)).toBe(false);
  });

  it("says plainly what is lost, and what isn't", () => {
    const text = lossWarning(false);
    expect(text).toContain("can't get back the people you connected with privately only");
    expect(text).toContain("aren't affected");
    expect(text).not.toContain("passkey");
    expect(lossWarning(true)).toContain("and your passkey");
  });
});
