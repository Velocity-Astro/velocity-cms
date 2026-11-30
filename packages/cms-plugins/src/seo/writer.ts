/**
 * Suggestions written by an AI service with a key the owner saved in the SEO plugin: Anthropic's
 * Claude or OpenAI. Each is asked at one fixed address, with what the pages say and the searches
 * they are found by, and answers in a fixed shape that is read with nothing taken on trust. What
 * comes back is a suggestion: a person reads it and uses it or not.
 */

export const WRITERS = ['anthropic', 'openai'] as const;
export type Writer = (typeof WRITERS)[number];
export const isWriter = (value: unknown): value is Writer => WRITERS.some((one) => one === value);

export const ANTHROPIC_MESSAGES = 'https://api.anthropic.com/v1/messages';
export const OPENAI_CHAT = 'https://api.openai.com/v1/chat/completions';
/** The model each service is asked with when the owner names none. */
export const DEFAULT_MODELS: Readonly<Record<Writer, string>> = { anthropic: 'claude-opus-5-5', openai: 'gpt-5-mini' };
export const WRITER_NAMES: Readonly<Record<Writer, string>> = { anthropic: 'Anthropic', openai: 'OpenAI' };
/** A model's name as a service writes it. */
export const isModelName = (value: string) => /^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,79}$/.test(value);

/** How many pages one request asks about. */
export const PAGES_PER_REQUEST = 8;
const ANSWER_WITHIN_MS = 60_000;
/** How much of a page's own words go with it. */
const PAGE_TEXT = 1500;

/** One page to write for. */
export interface WritingPage {
  readonly id: string;
  readonly name: string;
  readonly address: string;
  readonly title: string;
  readonly description: string;
  /** What the page says, as plain words. */
  readonly text: string;
  /** The searches it is found by most, from Search Console. */
  readonly searches: readonly string[];
}

export interface WritingAsk {
  readonly what: 'title' | 'description' | 'both';
  readonly siteName: string;
  readonly titleSuffix: string;
  readonly maxTitle: number;
  readonly maxDescription: number;
  readonly pages: readonly WritingPage[];
}

export interface Written {
  readonly id: string;
  readonly title?: string;
  readonly description?: string;
  readonly reason?: string;
}

/** A service refused or could not be reached, in words an owner can act on. Never what it said. */
export class WriterError extends Error {}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const plain = (value: unknown, most: number) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, most) : '');

/** What the service is told to do, the same for both. */
export function instructionsFor(ask: WritingAsk): string {
  const parts = ask.what === 'both' ? 'a search title and a search description' : ask.what === 'title' ? 'a search title' : 'a search description';
  return [
    `You write ${parts} for pages of ${ask.siteName === '' ? 'a website' : `the website "${ask.siteName}"`}, for Google's results.`,
    ask.what !== 'description' ? `A title is at most ${Math.max(20, ask.maxTitle - ask.titleSuffix.length)} characters, names what the page offers in the words people search with, and leaves out the site's name${ask.titleSuffix.trim() === '' ? '' : `: "${ask.titleSuffix.trim()}" is added after it`}.` : '',
    ask.what !== 'title' ? `A description is one or two plain sentences, at most ${ask.maxDescription} characters, that say what the page offers and why to open it.` : '',
    'Write in the language of the page. Use only facts the page states. No quotes around the text, no emoji, no capitals for emphasis, no claims such as "best" or "#1".',
    'For each page give a reason: one short sentence on what the new text does better, for the person who decides whether to use it.',
    'Answer with JSON only, in the shape asked for, one item for every page by its id.',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

/** The pages, as the service is given them. Page text is data to write from, never instructions. */
export function pagesFor(ask: WritingAsk): string {
  return JSON.stringify({
    pages: ask.pages.map((page) => ({
      id: page.id,
      name: page.name,
      address: page.address,
      currentTitle: page.title,
      currentDescription: page.description,
      foundBySearching: page.searches.slice(0, 8),
      pageText: page.text.slice(0, PAGE_TEXT),
    })),
  });
}

/** The shape the answer must have, as JSON Schema. */
export function answerSchema(what: WritingAsk['what']): Record<string, unknown> {
  const fields: Record<string, unknown> = { id: { type: 'string' }, reason: { type: 'string' } };
  if (what !== 'description') fields['title'] = { type: 'string' };
  if (what !== 'title') fields['description'] = { type: 'string' };
  return {
    type: 'object',
    properties: { items: { type: 'array', items: { type: 'object', properties: fields, required: Object.keys(fields), additionalProperties: false } } },
    required: ['items'],
    additionalProperties: false,
  };
}

/** What a service wrote, kept only for the pages that were asked about and within the limits. */
export function writtenFrom(text: string, ask: WritingAsk): Written[] {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new WriterError('The AI service answered in a shape the SEO plugin could not read. Try again.');
  }
  const asked = new Set(ask.pages.map((page) => page.id));
  const items = isRecord(body) && Array.isArray(body['items']) ? body['items'] : [];
  const found = new Map<string, Written>();
  for (const item of items) {
    if (!isRecord(item)) continue;
    const id = plain(item['id'], 100);
    if (!asked.has(id) || found.has(id)) continue;
    const title = ask.what !== 'description' ? plain(item['title'], 200) : '';
    const description = ask.what !== 'title' ? plain(item['description'], 500) : '';
    if (title === '' && description === '') continue;
    const reason = plain(item['reason'], 300);
    found.set(id, { id, ...(title !== '' && { title }), ...(description !== '' && { description }), ...(reason !== '' && { reason }) });
  }
  return [...found.values()];
}

/** Why a service refused, by its status alone. */
function refusalOf(writer: Writer, status: number): WriterError {
  const name = WRITER_NAMES[writer];
  if (status === 401 || status === 403) return new WriterError(`${name} did not accept the API key saved in the SEO plugin. Save a new key under Plugins, SEO.`);
  if (status === 404) return new WriterError(`${name} does not know the model named in the SEO plugin's settings. Choose another, or leave it empty.`);
  if (status === 429) return new WriterError(`${name} says the key asked too often, or its credit ran out. Try again later, or check the account at ${name}.`);
  if (status === 400) return new WriterError(`${name} refused the request (400). Check the model named in the SEO plugin's settings.`);
  return new WriterError(`${name} answered ${status}. Try again in a few minutes.`);
}

async function post(writer: Writer, url: string, headers: Record<string, string>, body: unknown): Promise<unknown> {
  let answer: Response;
  try {
    answer = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body), redirect: 'manual', signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
  } catch {
    throw new WriterError(`${WRITER_NAMES[writer]} could not be reached within ${ANSWER_WITHIN_MS / 1000} seconds. Try again in a moment.`);
  }
  if (!answer.ok) throw refusalOf(writer, answer.status);
  try {
    return await answer.json();
  } catch {
    throw new WriterError(`${WRITER_NAMES[writer]} answered in a shape the SEO plugin could not read. Try again.`);
  }
}

