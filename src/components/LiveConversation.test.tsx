// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { Hosted, Tracked } from '../utils/harness';
import { timeline, type LiveEvent, type Page } from '../utils/liveConversation';
import { LiveSession, type ReadingPlaces } from './LiveConversation';

vi.mock('@tauri-apps/api/core', async original => ({ ...await original<object>(), invoke: vi.fn() }));
const read = vi.mocked(invoke);
const identity = { provider: 'claude' as const, id: 'a', sessionId: 'live' };
const event = (seq: number, kind: LiveEvent['kind'] = 'assistant', text = 'Answer ' + seq): LiveEvent =>
  ({ seq, at: '', kind, text, tool: null, truncated: false, fact: null });
const page = (events: LiveEvent[], changes?: Partial<Page>): Page =>
  ({ ...identity, events, revision: 'r', reset: true, hasOlder: false, hasNewer: false, ...changes });
const fact = (callId: string, turnId = '') => ({ callId, turnId, explicitError: null, exitCode: null });
const focus = vi.fn();
let host: HTMLElement;
let root: Root;
let places: ReadingPlaces;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.useFakeTimers();
  read.mockReset();
  focus.mockClear();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  places = new Map();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function show(changes: Partial<Tracked> = {}, granted = true, linked = false) {
  const session = { id: 'live', harness: { profile: 'claude', agentSession: 'a', ...changes } } as Hosted;
  act(() => root.render(<LiveSession session={session} granted={granted} linked={linked} focusTerminal={focus} places={places}>
    {reading => <textarea disabled={reading}/>}
  </LiveSession>));
}
const click = async (label: string) => {
  const button = [...host.querySelectorAll('button')].find(el => el.textContent?.includes(label));
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
};
const tick = async (ms = 1000) => { await act(async () => vi.advanceTimersByTimeAsync(ms)); };

it('pairs parallel results across pages, keeps orphan and standalone errors visible and respects turns', async () => {
  const call = (seq: number, id: string, turn = 'one') => ({ ...event(seq, 'tool', id), tool: 'Read', fact: fact(id, turn) });
  const result = { ...event(3, 'result', 'denied'), fact: { ...fact('b'), explicitError: true } };
  read.mockResolvedValueOnce(page([result, { ...event(4, 'result', 'success'), fact: fact('a') }, event(5, 'error', 'agent failed')], { hasOlder: true }))
    .mockResolvedValueOnce(page([call(1, 'a'), call(2, 'b')], { reset: false, hasNewer: true }));
  show();
  await click('Conversation');
  expect(host.textContent).toContain('denied');
  await click('Load earlier');
  expect(read).toHaveBeenLastCalledWith('live_conversation', { ...identity, before: 3, after: null, revision: 'r' });
  expect(host.textContent).toContain('Read failed');
  expect(host.textContent).toContain('agent failed');
  expect(host.textContent).not.toContain('success');
  await click('Read × 2');
  expect([...host.querySelectorAll('section')].map(e => e.textContent)).toEqual(['ReadaResultsuccess', 'ReadbResultdenied']);
  expect(timeline([call(1, 'a'), call(2, 'b', 'two')])).toHaveLength(2);
});

it('shows one outcome for a call recorded on both sides of a page edge, also after a reopen', async () => {
  const call = (seq: number, command = 'ls', id = 'c') =>
    ({ ...event(seq, 'tool', JSON.stringify({ command })), tool: 'Bash', fact: fact(id, 'one') });
  const denied = { ...event(4, 'result', 'denied'), fact: { ...fact('c'), explicitError: true } };
  const all = [call(1), event(2), call(3), denied, call(5, 'ls', 'd')];
  const once = () => {
    expect(host.textContent).toContain('1 command failed');
    expect(host.querySelectorAll('.error')).toHaveLength(1);
    expect(host.textContent!.match(/requested/g)).toHaveLength(1);
  };
  const details = () => [...host.querySelectorAll('section')].map(e => e.textContent);
  read.mockResolvedValueOnce(page(all.slice(2), { hasOlder: true }))
    .mockResolvedValueOnce(page(all.slice(0, 2), { reset: false, hasNewer: true }))
    .mockResolvedValueOnce(page(all));
  show();
  await click('Conversation');
  once();
  await click('1 command failed');
  expect(details()).toEqual(['BashlsOutputdenied', 'BashlsNo matching result in this view']);
  await click('Load earlier');
  once();
  // The entry the reader opened is now the earlier record of the same call.
  expect(details()).toEqual(['BashlsOutputdenied']);
  await click('1 command failed');
  expect(details()).toEqual([]);
  await click('Terminal');
  places.clear();
  await click('Conversation');
  once();
  await click('1 command failed');
  await click('1 command requested');
  expect(details()).toEqual(['BashlsOutputdenied', 'BashlsNo matching result in this view']);
});

