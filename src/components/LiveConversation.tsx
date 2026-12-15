import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type SyntheticEvent } from 'react';
import MarkdownIt from 'markdown-it';
import { parseMarkdown } from '@lambda-house/reader';
import { ConversationComposer, type ConversationDrafts } from './ConversationComposer';
import type { Hosted } from '../utils/harness';
import { conversationOf, failed, readPage, summary, timeline, type Conversation, type LiveEvent, type Page } from '../utils/liveConversation';
import '../styles/conversation.css';
import { ActivityDetail, ActivityHint } from './ActivityDetail';
import { literal } from '../utils/activity';
import { openExternal } from '../utils/tauri';
import { webLinks, type ReferenceMatcher } from '../utils/terminalLinks';

const parsed = (address: string) => { try { return new URL(address); } catch { return null; } };

// A web or mail link with no `href` (MCR-506): with none, the web view has
// nothing to navigate to, preview, resolve or drag, whatever the gesture.
// Its title is the address it opens, as the parser reads it. Null: plain text.
function linkTo(address: string): HTMLElement | null {
  const url = parsed(address);
  if (!url || !['http:', 'https:', 'mailto:'].includes(url.protocol)) return null;
  const link = document.createElement('a');
  link.setAttribute('role', 'link');
  link.tabIndex = 0;
  link.title = url.href;
  return link;
}

// The reader also links bare text that only looks like a host, such as README.md
// or example.com/a, and its HTML does not tell that from a link someone wrote.
// The tokens do: the same parser gives the same links in the same order. True: a
// guess, whose text does not name the http address it got.
const parser = new MarkdownIt({ linkify: true });
const guesses = (text: string) => parser.parse(text, {}).flatMap(t => t.children ?? []).flatMap((t, i, all) =>
  t.type !== 'link_open' ? [] : [t.markup === 'linkify' && /^http:/.test(t.attrGet('href') ?? '') && !/^https?:/i.test(all[i + 1].content)]);

// Whether the text, which ends at a blank, ends inside the link or definition
// whose `](`, `][` or `]:` ends at `at`. In doubt it does: that costs a link and
// opens no wrong one.
function unfinished(text: string, kind: string, at: number): boolean {
  const { parseLinkDestination, parseLinkTitle } = parser.helpers;
  const match = (pattern: RegExp, from: number) => { pattern.lastIndex = from; return pattern.exec(text)?.[0]; };
  const blanks = (from: number) => from + match(/(?:[ \t]|[\r\n][ \t>]*)*/y, from)!.length;
  if (kind === '[') return match(/[^[\]\\`<]*\]/y, at) === undefined;
  const start = blanks(at);
  if (start === text.length || match(/<(?:\\[^\r\n]|[^\\<>\r\n])*\\?$/y, start)) return true;
  const address = parseLinkDestination(text, start, text.length);
  if (!address.ok) return false;
  const next = blanks(address.pos);
  // A definition is whole at the end of its line; a title below does not change its address
  const ended = (from: number, to: number) => kind === ':' && /[\r\n]/.test(text.slice(from, to));
  if (ended(address.pos, next)) return false;
  if (next === text.length) return true;
  if (next === address.pos || !/["'(]/.test(text[next])) return false;
  const title = parseLinkTitle(text, next, text.length);
  if (!title.ok) return true;
  const close = blanks(title.pos);
  return close === text.length && !ended(title.pos, close);
}

// The service cuts a long message anywhere, also inside an address or a key. The
// length of its start that the cut leaves no doubt about, which ends at a blank:
// without the last run of other characters, and without a link or definition it
// ends in, from the run with the `]` on: its address may be a part, its label may
// name another definition, and an address before it may go on in it.
function beforeCut(text: string): number {
  const blank = (end: number) => text.slice(0, end).search(/(?<![^ \t\r\n])[^ \t\r\n]*$/);
  let end = blank(text.length);
  // No link goes past a blank line
  const before = [...text.slice(0, end).matchAll(/\n[ \t>]*\r?\n/g)].pop();
  const from = before ? before.index + before[0].length : 0;
  // One link held back can leave the text in another; after some, all the paragraph is
  for (let i = 0; i < 20; i++) {
    const kept = text.slice(0, end);
    const open = [...kept.slice(from).matchAll(/\]([([:])/g)].find(m => unfinished(kept, m[1], from + m.index + 2));
    if (!open) return end;
    end = blank(from + open.index);
  }
  return from;
}

// The rest of a cut message, as plain text where the message ends: in its open
// code block, paragraph or list item, else below
function appendRest(content: DocumentFragment, kept: string, rest: string) {
  let last = content.lastElementChild;
  const code = last?.matches('.code-block-wrapper') && !/(?:`{3}|~{3})\s*$/.test(kept) ? last.querySelector('code') : null;
  if (code) { code.append(rest); return; }
  while (last?.matches('ul, ol, li, blockquote') && last.lastElementChild?.matches('ul, ol, li, blockquote, p')) last = last.lastElementChild;
  if (!last?.matches('p, li') || /\n[ \t>]*\r?\n[ \t>]*$/.test(kept)) {
    last = document.createElement('p');
    content.append(last);
  }
  last.append(' ' + rest);
}