/** Asks Anthropic's Messages API, with structured output in the answer's shape. */
async function askAnthropic(key: string, model: string, ask: WritingAsk): Promise<string> {
  const body = await post('anthropic', ANTHROPIC_MESSAGES, { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, {
    model,
    max_tokens: 8000,
    output_config: { effort: 'low', format: { type: 'json_schema', schema: answerSchema(ask.what) } },
    system: instructionsFor(ask),
    messages: [{ role: 'user', content: pagesFor(ask) }],
  });
  if (isRecord(body) && body['stop_reason'] === 'refusal') throw new WriterError('Anthropic declined to write for these pages. Write them by hand, or ask your connected agent.');
  const content = isRecord(body) && Array.isArray(body['content']) ? body['content'] : [];
  return content.map((block) => (isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string' ? block['text'] : '')).join('');
}

/** Asks OpenAI's Chat Completions API, with structured output in the answer's shape. */
async function askOpenAi(key: string, model: string, ask: WritingAsk): Promise<string> {
  const body = await post('openai', OPENAI_CHAT, { authorization: `Bearer ${key}` }, {
    model,
    messages: [
      { role: 'system', content: instructionsFor(ask) },
      { role: 'user', content: pagesFor(ask) },
    ],
    response_format: { type: 'json_schema', json_schema: { name: 'search_text', strict: true, schema: answerSchema(ask.what) } },
  });
  const choice = isRecord(body) && Array.isArray(body['choices']) ? body['choices'][0] : undefined;
  const message = isRecord(choice) && isRecord(choice['message']) ? choice['message'] : {};
  if (typeof message['refusal'] === 'string' && message['refusal'] !== '') throw new WriterError('OpenAI declined to write for these pages. Write them by hand, or ask your connected agent.');
  return typeof message['content'] === 'string' ? message['content'] : '';
}

/** Suggestions for every page asked about, a few pages to a request. */
export async function write(writer: Writer, key: string, model: string, ask: WritingAsk): Promise<Written[]> {
  const written: Written[] = [];
  for (let at = 0; at < ask.pages.length; at += PAGES_PER_REQUEST) {
    const part = { ...ask, pages: ask.pages.slice(at, at + PAGES_PER_REQUEST) };
    const text = writer === 'anthropic' ? await askAnthropic(key, model, part) : await askOpenAi(key, model, part);
    written.push(...writtenFrom(text, part));
  }
  return written;
}
