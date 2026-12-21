import { demoBarOf, type EditorDemoBar } from '../app/demo-bar.js';
import { setupOf, type EditorSetup } from '../app/setup.js';

/**
 * What the server tells the editor about the site it is running on. The server writes it into
 * the page as JSON (see `EDITOR_CONFIG_ID`), so the same built files serve every site.
 */
export interface EditorConfig {
  /** Shown in the sidebar and on the sign-in screen. */
  readonly siteName: string;
  /** Where the editor is mounted: `/admin`. */
  readonly adminPath: string;
  /** Where the API is mounted: `/api/cms`. */
  readonly apiPath: string;
  /** Where sign-in is mounted: `/api/cms/auth`. */
  readonly authPath: string;
  /** The strip across the top for a public demo's shared person, when the site is one and describes it. */
  readonly demoBar?: EditorDemoBar;
  /** `false` when the site sends no email yet, so sign-in links go only to the server's log. */
  readonly sendsEmail?: false;
  /** Whether nobody can sign in yet, and what unlocks the setup screen. */
  readonly setup: EditorSetup;
}

/** The id of the element that holds the config. */
export const EDITOR_CONFIG_ID = 'velocity-cms-config';

const KEYS = ['siteName', 'adminPath', 'apiPath', 'authPath'] as const satisfies readonly (keyof EditorConfig)[];

/** Reads the config from its JSON, and says what is wrong when the page was not served by the CMS. */
export function parseEditorConfig(json: string | null | undefined): EditorConfig {
  let value: unknown;
  try {
    value = JSON.parse(json ?? '');
  } catch {
    value = null;
  }
  const config = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const missing = KEYS.filter((key) => typeof config[key] !== 'string' || config[key] === '');
  if (missing.length > 0) {
    throw new Error(
      `The editor was opened without its settings (${missing.join(', ')}). It must be served by the Velocity CMS integration, not opened as a file.`,
    );
  }
  const demoBar = demoBarOf(config['demoBar']);
  return {
    ...(Object.fromEntries(KEYS.map((key) => [key, config[key]])) as unknown as EditorConfig),
    ...(demoBar && { demoBar }),
    ...(config['sendsEmail'] === false && { sendsEmail: false as const }),
    setup: setupOf(config['needsOwner'], config['setupKeys']),
  };
}