// A ticket key as the whole label of a link (MCR-505), whatever the setting names
const TICKET = /^[A-Z][A-Z0-9_]{1,11}-[1-9][0-9]{0,6}$/;

function messageLink(source: Element, guessed: boolean): HTMLElement | null {
  const link = guessed ? null : linkTo(source.getAttribute('href') ?? '');
  const label = source.textContent?.trim();
  if (!link || !label) return null;
  if (TICKET.test(label)) link.className = 'hs-reference';
  link.append(...source.childNodes);
  return link;
}

// The short forms a terminal links (MCR-455), in text and inline code. A
// block's text is matched whole, so a form cut by bold or code is not taken
// for a shorter one: only a form inside one text node becomes a link.
function linkReferences(content: DocumentFragment, references: ReferenceMatcher) {
  const blocks = new Map<Element | null, Text[]>();
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest('pre, .code-block-wrapper')) continue;
    const block = node.parentElement?.closest('p, li, td, th, h1, h2, h3, h4, h5, h6') ?? null;
    const nodes = blocks.get(block);
    if (nodes) nodes.push(node); else blocks.set(block, [node]);
  }
  for (const nodes of blocks.values()) {
    const text = nodes.map(node => node.data).join('');
    const found = references(text);
    if (!found.length) continue;
    // Both lists are in the order of the text
    const taken = webLinks(text);
    let next = 0;
    const free = found.filter(r => {
      while (next < taken.length && taken[next].end <= r.start) next++;
      return next === taken.length || taken[next].start >= r.end;
    });
    // From the last, so that the offsets before it hold
    let start = text.length;
    for (const node of nodes.reverse()) {
      const end = start;
      start -= node.length;
      const linked = node.parentElement?.closest('a');
      while (free.length && free[free.length - 1].start >= start) {
        const r = free.pop()!;
        if (linked || r.end > end) continue;
        const link = linkTo(r.url);
        if (!link) continue;
        const form = node.splitText(r.start - start);
        form.splitText(r.end - r.start);
        link.className = 'hs-reference';
        form.replaceWith(link);
        link.append(form);
      }
    }
  }
}

// How far, in CSS pixels, the pointer may move in a click that is no drag
const JITTER = 3;

// The last press of the primary button in a message, one for all messages: where it was, whether the
// pointer has left that place, and whether the click after it ends a drag
const press = { body: null as Element | null, x: 0, y: 0, moved: false, drag: false };

