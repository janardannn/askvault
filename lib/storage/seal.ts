/** Locks records before they leave the browser, with a key only the user's own devices hold. */

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const IV_BYTES = 12;

export interface Box {
  /** `about` says what the contents belong to, so they can't be passed off as something else. */
  seal(data: unknown, about: string): Promise<string>;
  open(sealed: string, about: string): Promise<unknown>;
  /** The same for equal text, and says nothing about it to anyone without the key. */
  mark(text: string): Promise<string>;
}

export function newKey(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(32)));
}

export async function openBox(key: string): Promise<Box> {
  const material = await crypto.subtle.importKey("raw", fromBase64(key), "HKDF", false, ["deriveKey"]);
  const derive = (purpose: string, type: AesKeyGenParams | HmacKeyGenParams, uses: KeyUsage[]) =>
    crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: encoder.encode(purpose) },
      material,
      type,
      false,
      uses,
    );
  const lock = await derive("askvault contents", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]);
  const stamp = await derive("askvault marks", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"]);

  return {
    async seal(data, about) {
      const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
      const text = encoder.encode(JSON.stringify(data));
      const locked = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: encoder.encode(about) }, lock, text);
      const out = new Uint8Array(IV_BYTES + locked.byteLength);
      out.set(iv);
      out.set(new Uint8Array(locked), IV_BYTES);
      return toBase64(out);
    },
    async open(sealed, about) {
      const bytes = fromBase64(sealed);
      const text = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: bytes.slice(0, IV_BYTES), additionalData: encoder.encode(about) },
        lock,
        bytes.slice(IV_BYTES),
      );
      return JSON.parse(decoder.decode(text));
    },
    async mark(text) {
      return toBase64(new Uint8Array(await crypto.subtle.sign("HMAC", stamp, encoder.encode(text))).slice(0, 16));
    },
  };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  // in pieces, because a function can only take so many arguments
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
