/**
 * What the page beside the editor's form runs: the page's side of the conversation with the
 * editor. It is sent to the browser as text (`PREVIEW_BRIDGE_SCRIPT`), so the function must stand
 * alone: its argument only, no imports and nothing from this file.
 *
 * It is in parts, each a few functions that close over the same page:
 *
 * - messaging: what the page and the editor say to each other, and to nobody else
 * - marks: which section, and which field of it, an element of the page belongs to, or which
 *   part every page shows (a header, a footer: `data-cms-part`) and which field of its page
 * - layer: outlines drawn above the page, so nothing of the template's own markup is changed
 * - tools: a small bar on the section the pointer is in (move, copy, remove), a button at each
 *   of its edges that adds a section there, and a button on a picture or a link the editor can
 *   change, all in the layer and all said to the editor, which makes the change
 * - events: what a pointer over the page and a click on it mean
 * - typing: words typed straight into a field on the page, said to the editor as they are typed
 * - scroll: the page stays where it was when it is drawn again
 *
 * A template says what is what with two attributes: `data-cms-section` holds a section's id, and
 * `data-cms-field` inside it holds a field's place in the section, as keys (`title`,
 * `items.0.text`). A page with no field marks still works: a section that says what it holds
 * (`data-cms-values`, a list of place and words) has its fields found by what they show, so a
 * template whose blocks hand their words to components of its own needs no mark on each. A mark
 * the template wrote always comes first, and a click that finds no field chooses the section.
 *
 * Words can be typed on the page only where the editor says a field holds plain words and the page
 * shows them exactly as they are held: the one run of text that shows them is changed, and nothing
 * else of the element can be.
 *
 * The layer's look is set from script, which a page's content rules allow where a style written
 * into the page would not be.
 */