// Follow the pointer over the whole document until the button is up: it may leave
// the message and come back. `buttons` is not asked: WebKit fills it with the
// mouse's state of now, so it can be 0 in a drag that is handled late.
function track(e: MouseEvent) {
  if (Math.hypot(e.clientX - press.x, e.clientY - press.y) > JITTER) press.moved = true;
  if (e.type !== 'mouseup' || e.button) return;
  untrack();
  // Released outside, the press has no click here and holds no later one back
  press.drag = press.moved && !!press.body?.contains(e.target as Node);
}
function untrack() {
  document.removeEventListener('mousemove', track, true);
  document.removeEventListener('mouseup', track, true);
  document.removeEventListener('dragend', untrack, true);
}
// The same function at every render, so React runs the cleanup at unmount only
const untrackAtUnmount = (body: Element | null) => () => {
  if (press.body !== body) return;
  untrack();
  press.body = null;
};

// A failed open is dropped, as in WorkPane: the title still has the address.
function follow(e: SyntheticEvent) {
  const link = (e.target as Element).closest('a');
  if (!link) return;
  // A click that ends a selection in this link only selects. One elsewhere does
  // not count: a click from assistive technology leaves it standing.
  const selection = document.getSelection();
  if (e.type === 'click' && selection?.isCollapsed === false && selection.getRangeAt(0).intersectsNode(link)) return;
  e.preventDefault();
  void openExternal(link.title).catch(() => {});
}

// Render the reader's HTML-disabled Markdown in an inert template. No document
// navigation, remote or local assets, diagram scripts or reader controls. Web
// and mail links and the short forms of the person's setting open outside the app.
const Message = memo(function Message({ text, truncated, references }: { text: string; truncated: boolean; references: ReferenceMatcher | null }) {
  const html = useMemo(() => {
    const kept = truncated ? text.slice(0, beforeCut(text)) : text;
    const template = document.createElement('template');
    template.innerHTML = parseMarkdown(kept);
    const content = template.content;
    // The reader puts all the text after a fence's ``` into these classes: no
    // selector or style of the app may meet them. Nothing here needs the language.
    content.querySelectorAll('pre, code').forEach(el => el.removeAttribute('class'));
    content.querySelectorAll('img, span.remote-image[data-src]').forEach(el => el.replaceWith(el.getAttribute('alt') || el.textContent || 'Image'));
    content.querySelectorAll('button, input').forEach(el => el.remove());
    const links = [...content.querySelectorAll('a')];
    const guessed = links.length ? guesses(kept) : [];
    const refused = links.filter((el, i) => {
      const link = messageLink(el, guessed[i]);
      if (link) el.replaceWith(link);
      return !link;
    });
    content.querySelectorAll('[data-mermaid]').forEach(el => {
      const pre = document.createElement('pre');
      pre.textContent = el.getAttribute('data-mermaid');
      el.replaceWith(pre);
    });
    content.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
    if (references) linkReferences(content, references);
    refused.forEach(el => el.replaceWith(...el.childNodes));
    if (kept.length < text.length) appendRest(content, kept, text.slice(kept.length));
    return template.innerHTML;
  }, [text, truncated, references]);
  return <div className="markdown-body" ref={untrackAtUnmount} dangerouslySetInnerHTML={{ __html: html }}
    onMouseDown={e => {
      if (e.button) return;
      Object.assign(press, { body: e.currentTarget, x: e.clientX, y: e.clientY, moved: false, drag: false });
      // The same listeners again after a press whose end was not seen: no second pair
      document.addEventListener('mousemove', track, true);
      document.addEventListener('mouseup', track, true);
      // A drag of selected text ends with this, and no mouseup or click
      document.addEventListener('dragend', untrack, true);
    }}
    onClick={e => {
      // The browser may leave nothing selected after a drag (Chromium, from just
      // inside a bold link). A click without a press (detail 0) is no drag's end.
      if (e.detail && press.drag) press.drag = false;
      else follow(e);
    }}
    onKeyDown={e => { if (e.key === 'Enter' && !e.repeat) follow(e); }}/>;
});

function Preview({ event, references }: { event: LiveEvent; references: ReferenceMatcher | null }) {
  return <>
    {event.kind === 'user' || event.kind === 'assistant' ? <Message text={event.text} truncated={event.truncated} references={references}/> : <pre>{event.text}</pre>}
    {event.truncated && <small>Preview truncated</small>}
  </>;
}

type Row = ReturnType<typeof timeline>[number];