it.each([[true, false], [true, true], [false, false], [false, true]])(
  'shows a result of another namespace beside a command recorded twice, not under it (isError %s, it comes first %s)', async (explicitError, first) => {
    const named = (namespace: string) => ({ ...fact('x', 'one'), namespace });
    const call = (seq: number) => ({ ...event(seq, 'tool', '{"cmd":"ls"}'), tool: 'exec_command', fact: named('functions') });
    const result = (seq: number, namespace: string) =>
      ({ ...event(seq, 'result', 'from ' + namespace), fact: { ...named(namespace), explicitError } });
    const late = first ? [result(3, 'other'), result(4, 'functions')] : [result(3, 'functions'), result(4, 'other')];
    const codex = { provider: 'codex' as const };
    read.mockResolvedValueOnce(page([call(2), ...late], { ...codex, hasOlder: true }))
      .mockResolvedValueOnce(page([call(1)], { ...codex, reset: false, hasNewer: true }));
    show({ profile: 'codex' });
    await click('Conversation');
    const state = explicitError ? 'failed' : 'with a result';
    const errors = () => [...host.querySelectorAll('.error')].map(e => e.textContent);
    const details = () => [...host.querySelectorAll('section')].map(e => e.textContent);
    const [own, further] = late.map(e => e.text);
    // One record: the further result is a row of its own, whichever it is.
    expect(host.textContent).toContain(`1 command ${state} · Result`);
    expect(errors()).toEqual(explicitError ? ['exec_command failed · ' + own, 'Tool failed · ' + further] : []);
    await click('Load earlier');
    // The second record takes a further result of its own namespace only.
    expect(host.textContent).toContain(first ? `2 commands ${state}` : `1 command ${state} · Result`);
    expect(errors()).toEqual(explicitError ? ['exec_command failed · ' + own, (first ? 'exec_command' : 'Tool') + ' failed · ' + further] : []);
    if (!details().length) await click('command');
    expect(details()).toHaveLength(2);
    expect(details()[0]).toContain('ls');
    expect(details()[0]).toContain(own);
    expect(details()[1]).toContain(further);
    expect(details()[1]!.includes('ls')).toBe(first);
  });

it('drops a pending copy of a call when its result arrives on a later page', async () => {
  const call = (seq: number) => ({ ...event(seq, 'tool', '{"command":"ls"}'), tool: 'Bash', fact: fact('c', 'one') });
  const denied = { ...event(3, 'result', 'denied'), fact: { ...fact('c'), explicitError: true } };
  read.mockResolvedValueOnce(page([call(1), call(2)]))
    .mockResolvedValueOnce(page([denied, call(4)], { reset: false, hasOlder: true }))
    .mockResolvedValue(page([], { reset: false, hasOlder: true }));
  show();
  await click('Conversation');
  expect(host.querySelector('article')!.textContent).toBe('▸ 1 command requestedNo result shown · ls');
  await tick();
  expect(host.querySelector('article')!.textContent).toBe('▸ 1 command failedBash failed · denied');
  await click('1 command failed');
  expect(host.querySelectorAll('section')).toHaveLength(1);
});

