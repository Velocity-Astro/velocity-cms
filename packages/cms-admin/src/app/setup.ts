/** What unlocks the setup screen: the site's setup code (`VELOCITY_CMS_SETUP_CODE`), or its secret (`VELOCITY_CMS_SECRET`). */
export type SetupKey = 'code' | 'secret';

/** What the server says about setting the site up, written into the editor's page. */
export interface EditorSetup {
  /** Nobody can sign in yet, so the editor opens on the setup screen. */
  readonly needsOwner: boolean;
  /** What unlocks the setup screen and, while no email is sent, signs an owner in. Empty when nothing does. */
  readonly keys: readonly SetupKey[];
}

const KEYS: readonly SetupKey[] = ['code', 'secret'];

/** Reads what the page says, keeping only what this editor knows. Nothing said is a site with an owner and no code. */
export function setupOf(needsOwner: unknown, keys: unknown): EditorSetup {
  return { needsOwner: needsOwner === true, keys: Array.isArray(keys) ? KEYS.filter((key) => keys.includes(key)) : [] };
}