// A prepend can merge the first group with older calls or pair an orphan.
// Keep its expansion and scroll anchor attached to the original event.
function includes(row: Row, seq: number) {
  return row.seq === seq || ('calls' in row && row.calls.some(c => c.event.seq === seq || c.result?.seq === seq));
}

function Entry({ row, open, toggle, provider, latest, references }: {
  provider: Conversation['provider']; row: Row; open: boolean; toggle: () => void; latest: boolean; references: ReferenceMatcher | null;
}) {
  if ('kind' in row) return <article data-seq={row.seq} className={row.kind}>
    {row.kind === 'error' ? <strong>Error</strong> : <span className="hs-speaker">{row.kind === 'user' ? 'You' : 'Assistant'}</span>}
    <Preview event={row} references={references}/>
  </article>;
  const failures = row.calls.filter(({ event, result }) => failed(event) || (result && failed(result)));
  return <article data-seq={row.seq}>
    <button type="button" aria-expanded={open} onClick={toggle}>{open ? '▾' : '▸'} {literal(summary(row, provider))}</button>
    {latest && !open && row.calls.map(({ event, result }) =>
      event.kind === 'tool' && !result && !failed(event) && <ActivityHint key={event.seq} provider={provider} event={event}/>)}
    {failures.map(({ event, result }) => {
      const error = result && failed(result) ? result : event;
      return <div className="error" key={event.seq}>{literal(event.tool || 'Tool')} failed{error.fact?.exitCode ? ` (exit ${error.fact.exitCode})` : ''}
        {error.text && <> · {literal(error.text.slice(0, 160))}{error.text.length > 160 || error.truncated ? '… (truncated)' : ''}</>}
      </div>;
    })}
    {open && row.calls.map(({ event, result }) =>
      <ActivityDetail key={event.seq} provider={provider} event={event} result={result}/>)}
  </article>;
}

type Anchor = { seq: number; offset: number };
type Bookmark = Anchor & { revision: string; expanded: number[] };
export type ReadingPlaces = Map<string, Bookmark>;
type Direction = 'recent' | 'older' | 'newer' | 'poll';
const LIMIT = 150;

function anchor(el: HTMLElement): Anchor | null {
  const top = el.getBoundingClientRect().top;
  for (const row of el.querySelectorAll<HTMLElement>('[data-seq]')) {
    const rect = row.getBoundingClientRect();
    if (rect.bottom > top) return { seq: Number(row.dataset.seq), offset: rect.top - top };
  }
  return null;
}

