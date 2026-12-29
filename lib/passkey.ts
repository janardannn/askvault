/**
 * Passkeys: the fingerprint, face or PIN of a device, in place of the
 * passphrase. A passkey gives back the same secret every time it is asked (the
 * "prf" extension), and that secret opens the lock, see lib/lock.ts. All of it
 * stays in the browser: the server only ever keeps the lock.
 */

/** Closed, refused, or not answered in time. */
export class NotDone extends Error {
  constructor() {
    super("That was closed before it was finished.");
    this.name = "NotDone";
  }
}
/** This device has one already, which works just as well. */
export class AlreadyHere extends Error {
  constructor() {
    super("There is a passkey for askvault on this device already.");
    this.name = "AlreadyHere";
  }
}
/** The passkey can say who somebody is, but not give back a secret. */
export class CantHoldKey extends Error {
  constructor() {
    super("The place where this passkey is kept can’t unlock askvault. When your browser asks where to save it, choose another one, such as iCloud Keychain or Google Password Manager.");
    this.name = "CantHoldKey";
  }
}

export interface Known {
  /** As the browser names it. */
  id: string;
  transports?: string[];
}
export interface Answered extends Known {
  secret: Uint8Array<ArrayBuffer>;
}

const enc = new TextEncoder();
const hashOf = async (text: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(text)));
const random = () => crypto.getRandomValues(new Uint8Array(32));
/** What the secret is made for. Another lock gets another secret. */
const purposeOf = (lock: string) => hashOf(`askvault/lock/passkey/${lock}`);
const bytesOf = (id: string) => Uint8Array.from(atob(id.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const listed = (known: Known[]) => known.map(({ id, transports }) => ({ type: "public-key" as const, id: bytesOf(id), ...(transports?.length && { transports: transports as AuthenticatorTransport[] }) }));
const TIMEOUT = 2 * 60_000;

type Capable = typeof PublicKeyCredential & {
  getClientCapabilities?: () => Promise<Record<string, boolean>>;
  signalUnknownCredential?: (which: { rpId: string; credentialId: string }) => Promise<void>;
};
const api = () => (typeof PublicKeyCredential === "undefined" ? undefined : (PublicKeyCredential as Capable));

/** Whether this browser and device can do it, as far as they say so beforehand. */
export async function canUsePasskeys(): Promise<boolean> {
  try {
    if (!api() || !navigator.credentials) return false;
    if ((await api()!.getClientCapabilities?.())?.["extension:prf"] === false) return false;
    return await api()!.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** What the person does, by the name their device gives it. */
export function wayHere(ua = navigator.userAgent): string {
  if (/iPhone|iPad/.test(ua)) return "Face ID or Touch ID";
  if (/Mac/.test(ua)) return "Touch ID";
  if (/Windows/.test(ua)) return "Windows Hello";
  return "your fingerprint";
}
/** To tell passkeys apart in a list. */
export function deviceHere(ua = navigator.userAgent): string {
  const names: [RegExp, string][] = [[/iPhone/, "iPhone"], [/iPad/, "iPad"], [/Android/, "Android device"], [/Mac/, "Mac"], [/Windows/, "Windows computer"], [/CrOS/, "Chromebook"], [/Linux/, "Linux computer"]];
  return names.find(([is]) => is.test(ua))?.[1] ?? "Another device";
}

let going: AbortController | null = null;
/** A browser answers one of these at a time, so a new one ends the one before. */
async function one<T>(work: (signal: AbortSignal) => Promise<T | null>): Promise<T> {
  going?.abort();
  const mine = (going = new AbortController());
  try {
    const answer = await work(mine.signal);
    if (!answer) throw new NotDone();
    return answer;
  } catch (err) {
    const name = (err as Error)?.name;
    if (name === "NotAllowedError" || name === "AbortError") throw new NotDone();
    if (name === "InvalidStateError") throw new AlreadyHere();
    if (name === "NotSupportedError" || name === "ConstraintError") throw new CantHoldKey();
    throw err;
  } finally {
    if (going === mine) going = null;
  }
}
/** Ends what the browser is asking right now, if anything. */
export const stopAsking = () => going?.abort();

interface Prf {
  enabled?: boolean;
  results?: { first?: BufferSource };
}
const prfOf = (made: PublicKeyCredential) => (made.getClientExtensionResults() as { prf?: Prf }).prf;
function secretIn(prf: Prf | undefined): Uint8Array<ArrayBuffer> | null {
  const first = prf?.results?.first;
  if (!first) return null;
  const bytes = ArrayBuffer.isView(first) ? new Uint8Array(first.buffer as ArrayBuffer, first.byteOffset, first.byteLength) : new Uint8Array(first);
  return bytes.length >= 32 ? bytes.slice() : null;
}

/** `person` is what the device shows next to it. Asks a second time on devices that only tell the secret then. */
export async function makePasskey({ person, lock, known }: { person: string; lock: string; known: Known[] }): Promise<Answered> {
  const [purpose, user] = await Promise.all([purposeOf(lock), hashOf(`askvault/person/${person}`)]);
  const made = await one(
    (signal) =>
      navigator.credentials.create({
        signal,
        publicKey: {
          rp: { name: "askvault" },
          user: { id: user, name: person, displayName: person },
          challenge: random(), // nobody checks the signature: the secret is what counts
          pubKeyCredParams: [-7, -257].map((alg) => ({ type: "public-key", alg })),
          authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "preferred", userVerification: "required" },
          excludeCredentials: listed(known),
          extensions: { prf: { eval: { first: purpose } } },
          timeout: TIMEOUT,
        },
      }) as Promise<PublicKeyCredential | null>,
  );
  const { id } = made;
  const transports = (made.response as AuthenticatorAttestationResponse).getTransports?.() ?? [];
  const prf = prfOf(made);
  const secret = secretIn(prf);
  if (secret) return { id, transports, secret };
  if (!prf?.enabled) {
    forgetPasskey(id);
    throw new CantHoldKey();
  }
  return { ...(await askPasskey([{ id, transports }], lock)), transports };
}

export async function askPasskey(known: Known[], lock: string): Promise<Answered> {
  const purpose = await purposeOf(lock);
  const answer = await one(
    (signal) =>
      navigator.credentials.get({
        signal,
        publicKey: { challenge: random(), allowCredentials: listed(known), userVerification: "required", extensions: { prf: { eval: { first: purpose } } }, timeout: TIMEOUT },
      }) as Promise<PublicKeyCredential | null>,
  );
  const secret = secretIn(prfOf(answer));
  if (!secret) throw new CantHoldKey();
  return { id: answer.id, secret };
}

/** Tells the device that this one isn't used any more. Not every browser passes that on. */
export function forgetPasskey(id: string): void {
  try {
    void api()?.signalUnknownCredential?.({ rpId: location.hostname, credentialId: id })?.catch(() => {});
  } catch {
    // then it stays in the device's list, where it opens nothing
  }
}
