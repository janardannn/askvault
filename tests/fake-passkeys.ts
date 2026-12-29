/** A fingerprint reader, as the browser offers it: it makes passkeys, and gives the same secret back every time. */
import { vi } from "vitest";

const idOf = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const failure = (name: string) => new DOMException("As the browser says it.", name);
const same = (a: BufferSource, b: Uint8Array) => idOf(new Uint8Array(a as ArrayBuffer)) === idOf(b);

export function fakePasskeys({ secretWhenMade = true, holdsKeys = true, can = true }: { /** Some only tell it when asked again. */ secretWhenMade?: boolean; holdsKeys?: boolean; can?: boolean } = {}) {
  const device = {
    /** The person closes the question. */
    refuses: false,
    asked: 0,
    made: [] as { id: string; raw: Uint8Array; own: Uint8Array }[],
    forgotten: [] as string[],
  };
  async function secretOf(own: Uint8Array, purpose: BufferSource) {
    const key = await crypto.subtle.importKey("raw", new Uint8Array(own), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return crypto.subtle.sign("HMAC", key, purpose);
  }
  const answer = (id: string, prf: object, response: object = {}) => ({ id, response, getClientExtensionResults: () => ({ prf }) });
  class Fake {
    static getClientCapabilities = async () => ({ "extension:prf": holdsKeys });
    static isUserVerifyingPlatformAuthenticatorAvailable = async () => can;
    static signalUnknownCredential = async ({ credentialId }: { credentialId: string }) => void device.forgotten.push(credentialId);
  }
  vi.stubGlobal("PublicKeyCredential", Fake);
  const credentials = {
    async create({ publicKey }: { publicKey: PublicKeyCredentialCreationOptions }) {
      if (device.refuses) throw failure("NotAllowedError");
      if (publicKey.excludeCredentials?.some((c) => device.made.some((m) => same(c.id, m.raw)))) throw failure("InvalidStateError");
      const [raw, own] = [crypto.getRandomValues(new Uint8Array(16)), crypto.getRandomValues(new Uint8Array(32))];
      const id = idOf(raw);
      device.made.push({ id, raw, own });
      const first = publicKey.extensions!.prf!.eval!.first;
      return answer(id, { enabled: holdsKeys, ...(holdsKeys && secretWhenMade && { results: { first: await secretOf(own, first) } }) }, { getTransports: () => ["internal"] });
    },
    async get({ publicKey }: { publicKey: PublicKeyCredentialRequestOptions }) {
      device.asked++;
      if (device.refuses) throw failure("NotAllowedError");
      const found = device.made.find((m) => publicKey.allowCredentials!.some((c) => same(c.id, m.raw)));
      if (!found) throw failure("NotAllowedError");
      return answer(found.id, { results: { first: await secretOf(found.own, publicKey.extensions!.prf!.eval!.first) } });
    },
  };
  Object.defineProperty(navigator, "credentials", { value: credentials, configurable: true });
  return device;
}