it('renders reader Markdown without navigation, active HTML or image loads and labels clipped previews', async () => {
  read.mockResolvedValue(page([{ ...event(1, 'user', '**hello** <script>x()</script> ![x](//example.test/x) [link](file:///a)'), truncated: true },
    event(2, 'assistant', '# Hi\n\n![y](https://example.test/) [web](https://example.test/)\n\n```mermaid\n<img src=x>\n```')]));
  show();
  await click('Conversation');
  expect(host.querySelector('.markdown-body strong')?.textContent).toBe('hello');
  expect(host.querySelector('h1')?.textContent).toBe('Hi');
  expect(host.querySelector('img, script, a, [data-src], [data-mermaid]')).toBeNull();
  expect(host.textContent).toContain('Preview truncated');
});

it('discards late A replies across A → B → A, revocation and foreign identity under a permission notice', async () => {
  let resolve!: (p: Page) => void;
  read.mockReturnValueOnce(new Promise(done => { resolve = done; })).mockResolvedValue(page([event(1, 'assistant', 'fresh')]));
  show();
  await click('Conversation');
  await tick(3000);
  expect(read).toHaveBeenCalledTimes(1);
  show({ agentSession: 'b' });
  expect(host.querySelector('.hs-feed')).toBeNull();
  show();
  await click('Conversation');
  await act(async () => resolve(page([event(1, 'assistant', 'stale')])));
  expect(host.textContent).toContain('fresh');
  expect(host.textContent).not.toContain('stale');
  show({ foreign: '', attention: { kind: 'permission', text: 'Allow?', since: 1 } });
  expect(host.textContent).not.toContain('fresh');
  expect(host.querySelector('.hs-view-switch')).toBeNull();
  show();
  await click('Conversation');
  show({}, false);
  expect(host.textContent).not.toContain('fresh');
  show({ profile: 'shell' });
  expect(host.querySelector('.hs-view-switch')).toBeNull();
  show({ agentSession: null });
  expect(host.querySelector('.hs-view-switch')).toBeNull();
  await tick();
  expect(read).toHaveBeenCalledTimes(3);
});

it('hands off a Codex prompt immediately even during a read and reveals the terminal for peer links', async () => {
  read.mockReturnValue(new Promise(() => {}));
  show({ profile: 'codex' });
  const input = host.querySelector('textarea')!;
  input.value = 'draft';
  await click('Conversation');
  expect(input.closest('[inert]')).toBeTruthy();
  show({ profile: 'codex', attention: { kind: 'permission', text: 'Allow?', since: 1 } });
  expect(host.textContent).toContain('Allow?');
  await click('Open Terminal');
  expect(focus).toHaveBeenCalledOnce();
  expect(host.querySelector('textarea')).toBe(input);
  expect(input.value).toBe('draft');
  expect(input.closest('[inert]')).toBeNull();
  await click('Conversation');
  show({ profile: 'codex' }, true, true);
  expect(input.closest('[inert]')).toBeNull();
});

it('follows from empty, drains bursts within a bounded window, resets reused sequences and rejects wrong providers', async () => {
  const batch = (n: number) => page(Array.from({ length: 50 }, (_, i) => event(n + i)), { reset: false, hasNewer: n < 301 });
  read.mockResolvedValueOnce(page([]));
  for (let i = 1; i <= 301; i += 50) read.mockResolvedValueOnce(batch(i));
  read.mockResolvedValueOnce(page([event(1, 'assistant', 'replacement')], { revision: 'next' }))
    .mockResolvedValueOnce(page([event(2, 'assistant', 'wrong')], { provider: 'codex' }));
  show();
  await click('Conversation');
  await tick(1050);
  expect(read.mock.calls[1][1]).toEqual({ ...identity, revision: 'r', after: 0, before: null });
  expect(host.querySelectorAll('article')).toHaveLength(150);
  expect(host.textContent).toContain('Answer 350');
  await tick();
  expect(host.textContent).toContain('replacement');
  expect(host.textContent).not.toContain('Answer 350');
  await tick();
  expect(host.textContent).toContain('Transcript unavailable');
  expect(host.querySelector('article')).toBeNull();
});

