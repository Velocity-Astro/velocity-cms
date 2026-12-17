import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeFileTrace } from '@vercel/nft';
import { describe, expect, it } from 'vitest';

/**
 * A host that ships only the files it can see a site needs (Vercel) finds them by reading the
 * code, and a Worker has no disk at all. The migrations are bundled into the code
 * (`migrations.generated.ts`), so the built package must need no file of its own beside its code:
 * a path to one would be left behind, and a deployed site would answer 500 at every address.
 */
describe('the files a host traces from the built package', () => {
  it('are code alone: no migration is read from disk', async () => {
    const root = fileURLToPath(new URL('..', import.meta.url));
    const { fileList } = await nodeFileTrace([path.join(root, 'dist', 'index.js')], { base: root });
    const own = [...fileList].filter((file) => !file.includes('node_modules'));
    expect(own.filter((file) => !file.startsWith(`dist${path.sep}`) && file !== 'package.json')).toEqual([]);
    expect(own.some((file) => file.endsWith('.sql'))).toBe(false);
  });
});
