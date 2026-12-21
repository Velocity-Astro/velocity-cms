import { CmsApi } from '@velocity-astro/cms-api';
import { DemoRefusedError, createCms, type Actor } from '@velocity-astro/cms-core';
import { InMemoryEntryRepository, InMemorySchemaRepository } from '@velocity-astro/cms-core/in-memory';
import { authSession, authUser, authVerification, openDatabase, type Database } from '@velocity-astro/cms-db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthSetupError, CmsAuth, HIDDEN_IN_DEMO } from './auth.js';
import { MemoryMailer } from './mailer.js';
import { AuthTeam } from './team.js';

const ORIGIN = 'https://site.test';
const SECRET = 'a-test-secret-that-is-long-enough-0123456789';
const owner: Actor = { kind: 'cli', id: 'installer', role: 'owner' };

let database: Database;
let mailer: MemoryMailer;
let auth: CmsAuth;

const make = (changes: Partial<ConstructorParameters<typeof CmsAuth>[0]> = {}) =>
  new CmsAuth({ db: database.db, secret: SECRET, origin: ORIGIN, siteName: 'Lakeshore Realty', mailer, answerAfterMs: 0, ...changes });

/** Asks for a sign-in link the way the sign-in screen does. */
const askForLink = (email: string) =>
  auth.handle(
    new Request(`${ORIGIN}/api/cms/auth/sign-in/magic-link`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ email, callbackURL: '/admin' }),
    }),
  );
/** Opens a link as a browser would, and returns the cookies it was given and where it was sent. */
const open = async (url: string) => {
  const response = await auth.handle(new Request(url, { redirect: 'manual' }));
  const set = response.headers.getSetCookie();
  return { cookie: set.map((cookie) => cookie.split(';')[0]).join('; '), raw: set.join(' | ').toLowerCase(), location: response.headers.get('location') };
};
const withCookie = (cookie: string, path = '/api/cms/session', init: RequestInit = {}) =>
  new Request(`${ORIGIN}${path}`, { ...init, headers: { ...(cookie && { cookie }), ...init.headers } });

beforeEach(async () => {
  database = await openDatabase({ url: ':memory:' });
  mailer = new MemoryMailer();
  auth = make();
});
afterEach(() => database.close());

describe('inviting people', () => {
  it('lets an owner invite someone, and lists who can sign in', async () => {
    await auth.invite(owner, { email: ' Dana@Example.com ', name: 'Dana', role: 'editor' });
    await auth.invite(owner, { email: 'ben@example.com', name: 'Ben', role: 'author' });
    expect((await auth.listUsers(owner)).map(({ email, name, role }) => ({ email, name, role }))).toEqual([
      { email: 'ben@example.com', name: 'Ben', role: 'author' },
      { email: 'dana@example.com', name: 'Dana', role: 'editor' },
    ]);
    // An invitation points at the editor and carries nothing that signs anyone in.
    expect(mailer.sent).toEqual([]);
    expect(mailer.invitations).toEqual([
      { email: 'dana@example.com', name: 'Dana', url: 'https://site.test/admin', siteName: 'Lakeshore Realty' },
      { email: 'ben@example.com', name: 'Ben', url: 'https://site.test/admin', siteName: 'Lakeshore Realty' },
    ]);
  });

  it('adds nobody when the invitation cannot be sent, and says so', async () => {
    mailer.sendInvitation = () => Promise.reject(new Error('The provider said no.'));
    await expect(auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'editor' })).rejects.toMatchObject({
      code: 'conflict',
      message: expect.stringContaining('could not be sent, so nobody was added'),
    });
    expect(await auth.listUsers(owner)).toEqual([]);
  });

  it('says who is on the team by name and role, with no email', async () => {
    const dana = await auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'editor' });
    const ben = await auth.invite(owner, { email: 'ben@example.com', name: 'Ben', role: 'author' });
    expect(await new AuthTeam(database.db).members()).toEqual([
      { id: ben.id, name: 'Ben', role: 'author' },
      { id: dana.id, name: 'Dana', role: 'editor' },
    ]);
  });

  it('refuses anyone but an owner', async () => {
    const editor: Actor = { kind: 'user', id: 'u', role: 'editor' };
    await expect(auth.invite(editor, { email: 'x@example.com', name: 'X', role: 'owner' })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(auth.listUsers(editor)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('refuses an invitation that could not work, and one for someone already here', async () => {
    await expect(auth.invite(owner, { email: 'not-an-address', name: '', role: 'editor' })).rejects.toMatchObject({
      code: 'validation_failed',
      issues: [{ path: ['email'] }, { path: ['name'] }],
    });
    await expect(auth.invite(owner, { email: 'a@example.com', name: 'A', role: 'admin' as never })).rejects.toMatchObject({ issues: [{ path: ['role'] }] });
    await auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'editor' });
    await expect(auth.invite(owner, { email: 'DANA@example.com', name: 'Dana again', role: 'owner' })).rejects.toMatchObject({ code: 'conflict' });
  });
});