export function previewBridge(page: Window & typeof globalThis): void {
  if (page.parent === page) return;
  const doc = page.document;
  const origin = page.location.origin;
  const SOURCE = 'velocity-cms';

  // Messaging.
  const say = (message: Record<string, unknown>): void => page.parent.postMessage({ source: SOURCE, ...message }, origin);

  // Motion.
  // The page shares the editor's one thread, and a page that moves (a looping animation, a canvas
  // drawn every frame, a script that runs on each frame) takes much of it all the time: every key
  // typed in the form waits behind it. So while the person types, in the form or on the page, the
  // page's motion waits: its animations are paused where they are, and what its scripts ask to run
  // at the next frame is kept until the typing stops (`QUIET_MS`), when everything goes on from
  // where it was. Nothing of the page is changed, and a press or a turn of the wheel on the page
  // lets it move again at once, so a page that scrolls with a script of its own still scrolls.
  const QUIET_MS = 1200;
  const nextFrame = page.requestAnimationFrame.bind(page);
  const dropFrame = page.cancelAnimationFrame.bind(page);
  // What the page asked for while it waited, by the number it was answered with.
  const waitingFrames = new Map<number, FrameRequestCallback>();
  let waitingNumber = 0;
  let stopped: Animation[] = [];
  let holding = false;
  let quiet = 0;
  const moveAgain = (): void => {
    page.clearTimeout(quiet);
    if (!holding) return;
    holding = false;
    for (const animation of stopped) if (animation.playState === 'paused') animation.play();
    stopped = [];
    const asked = [...waitingFrames.values()];
    waitingFrames.clear();
    if (asked.length > 0)
      nextFrame((time) => {
        for (const callback of asked) callback(time);
      });
  };
  const hold = (): void => {
    page.clearTimeout(quiet);
    quiet = page.setTimeout(moveAgain, QUIET_MS);
    if (holding) return;
    holding = true;
    stopped = typeof doc.getAnimations === 'function' ? doc.getAnimations().filter((animation) => animation.playState === 'running') : [];
    for (const animation of stopped) animation.pause();
  };
  page.requestAnimationFrame = (callback: FrameRequestCallback): number => {
    if (!holding) return nextFrame(callback);
    // Numbers below zero, which the browser never answers with, so each is known for what it is.
    waitingNumber -= 1;
    waitingFrames.set(waitingNumber, callback);
    return waitingNumber;
  };
  page.cancelAnimationFrame = (handle: number): void => {
    if (handle < 0) waitingFrames.delete(handle);
    else dropFrame(handle);
  };
  for (const sign of ['pointerdown', 'wheel', 'touchstart']) page.addEventListener(sign, moveAgain, { capture: true, passive: true });
  // Words typed on the page are typing too.
  doc.addEventListener('beforeinput', hold, { capture: true, passive: true });

  // Marks.
  interface Mark {
    readonly element: HTMLElement;
    readonly section: string;
    readonly field?: string;
  }
  const isElement = (target: unknown): target is Element => typeof target === 'object' && target !== null && (target as Node).nodeType === 1;
  // What a section's fields were found to be by what they show: nothing is written on the page.
  const guessed = new WeakMap<Element, string>();
  const guesses = new WeakMap<Element, Map<string, HTMLElement>>();
  // The run of text that shows a field's words in an element, where there is exactly such a run.
  const runOf = new WeakMap<Element, Text>();
  // Every run that shows a field, by section and field, so all of them follow what is typed in one.
  const shownIn = new WeakMap<Element, Map<string, Text[]>>();
  const squeeze = (text: string | null): string => (text ?? '').replace(/\s+/g, '');
  // What a section holds itself: a section inside it (a column's) answers for its own.
  // A part every page shows (a header, a footer) holds its fields as a section does, and says
  // which single pages of the CMS they come from (`data-cms-part`). Its mark's section is `PART`
  // and those keys, which no section's id can be, so nothing of a section's is offered on it.
  const HOLDER = '[data-cms-section],[data-cms-part]';
  const PART = 'part:';
  const within = (section: HTMLElement, selector: string): HTMLElement[] =>
    [...section.querySelectorAll<HTMLElement>(selector)].filter((element) => element.closest(HOLDER) === section);
  const guess = (section: HTMLElement): Map<string, HTMLElement> => {
    const known = guesses.get(section);
    if (known) return known;
    const first = new Map<string, HTMLElement>();
    guesses.set(section, first);
    const shows = new Map<string, Text[]>();
    shownIn.set(section, shows);
    let values: unknown;
    try {
      values = JSON.parse(section.dataset['cmsValues'] ?? '[]');
    } catch {
      return first;
    }
    if (!Array.isArray(values)) return first;
    // Each element by all it says (the innermost of those that say the same), and by each run of words in it.
    const whole = new Map<string, HTMLElement[]>();
    const runs = new Map<string, HTMLElement[]>();
    const pictures: HTMLImageElement[] = [];
    const add = (into: Map<string, HTMLElement[]>, text: string, element: HTMLElement): void => {
      if (text === '') return;
      const list = into.get(text) ?? [];
      const last = list[list.length - 1];
      if (last === element) return;
      if (last?.contains(element)) list[list.length - 1] = element;
      else list.push(element);
      into.set(text, list);
    };
    for (const element of within(section, '*')) {
      if (element.closest('script, style, template, noscript')) continue;
      if (element.tagName === 'IMG') pictures.push(element as HTMLImageElement);
      add(whole, squeeze(element.textContent), element);
      for (const node of element.childNodes) if (node.nodeType === 3) add(runs, squeeze(node.nodeValue), element);
    }
    // Fields that say the same words share the elements that show them, in order.
    const wanted = new Map<string, string[]>();
    const sources: [string, string][] = [];
    // Fields held as plain words, by what they say: only those can be typed on the page.
    const plain = new Map<string, string>();
    for (const value of values) {
      if (!Array.isArray(value) || typeof value[0] !== 'string' || typeof value[1] !== 'string') continue;
      const path: string = value[0];
      if (within(section, '[data-cms-field]').some((marked) => marked.dataset['cmsField'] === path)) continue;
      let text: string = value[1];
      if (value[2] === 'html') {
        const holder = doc.createElement('template');
        holder.innerHTML = text;
        text = holder.content.textContent ?? '';
      } else if (text.length > 1 && !/\s/.test(text)) {
        sources.push([path, text]);
      }
      const words = squeeze(text);
      if (words !== '') wanted.set(words, [...(wanted.get(words) ?? []), path]);
      if (value[2] !== 'html') plain.set(path, words);
    }
    const claim = (element: HTMLElement, path: string): boolean => {
      if (!first.has(path)) first.set(path, element);
      if (guessed.has(element)) return false;
      guessed.set(element, path);
      return true;
    };
    for (const [words, paths] of wanted) {
      const elements = whole.get(words) ?? runs.get(words) ?? [];
      elements.forEach((element, at) => {
        const path = paths[Math.min(paths.length - 1, Math.floor((at * paths.length) / elements.length))] ?? '';
        if (!claim(element, path) || plain.get(path) !== words) return;
        const held = [...element.childNodes].filter((node): node is Text => node.nodeType === 3 && squeeze(node.nodeValue) === words);
        const run = held.length === 1 ? held[0] : undefined;
        if (!run) return;
        runOf.set(element, run);
        shows.set(path, [...(shows.get(path) ?? []), run]);
      });
    }
    // A picture is found by its name in its address: a whole part of it, not letters inside a longer name.
    const names = (address: string): string => {
      try {
        return decodeURIComponent(address);
      } catch {
        return address;
      }
    };
    for (const [path, name] of sources) {
      if (first.has(path)) continue;
      for (const picture of pictures) {
        const address = names(picture.getAttribute('src') ?? '');
        const at = address.indexOf(name);
        if (at < 0) continue;
        const before = name.startsWith('/') || at === 0 ? '/' : (address[at - 1] ?? '');
        const after = address[at + name.length] ?? '';
        if ((before === '/' || before === '=') && (after === '' || './?&'.includes(after))) claim(picture, path);
      }
    }
    return first;
  };
  const markOf = (target: unknown): Mark | null => {
    if (!isElement(target)) return null;
    const section = target.closest<HTMLElement>(HOLDER);
    const part = section?.dataset['cmsPart']?.trim();
    const id = section?.dataset['cmsSection'] ?? (part ? `${PART}${part}` : undefined);
    if (!section || !id) return null;
    // Everything inside text being written is that text, whatever was written into it since.
    if (writing?.mark.element.contains(target)) return writing.mark;
    guess(section);
    // A field counts only inside the section the pointer is in, and the nearest one is meant.
    for (let element: Element | null = target; element && element !== section; element = element.parentElement) {
      const path = (element as HTMLElement).dataset?.['cmsField'] ?? guessed.get(element);
      if (path) return { element: element as HTMLElement, section: id, field: path };
    }
    return { element: section, section: id };
  };
  const find = (section: string, field?: string): Mark | null => {
    const found = [...doc.querySelectorAll<HTMLElement>('[data-cms-section]')].find((candidate) => candidate.dataset['cmsSection'] === section);
    if (!found) return null;
    if (field !== undefined) {
      const inner = within(found, '[data-cms-field]').find((candidate) => candidate.dataset['cmsField'] === field) ?? guess(found).get(field);
      if (inner) return { element: inner, section, field };
    }
    return { element: found, section };
  };

  // Layer.
  // The editor's own orange and the ink that goes on it (`--brand-500` and `--brand-ink` in the design
  // system's tokens), written out because the bridge can import nothing. What the editor draws on a
  // page looks like the editor, whatever the page's own colours are.
  const ACCENT = 'oklch(62.5% 0.22 38)';
  const ACCENT_INK = 'oklch(14% 0 0)';
  // The editor may show the page smaller than it is, so a wide page fits a narrow pane. What the
  // editor draws for a pointer (bars and buttons) is then drawn that much larger, so it is the
  // size it always is on the person's screen. `grow` is how much, and a place for such a thing is
  // written with `at`, since the growing takes its place along.
  let grow = 1;
  const at = (px: number): string => `${px / grow}px`;
  const grown: HTMLElement[] = [];
  const grows = <T extends HTMLElement>(element: T): T => {
    grown.push(element);
    if (grow !== 1) element.style.setProperty('zoom', String(grow));
    return element;
  };
  const layer = doc.createElement('div');
  layer.setAttribute('data-cms-layer', '');
  layer.setAttribute('aria-hidden', 'true');
  Object.assign(layer.style, { position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '2147483647' });
  const outline = (name: string, width: string): HTMLElement => {
    const box = doc.createElement('div');
    box.setAttribute('data-cms-outline', name);
    Object.assign(box.style, { position: 'absolute', display: 'none', boxSizing: 'border-box', border: `${width} solid ${ACCENT}`, borderRadius: '4px' });
    layer.append(box);
    return box;
  };
  const boxes = { over: outline('over', '1px'), chosen: outline('chosen', '2px') };
  const marks: { over: Mark | null; chosen: Mark | null } = { over: null, chosen: null };
  const place = (box: HTMLElement, mark: Mark | null): void => {
    // A mark whose element has left the page, or has no size, is not drawn.
    const rect = mark?.element.isConnected ? mark.element.getBoundingClientRect() : null;
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      box.style.display = 'none';
      return;
    }
    Object.assign(box.style, { display: 'block', top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  };
  // Company: who else is working in which section, as the editor says. Each such section is outlined in
  // the design system's colour for what informs (`--info`), with their names on a tab at its top.
  const INFO = 'oklch(59.5% 0.19 260)';
  let company: Record<string, string> = {};
  const companions = new Map<string, { readonly box: HTMLElement; readonly tab: HTMLElement }>();
  const placeCompany = (): void => {
    for (const [id, drawn] of companions) {
      if (company[id] !== undefined) continue;
      drawn.box.remove();
      companions.delete(id);
    }
    for (const [id, names] of Object.entries(company)) {
      const element = [...doc.querySelectorAll<HTMLElement>('[data-cms-section]')].find((section) => section.dataset['cmsSection'] === id);
      let drawn = companions.get(id);
      if (!drawn) {
        const box = doc.createElement('div');
        box.setAttribute('data-cms-company', id);
        Object.assign(box.style, { position: 'absolute', display: 'none', boxSizing: 'border-box', border: `2px solid ${INFO}`, borderRadius: '4px' });
        const tab = grows(doc.createElement('div'));
        Object.assign(tab.style, { position: 'absolute', top: '0', left: '0', maxWidth: '100%', padding: '4px 8px', background: INFO, color: '#fff', font: '600 12px/1.2 system-ui, sans-serif', borderRadius: '0 0 4px 0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' });
        box.append(tab);
        layer.append(box);
        drawn = { box, tab };
        companions.set(id, drawn);
      }
      // Written as text: a name is whatever a person called themselves.
      if (drawn.tab.textContent !== names) drawn.tab.textContent = names;
      place(drawn.box, element ? { element, section: id } : null);
    }
  };
  let placeTools = (): void => undefined;
  const draw = (): void => {
    placeCompany();
    place(boxes.chosen, marks.chosen);
    // One outline is enough where the pointer is over what is chosen.
    place(boxes.over, marks.over && marks.over.element === marks.chosen?.element ? null : marks.over);
    placeTools();
  };
  let waiting = false;
  const redraw = (): void => {
    if (waiting) return;
    waiting = true;
    nextFrame(() => {
      waiting = false;
      draw();
    });
  };
  doc.documentElement.append(layer);
  // Scrolling. While the page scrolls, the layer is put out of sight and nothing on it is placed, and
  // what the pointer is over is looked for only once the scrolling stops (`SCROLL_REST_MS`), when the
  // layer comes back where everything now is. A long page moving under a still pointer would
  // otherwise be searched, and have its styles worked out again, at every frame, and scroll in jumps.
  // A section being dragged, or the sections laid out by name, keep their layer: they follow the page.
  const SCROLL_REST_MS = 150;
  let scrolledAt = -Infinity;
  let scrollRest: number | undefined;
  const afterScroll: { over?: EventTarget | null; at?: { readonly x: number; readonly y: number } } = {};
  const isScrolling = (): boolean => page.performance.now() - scrolledAt < SCROLL_REST_MS;
  let outOfSight = false;
  const scrolled = (): void => {
    scrolledAt = page.performance.now();
    page.clearTimeout(scrollRest);
    scrollRest = page.setTimeout(() => {
      if (outOfSight) {
        outOfSight = false;
        layer.style.removeProperty('visibility');
      }
      const { over, at: where } = afterScroll;
      delete afterScroll.over;
      delete afterScroll.at;
      if (over !== undefined) overAt(over);
      else draw();
      if (where) pointed(where.x, where.y, false);
    }, SCROLL_REST_MS);
    if (drag !== null || stacked !== null) {
      redraw();
      return;
    }
    if (!outOfSight) {
      outOfSight = true;
      layer.style.visibility = 'hidden';
    }
  };
  page.addEventListener('scroll', scrolled, { capture: true, passive: true });
  page.addEventListener('resize', redraw);
  // Pictures arrive and fonts change after the page is drawn, and move what is outlined.
  if (typeof page.ResizeObserver === 'function') new page.ResizeObserver(redraw).observe(doc.documentElement);

  // Typing.
  let typable: Record<string, unknown> = {};
  interface Typing {
    readonly mark: Mark;
    readonly run: Text;
    readonly before: string;
    readonly was: string | null;
    readonly outline: string;
    /** How much of the run, at its start and at its end, is space the template left. */
    readonly lead: number;
    readonly trail: number;
  }
  let typing: Typing | null = null;
  /** The run of text words can be typed into for a mark, where the editor and the page both allow it. */
  const runFor = (mark: Mark | null): Text | null => {
    if (!mark || mark.field === undefined || mark.element.hasAttribute('data-cms-field')) return null;
    const places = typable[mark.section];
    if (!Array.isArray(places) || !places.includes(mark.field)) return null;
    // A button takes a space for a press, and a field of a form is the visitor's to fill.
    if (mark.element.closest('button, input, textarea, select, [contenteditable="false"]')) return null;
    const run = runOf.get(mark.element);
    return run?.isConnected ? run : null;
  };
  // Where the words are in the run being typed into: the space a template leaves around them (before the next words of a heading) is not theirs.
  const wordsAt = (now: Typing): [number, number] => [Math.min(now.lead, now.run.length), Math.max(now.lead, now.run.length - now.trail)];
  // Spaces in a row show as one, so they are held as one; a new line the field already had is kept.
  const wordsOf = (run: Text): string => (run.nodeValue ?? '').replace(/[ \t\u00a0]+/g, ' ').trim();
  const tellWords = (now: Typing): void => {
    const words = wordsOf(now.run);
    const section = now.mark.element.closest('[data-cms-section]');
    // The same field shown elsewhere in the section says the same.
    for (const other of (section && shownIn.get(section)?.get(now.mark.field ?? '')) ?? []) if (other !== now.run && other.isConnected) other.nodeValue = words;
    say({ type: 'words', id: now.mark.section, field: now.mark.field, words });
    redraw();
  };
  const stopTyping = (): void => {
    if (!typing) return;
    const { mark, was, outline } = typing;
    typing = null;
    mark.element.style.outline = outline;
    if (was === null) mark.element.removeAttribute('contenteditable');
    else mark.element.setAttribute('contenteditable', was);
    redraw();
  };
  const startTyping = (mark: Mark, run: Text): void => {
    if (typing?.mark.element === mark.element) return;
    stopTyping();
    stopWriting();
    const text = run.nodeValue ?? '';
    const lead = /^[ \t\n\r]*/.exec(text)?.[0].length ?? 0;
    const trail = lead === text.length ? 0 : (/[ \t\n\r]*$/.exec(text)?.[0].length ?? 0);
    typing = { mark, run, before: text, was: mark.element.getAttribute('contenteditable'), outline: mark.element.style.outline, lead, trail };
    mark.element.setAttribute('contenteditable', 'plaintext-only');
    // A browser that does not know plain text only is given the ordinary kind; what is pasted is made plain below.
    if (mark.element.contentEditable !== 'plaintext-only') mark.element.setAttribute('contenteditable', 'true');
    // The layer's outline says where the typing goes: the browser's own would sit under it.
    mark.element.style.outline = 'none';
    redraw();
  };
  // The element is made ready as the pointer goes down, so the caret lands where it was pressed.
  doc.addEventListener(
    'mousedown',
    (event) => {
      const mark = markOf(event.target);
      const run = runFor(mark);
      if (mark && run) startTyping(mark, run);
      else if (typing && !(isElement(event.target) && typing.mark.element.contains(event.target))) stopTyping();
    },
    true,
  );
  // The caret stays in the run: an arrow or End that would carry it into other words of the element stops at the run's edge.
  doc.addEventListener('selectionchange', () => {
    const selection = page.getSelection();
    if (!typing || !selection || selection.rangeCount === 0 || !typing.run.isConnected) return;
    const { run } = typing;
    const range = selection.getRangeAt(0);
    if (!typing.mark.element.contains(range.commonAncestorContainer)) return;
    const [from, to] = wordsAt(typing);
    const edge = (node: Node, offset: number): number | null => {
      if (node === run) return offset < from ? from : offset > to ? to : null;
      const point = doc.createRange();
      point.setStart(node, offset);
      return point.comparePoint(run, 0) === -1 ? to : from;
    };
    const start = edge(range.startContainer, range.startOffset);
    const end = edge(range.endContainer, range.endOffset);
    if (start === null && end === null) return;
    selection.setBaseAndExtent(run, start ?? range.startOffset, run, end ?? range.endOffset);
  });
  doc.addEventListener('focusout', (event) => {
    if (typing && event.target === typing.mark.element) stopTyping();
  });
  // Only the run of text that shows the field may change: what else the element holds (an icon, other words) stays.
  doc.addEventListener(
    'beforeinput',
    (event) => {
      if (!typing || !isElement(event.target) || !typing.mark.element.contains(event.target)) return;
      const { run } = typing;
      const kind = event.inputType;
      if (kind === 'insertParagraph' || kind === 'insertLineBreak' || kind.startsWith('format') || kind.startsWith('history') || kind === 'insertFromDrop') {
        event.preventDefault();
        return;
      }
      // What the change would touch: as the browser says, or else what is selected.
      const selection = page.getSelection();
      const said: readonly AbstractRange[] = event.getTargetRanges();
      const ranges = said.length > 0 ? said : selection && selection.rangeCount > 0 ? [selection.getRangeAt(0)] : [];
      if (ranges.length !== 1 || !ranges[0]) {
        event.preventDefault();
        return;
      }
      // The part of the words inside it. A change that would reach outside them is kept to them, and one
      // wholly outside (a key pressed before the caret was brought back) is made at their nearest end.
      const [from, to] = wordsAt(typing);
      const within = (node: Node, offset: number): number => {
        if (node === run) return Math.min(to, Math.max(from, offset));
        const point = doc.createRange();
        point.setStart(node, offset);
        return point.comparePoint(run, 0) === -1 ? to : from;
      };
      let start = within(ranges[0].startContainer, ranges[0].startOffset);
      let end = within(ranges[0].endContainer, ranges[0].endOffset);
      // A browser that does not say how much a key would delete says only where the caret is: the reach is worked out here.
      if (start === end && kind.startsWith('delete')) {
        const text = run.data;
        const pair = (at: number): number => (at >= 0 && at < text.length - 1 && text.charCodeAt(at) >= 0xd800 && text.charCodeAt(at) <= 0xdbff ? 2 : 1);
        if (kind.endsWith('Backward')) {
          const word = text.slice(from, start).search(/\S+\s*$/);
          start = kind.includes('Line') ? from : kind.includes('Word') ? from + Math.max(0, word) : Math.max(from, start - pair(start - 2));
        } else if (kind.endsWith('Forward')) {
          const word = /^\s*\S+/.exec(text.slice(end, to))?.[0].length ?? 0;
          end = kind.includes('Line') ? to : kind.includes('Word') ? end + word : Math.min(to, end + pair(end));
        }
      }
      // The change is made here and never by the browser, which would tidy the spaces around the words and take an emptied run away.
      event.preventDefault();
      // What is pasted, or put in place of a word, goes in as plain words on one line.
      const data = kind.startsWith('delete') ? '' : (event.data ?? event.dataTransfer?.getData('text/plain').replace(/\s+/g, ' '));
      if (typeof data !== 'string' || (start === end && data === '')) return;
      // A space typed at either end of the words would be lost among the template's own, so it is one that shows.
      const added = data === ' ' && (start === from || end === to) ? '\u00a0' : data;
      run.replaceData(start, end - start, added);
      selection?.collapse(run, start + added.length);
      tellWords(typing);
    },
    true,
  );
  doc.addEventListener(
    'input',
    (event) => {
      if (typing && isElement(event.target) && typing.mark.element.contains(event.target) && typing.run.isConnected) tellWords(typing);
    },
    true,
  );
  doc.addEventListener(
    'keydown',
    (event) => {
      if (!typing || event.isComposing) return;
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      const now = typing;
      // Escape puts back what the field said when the typing began.
      if (event.key === 'Escape' && now.run.isConnected && now.run.nodeValue !== now.before) {
        now.run.nodeValue = now.before;
        tellWords(now);
      }
      now.mark.element.blur();
      stopTyping();
    },
    true,
  );

  // Writing: text shaped in the editor (paragraphs, bold, links) is written where the page shows
  // it exactly as it is held. The browser does the writing in that one element, the page says
  // what it now holds, and the editor keeps of it only what the format keeps.
  interface Writing {
    readonly mark: Mark;
    readonly before: string;
    readonly was: string | null;
    readonly outline: string;
  }
  let writing: Writing | null = null;
  // The words a link's address is being asked for, while the editor asks.
  let asking: Range | null = null;
  // A link as the field holds it: without what a preview adds to links that stay on the site.
  const withoutPreview = (href: string): string =>
    /^[a-z][a-z0-9+.-]*:/i.test(href) ? href : href.replace(/([?&])preview=[^&#]*(&)?/, (_all, lead: string, more?: string) => (more ? lead : ''));
  const htmlOf = (element: HTMLElement): string => {
    const copy = element.cloneNode(true) as HTMLElement;
    for (const anchor of copy.querySelectorAll('a[href]')) anchor.setAttribute('href', withoutPreview(anchor.getAttribute('href') ?? ''));
    return copy.innerHTML;
  };
  /** The element that shows a field's formatted text exactly as it is held, where the editor lets it be written on the page. */
  const holderFor = (mark: Mark | null): HTMLElement | null => {
    if (!mark || mark.field === undefined || mark.element.hasAttribute('data-cms-field')) return null;
    const places = typable[mark.section];
    if (!Array.isArray(places) || !places.includes(mark.field)) return null;
    const section = mark.element.closest<HTMLElement>('[data-cms-section]');
    if (!section) return null;
    let held: string | null = null;
    try {
      const values: unknown = JSON.parse(section.dataset['cmsValues'] ?? '[]');
      const value = (Array.isArray(values) ? values : []).find((candidate: unknown) => Array.isArray(candidate) && candidate[0] === mark.field && candidate[2] === 'html') as unknown[] | undefined;
      if (typeof value?.[1] === 'string') {
        // Read as a browser reads it, and never drawn: nothing in it runs.
        const read = doc.createElement('template');
        read.innerHTML = value[1];
        held = read.innerHTML;
      }
    } catch {
      return null;
    }
    if (held === null) return null;
    for (let element: HTMLElement | null = mark.element; element && element !== section; element = element.parentElement) {
      if (htmlOf(element) === held) return element.closest('button, input, textarea, select, [contenteditable="false"]') ? null : element;
    }
    return null;
  };
  let placeFormat = (): void => undefined;
  const tellWriting = (now: Writing): void => {
    say({ type: 'words', id: now.mark.section, field: now.mark.field, words: htmlOf(now.mark.element) });
    redraw();
  };
  const stopWriting = (): void => {
    if (!writing) return;
    const { mark, was, outline } = writing;
    writing = null;
    asking = null;
    mark.element.style.outline = outline;
    if (was === null) mark.element.removeAttribute('contenteditable');
    else mark.element.setAttribute('contenteditable', was);
    redraw();
  };
  const startWriting = (mark: Mark): void => {
    if (writing?.mark.element === mark.element) return;
    stopTyping();
    stopWriting();
    writing = { mark, before: mark.element.innerHTML, was: mark.element.getAttribute('contenteditable'), outline: mark.element.style.outline };
    mark.element.setAttribute('contenteditable', 'true');
    mark.element.style.outline = 'none';
    marks.chosen = mark;
    redraw();
  };
  doc.addEventListener(
    'mousedown',
    (event) => {
      if (isElement(event.target) && (layer.contains(event.target) || writing?.mark.element.contains(event.target))) return;
      const mark = markOf(event.target);
      const holder = holderFor(mark);
      if (mark && holder && mark.field !== undefined) startWriting({ element: holder, section: mark.section, field: mark.field });
      else stopWriting();
    },
    true,
  );
  doc.addEventListener('focusout', (event) => {
    // While the editor asks where a link leads, the page is left and come back to.
    if (writing && !asking && event.target === writing.mark.element) stopWriting();
  });
  doc.addEventListener(
    'beforeinput',
    (event) => {
      // Nothing is dragged into the text from elsewhere on the page.
      if (writing && isElement(event.target) && writing.mark.element.contains(event.target) && event.inputType === 'insertFromDrop') event.preventDefault();
    },
    true,
  );
  doc.addEventListener(
    'paste',
    (event) => {
      if (!writing || !isElement(event.target) || !writing.mark.element.contains(event.target)) return;
      // What is pasted goes in as words alone: the markup of wherever it came from stays there.
      event.preventDefault();
      const words = event.clipboardData?.getData('text/plain') ?? '';
      if (words !== '') doc.execCommand('insertText', false, words);
    },
    true,
  );
  doc.addEventListener(
    'input',
    (event) => {
      if (writing && isElement(event.target) && writing.mark.element.contains(event.target)) tellWriting(writing);
    },
    true,
  );
  doc.addEventListener(
    'keydown',
    (event) => {
      if (!writing || event.isComposing || event.key !== 'Escape') return;
      event.preventDefault();
      const now = writing;
      // Escape puts back what the field said when the writing began.
      if (now.mark.element.innerHTML !== now.before) {
        now.mark.element.innerHTML = now.before;
        tellWriting(now);
      }
      stopWriting();
      now.mark.element.blur();
    },
    true,
  );
  doc.addEventListener('selectionchange', () => placeFormat());

  // Undo and redo are the form's: the page says the keys were pressed and takes nothing back
  // itself. Formatted text being written is the browser's to take back, as it is to write.
  doc.addEventListener(
    'keydown',
    (event) => {
      if (writing || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return;
      const key = event.key.toLowerCase();
      const asked = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && event.ctrlKey && !event.shiftKey ? 'redo' : null;
      if (asked === null) return;
      // A field of a form on the page is the visitor's, and the browser's to take back.
      if (!typing && isElement(event.target) && event.target.closest('input, textarea, select, [contenteditable]')) return;
      event.preventDefault();
      if (typing) {
        typing.mark.element.blur();
        stopTyping();
      }
      say({ type: asked });
    },
    true,
  );

  // Saving is the form's too: the page says the keys were pressed, and the browser's own answer
  // to them (saving the page as a file) is stopped. What is being typed is already in the form.
  doc.addEventListener(
    'keydown',
    (event) => {
      if (event.isComposing || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 's') return;
      event.preventDefault();
      say({ type: 'save' });
    },
    true,
  );

  // Tools.
  interface Tools {
    readonly labels: Record<string, unknown>;
    readonly sections: Record<string, { readonly name?: unknown; readonly up?: unknown; readonly down?: unknown; readonly copy?: unknown; readonly add?: unknown; readonly pictures?: unknown; readonly links?: unknown; readonly lists?: unknown; readonly swatches?: unknown; readonly list?: unknown; readonly group?: unknown } | undefined>;
    /** The places inside sections that hold sections of their own, by `<section>:<field>`. */
    readonly slots?: Record<string, { readonly group?: unknown; readonly empty?: unknown; readonly full?: unknown } | undefined>;
  }
  let tools: Tools | null = null;
  // The section the bar is for: the one the pointer was last in, and it stays while the pointer is on the bar itself.
  let tooled: HTMLElement | null = null;
  // Lucide's drawings, as the lines they are made of: the bridge can import nothing.
  const DRAWN: Record<string, readonly string[]> = {
    up: ['m5 12 7-7 7 7', 'M12 19V5'],
    down: ['M12 5v14', 'm19 12-7 7-7-7'],
    duplicate: ['M8 8h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2z', 'M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'],
    remove: ['M3 6h18', 'M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6', 'M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2', 'M10 11v6', 'M14 11v6'],
    add: ['M5 12h14', 'M12 5v14'],
    picture: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0z', 'm21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21'],
    link: ['M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71', 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'],
    bold: ['M6 12h9a4 4 0 0 1 0 8H7a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h7a4 4 0 0 1 0 8'],
    italic: ['M19 4h-9', 'M14 20H5', 'M15 4 9 20'],
    reorder: ['m21 16-4 4-4-4', 'M17 20V4', 'm3 8 4-4 4 4', 'M7 4v16'],
    drag: ['M9 5h.01', 'M9 12h.01', 'M9 19h.01', 'M15 5h.01', 'M15 12h.01', 'M15 19h.01'],
  };
  const drawing = (name: string): SVGElement => {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }))
      svg.setAttribute(key, value);
    for (const line of DRAWN[name] ?? []) {
      const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', line);
      svg.append(path);
    }
    return svg;
  };
  const FONT = 'system-ui, sans-serif';
  /** Where what a site keeps at the top of its window ends (a header that stays as the page scrolls), or 0. */
  const kept = (): number => {
    if (typeof doc.elementFromPoint !== 'function') return 0;
    for (let element = doc.elementFromPoint(page.innerWidth / 2, 2); element && element !== doc.body && element !== doc.documentElement; element = element.parentElement) {
      const position = page.getComputedStyle(element).position;
      if (position !== 'fixed' && position !== 'sticky') continue;
      const rect = element.getBoundingClientRect();
      // Only a strip at the top counts: something that covers the window is no header.
      return rect.top <= 2 && rect.bottom < page.innerHeight / 3 ? rect.bottom : 0;
    }
    return 0;
  };
  const bar = grows(doc.createElement('div'));
  bar.setAttribute('data-cms-tools', '');
  Object.assign(bar.style, {
    position: 'absolute',
    display: 'none',
    alignItems: 'center',
    gap: '2px',
    padding: '4px',
    borderRadius: '8px',
    background: 'CanvasText',
    color: 'Canvas',
    font: `500 12px/1 ${FONT}`,
    boxShadow: '0 4px 12px rgb(0 0 0 / 0.25)',
    pointerEvents: 'auto',
  });
  const grip = doc.createElement('span');
  grip.setAttribute('data-cms-tool', 'drag');
  Object.assign(grip.style, { display: 'grid', placeItems: 'center', width: '20px', height: '28px', cursor: 'grab' });
  grip.append(drawing('drag'));
  bar.append(grip);
  const named = doc.createElement('span');
  Object.assign(named.style, { padding: '0 8px 0 2px', cursor: 'grab', maxWidth: '12rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
  bar.append(named);
  const press = (button: HTMLButtonElement, action: string): void => {
    // The pointer going down must not take the caret from the page or start a selection.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      const id = tooled?.dataset['cmsSection'];
      if (id && !button.disabled) say({ type: 'act', id, action });
    });
  };
  const tool = (action: string): HTMLButtonElement => {
    const button = doc.createElement('button');
    button.type = 'button';
    // The bar is for a pointer: the same things are in the form for a keyboard and a screen reader.
    button.tabIndex = -1;
    button.setAttribute('data-cms-tool', action);
    Object.assign(button.style, { display: 'grid', placeItems: 'center', width: '28px', height: '28px', padding: '0', border: '0', borderRadius: '6px', background: 'transparent', color: 'inherit', cursor: 'pointer' });
    button.append(drawing(action));
    press(button, action);
    bar.append(button);
    return button;
  };
  const buttons = { up: tool('up'), down: tool('down'), duplicate: tool('duplicate'), remove: tool('remove') };
  // Adding is on the bar too, for a section whose edges are off the page.
  const more = doc.createElement('button');
  more.type = 'button';
  more.tabIndex = -1;
  more.setAttribute('data-cms-tool', 'addBelow');
  Object.assign(more.style, { display: 'grid', placeItems: 'center', width: '28px', height: '28px', padding: '0', border: '0', borderRadius: '6px', background: 'transparent', color: 'inherit', cursor: 'pointer' });
  more.append(drawing('add'));
  press(more, 'addAfter');
  bar.append(more);
  // The page's sections by name, to put in another order.
  const sorter = doc.createElement('button');
  sorter.type = 'button';
  sorter.tabIndex = -1;
  sorter.setAttribute('data-cms-tool', 'reorder');
  Object.assign(sorter.style, { display: 'none', placeItems: 'center', width: '28px', height: '28px', padding: '0', border: '0', borderRadius: '6px', background: 'transparent', color: 'inherit', cursor: 'pointer' });
  sorter.append(drawing('reorder'));
  sorter.addEventListener('mousedown', (event) => event.preventDefault());
  sorter.addEventListener('click', () => openStack(null, true, 0));
  bar.append(sorter);
  // Swatches: a look of the section chosen among a few of the site's colours has a dot for each
  // choice on the bar. The page changes nothing: it says which was pressed.
  const dots = doc.createElement('span');
  dots.setAttribute('data-cms-swatches', '');
  Object.assign(dots.style, { display: 'none', alignItems: 'center', gap: '7px', padding: '0 6px 0 10px', marginLeft: '4px', borderLeft: '1px solid color-mix(in srgb, currentColor 25%, transparent)' });
  bar.append(dots);
  // One bar for everything: what can be done to the thing the pointer was last on (a picture, a
  // link, an item of a list) is at its end, in the editor's orange, as the thing's own outline is.
  const forThing = doc.createElement('span');
  forThing.setAttribute('data-cms-about', '');
  Object.assign(forThing.style, { display: 'none', alignItems: 'center', gap: '4px', paddingLeft: '8px', marginLeft: '4px', borderLeft: '1px solid color-mix(in srgb, currentColor 25%, transparent)' });
  bar.append(forThing);
  // A colour and nothing else: a sample is never an address to fetch.
  const COLOUR = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:oklch|oklab|rgb|hsl)\([0-9.%,/ -]+\))$/i;
  let dotted = '';
  const drawDots = (about: { readonly swatches?: unknown }, id: string): void => {
    const sets = Array.isArray(about.swatches) ? (about.swatches as { field?: unknown; name?: unknown; chosen?: unknown; choices?: unknown }[]) : [];
    const key = `${id}:${JSON.stringify(sets)}`;
    if (key === dotted) return;
    dotted = key;
    dots.replaceChildren();
    for (const set of sets) {
      if (typeof set.field !== 'string' || !Array.isArray(set.choices)) continue;
      for (const choice of set.choices as { value?: unknown; name?: unknown; colour?: unknown }[]) {
        if (typeof choice.value !== 'string' || typeof choice.colour !== 'string' || choice.colour.length > 64 || !COLOUR.test(choice.colour)) continue;
        const { field } = set;
        const { value } = choice;
        const dot = doc.createElement('button');
        dot.type = 'button';
        dot.tabIndex = -1;
        dot.setAttribute('data-cms-swatch', `${field}:${value}`);
        dot.title = [word(set.name), word(choice.name)].filter(Boolean).join(': ');
        const isChosen = set.chosen === value;
        if (isChosen) dot.setAttribute('data-cms-chosen', '');
        Object.assign(dot.style, {
          boxSizing: 'border-box',
          width: '18px',
          height: '18px',
          padding: '0',
          borderRadius: '50%',
          border: '1px solid color-mix(in srgb, currentColor 45%, transparent)',
          background: choice.colour,
          outline: isChosen ? `2px solid ${ACCENT}` : 'none',
          outlineOffset: '1px',
          cursor: isChosen ? 'default' : 'pointer',
        });
        dot.addEventListener('mousedown', (event) => event.preventDefault());
        dot.addEventListener('click', () => {
          if (!isChosen) say({ type: 'swatch', id, field, value });
        });
        dots.append(dot);
      }
    }
    dots.style.display = dots.childElementCount > 0 ? 'flex' : 'none';
  };
  const adder = (action: string, acts = true): HTMLButtonElement => {
    const button = grows(doc.createElement('button'));
    button.type = 'button';
    button.tabIndex = -1;
    button.setAttribute('data-cms-tool', action);
    Object.assign(button.style, {
      position: 'absolute',
      display: 'none',
      alignItems: 'center',
      gap: '4px',
      height: '28px',
      padding: '0 12px 0 8px',
      border: '0',
      borderRadius: '14px',
      background: ACCENT,
      color: ACCENT_INK,
      font: `600 12px/1 ${FONT}`,
      boxShadow: '0 4px 12px rgb(0 0 0 / 0.25)',
      transform: 'translate(-50%, -50%)',
      whiteSpace: 'nowrap',
      cursor: 'pointer',
      pointerEvents: 'auto',
    });
    button.append(drawing('add'), doc.createElement('span'));
    if (acts) press(button, action);
    else button.addEventListener('mousedown', (event) => event.preventDefault());
    layer.append(button);
    return button;
  };
  // A line along each edge of the section the bar is on, with the button that adds a section there.
  const seam = (): HTMLElement => {
    const drawn = doc.createElement('div');
    drawn.setAttribute('data-cms-seam', '');
    Object.assign(drawn.style, { position: 'absolute', display: 'none', height: '2px', marginTop: '-1px', background: ACCENT });
    layer.append(drawn);
    return drawn;
  };
  const seams = { addBefore: seam(), addAfter: seam() };
  const adders = { addBefore: adder('addBefore'), addAfter: adder('addAfter') };
  // An empty place inside a section (a column with nothing in it yet) has a button that adds the first.
  const slotOf = (element: HTMLElement): string => element.dataset['cmsSlot'] ?? '';
  const fillers = new Map<string, HTMLButtonElement>();
  const placeFillers = (isShown: boolean): void => {
    const wanted = new Map<string, DOMRect>();
    if (isShown && tools?.slots) {
      for (const slot of doc.querySelectorAll<HTMLElement>('[data-cms-slot]')) {
        const about = tools.slots[slotOf(slot)];
        const rect = slot.getBoundingClientRect();
        if (about?.empty === true && about.full !== true && rect.bottom > 14 && rect.top < page.innerHeight - 14 && rect.width > 0) wanted.set(slotOf(slot), rect);
      }
    }
    for (const [key, button] of fillers) {
      if (wanted.has(key)) continue;
      button.remove();
      fillers.delete(key);
    }
    for (const [key, rect] of wanted) {
      let button = fillers.get(key);
      if (!button) {
        button = adder('fill', false);
        button.setAttribute('data-cms-fill', key);
        button.addEventListener('click', () => {
          const at = key.indexOf(':');
          say({ type: 'slot', id: key.slice(0, at), field: key.slice(at + 1) });
        });
        fillers.set(key, button);
      }
      if (button.lastElementChild) button.lastElementChild.textContent = word(tools?.labels['add']);
      const middle = Math.min(Math.max(rect.top + rect.height / 2, 16), page.innerHeight - 16);
      Object.assign(button.style, { display: 'flex', top: at(middle), left: at(rect.left + rect.width / 2) });
    }
  };
  layer.append(bar);
  const word = (value: unknown): string => (typeof value === 'string' ? value : '');
  // What the editor can change from the page has a button of its own on the bar once the pointer
  // has been on it: a picture, and a link or a button. The pointer may be on something the
  // template lays over it, so it is found by where it is.
  const chip = (name: string): HTMLButtonElement => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.setAttribute('data-cms-tool', name);
    Object.assign(button.style, {
      display: 'none',
      alignItems: 'center',
      gap: '6px',
      height: '28px',
      padding: '0 10px 0 8px',
      border: '0',
      borderRadius: '6px',
      background: ACCENT,
      color: ACCENT_INK,
      font: `600 12px/1 ${FONT}`,
      whiteSpace: 'nowrap',
      cursor: 'pointer',
    });
    button.append(drawing(name), doc.createElement('span'));
    button.addEventListener('mousedown', (event) => event.preventDefault());
    forThing.append(button);
    return button;
  };
  let pictured: Mark | null = null;
  const pictureBox = outline('picture', '2px');
  const linkBox = outline('link', '2px');
  const changer = chip('picture');
  changer.addEventListener('click', () => {
    if (pictured?.field !== undefined) say({ type: 'picture', id: pictured.section, field: pictured.field });
  });
  let linked: Mark | null = null;
  const linker = chip('link');
  linker.addEventListener('click', () => {
    if (linked?.field !== undefined) say({ type: 'link', id: linked.section, field: linked.field });
  });
  // Of those that lie over one another, the smallest is the one meant.
  const smallestAt = (marks: readonly Mark[], x: number, y: number): Mark | null => {
    let found: Mark | null = null;
    let least = Infinity;
    for (const mark of marks) {
      const rect = mark.element.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      const size = rect.width * rect.height;
      if (size < least) [found, least] = [mark, size];
    }
    return found;
  };
  const pictureAt = (x: number, y: number): Mark | null => {
    const id = tooled?.dataset['cmsSection'] ?? '';
    const paths = tools?.sections[id]?.pictures;
    if (!tooled || !Array.isArray(paths)) return null;
    return smallestAt(
      paths.flatMap((path) => {
        const mark = typeof path === 'string' ? find(id, path) : null;
        return mark?.field === undefined ? [] : [mark];
      }),
      x,
      y,
    );
  };
  // A link shows no words of its own: it is found by where it leads. Two addresses that lead to
  // one place read the same here, whatever a preview added to one and however it ends.
  const leadsTo = (href: unknown): string | null => {
    if (typeof href !== 'string' || href === '') return null;
    try {
      const to = new URL(href, page.location.href);
      to.searchParams.delete('preview');
      return `${to.origin}${to.pathname.replace(/\/$/, '')}${to.search}${to.hash}`;
    } catch {
      return null;
    }
  };
  // Where the site found each link to an entry to lead, by `<type>:<entry>`: it says so beside this script.
  let leads: Record<string, unknown> | null = null;
  const linksIn = new WeakMap<Element, { readonly said: string; readonly found: Mark[] }>();
  const linksOf = (section: HTMLElement, id: string, paths: readonly unknown[]): readonly Mark[] => {
    const said = paths.join('\n');
    const known = linksIn.get(section);
    if (known?.said === said) return known.found;
    const found: Mark[] = [];
    linksIn.set(section, { said, found });
    const held = new Map<string, string>();
    try {
      if (leads === null) {
        const table: unknown = JSON.parse(doc.querySelector('script[data-cms-links]')?.textContent ?? '{}');
        leads = typeof table === 'object' && table !== null ? (table as Record<string, unknown>) : {};
      }
      const values: unknown = JSON.parse(section.dataset['cmsValues'] ?? '[]');
      for (const value of Array.isArray(values) ? values : []) {
        if (Array.isArray(value) && typeof value[0] === 'string' && typeof value[1] === 'string') held.set(value[0], value[1]);
      }
    } catch {
      return found;
    }
    // Fields that lead to the same place share the links that go there, in order.
    const wanted = new Map<string, string[]>();
    for (const path of paths) {
      if (typeof path !== 'string') continue;
      const entry = held.get(`${path}.kind`) === 'entry' ? `${held.get(`${path}.type`) ?? ''}:${held.get(`${path}.entry`) ?? ''}` : null;
      const to = leadsTo(entry === null ? (held.get(`${path}.href`) ?? held.get(path)) : leads?.[entry]);
      if (to !== null) wanted.set(to, [...(wanted.get(to) ?? []), path]);
    }
    const going = new Map<string, HTMLElement[]>();
    for (const anchor of within(section, 'a[href]')) {
      const to = leadsTo(anchor.getAttribute('href'));
      if (to !== null && wanted.has(to)) going.set(to, [...(going.get(to) ?? []), anchor]);
    }
    for (const [to, fields] of wanted) {
      const anchors = going.get(to) ?? [];
      anchors.forEach((element, at) => {
        const field = fields[Math.min(fields.length - 1, Math.floor((at * fields.length) / anchors.length))];
        if (field !== undefined) found.push({ element, section: id, field });
      });
    }
    return found;
  };
  const linkAt = (x: number, y: number): Mark | null => {
    const id = tooled?.dataset['cmsSection'] ?? '';
    const paths = tools?.sections[id]?.links;
    return tooled && Array.isArray(paths) ? smallestAt(linksOf(tooled, id, paths), x, y) : null;
  };
  // Words chosen in text being written have a bar of their own: bold, italic, link. The browser
  // shapes the words; where a link leads is asked of the editor, which has the words to ask with.
  const formatBar = grows(doc.createElement('div'));
  formatBar.setAttribute('data-cms-format', '');
  Object.assign(formatBar.style, {
    position: 'absolute',
    display: 'none',
    alignItems: 'center',
    gap: '2px',
    padding: '2px',
    borderRadius: '8px',
    background: 'CanvasText',
    color: 'Canvas',
    boxShadow: '0 4px 12px rgb(0 0 0 / 0.25)',
    pointerEvents: 'auto',
  });
  const chosenWords = (): Range | null => {
    const selection = page.getSelection();
    if (!writing || !selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    return writing.mark.element.contains(range.commonAncestorContainer) ? range : null;
  };
  const formatTool = (name: string, label: string, press: (now: Writing, range: Range) => void): HTMLButtonElement => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.setAttribute('data-cms-format-tool', name);
    button.setAttribute('data-cms-label', label);
    Object.assign(button.style, { display: 'grid', placeItems: 'center', width: '28px', height: '28px', padding: '0', border: '0', borderRadius: '6px', background: 'transparent', color: 'inherit', cursor: 'pointer' });
    button.append(drawing(name));
    // The pointer going down must not take the chosen words away.
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      const range = chosenWords();
      if (writing && range) press(writing, range);
    });
    formatBar.append(button);
    return button;
  };
  const shape = (command: string, value?: string): void => {
    if (!writing) return;
    doc.execCommand(command, false, value);
    tellWriting(writing);
  };
  formatTool('bold', 'bold', () => shape('bold'));
  formatTool('italic', 'italic', () => shape('italic'));
  formatTool('link', 'textLink', (now, range) => {
    const start = isElement(range.startContainer) ? range.startContainer : range.startContainer.parentElement;
    const anchor = start?.closest('a[href]');
    asking = range.cloneRange();
    say({ type: 'linkAsk', id: now.mark.section, field: now.mark.field, href: anchor && now.mark.element.contains(anchor) ? withoutPreview(anchor.getAttribute('href') ?? '') : '' });
    placeFormat();
  });
  layer.append(formatBar);
  /** The editor's answer to where a link leads: an address, nothing to take the link away, or `null` to leave it. */
  const answerLink = (href: unknown): void => {
    const range = asking;
    asking = null;
    if (!writing || !range) return;
    writing.mark.element.focus();
    const selection = page.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    if (href === '') shape('unlink');
    else if (typeof href === 'string') shape('createLink', href);
    placeFormat();
  };
  placeFormat = (): void => {
    const range = asking ? null : chosenWords();
    if (!range) {
      formatBar.style.display = 'none';
      return;
    }
    for (const button of formatBar.querySelectorAll<HTMLButtonElement>('button')) button.title = word(tools?.labels[button.getAttribute('data-cms-label') ?? '']);
    const rect = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : (writing?.mark.element.getBoundingClientRect() ?? null);
    if (!rect) return;
    // Above the chosen words, and under them where the page ends above.
    Object.assign(formatBar.style, { display: 'flex', top: at(rect.top >= 40 * grow ? rect.top - 36 * grow : rect.bottom + 6), left: at(Math.max(rect.left, 4)) });
  };

  // One item of a list (a card, a row of a menu) has a small bar of its own: earlier, later, copy,
  // remove. An item is what holds everything found for its fields and nothing of another item's.
  interface Item extends Mark {
    readonly list: string;
    readonly at: number;
    readonly count: number;
    readonly full: boolean;
  }
  const itemsIn = new WeakMap<Element, { readonly said: string; readonly found: Item[] }>();
  const itemsOf = (section: HTMLElement, id: string): readonly Item[] => {
    const about = tools?.sections[id];
    const lists: readonly unknown[] = Array.isArray(about?.lists) ? about.lists : [];
    const links: readonly unknown[] = Array.isArray(about?.links) ? about.links : [];
    const said = JSON.stringify([lists, links]);
    const known = itemsIn.get(section);
    if (known?.said === said) return known.found;
    const found: Item[] = [];
    itemsIn.set(section, { said, found });
    // Every element known to show a field, by the field's place.
    const shown: [string, HTMLElement][] = [...guess(section)];
    for (const marked of within(section, '[data-cms-field]')) shown.push([marked.dataset['cmsField'] ?? '', marked]);
    for (const link of linksOf(section, id, links)) shown.push([link.field ?? '', link.element]);
    for (const list of lists) {
      if (typeof list !== 'object' || list === null) continue;
      const { field, count, full } = list as { readonly field?: unknown; readonly count?: unknown; readonly full?: unknown };
      if (typeof field !== 'string' || typeof count !== 'number') continue;
      const held = new Map<number, HTMLElement[]>();
      for (const [path, element] of shown) {
        if (!path.startsWith(`${field}.`)) continue;
        const at = Number(path.slice(field.length + 1).split('.')[0]);
        if (Number.isInteger(at) && at >= 0 && at < count) held.set(at, [...(held.get(at) ?? []), element]);
      }
      for (const [at, elements] of held) {
        let element = elements[0];
        if (!element) continue;
        while (element !== section && !elements.every((inner) => element?.contains(inner)) && element.parentElement) element = element.parentElement;
        // As far out as it goes without taking in another item, so the whole card is the item.
        const others = [...held].filter(([other]) => other !== at).flatMap(([, theirs]) => theirs);
        if (others.some((other) => element?.contains(other))) continue;
        while (others.length > 0 && element.parentElement && element.parentElement !== section && !others.some((other) => element?.parentElement?.contains(other))) element = element.parentElement;
        if (element !== section) found.push({ element, section: id, field: `${field}.${at}`, list: field, at, count, full: full === true });
      }
    }
    return found;
  };
  let itemed: Item | null = null;
  /** Where the item the bar is about will be on the page drawn next. */
  let next: number | undefined;
  /** What the bar was on when the page was last drawn: it is on it again, with no move of the pointer. */
  let again: { readonly id: string; readonly list?: string; readonly at?: number } | null = null;
  let forget = (): void => undefined;
  const itemAt = (x: number, y: number): Item | null => {
    const id = tooled?.dataset['cmsSection'] ?? '';
    if (!tooled || !tools) return null;
    const items = itemsOf(tooled, id);
    const mark = smallestAt(items, x, y);
    return items.find((item) => item.element === mark?.element && item.field === mark.field) ?? null;
  };
  const itemBox = outline('item', '2px');
  itemBox.style.borderStyle = 'dashed';
  const itemBar = doc.createElement('div');
  itemBar.setAttribute('data-cms-item-tools', '');
  Object.assign(itemBar.style, { display: 'none', alignItems: 'center', gap: '0', padding: '0 2px', height: '28px', boxSizing: 'border-box', borderRadius: '6px', background: ACCENT, color: ACCENT_INK });
  const itemTool = (action: string): HTMLButtonElement => {
    const button = doc.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.setAttribute('data-cms-item-tool', action);
    Object.assign(button.style, { display: 'grid', placeItems: 'center', width: '26px', height: '26px', padding: '0', border: '0', borderRadius: '6px', background: 'transparent', color: 'inherit', cursor: 'pointer' });
    button.append(drawing(action));
    button.addEventListener('mousedown', (event) => event.preventDefault());
    button.addEventListener('click', () => {
      if (!itemed || button.disabled) return;
      // Where the item will be once the page is drawn again, so the bar is still about it.
      next = action === 'remove' ? undefined : itemed.at + (action === 'up' ? -1 : action === 'down' ? 1 : 0);
      say({ type: 'item', id: itemed.section, field: itemed.list, at: itemed.at, action });
    });
    itemBar.append(button);
    return button;
  };
  const itemButtons = { up: itemTool('up'), down: itemTool('down'), duplicate: itemTool('duplicate'), remove: itemTool('remove') };
  forThing.append(itemBar);
  const placeItem = (): void => {
    const rect = shownRect(itemed);
    if (!rect || !tools || !itemed) {
      itemBar.style.display = 'none';
      itemBox.style.display = 'none';
      return;
    }
    place(itemBox, itemed);
    // Items side by side are moved sideways, and the arrows say so.
    const beside = itemsOf(tooled ?? itemed.element, itemed.section).find((other) => other.list === itemed?.list && other.at !== itemed.at);
    const sideways = beside !== undefined && Math.abs(beside.element.getBoundingClientRect().top - rect.top) < rect.height / 2;
    const able = { up: itemed.at > 0, down: itemed.at < itemed.count - 1, duplicate: !itemed.full, remove: true };
    for (const action of ['up', 'down', 'duplicate', 'remove'] as const) {
      const button = itemButtons[action];
      button.title = word(tools.labels[`item${action.charAt(0).toUpperCase()}${action.slice(1)}`]);
      button.disabled = !able[action];
      button.style.opacity = able[action] ? '1' : '0.4';
      button.style.cursor = able[action] ? 'pointer' : 'default';
      if (action === 'up' || action === 'down') (button.firstElementChild as SVGElement | null)?.style.setProperty('transform', sideways ? 'rotate(-90deg)' : 'none');
    }
    itemBar.style.display = 'flex';
  };
  const shownRect = (mark: Mark | null): DOMRect | null => {
    const rect = !typing && !writing && !drag?.moved && mark?.element.isConnected ? mark.element.getBoundingClientRect() : null;
    return !rect || !tools || rect.bottom <= 0 || rect.top >= page.innerHeight || (rect.width === 0 && rect.height === 0) ? null : rect;
  };
  const placeChips = (): void => {
    const picture = shownRect(pictured);
    changer.style.display = picture && tools ? 'flex' : 'none';
    if (picture && tools && changer.lastElementChild) changer.lastElementChild.textContent = word(tools.labels['picture']);
    place(pictureBox, picture ? pictured : null);
    const link = shownRect(linked);
    linker.style.display = link && tools ? 'flex' : 'none';
    if (link && tools && linker.lastElementChild) linker.lastElementChild.textContent = word(tools.labels['link']);
    place(linkBox, link ? linked : null);
    placeItem();
    forThing.style.display = changer.style.display === 'none' && linker.style.display === 'none' && itemBar.style.display === 'none' ? 'none' : 'flex';
    placeFormat();
  };
  // What the bar is about stays as it was while the pointer travels: over nothing, and across
  // other things on its way to the bar. It turns to another thing once the pointer rests on it.
  const REST = 140;
  let resting: number | undefined;
  const sameThing = (one: Mark | null, other: Mark | null): boolean => one?.element === other?.element && one?.field === other?.field;
  const pointed = (x: number, y: number, isNow: boolean): void => {
    page.clearTimeout(resting);
    resting = undefined;
    const picture = pictureAt(x, y);
    const link = linkAt(x, y);
    const item = itemAt(x, y);
    if (!picture && !link && !item) return;
    // Less of the same thing (the card, off its picture) is no reason to take a button away.
    if ((!picture || sameThing(picture, pictured)) && (!link || sameThing(link, linked)) && (!item || sameThing(item, itemed))) return;
    const turn = (): void => {
      resting = undefined;
      pictured = picture;
      linked = link;
      itemed = item;
      placeTools();
    };
    if (isNow || (!pictured && !linked && !itemed)) turn();
    else resting = page.setTimeout(turn, REST);
  };
  forget = (): void => {
    page.clearTimeout(resting);
    resting = undefined;
    pictured = null;
    linked = null;
    itemed = null;
  };
  doc.addEventListener(
    'mousemove',
    (event) => {
      // On the layer's own buttons, what they are for stays as it was.
      if (isElement(event.target) && layer.contains(event.target)) {
        page.clearTimeout(resting);
        resting = undefined;
        return;
      }
      if (isScrolling()) {
        afterScroll.at = { x: event.clientX, y: event.clientY };
        return;
      }
      pointed(event.clientX, event.clientY, false);
    },
    true,
  );
  placeTools = (): void => {
    placeChips();
    placeFillers(!typing && !writing && !drag?.moved);
    const hide = (): void => {
      bar.style.display = 'none';
      adders.addBefore.style.display = 'none';
      adders.addAfter.style.display = 'none';
      seams.addBefore.style.display = 'none';
      seams.addAfter.style.display = 'none';
    };
    // While words are typed, nothing sits over them.
    const section = typing || writing || drag?.moved ? null : tooled?.isConnected ? tooled : null;
    const about = section && tools?.sections[section.dataset['cmsSection'] ?? ''];
    if (!section || !tools || !about) return hide();
    const rect = section.getBoundingClientRect();
    if (rect.bottom <= 0 || rect.top >= page.innerHeight || (rect.width === 0 && rect.height === 0)) return hide();
    named.textContent = word(about.name);
    drawDots(about, section.dataset['cmsSection'] ?? '');
    const able: Record<keyof typeof buttons, boolean> = { up: about.up === true, down: about.down === true, duplicate: about.copy === true, remove: true };
    for (const action of ['up', 'down', 'duplicate', 'remove'] as const) {
      const button = buttons[action];
      button.title = word(tools.labels[action]);
      button.disabled = !able[action];
      button.style.opacity = able[action] ? '1' : '0.4';
      button.style.cursor = able[action] ? 'pointer' : 'default';
    }
    // At the section's top corner, and at the top of the page while the section's own top is above it:
    // under what the site keeps there, so the bar never covers the site's own header.
    sorter.title = word(tools.labels['reorder']);
    sorter.style.display = word(about.list) === '' && pageOrder().length > 1 ? 'grid' : 'none';
    more.title = word(tools.labels['addAfter']);
    more.style.display = about.add === true ? 'grid' : 'none';
    Object.assign(bar.style, { display: 'flex', top: at(Math.min(Math.max(rect.top, kept()) + 12 * grow, Math.max(rect.bottom - 44 * grow, 0))), left: 'auto', right: at(Math.max(page.innerWidth - rect.right, 0) + 12 * grow) });
    // A bar wider than the room to its left (a narrow column) starts at the page's edge instead.
    if (bar.offsetWidth > 0 && bar.getBoundingClientRect().left < 4) Object.assign(bar.style, { left: at(4), right: 'auto' });
    for (const [action, edge] of [['addBefore', rect.top], ['addAfter', rect.bottom]] as const) {
      const button = adders[action];
      // An edge that is off the page, or a page that takes no more sections, has no button.
      const shown = about.add === true && edge >= 14 && edge <= page.innerHeight - 14;
      button.style.display = shown ? 'flex' : 'none';
      Object.assign(seams[action].style, { display: shown ? 'block' : 'none', top: `${edge}px`, left: `${rect.left}px`, width: `${rect.width}px` });
      if (!shown) continue;
      if (button.lastElementChild) button.lastElementChild.textContent = word(tools.labels['add']);
      button.title = word(tools.labels[action]);
      Object.assign(button.style, { top: at(edge), left: at(rect.left + rect.width / 2) });
    }
  };

  // Dragging a section by its bar: a line shows where it would land, and letting go says so to the editor.
  const line = doc.createElement('div');
  line.setAttribute('data-cms-drop', '');
  Object.assign(line.style, { position: 'absolute', display: 'none', left: '0', right: '0', height: '4px', marginTop: '-2px', borderRadius: '2px', background: ACCENT, boxShadow: '0 0 0 1px Canvas' });
  layer.append(line);
  interface Drag {
    readonly id: string;
    readonly from: number;
    x: number;
    y: number;
    /** The place inside a section it would land in, where that is not the place it is in. */
    into: string | undefined;
    /** The section it would land before, or `null` for after the last; `undefined` where it would not move. */
    before: string | null | undefined;
    moved: boolean;
  }
  let drag: Drag | null = null;
  const movable = (): HTMLElement[] => [...doc.querySelectorAll<HTMLElement>('[data-cms-section]')].filter((section) => tools?.sections[section.dataset['cmsSection'] ?? ''] !== undefined);
  const aim = (): void => {
    if (!drag) return;
    const { id, x, y } = drag;
    const all = movable();
    const listOf = (section: HTMLElement): string => word(tools?.sections[section.dataset['cmsSection'] ?? '']?.list);
    const home = word(tools?.sections[id]?.list);
    const group = word(tools?.sections[id]?.group);
    const dragged = all.find((section) => section.dataset['cmsSection'] === id);
    // It lands among the sections it is with, or in another place the pointer is over that takes
    // the same blocks: the smallest such place, and never one inside the section itself.
    let into = home;
    let place: DOMRect | undefined;
    for (const slot of doc.querySelectorAll<HTMLElement>('[data-cms-slot]')) {
      const about = tools?.slots?.[slotOf(slot)];
      if (!about || about.group !== group || dragged?.contains(slot) || (slotOf(slot) !== home && about.full === true)) continue;
      const rect = slot.getBoundingClientRect();
      if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) continue;
      if (place && place.width * place.height <= rect.width * rect.height) continue;
      into = slotOf(slot);
      place = rect;
    }
    const sections = all.filter((section) => listOf(section) === into);
    const at = sections.findIndex((section) => {
      const rect = section.getBoundingClientRect();
      return y < rect.top + rect.height / 2;
    });
    const target = at < 0 ? undefined : sections[at];
    const own = sections.findIndex((section) => section.dataset['cmsSection'] === id);
    const to = at < 0 ? sections.length : at;
    // Before itself, or before the one after it, is where it is already.
    const stays = into === home && (own < 0 || to === own || to === own + 1);
    drag.before = stays ? undefined : (target?.dataset['cmsSection'] ?? null);
    drag.into = into === home ? undefined : into;
    const last = sections[sections.length - 1];
    const beside = target?.getBoundingClientRect() ?? last?.getBoundingClientRect() ?? place;
    const edge = target ? target.getBoundingClientRect().top : (last?.getBoundingClientRect().bottom ?? (place ? place.top + 2 : 0));
    // Across the page for the page's own sections, and as wide as its neighbours inside a section.
    const across = into === '' || !beside ? { left: '0', right: '0', width: 'auto' } : { left: `${beside.left}px`, right: 'auto', width: `${beside.width}px` };
    Object.assign(line.style, { display: stays ? 'none' : 'block', top: `${Math.min(Math.max(edge, 2), page.innerHeight - 2)}px`, ...across });
  };
  const endDrag = (drop: boolean): void => {
    if (!drag) return;
    const { id, before, into, moved } = drag;
    drag = null;
    line.style.display = 'none';
    Object.assign(layer.style, { pointerEvents: 'none', cursor: '' });
    if (drop && moved && before !== undefined) say({ type: 'move', id, before, ...(into !== undefined && { into }) });
    draw();
  };
  // Near the top or the bottom of the page, it scrolls to bring the rest within reach.
  const creep = (): void => {
    if (!drag) return;
    const by = drag.y < 72 ? -14 : drag.y > page.innerHeight - 72 ? 14 : 0;
    if (by !== 0 && drag.moved) {
      page.scrollBy(0, by);
      aim();
    }
    page.setTimeout(creep, 16);
  };
  for (const handle of [grip, named]) {
    handle.addEventListener('mousedown', (event) => {
      const id = tooled?.dataset['cmsSection'];
      if (event.button !== 0 || !id || movable().length < 2) return;
      event.preventDefault();
      drag = { id, from: event.clientY, x: event.clientX, y: event.clientY, into: undefined, before: undefined, moved: false };
      // The layer takes the pointer while it drags, so nothing on the page answers to it.
      Object.assign(layer.style, { pointerEvents: 'auto', cursor: 'grabbing' });
      page.setTimeout(creep, 16);
    });
  }
  doc.addEventListener(
    'mousemove',
    (event) => {
      if (!drag) return;
      drag.x = event.clientX;
      drag.y = event.clientY;
      // A few pixels of give, so a press that was only a press moves nothing.
      if (Math.abs(drag.y - drag.from) > 4) drag.moved = true;
      // A section of the page itself is moved among the page's sections by name.
      if (drag.moved && word(tools?.sections[drag.id]?.list) === '') {
        const { id } = drag;
        endDrag(false);
        openStack(id, false, event.clientY);
        return;
      }
      if (drag.moved) aim();
    },
    true,
  );
  doc.addEventListener('mouseup', () => endDrag(true), true);
  doc.documentElement.addEventListener('mouseleave', () => endDrag(false));
  doc.addEventListener(
    'keydown',
    (event) => {
      if (drag && event.key === 'Escape') endDrag(false);
    },
    true,
  );

  // Moving a section of the page itself. A page is long and a section is tall, so where a dragged
  // one would land cannot be seen on the page: the page gives way to its sections by name, one
  // short row each. The one held follows the pointer, a thick line with its name shows where it
  // would land, and letting go says so to the editor. The same rows, opened from the bar, stay
  // open: a row is dragged, or sent one place earlier or later.
  interface Stack {
    order: string[];
    /** Opened from the bar: it stays open after a move. */
    readonly stays: boolean;
    held: string | null;
    from: number;
    y: number;
    moved: boolean;
  }
  interface StackWords {
    readonly names: Record<string, string>;
    readonly title: string;
    readonly done: string;
    readonly up: string;
    readonly down: string;
  }
  const ROW = 44;
  const STEP = 50;
  let stacked: Stack | null = null;
  let stackWords: StackWords = { names: {}, title: '', done: '', up: '', down: '' };
  let shift = 0;
  const stackKey = `velocity-cms:stack:${page.location.pathname}`;
  const pageOrder = (): string[] => movable().filter((section) => word(tools?.sections[section.dataset['cmsSection'] ?? '']?.list) === '').map((section) => section.dataset['cmsSection'] ?? '');
  const stack = doc.createElement('div');
  stack.setAttribute('data-cms-stack', '');
  Object.assign(stack.style, { position: 'absolute', inset: '0', display: 'none', overflow: 'hidden', background: 'rgb(14 14 16 / 0.82)', backdropFilter: 'blur(6px)', color: '#fff', font: `500 14px/1 ${FONT}`, pointerEvents: 'auto', userSelect: 'none' });
  // The rows are as large on the person's screen as the bar is, so their places are counted in their own size.
  const column = grows(doc.createElement('div'));
  Object.assign(column.style, { position: 'absolute', top: '0', left: '50%', width: 'min(26rem, calc(100% - 32px))' });
  stack.append(column);
  layer.append(stack);
  const headOf = (now: Stack): number => (now.stays ? 56 : 0);
  /** Which row the held one would land before: as many as there are rows for after the last. */
  const landing = (now: Stack): number => Math.min(Math.max(Math.round(((now.y - shift) / grow - headOf(now)) / STEP), 0), now.order.length);
  const drawStack = (): void => {
    const now = stacked;
    stack.style.display = now ? 'block' : 'none';
    if (!now) return;
    const head = headOf(now);
    const dragging = now.held !== null && now.moved;
    const own = now.held === null ? -1 : now.order.indexOf(now.held);
    const to = landing(now);
    column.replaceChildren();
    Object.assign(column.style, { height: `${head + now.order.length * STEP}px`, transform: `translate(-50%, ${shift / grow}px)` });
    if (now.stays) {
      const top = doc.createElement('div');
      Object.assign(top.style, { position: 'absolute', top: '0', left: '0', right: '0', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', font: `600 15px/1 ${FONT}` });
      const title = doc.createElement('span');
      title.textContent = stackWords.title;
      const done = doc.createElement('button');
      done.type = 'button';
      done.tabIndex = -1;
      done.setAttribute('data-cms-stack-done', '');
      done.textContent = stackWords.done;
      Object.assign(done.style, { height: '32px', padding: '0 14px', border: '0', borderRadius: '8px', background: ACCENT, color: ACCENT_INK, font: `600 13px/1 ${FONT}`, cursor: 'pointer' });
      done.addEventListener('click', () => closeStack());
      top.append(title, done);
      column.append(top);
    }
    const rowLook = { position: 'absolute', left: '0', right: '0', height: `${ROW}px`, boxSizing: 'border-box', display: 'flex', alignItems: 'center', gap: '10px', padding: '0 8px 0 12px', borderRadius: '10px' };
    now.order.forEach((id, at) => {
      const row = doc.createElement('div');
      row.setAttribute('data-cms-stack-row', id);
      const isHeld = dragging && id === now.held;
      Object.assign(row.style, rowLook, {
        top: `${head + at * STEP}px`,
        background: isHeld ? 'transparent' : 'rgb(255 255 255 / 0.1)',
        border: isHeld ? '1px dashed rgb(255 255 255 / 0.35)' : '1px solid rgb(255 255 255 / 0.14)',
        color: isHeld ? 'rgb(255 255 255 / 0.35)' : '#fff',
        cursor: now.stays ? 'grab' : 'grabbing',
      });
      const count = doc.createElement('span');
      count.textContent = String(at + 1);
      Object.assign(count.style, { width: '20px', textAlign: 'right', opacity: '0.55', font: `500 12px/1 ${FONT}` });
      const name = doc.createElement('span');
      name.textContent = stackWords.names[id] ?? '';
      Object.assign(name.style, { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
      row.append(drawing('drag'), count, name);
      if (now.stays) {
        for (const [way, label, able] of [['up', stackWords.up, at > 0], ['down', stackWords.down, at < now.order.length - 1]] as const) {
          const nudge = doc.createElement('button');
          nudge.type = 'button';
          nudge.tabIndex = -1;
          nudge.title = label;
          nudge.disabled = !able;
          nudge.setAttribute('data-cms-stack-nudge', way);
          Object.assign(nudge.style, { display: 'grid', placeItems: 'center', width: '30px', height: '30px', padding: '0', border: '0', borderRadius: '6px', background: 'transparent', color: 'inherit', opacity: able ? '1' : '0.3', cursor: able ? 'pointer' : 'default' });
          nudge.append(drawing(way));
          nudge.addEventListener('mousedown', (event) => event.stopPropagation());
          nudge.addEventListener('click', () => {
            if (able) land(id, way === 'up' ? at - 1 : at + 2);
          });
          row.append(nudge);
        }
        row.addEventListener('mousedown', (event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          Object.assign(now, { held: id, from: event.clientY, y: event.clientY, moved: false });
        });
      }
      column.append(row);
    });
    if (!dragging || now.held === null) return;
    // Where it would land: nowhere new before itself or before the one after it.
    if (to !== own && to !== own + 1) {
      const mark = doc.createElement('div');
      mark.setAttribute('data-cms-stack-line', String(to));
      Object.assign(mark.style, { position: 'absolute', left: '-10px', right: '-10px', top: `${head + to * STEP - 6}px`, height: '6px', borderRadius: '3px', background: ACCENT, boxShadow: `0 0 0 3px color-mix(in srgb, ${ACCENT} 30%, transparent)` });
      column.append(mark);
    }
    const ghost = doc.createElement('div');
    ghost.setAttribute('data-cms-stack-held', now.held);
    Object.assign(ghost.style, rowLook, { top: `${(now.y - shift) / grow - ROW / 2}px`, left: '40px', right: '-40px', background: ACCENT, color: ACCENT_INK, font: `600 14px/1 ${FONT}`, boxShadow: '0 12px 32px rgb(0 0 0 / 0.45)', transform: 'rotate(-1deg)', pointerEvents: 'none', cursor: 'grabbing' });
    const held = doc.createElement('span');
    held.textContent = stackWords.names[now.held] ?? '';
    Object.assign(held.style, { flex: '1', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
    ghost.append(drawing('drag'), held);
    column.append(ghost);
  };
  const wordsNow = (): void => {
    if (!tools) return;
    const { labels, sections } = tools;
    stackWords = { names: Object.fromEntries(pageOrder().map((id) => [id, word(sections[id]?.name)])), title: word(labels['reorder']), done: word(labels['done']), up: word(labels['up']), down: word(labels['down']) };
  };
  const keepStack = (): void => {
    try {
      if (stacked?.stays) page.sessionStorage.setItem(stackKey, JSON.stringify({ order: stacked.order, words: stackWords }));
      else page.sessionStorage.removeItem(stackKey);
    } catch {
      // A page that may keep nothing opens the rows again from the bar.
    }
  };
  const closeStack = (): void => {
    stacked = null;
    keepStack();
    draw();
    drawStack();
  };
  /** The held section goes before the row at `to`, and the editor is told; the rows stay if they were opened to stay. */
  const land = (id: string, to: number): boolean => {
    const now = stacked;
    if (!now) return false;
    const own = now.order.indexOf(id);
    if (own < 0 || to === own || to === own + 1) return false;
    const before = now.order[to] ?? null;
    const rest = now.order.filter((other) => other !== id);
    rest.splice(before === null ? rest.length : rest.indexOf(before), 0, id);
    now.order = rest;
    if (now.stays) keepStack();
    say({ type: 'move', id, before });
    drawStack();
    return true;
  };
  const openStack = (held: string | null, stays: boolean, y: number, order = pageOrder()): void => {
    if (order.length < 2) return;
    wordsNow();
    stacked = { order, stays, held, from: y, y, moved: held !== null };
    const total = (headOf(stacked) + order.length * STEP) * grow;
    // Opened by a drag, the held section's own row is under the pointer; opened from the bar, the rows are in the middle.
    shift = held === null ? Math.max((page.innerHeight - total) / 2, 24) : y - (order.indexOf(held) * STEP + ROW / 2) * grow;
    tooled = null;
    forget();
    draw();
    drawStack();
    if (held !== null) page.setTimeout(creepStack, 16);
  };
  // Near the top or the bottom, rows out of sight come within reach.
  const creepStack = (): void => {
    const now = stacked;
    if (!now || now.held === null) return;
    const total = (headOf(now) + now.order.length * STEP) * grow;
    const by = now.y < 72 && shift < 24 ? 12 : now.y > page.innerHeight - 72 && shift + total > page.innerHeight - 24 ? -12 : 0;
    if (by !== 0 && now.moved) {
      shift += by;
      drawStack();
    }
    page.setTimeout(creepStack, 16);
  };
  doc.addEventListener(
    'mousemove',
    (event) => {
      const now = stacked;
      if (!now || now.held === null) return;
      now.y = event.clientY;
      if (!now.moved && Math.abs(now.y - now.from) > 4) {
        now.moved = true;
        page.setTimeout(creepStack, 16);
      }
      if (now.moved) drawStack();
    },
    true,
  );
  const letGo = (drop: boolean): void => {
    const now = stacked;
    if (!now || now.held === null) return;
    const { held, moved } = now;
    const to = landing(now);
    now.held = null;
    now.moved = false;
    const landed = drop && moved && land(held, to);
    if (now.stays) drawStack();
    // Dropped, the rows stay in their new order until the page drawn from it takes their place.
    else if (landed) page.setTimeout(() => stacked === now && closeStack(), 4000);
    else closeStack();
  };
  doc.addEventListener('mouseup', () => letGo(true), true);
  doc.documentElement.addEventListener('mouseleave', () => letGo(false));
  doc.addEventListener(
    'keydown',
    (event) => {
      if (!stacked || event.key !== 'Escape') return;
      event.stopPropagation();
      if (stacked.held !== null && stacked.stays) letGo(false);
      else closeStack();
    },
    true,
  );
  // A press beside the rows closes them.
  stack.addEventListener('mousedown', (event) => {
    if (event.target === stack && stacked?.stays) closeStack();
  });
  stack.addEventListener(
    'wheel',
    (event) => {
      const now = stacked;
      if (!now) return;
      event.preventDefault();
      const total = (headOf(now) + now.order.length * STEP) * grow;
      shift = Math.min(Math.max(shift - event.deltaY, Math.min(page.innerHeight - total - 24, 24)), 24);
      drawStack();
    },
    { passive: false },
  );
  // Rows that were open when a move drew the page again are open on it at once, in the new order.
  try {
    const read: unknown = JSON.parse(page.sessionStorage.getItem(stackKey) ?? 'null');
    const was = typeof read === 'object' && read !== null ? (read as { order?: unknown; words?: unknown }) : {};
    if (Array.isArray(was.order) && was.order.every((id) => typeof id === 'string') && typeof was.words === 'object' && was.words !== null) {
      const words = was.words as Partial<StackWords>;
      const names = typeof words.names === 'object' && words.names !== null ? words.names : {};
      stackWords = { names: Object.fromEntries(Object.entries(names).map(([id, name]) => [id, word(name)])), title: word(words.title), done: word(words.done), up: word(words.up), down: word(words.down) };
      const order = was.order as string[];
      if (order.length > 1) {
        stacked = { order, stays: true, held: null, from: 0, y: 0, moved: false };
        shift = Math.max((page.innerHeight - (56 + order.length * STEP) * grow) / 2, 24);
        drawStack();
      }
    }
  } catch {
    // Nothing kept, or nothing that can be read: the rows are opened from the bar.
  }

  // Events.
  const overAt = (target: EventTarget | null): void => {
    marks.over = markOf(target);
    if (marks.over) {
      const cursor = runFor(marks.over) ? 'text' : 'pointer';
      // Written only when it changes: every word written on the page's own elements has the browser
      // look over the page's styles again.
      if (marks.over.element.style.cursor !== cursor) marks.over.element.style.cursor = cursor;
    }
    // Over what is no section (a header, a gap), the bar stays with the section it was on.
    const section = isElement(target) ? target.closest<HTMLElement>('[data-cms-section]') : null;
    if (section && section !== tooled) {
      tooled = section;
      forget();
    }
    draw();
  };
  doc.addEventListener('mouseover', (event) => {
    // Over the layer's own bar and buttons, what they are for stays as it was.
    if (isElement(event.target) && layer.contains(event.target)) return;
    // While the page scrolls under a pointer that stands still, the browser says it is over something
    // new at every frame. Only where it ends up counts, once the scrolling stops.
    if (isScrolling()) {
      afterScroll.over = event.target;
      return;
    }
    overAt(event.target);
  });
  doc.documentElement.addEventListener('mouseleave', () => {
    marks.over = null;
    tooled = null;
    forget();
    draw();
  });
  // Nothing on the page goes anywhere: a click chooses what it is on.
  doc.addEventListener(
    'click',
    (event) => {
      event.preventDefault();
      // A press on the layer's own bar is that button's business.
      if (isElement(event.target) && layer.contains(event.target)) return;
      // A press, or a tap where there is no pointer to rest, says at once what the bar is about.
      pointed(event.clientX, event.clientY, true);
      const mark = markOf(event.target);
      if (!mark) return;
      marks.chosen = mark;
      draw();
      // A part every page shows is one of the site's single pages, opened in the editor: the field's
      // place names its page first (`navigation:header.0.label`), or it is the first page the part names.
      if (mark.section.startsWith(PART)) {
        const keys = mark.section.slice(PART.length).split(/\s+/);
        const named = mark.field?.match(/^([a-z][a-zA-Z0-9-]*):(.+)$/);
        const isNamed = named?.[1] !== undefined && keys.includes(named[1]);
        const key = isNamed ? named[1] : keys[0];
        const field = isNamed ? named[2] : mark.field;
        say({ type: 'part', id: key, ...(field !== undefined && { field }) });
        return;
      }
      // A field that is not being typed into here, where it is, is one for the form.
      const here = typing?.mark.element === mark.element || writing?.mark.element === mark.element;
      say({ type: 'section', id: mark.section, ...(mark.field !== undefined && { field: mark.field, ...(!here && { form: true }) }) });
    },
    true,
  );
  doc.addEventListener('submit', (event) => event.preventDefault(), true);

  // True once the page is where it should be: the person scrolled it, or the editor asked for a part of it.
  let settled = false;
  page.addEventListener('message', (event: MessageEvent<{ source?: unknown; type?: unknown; id?: unknown; field?: unknown } | null>) => {
    if (event.origin !== origin || event.source !== page.parent || event.data?.source !== SOURCE) return;
    if (event.data.type === 'busy') {
      hold();
      return;
    }
    if (event.data.type === 'typable') {
      const places = (event.data as { places?: unknown }).places;
      typable = typeof places === 'object' && places !== null ? (places as Record<string, unknown>) : {};
      return;
    }
    if (event.data.type === 'company') {
      const said = (event.data as { sections?: unknown }).sections;
      company = typeof said === 'object' && said !== null ? Object.fromEntries(Object.entries(said).filter((one): one is [string, string] => typeof one[1] === 'string' && one[1] !== '')) : {};
      draw();
      return;
    }
    if (event.data.type === 'escape') {
      // Escape pressed in the editor around the page: the page takes it as its own, so a drag is dropped
      // and the list of sections closed wherever the keyboard was.
      doc.dispatchEvent(new page.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return;
    }
    if (event.data.type === 'linkAnswer') {
      answerLink((event.data as { href?: unknown }).href);
      return;
    }
    if (event.data.type === 'zoom') {
      // How much smaller than life the editor shows the page: between a tenth and life size.
      const scale = (event.data as { scale?: unknown }).scale;
      const next = typeof scale === 'number' && scale >= 0.1 && scale < 1 ? 1 / scale : 1;
      if (next !== grow) {
        grow = next;
        for (const element of grown) {
          if (grow === 1) element.style.removeProperty('zoom');
          else element.style.setProperty('zoom', String(grow));
        }
        draw();
        placeFormat();
      }
      return;
    }
    if (event.data.type === 'tools') {
      const said = event.data as { labels?: unknown; sections?: unknown };
      const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
      const slots = (said as { slots?: unknown }).slots;
      tools = isRecord(said.labels) && isRecord(said.sections) ? { labels: said.labels, sections: said.sections as Tools['sections'], ...(isRecord(slots) && { slots: slots as NonNullable<Tools['slots']> }) } : null;
      if (again && tools && !tooled) {
        const was = again;
        tooled = [...doc.querySelectorAll<HTMLElement>('[data-cms-section]')].find((section) => section.dataset['cmsSection'] === was.id) ?? null;
        if (tooled && was.list !== undefined) itemed = itemsOf(tooled, was.id).find((item) => item.list === was.list && item.at === was.at) ?? null;
      }
      if (tools) again = null;
      if (stacked && stacked.held === null && tools) {
        // The page as it is now says the order and the names.
        const order = pageOrder();
        if (order.length > 1) stacked.order = order;
        wordsNow();
        drawStack();
      }
      draw();
      return;
    }
    if (event.data.type === 'draw') {
      const draft = (event.data as { draft?: unknown }).draft;
      const address = (event.data as { address?: unknown }).address;
      if (typeof draft === 'string' && typeof address === 'string') void drawInPlace(draft, address);
      return;
    }
    if (event.data.type !== 'show' || typeof event.data.id !== 'string') return;
    // While words are typed into a section, the outline stays on the field they go into.
    if (typing?.mark.section === event.data.id || writing?.mark.section === event.data.id) return;
    const mark = find(event.data.id, typeof event.data.field === 'string' ? event.data.field : undefined);
    if (!mark) return;
    marks.chosen = mark;
    const rect = mark.element.getBoundingClientRect();
    // A section asked for is brought to the top of the window, unless its top is there already (in the
    // upper half): the page does not jump for what is in view. Nor does a page drawn again, which is
    // where the person left it: the editor says so (`still`).
    if ((event.data as { still?: unknown }).still !== true && (rect.top < 0 || rect.top >= page.innerHeight / 2)) {
      // Room for a header that stays at the top of the page.
      mark.element.style.scrollMarginTop = '6rem';
      settled = true;
      mark.element.scrollIntoView({ block: 'start' });
    }
    draw();
  });

  // Drawing in place.
  // A change in the form asks the site for the page again, in the background, and only what the
  // site now draws differently is changed here: the words, the pictures and the looks of the
  // sections that changed. Everything else stays as it is, with what the page's own scripts did
  // to it, so nothing flashes, nothing loads again and nothing moves. Whatever cannot be changed
  // that way (a section added, moved or removed, anything outside the sections, a new style or
  // script, a part the page's scripts rebuilt) is said to the editor (`whole`), which draws the
  // whole page again as before.
  // What the site last sent, before any script of the page changed it: what a newer page is compared with.
  let served: Element = doc.documentElement.cloneNode(true) as Element;
  let fetching: AbortController | null = null;
  // Elements whose insides are the page's own business, or are not drawn from their markup again.
  const SEALED = /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|IFRAME|VIDEO|AUDIO|OBJECT|EMBED|CANVAS|ASTRO-ISLAND|ASTRO-SLOT)$/;
  const holderKey = (element: Element): string =>
    element.hasAttribute('data-cms-section') ? `section ${element.getAttribute('data-cms-section') ?? ''}` : `part ${element.getAttribute('data-cms-part') ?? ''}`;
  const holdersIn = (root: Element): Element[] => [...root.querySelectorAll(HOLDER)].filter((element) => element.parentElement?.closest(HOLDER) === null);
  // Everything but the sections, as markup to compare. A hidden field's value is a mark of when a
  // form was drawn, which is new with every page, so it is left out.
  const outside = (root: Element | null): string => {
    if (!root) return '';
    const copy = root.cloneNode(true) as Element;
    for (const holder of holdersIn(copy)) holder.replaceWith(copy.ownerDocument.createComment(holderKey(holder)));
    for (const input of copy.querySelectorAll('input[type="hidden"]')) input.removeAttribute('value');
    // This script is the last thing of the page: what follows it was not read yet when the page was first kept.
    const self = copy.querySelector('script[src^="/cms-preview.js"]');
    while (self?.nextSibling) self.nextSibling.remove();
    return copy.outerHTML;
  };
  // What would make a section of the page what the site draws now, or false where that cannot be
  // done in place: `live` is the page as it is, `was` what the site sent before, `now` what it sends now.
  const changes = (live: Node, was: Node, now: Node, into: (() => void)[]): boolean => {
    if (was.nodeType !== now.nodeType || live.nodeType !== was.nodeType) return false;
    if (was.isEqualNode(now)) return true;
    if (was.nodeType === 3 || was.nodeType === 8) {
      // Words typed on the page are there already.
      if (live.nodeValue !== was.nodeValue && live.nodeValue !== now.nodeValue) return false;
      if (live.nodeValue !== now.nodeValue) into.push(() => (live.nodeValue = now.nodeValue));
      return true;
    }
    if (was.nodeType !== 1) return false;
    const [element, before, after] = [live as Element, was as Element, now as Element];
    if (element.tagName !== before.tagName || before.tagName !== after.tagName || SEALED.test(before.tagName)) return false;
    for (const { name, value } of [...after.attributes]) {
      const old = before.getAttribute(name);
      if (old === value) continue;
      if (name === 'class') {
        // Only the classes the site changed: those the page's scripts added stay.
        const had = new Set((old ?? '').split(/\s+/).filter(Boolean));
        const has = new Set(value.split(/\s+/).filter(Boolean));
        into.push(() => {
          for (const name of had) if (!has.has(name)) element.classList.remove(name);
          for (const name of has) if (!had.has(name)) element.classList.add(name);
        });
      } else into.push(() => element.setAttribute(name, value));
    }
    for (const { name } of [...before.attributes]) if (!after.hasAttribute(name)) into.push(() => element.removeAttribute(name));
    const [mine, theirs, ours] = [element.childNodes, before.childNodes, after.childNodes];
    if (theirs.length !== ours.length || mine.length !== theirs.length) return false;
    for (let at = 0; at < ours.length; at++) {
      const [one, two, three] = [mine[at], theirs[at], ours[at]];
      if (!one || !two || !three || !changes(one, two, three, into)) return false;
    }
    return true;
  };
  // What was found on a section is found again once it changed.
  // Ids a component makes anew each time it is drawn (a menu's, an accordion's, from `Math.random()`)
  // are no change: what the site sends now is given back the ids the page has. A token counts as such
  // an id only where it stands in the same place in two attributes at least, always for the same one,
  // and neither is found on the other page.
  const steady = (was: Element, now: Element): void => {
    const pairs = new Map<string, string>();
    const counts = new Map<string, number>();
    const torn = new Set<string>();
    const isWord = (character: string | undefined): boolean => character !== undefined && /[a-z0-9]/i.test(character);
    const walk = (before: Element, after: Element): void => {
      if (before.tagName !== after.tagName) return;
      for (const { name, value } of [...after.attributes]) {
        const old = before.getAttribute(name);
        if (old === null || old === value || old.length !== value.length) continue;
        let start = 0;
        while (old[start] === value[start]) start++;
        let end = old.length;
        while (end > start && old[end - 1] === value[end - 1]) end--;
        while (start > 0 && isWord(old[start - 1])) start--;
        while (end < old.length && isWord(old[end])) end++;
        const [from, to] = [value.slice(start, end), old.slice(start, end)];
        if (!/^[a-z0-9]{6,16}$/i.test(from) || !/^[a-z0-9]+$/i.test(to)) continue;
        if (pairs.has(from) && pairs.get(from) !== to) torn.add(from);
        pairs.set(from, to);
        counts.set(from, (counts.get(from) ?? 0) + 1);
      }
      if (before.children.length !== after.children.length) return;
      for (let at = 0; at < after.children.length; at++) walk(before.children[at] as Element, after.children[at] as Element);
    };
    walk(was, now);
    if (pairs.size === 0) return;
    const [wasText, nowText] = [was.outerHTML, now.outerHTML];
    const back = new Map([...pairs].filter(([from, to]) => !torn.has(from) && (counts.get(from) ?? 0) >= 2 && !wasText.includes(from) && !nowText.includes(to)));
    if (back.size === 0) return;
    const tokens = new RegExp([...back.keys()].join('|'), 'g');
    const mend = (text: string): string => text.replace(tokens, (token) => back.get(token) ?? token);
    for (const element of [now, ...now.querySelectorAll('*')]) {
      for (const { name, value } of [...element.attributes]) if (mend(value) !== value) element.setAttribute(name, mend(value));
      if (element.tagName === 'SCRIPT' && element.textContent && mend(element.textContent) !== element.textContent) element.textContent = mend(element.textContent);
    }
  };
  const refind = (holder: Element): void => {
    for (const element of [holder, ...holder.querySelectorAll('*')]) {
      guesses.delete(element);
      shownIn.delete(element);
      linksIn.delete(element);
      itemsIn.delete(element);
      guessed.delete(element);
      runOf.delete(element);
    }
  };
  const drawInPlace = async (draft: string, address: string): Promise<void> => {
    fetching?.abort();
    const asking = new AbortController();
    fetching = asking;
    // Why is said too, for whoever looks into a page that is always drawn whole.
    const whole = (why: string): void => {
      if (fetching === asking) say({ type: 'whole', why });
    };
    // Only this page is changed in place: one the person went to from here is drawn whole.
    let isHere = false;
    try {
      isHere = new URL(address, page.location.href).href === page.location.href;
    } catch {
      // An address that is no address is no page here.
    }
    if (!isHere) return whole('address');
    let text: string;
    try {
      const answer = await page.fetch(page.location.href, { method: 'POST', body: new page.URLSearchParams({ draft }), signal: asking.signal });
      if (!answer.ok || !(answer.headers.get('Content-Type') ?? '').includes('text/html')) return whole('answer');
      text = await answer.text();
    } catch {
      return whole('answer');
    }
    if (fetching !== asking) return;
    const fresh = new page.DOMParser().parseFromString(text, 'text/html').documentElement;
    const was = served.querySelector('body');
    const now = fresh.querySelector('body');
    const live = doc.body as Element | null;
    if (was && now) steady(was, now);
    // The head and the attributes of the page itself are compared by the mark the site gives this script (`data-cms-served`), which is outside the sections.
    if (!was || !now || !live || outside(was) !== outside(now)) return whole('outside');
    const [before, after, here] = [holdersIn(was), holdersIn(now), holdersIn(live)];
    const into: (() => void)[] = [];
    const changed: Element[] = [];
    for (let at = 0; at < after.length; at++) {
      const [one, two, three] = [here[at], before[at], after[at]];
      if (!one || !two || !three || holderKey(one) !== holderKey(three) || holderKey(two) !== holderKey(three)) return whole('sections');
      const count = into.length;
      if (!changes(one, two, three, into)) return whole(`section ${holderKey(three)}`);
      if (into.length > count) changed.push(one);
    }
    if (here.length !== after.length) return whole('sections');
    for (const change of into) change();
    served = fresh;
    const title = fresh.querySelector('title')?.textContent;
    if (typeof title === 'string' && doc.title !== title) doc.title = title;
    for (const holder of changed) refind(holder);
    leads = null;
    fetching = null;
    draw();
    say({ type: 'drawn' });
  };

  // Scroll.
  // A page drawn again is where it was: by the section that was in the window and where in it, so
  // it stays put even when something above is taller or shorter now, and else by how far down it was.
  const key = `velocity-cms:scroll:${page.location.pathname}`;
  try {
    let kept: { readonly y?: unknown; readonly id?: unknown; readonly top?: unknown; readonly on?: unknown; readonly list?: unknown; readonly at?: unknown } = {};
    try {
      const read: unknown = JSON.parse(page.sessionStorage.getItem(key) ?? 'null');
      kept = typeof read === 'number' ? { y: read } : typeof read === 'object' && read !== null ? read : {};
    } catch {
      // What was kept another way is as good as nothing kept.
    }
    if (kept.on === true && typeof kept.id === 'string') again = { id: kept.id, ...(typeof kept.list === 'string' && typeof kept.at === 'number' && { list: kept.list, at: kept.at }) };
    const back = (): void => {
      if (typeof kept.y !== 'number' || !(kept.y > 0)) return;
      const section = [...doc.querySelectorAll<HTMLElement>('[data-cms-section]')].find((candidate) => candidate.dataset['cmsSection'] === kept.id);
      const to = section && typeof kept.top === 'number' ? page.scrollY + section.getBoundingClientRect().top - kept.top : kept.y;
      if (Math.abs(page.scrollY - to) > 1) page.scrollTo({ top: Math.max(to, 0), behavior: 'instant' });
    };
    back();
    // A page that is not as tall yet as it will be (photos, fonts) is put back again as it settles,
    // until the person scrolls it or the editor asks for another part of it.
    for (const sign of ['wheel', 'touchmove', 'keydown', 'mousedown']) page.addEventListener(sign, () => (settled = true), { once: true, capture: true, passive: true });
    let tries = 0;
    const settle = (): void => {
      if (settled) return;
      back();
      if (++tries < 20) page.setTimeout(settle, 100);
    };
    page.setTimeout(settle, 100);
    page.addEventListener('load', () => {
      if (!settled) back();
    });
    page.addEventListener('pagehide', () => {
      // The section being worked on, or else the first one in the window.
      const inView = (section: HTMLElement | null | undefined): section is HTMLElement => {
        const rect = section?.isConnected ? section.getBoundingClientRect() : null;
        return rect !== null && rect.bottom > 0 && rect.top < page.innerHeight;
      };
      const section = inView(tooled) ? tooled : [...doc.querySelectorAll<HTMLElement>('[data-cms-section]')].find(inView);
      const item = section === tooled && itemed ? { list: itemed.list, at: next ?? itemed.at } : undefined;
      page.sessionStorage.setItem(key, JSON.stringify({ y: page.scrollY, ...(section && { id: section.dataset['cmsSection'], top: section.getBoundingClientRect().top, on: section === tooled, ...item }) }));
    });
  } catch {
    // A page that may not keep anything starts at the top.
  }
  // The page is drawn again in place: a template's fade from one page to the next is for visitors.
  // The turn itself is kept, since it holds the page as it was on screen until this one is ready,
  // and is made to take no time. The rule is the bridge's own sheet, not a change to the page's.
  try {
    const sheet = new page.CSSStyleSheet();
    sheet.replaceSync('::view-transition-group(*), ::view-transition-old(*), ::view-transition-new(*) { animation: none !important; }');
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  } catch {
    // A browser without such sheets shows the template's own turn.
  }

  say({ type: 'ready' });
}

/** The bridge as the page is sent it. */
export const PREVIEW_BRIDGE_SCRIPT = `(${previewBridge.toString()})(window);\n`;
