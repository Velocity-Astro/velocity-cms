/**
 * Whether the editor still asks this person to add a passkey in this browser. It asks once:
 * "Not now" or a passkey added is remembered here, by the person's id, and a browser that keeps
 * nothing asks again next time, which is harmless.
 */
const key = (userId: string) => `velocity-cms:passkey-asked:${userId}`;

export function wasAskedForPasskey(userId: string): boolean {
  try {
    return localStorage.getItem(key(userId)) !== null;
  } catch {
    return false;
  }
}

export function askedForPasskey(userId: string): void {
  try {
    localStorage.setItem(key(userId), '1');
  } catch {
    // Nothing to remember it in: it asks again next time.
  }
}

/** Whether this browser can make a passkey at all. */
export function canMakePasskeys(): boolean {
  return typeof globalThis.PublicKeyCredential === 'function';
}