describe('changing and removing people', () => {
  it('changes a role, which the next request already sees', async () => {
    const dana = await auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'author' });
    const { cookie } = await open(await auth.createSignInLink('dana@example.com'));
    expect((await auth.authenticate(withCookie(cookie)))?.actor.role).toBe('author');
    expect(await auth.changeRole(owner, dana.id, 'editor')).toMatchObject({ id: dana.id, role: 'editor' });
    expect((await auth.authenticate(withCookie(cookie)))?.actor.role).toBe('editor');
    await expect(auth.changeRole(owner, dana.id, 'admin' as never)).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(auth.changeRole(owner, 'nobody', 'editor')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('removes a person, and signs them out everywhere at once', async () => {
    const dana = await auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'editor' });
    const { cookie } = await open(await auth.createSignInLink('dana@example.com'));
    expect(await auth.authenticate(withCookie(cookie))).not.toBeNull();
    await auth.remove(owner, dana.id);
    expect(await auth.authenticate(withCookie(cookie))).toBeNull();
    expect(await auth.listUsers(owner)).toEqual([]);
    await askForLink('dana@example.com');
    expect(mailer.sent).toEqual([]);
  });

  it('always leaves the site an owner, and nobody removes themselves', async () => {
    const first = await auth.invite(owner, { email: 'first@example.com', name: 'First', role: 'owner' });
    await expect(auth.changeRole(owner, first.id, 'editor')).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('only owner') });
    await expect(auth.remove(owner, first.id)).rejects.toMatchObject({ code: 'conflict' });
    const second = await auth.invite(owner, { email: 'second@example.com', name: 'Second', role: 'owner' });
    const asFirst: Actor = { kind: 'user', id: first.id, role: 'owner' };
    await expect(auth.remove(asFirst, first.id)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('yourself') });
    await auth.remove(asFirst, second.id);
    expect((await auth.listUsers(owner)).map((user) => user.email)).toEqual(['first@example.com']);
  });

  it('refuses anyone but an owner', async () => {
    const dana = await auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'editor' });
    const editor: Actor = { kind: 'user', id: dana.id, role: 'editor' };
    await expect(auth.changeRole(editor, dana.id, 'owner')).rejects.toMatchObject({ code: 'forbidden' });
    await expect(auth.remove(editor, dana.id)).rejects.toMatchObject({ code: 'forbidden' });
  });
});