it('keeps a scrolled anchor on prepend and reloads that place without caching text', async () => {
  read.mockResolvedValueOnce(page([event(3), event(4)], { hasOlder: true }))
    .mockResolvedValueOnce(page([event(1), event(2)], { reset: false, hasNewer: true }))
    .mockResolvedValueOnce(page([event(3), event(4)], { reset: false, hasOlder: true }));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    const rows = [...host.querySelectorAll('article')];
    const top = this.tagName === 'ARTICLE' ? rows.indexOf(this) * 100 - this.parentElement!.scrollTop : 0;
    return new DOMRect(0, top, 400, 100);
  });
  show();
  await click('Conversation');
  const el = host.querySelector<HTMLElement>('.hs-feed-scroll')!;
  Object.defineProperties(el, { scrollHeight: { value: 200 }, clientHeight: { value: 100 } });
  el.scrollTop = 25;
  act(() => el.dispatchEvent(new Event('scroll')));
  await click('Load earlier');
  expect(el.scrollTop).toBe(225);
  await click('Terminal');
  expect(JSON.stringify([...places])).not.toContain('Answer');
  await click('Conversation');
  expect(read).toHaveBeenLastCalledWith('live_conversation', { ...identity, revision: 'r', after: 2, before: null });
  expect(host.querySelector('.hs-feed-scroll')!.scrollTop).toBe(25);
});

it('preserves an expanded orphan on prepend, shows nonzero exits and bounds a long preview', async () => {
  const result = { ...event(2, 'result', '界'.repeat(12000)), fact: { ...fact('cmd'), exitCode: 7 }, truncated: true };
  read.mockResolvedValueOnce(page([result], { hasOlder: true }))
    .mockResolvedValueOnce(page([{ ...event(1, 'tool', '{"command":"ls"}'), tool: 'Bash', fact: fact('cmd') }], { reset: false, hasNewer: true }));
  show();
  await click('Conversation');
  expect(host.textContent).toContain('exit 7');
  expect(host.textContent!.length).toBeLessThan(500);
  await click('Result');
  await click('Load earlier');
  expect(host.textContent).toContain('1 command failed');
  expect(host.textContent).toContain('界'.repeat(12000));
  expect(host.textContent).toContain('Preview truncated');
  await click('1 command failed');
  expect(host.textContent).toContain('Bash failed (exit 7)');
  expect(host.querySelector('section')).toBeNull();
});

it('ignores a delayed poll after revocation and fails closed on a denied read after regrant', async () => {
  let resolve!: (p: Page) => void;
  read.mockResolvedValueOnce(page([event(1)])).mockReturnValueOnce(new Promise(done => { resolve = done; }))
    .mockRejectedValueOnce(new Error('grant missing'));
  show();
  await click('Conversation');
  await tick();
  show({}, false);
  show();
  await click('Conversation');
  await act(async () => resolve(page([event(2)], { reset: false })));
  expect(host.textContent).toContain('Transcript unavailable');
  expect(host.querySelector('article')).toBeNull();
  expect(host.querySelector('[inert]')).toBeNull();
  await tick();
  expect(read).toHaveBeenCalledTimes(3);
});

it('suspends transcript reads while hidden and requests a fresh binding on return', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  read.mockResolvedValueOnce(page([event(1)])).mockResolvedValueOnce(page([event(2)]));
  show();
  await click('Conversation');
  hidden.mockReturnValue(true);
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await tick(5000);
  expect(read).toHaveBeenCalledTimes(1);
  expect(host.textContent).not.toContain('Answer 1');
  hidden.mockReturnValue(false);
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(host.textContent).toContain('Answer 2');
});

it('waits between empty index catch-up pages and stops draining when the index finishes', async () => {
  read.mockResolvedValueOnce(page([], { hasNewer: true }))
    .mockResolvedValueOnce(page([], { reset: false, hasNewer: true }))
    .mockResolvedValue(page([], { reset: false }));
  show();
  await click('Conversation');
  await tick(2100);
  expect(read).toHaveBeenCalledTimes(3);
  expect(host.textContent).not.toContain('Load newer');
});
