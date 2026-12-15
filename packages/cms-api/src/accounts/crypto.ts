/**
 * The cryptography a sign-in through the relay needs, with Web Crypto only: PKCE, the relay's
 * sealed state, and the box the relay puts tokens in so only the site that asked can open them.
 */

const subtle = () => globalThis.crypto.subtle;
type CryptoKeyOf = Awaited<ReturnType<ReturnType<typeof subtle>['importKey']>>;

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) throw new Error('not base64url');
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

export const randomToken = (bytes = 32) => toBase64Url(globalThis.crypto.getRandomValues(new Uint8Array(bytes)));

/** The S256 challenge for a PKCE verifier. */
export async function challengeOf(verifier: string): Promise<string> {
  return toBase64Url(new Uint8Array(await subtle().digest('SHA-256', new TextEncoder().encode(verifier))));
}

async function aesKey(secret: string, purpose: string): Promise<CryptoKeyOf> {
  const digest = await subtle().digest('SHA-256', new TextEncoder().encode(`${purpose}\n${secret}`));
  return subtle().importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** Seals a value with a secret (AES-256-GCM), as text that can travel in an address. */
export async function sealWith(secret: string, purpose: string, value: unknown): Promise<string> {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, await aesKey(secret, purpose), new TextEncoder().encode(JSON.stringify(value))));
  const out = new Uint8Array(iv.length + sealed.length);
  out.set(iv);
  out.set(sealed, iv.length);
  return toBase64Url(out);
}

/** What `sealWith` sealed, or `undefined` when it was not sealed with this secret for this purpose. */
export async function openWith(secret: string, purpose: string, text: string): Promise<unknown> {
  try {
    const bytes = fromBase64Url(text);
    const opened = await subtle().decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await aesKey(secret, purpose), bytes.slice(12));
    return JSON.parse(new TextDecoder().decode(opened));
  } catch {
    return undefined;
  }
}

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;
const BOX_INFO = new TextEncoder().encode('velocity-cms account tokens');

/** A key pair for one sign-in: the public half goes to the relay, the private half stays with the site. */
export async function boxKeys(): Promise<{ readonly publicKey: string; readonly privateKey: string }> {
  const pair = await subtle().generateKey(ECDH, true, ['deriveBits']);
  const raw = new Uint8Array(await subtle().exportKey('raw', pair.publicKey));
  const pkcs8 = new Uint8Array(await subtle().exportKey('pkcs8', pair.privateKey));
  return { publicKey: toBase64Url(raw), privateKey: toBase64Url(pkcs8) };
}

async function boxKey(privateKey: CryptoKeyOf, publicKey: CryptoKeyOf, usage: 'encrypt' | 'decrypt'): Promise<CryptoKeyOf> {
  const shared = await subtle().deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const base = await subtle().importKey('raw', shared, 'HKDF', false, ['deriveKey']);
  return subtle().deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: BOX_INFO }, base, { name: 'AES-GCM', length: 256 }, false, [usage]);
}

/** Puts a value in a box only the holder of `publicKey`'s private half can open. */
export async function boxFor(publicKey: string, value: unknown): Promise<string> {
  const theirs = await subtle().importKey('raw', fromBase64Url(publicKey), ECDH, false, []);
  const mine = await subtle().generateKey(ECDH, true, ['deriveBits']);
  const key = await boxKey(mine.privateKey, theirs, 'encrypt');
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(value))));
  const raw = new Uint8Array(await subtle().exportKey('raw', mine.publicKey));
  const out = new Uint8Array(raw.length + iv.length + sealed.length);
  out.set(raw);
  out.set(iv, raw.length);
  out.set(sealed, raw.length + iv.length);
  return toBase64Url(out);
}

/** Opens a box made with `boxFor`, or throws. */
export async function openBox(privateKey: string, box: string): Promise<unknown> {
  const bytes = fromBase64Url(box);
  const mine = await subtle().importKey('pkcs8', fromBase64Url(privateKey), ECDH, false, ['deriveBits']);
  const theirs = await subtle().importKey('raw', bytes.slice(0, 65), ECDH, false, []);
  const key = await boxKey(mine, theirs, 'decrypt');
  const opened = await subtle().decrypt({ name: 'AES-GCM', iv: bytes.slice(65, 77) }, key, bytes.slice(77));
  return JSON.parse(new TextDecoder().decode(opened));
}