// Own the read loop for the whole binding, including Terminal review. The
// visual feed can disappear while a grant or identity check is in flight.
function ConversationBinding({ identity, places, reading, references, validated, unavailable }: {
  reading: boolean; references: ReferenceMatcher | null; validated: () => void;
  identity: Conversation; places: ReadingPlaces; unavailable: () => void;
}) {
  const key = JSON.stringify(identity);
  const [saved] = useState(() => places.get(key));
  const view = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<Page>();
  const [expanded, setExpanded] = useState(() => new Set(saved?.expanded));
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const [following, setFollowing] = useState(!saved);
  const follow = useRef(!saved);
  const restore = useRef<Anchor | null>(saved ?? null);
  const position = useRef<Anchor | null>(saved ?? null);
  const request = useRef<(direction: Direction) => void>(() => {});
  const rows = useMemo(() => timeline(page?.events ?? []), [page]);

  function track(bottom: boolean) {
    follow.current = bottom;
    setFollowing(bottom);
  }

  // This component is keyed by the complete binding. One request at a time,
  // even when an operator asks for history during a poll.
  useLayoutEffect(() => {
    let live = true;
    let current: Page | undefined;
    let busy = false;
    let queued: Direction | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let probe = 0;
    async function load(direction: Direction) {
      if (busy) { queued = direction; return; }
      clearTimeout(timer);
      busy = true;
      const older = direction === 'older';
      const recent = direction === 'recent';
      const last = current?.events[current.events.length - 1]?.seq ?? 0;
      const paused = direction === 'poll' && current && !follow.current && current.hasNewer;
      try {
        const next = await readPage(identity, recent ? null : current?.revision ?? saved?.revision ?? null,
          older ? current?.events[0]?.seq ?? null : null,
          recent || older ? null : paused ? Math.max(last, probe) : current ? last : (saved?.seq ?? 1) - 1);
        if (!live) return;
        if (!current) validated();
        if (next.reset || recent) {
          probe = 0;
          track(true);
          setExpanded(new Set());
          current = next;
        } else if (!current) {
          current = next;
        } else if (direction === 'poll' && !follow.current && (paused || current.events.length + next.events.length > LIMIT)) {
          probe = next.events[next.events.length - 1]?.seq ?? probe;
          if (!current.hasNewer && next.events.length) current = { ...current, hasNewer: true };
        } else if (next.events.length) {
          const merged = older ? [...next.events, ...current.events] : [...current.events, ...next.events];
          const overflow = merged.length > LIMIT;
          current = {
            ...next,
            events: older ? merged.slice(0, LIMIT) : merged.slice(-LIMIT),
            hasOlder: older ? next.hasOlder : overflow || current.hasOlder,
            hasNewer: older ? overflow || current.hasNewer : next.hasNewer,
          };
          if (overflow) {
            const kept = new Set(current.events.map(e => e.seq));
            setExpanded(old => new Set([...old].filter(seq => kept.has(seq))));
          }
        } else if (!older && current.hasNewer !== next.hasNewer) {
          // The index can finish a pending read without another visible event.
          current = { ...current, hasNewer: next.hasNewer };
        }
        if ((older || direction === 'newer') && !next.reset) track(false);
        if (!follow.current && view.current) restore.current = anchor(view.current) ?? restore.current;
        setPage(current);
        busy = false;
        if (queued) {
          const action = queued;
          queued = undefined;
          void load(action);
        } else {
          timer = setTimeout(() => void load('poll'), current.hasNewer && follow.current && next.events.length ? 0 : 1000);
        }
      } catch {
        if (live) { current = undefined; places.delete(key); unavailable(); }
      }
    }
    request.current = load;
    void load(saved ? 'poll' : 'recent');
    return () => {
      live = false;
      clearTimeout(timer);
      if (!current) return;
      const point = !follow.current && ((view.current && anchor(view.current)) ?? position.current);
      if (point) {
        places.set(key, { ...point, expanded: [...expandedRef.current], revision: current.revision });
      } else places.delete(key);
    };
  }, [key]);

  useLayoutEffect(() => {
    const el = view.current!;
    if (!page || !reading) return;
    if (follow.current) el.scrollTop = el.scrollHeight;
    else if (restore.current) {
      const { seq, offset } = restore.current;
      const target = rows.find(row => includes(row, seq));
      const row = target && el.querySelector<HTMLElement>(`[data-seq="${target.seq}"]`);
      if (row) el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - offset;
    }
    position.current = follow.current ? null : anchor(el);
    restore.current = null;
  }, [page, expanded, reading]);

  useLayoutEffect(() => {
    if (!reading) restore.current = position.current;
  }, [reading]);

  if (!reading) return null;
  return <div className="hs-conversation"><div className="hs-feed">
    <div className="hs-feed-scroll" ref={view} role="region" aria-label="Conversation" tabIndex={0}
      onScroll={e => {
        const el = e.currentTarget;
        const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 12;
        if (!bottom || !page?.hasNewer) track(bottom);
        if (!follow.current) position.current = anchor(el) ?? position.current;
      }}>
      {!page ? 'Loading conversation…' : !rows.length ? 'No recorded messages yet.' : null}
      {page?.hasOlder && <button type="button" onClick={() => request.current('older')}>Load earlier</button>}
      {rows.map(row => <Entry provider={identity.provider} key={row.seq} row={row} references={references}
        latest={!page?.hasNewer && row === rows[rows.length - 1]} open={[...expanded].some(seq => includes(row, seq))} toggle={() => {
        track(false);
        restore.current = anchor(view.current!);
        const next = new Set(expanded);
        for (const seq of expanded) if (includes(row, seq)) next.delete(seq);
        if (next.size === expanded.size) next.add(row.seq);
        setExpanded(next);
      }}/>)}
      {page?.hasNewer && <button type="button" onClick={() => request.current('newer')}>Load newer</button>}
    </div>
    {!following && <button type="button" className="hs-latest" onClick={() => request.current('recent')}>Jump to latest ↓</button>}
  </div></div>;
}