describe('names and profiles', () => {
  const photo = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==';

  it('lets an owner rename someone, and the invitation names who sent it', async () => {
    const first = await auth.invite(owner, { email: 'first@example.com', name: 'Maya', role: 'owner' });
    const asMaya: Actor = { kind: 'user', id: first.id, role: 'owner' };
    const dana = await auth.invite(asMaya, { email: 'dana@example.com', name: 'Dana', role: 'editor' });
    expect(mailer.invitations.at(-1)).toMatchObject({ email: 'dana@example.com', invitedBy: 'Maya' });
    expect(await auth.rename(owner, dana.id, '  Dana   Whitfield ')).toMatchObject({ id: dana.id, name: 'Dana Whitfield' });
    await expect(auth.rename(owner, dana.id, '<b>x</b>')).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(auth.rename({ kind: 'user', id: dana.id, role: 'editor' }, dana.id, 'Me')).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('keeps each person\'s own name and photo, which the session then carries', async () => {
    const dana = await auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'author' });
    const asDana: Actor = { kind: 'user', id: dana.id, role: 'author' };
    expect(await auth.profile(asDana)).toEqual({ id: dana.id, email: 'dana@example.com', name: 'Dana', role: 'author' });
    expect(await auth.updateProfile(asDana, { name: 'Dana W.', image: photo })).toMatchObject({ name: 'Dana W.', image: photo });
    const { cookie } = await open(await auth.createSignInLink('dana@example.com'));
    expect((await auth.authenticate(withCookie(cookie)))?.user).toMatchObject({ name: 'Dana W.', image: photo });
    expect(await auth.updateProfile(asDana, { image: null })).not.toHaveProperty('image');
    // Checked by what it holds: a PNG's bytes called a JPEG, or anything else, is refused.
    await expect(auth.updateProfile(asDana, { image: photo.replace('image/png', 'image/jpeg') })).rejects.toMatchObject({ issues: [{ path: ['image'] }] });
    await expect(auth.updateProfile(asDana, { image: 'data:image/svg+xml;base64,PHN2Zz4=' })).rejects.toMatchObject({ issues: [{ path: ['image'] }] });
    await expect(auth.profile({ kind: 'agent', id: 't1', role: 'editor' } as unknown as Actor)).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('changes an address only once a link sent to it is opened by the same person', async () => {
    const dana = await auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'editor' });
    const ben = await auth.invite(owner, { email: 'ben@example.com', name: 'Ben', role: 'editor' });
    const asDana: Actor = { kind: 'user', id: dana.id, role: 'editor' };
    await expect(auth.askEmailChange(asDana, 'ben@example.com')).rejects.toMatchObject({ code: 'conflict' });
    await expect(auth.askEmailChange(asDana, 'nope')).rejects.toMatchObject({ code: 'validation_failed' });
    await auth.askEmailChange(asDana, ' Dana@New.Example ');
    const mail = mailer.emailChanges.at(-1);
    expect(mail).toMatchObject({ email: 'dana@new.example', name: 'Dana', expiresInMinutes: 30 });
    const token = new URL(mail?.url ?? '').searchParams.get('email') ?? '';
    expect(mail?.url.startsWith(`${ORIGIN}/admin/profile?email=`)).toBe(true);
    expect((await auth.profile(asDana)).email).toBe('dana@example.com');
    // Someone else holding the link changes nothing.
    await expect(auth.confirmEmailChange({ kind: 'user', id: ben.id, role: 'editor' }, token)).rejects.toMatchObject({ code: 'conflict' });
    expect(await auth.confirmEmailChange(asDana, token)).toMatchObject({ email: 'dana@new.example' });
    await expect(auth.confirmEmailChange(asDana, token)).rejects.toMatchObject({ code: 'conflict' });
    // The new address is the one a sign-in link goes to.
    await askForLink('dana@new.example');
    expect(mailer.sent.at(-1)?.email).toBe('dana@new.example');
  });

  it('works only the latest link, and none after half an hour', async () => {
    const dana = await auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'editor' });
    const asDana: Actor = { kind: 'user', id: dana.id, role: 'editor' };
    await auth.askEmailChange(asDana, 'one@example.com');
    const first = new URL(mailer.emailChanges.at(-1)?.url ?? '').searchParams.get('email') ?? '';
    await auth.askEmailChange(asDana, 'two@example.com');
    await expect(auth.confirmEmailChange(asDana, first)).rejects.toMatchObject({ code: 'conflict' });
    const second = new URL(mailer.emailChanges.at(-1)?.url ?? '').searchParams.get('email') ?? '';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 31 * 60_000);
    try {
      await expect(auth.confirmEmailChange(asDana, second)).rejects.toMatchObject({ code: 'conflict' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('signing in by email link', () => {
  beforeEach(async () => {
    await auth.invite(owner, { email: 'dana@example.com', name: 'Dana', role: 'editor' });
  });

  it('emails an invited person a link that signs them in with their role', async () => {
    expect((await askForLink('dana@example.com')).status).toBe(200);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ email: 'dana@example.com', name: 'Dana', expiresInMinutes: 10, siteName: 'Lakeshore Realty' });
    expect(mailer.sent[0]?.url.startsWith(`${ORIGIN}/api/cms/auth/magic-link/verify?token=`)).toBe(true);

    const opened = await open(mailer.sent[0]?.url ?? '');
    expect(opened.location).toBe(`${ORIGIN}/admin`);
    const session = await auth.authenticate(withCookie(opened.cookie));
    expect(session).toMatchObject({ user: { email: 'dana@example.com', name: 'Dana' }, actor: { kind: 'user', role: 'editor' } });
    expect(session?.actor.id).toBe(session?.user.id);
  });

  it('shows someone as only invited until the first link they use', async () => {
    const invited = async () => (await auth.listUsers(owner)).map(({ name, hasSignedIn }) => ({ name, hasSignedIn }));
    expect(await invited()).toEqual([{ name: 'Dana', hasSignedIn: false }]);
    // Asking for a link is not signing in: anyone can type an address.
    await askForLink('dana@example.com');
    expect(await invited()).toEqual([{ name: 'Dana', hasSignedIn: false }]);
    await open(mailer.sent[0]?.url ?? '');
    expect(await invited()).toEqual([{ name: 'Dana', hasSignedIn: true }]);
  });

  it('sends a stranger nothing, and answers them the same way', async () => {
    const known = await askForLink('dana@example.com');
    const stranger = await askForLink('stranger@example.com');
    expect([stranger.status, await stranger.text()]).toEqual([known.status, await known.text()]);
    expect(mailer.sent.map((mail) => mail.email)).toEqual(['dana@example.com']);
    expect(await database.db.select().from(authUser)).toHaveLength(1);
  });

  it('emails one address three links in ten minutes and no more, and answers as before', async () => {
    const answers = [];
    for (let asked = 0; asked < 5; asked += 1) answers.push((await askForLink('Dana@example.com')).status);
    expect(answers).toEqual([200, 200, 200, 200, 200]);
    expect(mailer.sent).toHaveLength(3);
  });

  it('answers a known address like a stranger when the email cannot be sent', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mailer.sendSignInLink = () => Promise.reject(new Error('The mail service is down.'));
    const known = await askForLink('dana@example.com');
    const stranger = await askForLink('stranger@example.com');
    expect([known.status, await known.text()]).toEqual([stranger.status, await stranger.text()]);
    expect(logged).toHaveBeenCalledOnce();
    logged.mockRestore();
  });

  it('takes as long to answer a stranger as someone invited', async () => {
    auth = make({ answerAfterMs: 120 });
    const timed = async (email: string) => {
      const started = Date.now();
      await askForLink(email);
      return Date.now() - started;
    };
    expect(await timed('stranger@example.com')).toBeGreaterThanOrEqual(115);
    expect(await timed('dana@example.com')).toBeGreaterThanOrEqual(115);
  });

  it('makes a link that works once, and keeps its token unreadable', async () => {
    await askForLink('dana@example.com');
    const url = mailer.sent[0]?.url ?? '';
    const token = new URL(url).searchParams.get('token') ?? '';
    expect(JSON.stringify(await database.db.select().from(authVerification))).not.toContain(token);

    const first = await open(url);
    expect(await auth.authenticate(withCookie(first.cookie))).not.toBeNull();
    const second = await open(url);
    expect(second.cookie === '' ? null : await auth.authenticate(withCookie(second.cookie))).toBeNull();
    expect(second.location).toContain('error=');
  });

  it('keeps the session in a cookie scripts cannot read and other sites cannot send', async () => {
    await askForLink('dana@example.com');
    const { raw } = await open(mailer.sent[0]?.url ?? '');
    expect(raw).toContain('httponly');
    expect(raw).toContain('samesite=lax');
    expect(raw).toContain('secure');
  });

  it('has no session without a cookie, with a made-up one, or after signing out', async () => {
    expect(await auth.authenticate(withCookie(''))).toBeNull();
    expect(await auth.authenticate(withCookie('__Secure-better-auth.session_token=made-up.signature'))).toBeNull();

    await askForLink('dana@example.com');
    const { cookie } = await open(mailer.sent[0]?.url ?? '');
    const out = await auth.handle(
      withCookie(cookie, '/api/cms/auth/sign-out', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: '{}' }),
    );
    expect(out.status).toBe(200);
    expect(await auth.authenticate(withCookie(cookie))).toBeNull();
    expect(await database.db.select().from(authSession)).toHaveLength(0);
  });

  it('does not let a signed-in person change their own role', async () => {
    await askForLink('dana@example.com');
    const { cookie } = await open(mailer.sent[0]?.url ?? '');
    await auth.handle(
      withCookie(cookie, '/api/cms/auth/update-user', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ role: 'owner' }) }),
    );
    expect((await auth.authenticate(withCookie(cookie)))?.actor.role).toBe('editor');
  });

  it('never sends a link that would carry the person to another site afterwards', async () => {
    for (const callbackURL of ['https://evil.test/collect', '//evil.test', '/\\evil.test']) {
      await auth.handle(
        new Request(`${ORIGIN}/api/cms/auth/sign-in/magic-link`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN },
          body: JSON.stringify({ email: 'dana@example.com', callbackURL }),
        }),
      );
    }
    expect(mailer.sent).toEqual([]);
  });

  it('has no way to sign up or to sign in with a password', async () => {
    const post = (path: string, body: unknown) =>
      auth.handle(new Request(`${ORIGIN}/api/cms/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body) }));
    const signUp = await post('/sign-up/email', { email: 'new@example.com', password: 'correct horse battery', name: 'New' });
    const signIn = await post('/sign-in/email', { email: 'dana@example.com', password: 'correct horse battery' });
    expect(signUp.ok).toBe(false);
    expect(signIn.ok).toBe(false);
    expect(await database.db.select().from(authUser)).toHaveLength(1);
  });
});

describe('the first owner', () => {
  it('is created with a link that signs them in without any email', async () => {
    const { user, link } = await auth.createFirstOwner({ email: 'maya@example.com', name: 'Maya' });
    expect(user).toMatchObject({ email: 'maya@example.com', role: 'owner' });
    expect(mailer.sent).toEqual([]);
    const { cookie, location } = await open(link);
    expect(location).toBe(`${ORIGIN}/admin`);
    expect((await auth.authenticate(withCookie(cookie)))?.actor).toEqual({ kind: 'user', id: user.id, role: 'owner' });
  });

  it('cannot be created once anyone exists, so the link cannot take a site over', async () => {
    await auth.createFirstOwner({ email: 'maya@example.com', name: 'Maya' });
    await expect(auth.createFirstOwner({ email: 'mallory@example.com', name: 'Mallory' })).rejects.toMatchObject({ code: 'conflict' });
    expect(await auth.listUsers(owner)).toHaveLength(1);
  });

  it('makes a link only for someone who exists', async () => {
    await expect(auth.createSignInLink('nobody@example.com')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('the setup screen', () => {
  const CODE = 'plum-harbor-1937-lantern';
  const setUp = (body: unknown, init: { origin?: string; type?: string; path?: string } = {}) =>
    auth.handle(
      new Request(`${ORIGIN}/api/cms/auth${init.path ?? '/setup'}`, {
        method: 'POST',
        headers: { 'content-type': init.type ?? 'application/json', origin: init.origin ?? ORIGIN },
        body: JSON.stringify(body),
      }),
    );
  const cookieOf = (response: Response) => response.headers.getSetCookie().map((set) => set.split(';')[0]).join('; ');

  beforeEach(() => {
    auth = make({ setupCodes: [CODE, SECRET] });
  });

  it('makes whoever holds the setup code the first owner, and signs them in on the spot, with no email', async () => {
    expect(await auth.needsFirstOwner()).toBe(true);
    const response = await setUp({ code: ` ${CODE} `, name: ' Maya  Lin ', email: ' Maya@Example.com ' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ user: { email: 'maya@example.com', name: 'Maya Lin' } });
    const session = await auth.authenticate(withCookie(cookieOf(response)));
    expect(session?.actor).toMatchObject({ kind: 'user', role: 'owner' });
    expect(mailer.sent).toEqual([]);
    expect(await auth.needsFirstOwner()).toBe(false);
    // Signed in by the link they never saw, which marks their address as theirs.
    expect((await auth.listUsers(owner))[0]).toMatchObject({ hasSignedIn: true });
  });

  it('takes the site\'s secret as the code too', async () => {
    expect((await setUp({ code: SECRET, name: 'Maya', email: 'maya@example.com' })).status).toBe(200);
  });

  it('shuts for good once anyone can sign in, whatever code is given', async () => {
    await auth.createFirstOwner({ email: 'maya@example.com', name: 'Maya' });
    const response = await setUp({ code: CODE, name: 'Mallory', email: 'mallory@example.com' });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'conflict' } });
    expect(response.headers.getSetCookie()).toEqual([]);
    expect(await auth.listUsers(owner)).toHaveLength(1);
  });

  it('makes only one owner when two people set the site up at the same moment', async () => {
    const answers = await Promise.all([
      setUp({ code: CODE, name: 'Maya', email: 'maya@example.com' }),
      setUp({ code: CODE, name: 'Ben', email: 'ben@example.com' }),
      auth.createFirstOwner({ email: 'cli@example.com', name: 'Cli' }).then(() => 'made', () => 'refused'),
    ]);
    const statuses = answers.map((answer) => (typeof answer === 'string' ? answer : answer.status));
    expect(statuses.filter((status) => status === 200 || status === 'made')).toHaveLength(1);
    expect(await auth.listUsers(owner)).toHaveLength(1);
  });

  it('refuses a wrong code on its field, signs nobody in, and stops trying after ten wrong ones', async () => {
    const wrong = await setUp({ code: 'not-the-code-at-all', name: 'Mallory', email: 'mallory@example.com' });
    expect(wrong.status).toBe(422);
    expect(await wrong.json()).toMatchObject({ error: { code: 'validation_failed', issues: [{ path: ['code'] }] } });
    expect(wrong.headers.getSetCookie()).toEqual([]);
    for (let tries = 1; tries < 10; tries += 1) await setUp({ code: `wrong-${tries}-xxxxxxxx`, name: 'Mallory', email: 'mallory@example.com' });
    // Even the right one now waits, so a guesser cannot go on.
    const held = await setUp({ code: CODE, name: 'Maya', email: 'maya@example.com' });
    expect(held.status).toBe(429);
    expect(await auth.needsFirstOwner()).toBe(true);
  });

  it('is shut when the site was given no code long enough to be safe', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    auth = make({ setupCodes: ['short', undefined, ''] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('shorter than 12 characters'));
    expect(await auth.takesSetupCode()).toBe(false);
    const response = await setUp({ code: 'short', name: 'Maya', email: 'maya@example.com' });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { message: expect.stringContaining('npx velocity-cms owner') } });
    warn.mockRestore();
  });

  it('keeps the rules of a change: JSON, from the site\'s own pages, small', async () => {
    expect((await setUp({ code: CODE, name: 'Maya', email: 'maya@example.com' }, { origin: 'https://evil.test' })).status).toBe(403);
    expect((await setUp({ code: CODE, name: 'Maya', email: 'maya@example.com' }, { type: 'text/plain' })).status).toBe(415);
    expect((await setUp({ code: CODE, name: 'x'.repeat(5000), email: 'maya@example.com' })).status).toBe(413);
    expect((await auth.handle(new Request(`${ORIGIN}/api/cms/auth/setup`))).status).toBe(405);
    expect(await auth.needsFirstOwner()).toBe(true);
  });

  it('names what is wrong with the name or the address', async () => {
    const response = await setUp({ code: CODE, name: 'Maya', email: 'maya' });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: { issues: [{ path: ['email'] }] } });
  });

  describe('signing in with the code while no email is sent', () => {
    const signIn = (body: unknown) => setUp(body, { path: '/setup/sign-in' });

    it('signs an owner in, since no link can reach them', async () => {
      auth = make({ setupCodes: [CODE], sendsEmail: async () => false });
      await auth.createFirstOwner({ email: 'maya@example.com', name: 'Maya' });
      const response = await signIn({ code: CODE, email: 'Maya@example.com' });
      expect(response.status).toBe(200);
      expect((await auth.authenticate(withCookie(cookieOf(response))))?.actor).toMatchObject({ role: 'owner' });
      expect(mailer.sent).toEqual([]);
    });

    it('signs in owners only, and only with the right code', async () => {
      auth = make({ setupCodes: [CODE], sendsEmail: async () => false });
      await auth.createFirstOwner({ email: 'maya@example.com', name: 'Maya' });
      await auth.invite(owner, { email: 'ben@example.com', name: 'Ben', role: 'editor' });
      expect((await signIn({ code: CODE, email: 'ben@example.com' })).status).toBe(422);
      expect((await signIn({ code: 'not-the-code-at-all', email: 'maya@example.com' })).status).toBe(422);
    });

    it('signs nobody in once the site sends email', async () => {
      auth = make({ setupCodes: [CODE], sendsEmail: async () => true });
      await auth.createFirstOwner({ email: 'maya@example.com', name: 'Maya' });
      const response = await signIn({ code: CODE, email: 'maya@example.com' });
      expect(response.status).toBe(403);
      expect(response.headers.getSetCookie()).toEqual([]);
    });
  });
});

describe('with the API', () => {
  it('lets the API act as whoever is signed in, with their role', async () => {
    const cms = createCms({ entries: new InMemoryEntryRepository(), types: new InMemorySchemaRepository() });
    const api = new CmsApi({ cms, authenticator: auth });
    await cms.schema.create(owner, { key: 'posts', kind: 'collection', label: { en: 'Posts' }, fields: [] });
    await auth.invite(owner, { email: 'priya@example.com', name: 'Priya', role: 'author' });
    const { cookie } = await open(await auth.createSignInLink('priya@example.com'));

    expect((await api.handle(withCookie('', '/api/cms/content-types'))).status).toBe(401);
    expect(await (await api.handle(withCookie(cookie))).json()).toMatchObject({ user: { email: 'priya@example.com', name: 'Priya' } });

    const json = { 'content-type': 'application/json', origin: ORIGIN };
    const created = await api.handle(withCookie(cookie, '/api/cms/entries', { method: 'POST', headers: json, body: JSON.stringify({ type: 'posts', slug: 'hello', data: {} }) }));
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: string };
    // An author may write, but not publish.
    const published = await api.handle(withCookie(cookie, `/api/cms/entries/${id}/publish`, { method: 'POST', headers: json, body: JSON.stringify({ expectedRevision: 1 }) }));
    expect(published.status).toBe(403);
  });
});

describe('setting up', () => {
  it('refuses a secret too short to be safe, and an origin that is not an address', () => {
    expect(() => make({ secret: 'short' })).toThrow(AuthSetupError);
    expect(() => make({ origin: 'example.com' })).toThrow(AuthSetupError);
  });

  it('mounts wherever the site puts it, and lands links on the editor\'s own address', async () => {
    auth = make({ basePath: '/cms/auth', adminPath: '/studio', linkLifetimeMinutes: 30 });
    const { link } = await auth.createFirstOwner({ email: 'maya@example.com', name: 'Maya' });
    expect(link.startsWith(`${ORIGIN}/cms/auth/magic-link/verify?token=`)).toBe(true);
    expect((await open(link)).location).toBe(`${ORIGIN}/studio`);
  });
});

describe('a public demo', () => {
  it('signs its shared person in as themselves, marked, and keeps people, tokens and the account out of their reach', async () => {
    const demo = make({ demoPerson: ' Visitor@Demo.invalid ' });
    await demo.invite(owner, { email: 'maya@example.com', name: 'Maya', role: 'owner' });
    await demo.invite(owner, { email: 'visitor@demo.invalid', name: 'Demo', role: 'owner' });
    const link = await demo.createSignInLink('visitor@demo.invalid');
    const response = await demo.handle(new Request(link, { redirect: 'manual' }));
    const cookie = response.headers.getSetCookie().map((set) => set.split(';')[0]).join('; ');
    const session = await demo.authenticate(withCookie(cookie));
    expect(session).toMatchObject({ user: { email: 'visitor@demo.invalid', demo: true }, actor: { role: 'owner', demo: true } });
    const visitor = session?.actor as Actor;

    // They see who is here, by name, but only their own address.
    expect((await demo.listUsers(visitor)).map(({ email, name }) => ({ email, name }))).toEqual([
      { email: 'visitor@demo.invalid', name: 'Demo' },
      { email: HIDDEN_IN_DEMO, name: 'Maya' },
    ]);
    const maya = (await demo.listUsers(owner)).find((person) => person.name === 'Maya');
    for (const refused of [
      demo.invite(visitor, { email: 'friend@example.com', name: 'Friend', role: 'editor' }),
      demo.changeRole(visitor, maya?.id ?? '', 'author'),
      demo.rename(visitor, maya?.id ?? '', 'Someone'),
      demo.remove(visitor, maya?.id ?? ''),
      demo.updateProfile(visitor, { name: 'Renamed' }),
      demo.askEmailChange(visitor, 'mine@example.com'),
      demo.createToken(visitor, { name: 'Agent', role: 'editor', publish: true, personalData: false, days: 30 }),
    ]) {
      await expect(refused).rejects.toBeInstanceOf(DemoRefusedError);
    }
    expect(mailer.invitations.map((sent) => sent.email)).not.toContain('friend@example.com');
    expect((await demo.listUsers(owner)).find((person) => person.name === 'Maya')?.role).toBe('owner');

    // Anyone else on the demo is not marked.
    const other = await demo.authenticate(withCookie((await open(await demo.createSignInLink('maya@example.com'))).cookie));
    expect(other?.actor.demo).toBeUndefined();
  });
});