export function LiveSession({ session, granted, linked, places, references = null, drafts, focusTerminal, children }: {
  session: Hosted; granted: boolean; linked: boolean; places: ReadingPlaces; drafts?: ConversationDrafts;
  /** The short forms of the session's folder that are links (MCR-455), the same as its terminal gets */
  references?: ReferenceMatcher | null;
  focusTerminal: () => void; children: (reading: boolean) => ReactNode;
}) {
  const localDrafts = useRef<ConversationDrafts>(new Map());
  const identity = session.exit || session.harness?.state === 'exited' ? null : conversationOf(session, granted);
  const [reviewing, review] = useState(false);
  const [verified, verify] = useState(false);
  const switchButton = useRef<HTMLButtonElement>(null);
  const key = identity && JSON.stringify(identity);
  const terminalHost = useRef<HTMLDivElement>(null);
  const [selected, select] = useState<string | null>(null);
  const [error, setError] = useState(false);
  const [hidden, setHidden] = useState(document.hidden);
  useLayoutEffect(() => {
    const visibility = () => setHidden(document.hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, []);
  const composing = !!identity && !!key && selected === key && !linked;
  const attention = session.harness?.attention;
  const prompt = attention?.text || (attention || session.harness?.state === 'waiting' ? 'Check Terminal' : '');
  // The editor only mounts after validation. A terminal draft or prompt
  // must reveal Terminal even while that first read is still pending.
  const needsTerminal = !!prompt || !!session.harness?.draft;
  const reading = composing && !reviewing && !needsTerminal;
  useLayoutEffect(() => {
    if (!composing || hidden) verify(false);
  }, [composing, hidden]);
  useLayoutEffect(() => {
    if (composing && needsTerminal) review(true);
  }, [composing, needsTerminal]);
  useLayoutEffect(() => {
    if (linked || selected !== key) select(null);
    setError(false);
  }, [key, linked]);
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (reading && focused instanceof HTMLElement && terminalHost.current?.contains(focused)) focused.blur();
  }, [reading]);
  function terminal() {
    select(null);
    focusTerminal();
  }

  return <div className="hs-live-session">
    {identity && <div className="hs-view-switch" role="group" aria-label="Session view">
      <button type="button" aria-pressed={!reading} onClick={terminal}>Terminal</button>
      <button ref={switchButton} type="button" aria-pressed={reading} onClick={e => {
        e.currentTarget.focus();
        setError(false);
        review(needsTerminal);
        select(key);
      }}>Conversation</button>
      {error && <span role="status">Transcript unavailable</span>}
    </div>}
    <div className="hs-live-content">
      <div className="hs-live-terminal" ref={terminalHost} inert={reading}>{children(reading)}</div>
      {composing && !hidden && <ConversationBinding key={key} identity={identity} places={places} reading={reading} references={references}
        validated={() => verify(true)} unavailable={() => { select(null); setError(true); }}/>}
    </div>
    {composing && prompt && <button type="button" className="hs-handoff" onClick={terminal} title={prompt}>
      <strong>{attention?.kind === 'permission' ? 'Permission requested' : 'Needs attention'} · Open Terminal</strong>
      <span>{prompt}</span>
    </button>}
    {composing && !hidden && verified && <ConversationComposer key={key} binding={key} drafts={drafts ?? localDrafts.current}
      reviewing={!reading} review={() => review(true)} opener={switchButton.current}
      warning={prompt ? 'Resolve the prompt in Terminal before pasting.' : session.harness?.draft ? 'Terminal already has unsent input.' : ''}/>}
  </div>;
}
