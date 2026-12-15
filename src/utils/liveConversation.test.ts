import { expect, it } from 'vitest';
import { summary, timeline, type LiveEvent } from './liveConversation';

type Fact = NonNullable<LiveEvent['fact']>;

function call(seq: number, changes: Partial<LiveEvent> = {}, fact: Partial<Fact> = {}): LiveEvent {
  return { seq, at: 't' + seq, kind: 'tool', tool: 'exec_command', text: '{"cmd":"cargo test"}', truncated: false, ...changes,
    fact: { callId: 'c', turnId: 't', explicitError: null, exitCode: null, ...fact } };
}
const reply = (seq: number, text: string, fact: Partial<Fact> = {}, truncated = false) =>
  call(seq, { kind: 'result', tool: null, text, truncated }, fact);
const failure = (seq: number, text = 'denied', fact: Partial<Fact> = {}) =>
  reply(seq, text, { explicitError: true, exitCode: 7, ...fact });
const message = (seq: number, kind: 'user' | 'assistant') => ({ ...call(seq, { kind, tool: null, text: 'hi' }), fact: null });

// One line for each activity row, and [call, result] numbers for each entry.
function shown(events: LiveEvent[]) {
  const groups = timeline(events).flatMap(row => 'calls' in row ? [row] : []);
  return {
    labels: groups.map(group => summary(group, 'codex')),
    pairs: groups.flatMap(group => group.calls.map(c => [c.event.seq, c.result?.seq ?? null])),
  };
}

it.each<[string, LiveEvent[], string, number[]]>([
  ['before the result', [call(1), call(2), failure(3)], '1 command failed', [1, 3]],
  ['around the result', [call(1), failure(2), call(3)], '1 command failed', [1, 2]],
  ['around a message', [call(1), message(2, 'assistant'), call(3), failure(4)], '1 command failed', [1, 4]],
  ['beside another call', [call(1), call(2, {}, { callId: 'd' }), call(3), failure(4), reply(5, 'ok', { callId: 'd', exitCode: 0 })],
    '1 command failed · 1 command completed', [1, 4, 2, 5]],
  ['with the result repeated', [call(1), call(2), failure(3), failure(4)], '1 command failed', [1, 3]],
  // The index gives an exit to the first copy of a Codex reply only.
  ['with a bare copy of the result', [call(1), failure(2), call(3), reply(4, 'denied')], '1 command failed', [1, 2]],
])('shows one outcome for a call recorded twice %s', (_, events, label, pairs) => {
  const view = shown(events);
  expect(view.labels).toEqual([label]);
  expect(view.pairs.flat()).toEqual(pairs);
});

it('shows one request while a call recorded twice has no result', () => {
  expect(shown([call(1), call(2), call(3)])).toEqual({ labels: ['1 command requested'], pairs: [[1, null]] });
});

it.each<[string, LiveEvent, LiveEvent]>([
  ['no ID', call(1, {}, { callId: '' }), call(2, {}, { callId: '' })],
  ['no facts', { ...call(1), fact: null }, { ...call(2), fact: null }],
  ['different IDs', call(1), call(2, {}, { callId: 'd' })],
  ['different commands', call(1), call(2, { text: '{"cmd":"cargo build"}' })],
  ['different tools', call(1), call(2, { tool: 'shell_command' })],
  ['different namespaces', call(1), call(2, {}, { namespace: 'functions' })],
  ['different turns', call(1), call(2, {}, { turnId: 'u' })],
  ['one unknown turn', call(1), call(2, {}, { turnId: '' })],
  ['clipped input', call(1, { truncated: true }), call(2, { truncated: true })],
])('keeps two calls with %s apart', (_, first, second) => {
  expect(shown([first, second]).pairs).toEqual([[1, null], [2, null]]);
  const { callId = 'c', turnId = 't' } = second.fact ?? {};
  // The later call takes the one result, and the earlier one stays a request.
  if (callId) expect(shown([first, second, failure(3, 'denied', { callId, turnId })]).pairs).toContainEqual([1, null]);
});

it('keeps a call with the same ID apart after a user message', () => {
  for (const turnId of ['', 't']) {
    const view = shown([call(1, {}, { turnId }), failure(2, 'denied', { turnId }), message(3, 'user'), call(4, {}, { turnId })]);
    expect(view).toEqual({ labels: ['1 command failed', '1 command requested'], pairs: [[1, 2], [4, null]] });
  }
});

it.each([
  ['after both calls', [call(1), call(2), failure(3), reply(4, 'ok', { exitCode: 0 })], [[1, 3], [2, 4]]],
  ['each after its call', [call(1), failure(2), call(3), reply(4, 'ok', { exitCode: 0 })], [[1, 2], [3, 4]]],
  ['with a late failure', [call(1), reply(2, 'ok', { exitCode: 0 }), call(3), failure(4)], [[1, 2], [3, 4]]],
])('shows both outcomes of a reused ID with two results %s', (_, events, pairs) => {
  const view = shown(events);
  expect(view.pairs).toEqual(pairs);
  expect(view.labels[0]).toContain('1 command failed');
  expect(view.labels[0]).toContain('1 command completed');
});

it('keeps each further result that is not a plain copy visible', () => {
  const ok = reply(2, 'ok', { exitCode: 0 });
  for (const [first, second] of [
    [ok, failure(3, 'ok')],
    [failure(2), failure(3, 'another reason')],
    [reply(2, 'one'), reply(3, 'two')],
    [{ ...ok, truncated: true }, { ...ok, seq: 3, truncated: true }],
  ]) expect(shown([call(1), first, second]).pairs).toEqual([[1, 2], [3, null]]);
});

// A copy may lack the namespace. One that names another is another failure.
it.each<[string, string | undefined, string | undefined, (number | null)[][]]>([
  ['two namespaces', 'functions', 'other', [[1, 2], [3, null]]],
  ['a namespace only on the second', '', 'other', [[1, 2], [3, null]]],
  ['a namespace only on the first', 'functions', '', [[1, 2]]],
  ['one namespace', 'functions', 'functions', [[1, 2]]],
  ['no namespace, as none and as empty', undefined, '', [[1, 2]]],
])('tells the same failure twice from two failures with %s', (_, first, second, pairs) => {
  const events = [call(1, {}, { namespace: 'functions' }), failure(2, 'denied', { namespace: first }), failure(3, 'denied', { namespace: second })];
  expect(shown(events).pairs).toEqual(pairs);
});

// MCR-504 review: a later record of the call is no proof that a further result
// of another namespace is the call's own. The first result pairs as it comes.
it.each([true, false])('gives no record of a call the further result of another namespace, isError %s', explicitError => {
  const both = [call(1, {}, { namespace: 'functions' }), call(2, {}, { namespace: 'functions' })];
  const own = (seq: number) => reply(seq, 'own', { explicitError, namespace: 'functions' });
  const other = (seq: number) => reply(seq, 'other', { explicitError, namespace: 'other' });
  expect(shown([...both, own(3), other(4)]).pairs).toEqual([[1, 3], [4, null]]);
  expect(shown([both[0], own(2), { ...both[1], seq: 3 }, other(4)]).pairs).toEqual([[1, 2], [4, null]]);
  expect(shown([...both, other(3), own(4)]).pairs).toEqual([[1, 3], [2, 4]]);
  // The first record is on an earlier page
  expect(shown([both[1], own(3), other(4)]).pairs).toEqual([[2, 3], [4, null]]);
  expect(shown([both[1], other(3), own(4)]).pairs).toEqual([[2, 3], [4, null]]);
  // A result without a namespace can be the second record's, one that names a namespace the record lacks cannot
  expect(shown([...both, own(3), reply(4, 'more', { explicitError })]).pairs).toEqual([[1, 3], [2, 4]]);
  expect(shown([call(1), call(2), reply(3, 'own', { explicitError }), other(4)]).pairs).toEqual([[1, 3], [4, null]]);
});

it('joins a result to a later copy of its call only once the call itself is loaded', () => {
  const page = [failure(2), call(3)];
  expect(shown(page).pairs).toEqual([[2, null], [3, null]]);
  expect(shown([call(1), ...page]).pairs).toEqual([[1, 2]]);
});

// Either call can own the second result, so it proves a second failure.
it.each<[string, LiveEvent[], string[], (number | null)[][]]>([
  ['two commands', [call(1, { text: '{"cmd":"ls"}' }), call(2, { text: '{"cmd":"pwd"}' }), failure(3), failure(4)],
    ['1 command requested · 1 command failed · Result'], [[1, null], [2, 3], [4, null]]],
  ['two commands, one recorded twice', [call(1, { text: '{"cmd":"ls"}' }), call(2, { text: '{"cmd":"pwd"}' }), call(3, { text: '{"cmd":"ls"}' }), failure(4), failure(5), failure(6)],
    ['2 commands failed · 1 command requested · Result'], [[1, 4], [2, null], [3, 5], [6, null]]],
  ['two clipped commands', [call(1, { truncated: true }), call(2, { truncated: true }), failure(3), failure(4)],
    ['exec_command requested · exec_command · Result'], [[1, null], [2, 3], [4, null]]],
  ['two turns', [call(1), call(2, {}, { turnId: 'u' }), failure(3, 'denied', { turnId: '' }), failure(4, 'denied', { turnId: '' })],
    ['1 command requested', '1 command failed · Result'], [[1, null], [2, 3], [4, null]]],
  ['two turns, the first result without one', [call(1, { text: '{"cmd":"ls"}' }), call(2, { text: '{"cmd":"pwd"}' }, { turnId: 'u' }), failure(3, 'denied', { turnId: '' }), failure(4, 'denied', { turnId: 'u' })],
    ['1 command requested', '1 command failed · Result'], [[1, null], [2, 3], [4, null]]],
  ['two commands around a user message', [call(1, { text: '{"cmd":"ls"}' }), message(2, 'user'), call(3, { text: '{"cmd":"pwd"}' }), failure(4), failure(5)],
    ['1 command requested', '1 command failed · Result'], [[1, null], [3, 4], [5, null]]],
])('hides no repeated failure of one ID for %s', (_, events, labels, pairs) => {
  const view = shown(events);
  expect(view.pairs).toEqual(pairs);
  expect(view.labels).toEqual(labels);
});

// The same failure in two turns is two results, also for a call without a turn.
it.each<[string, string[], (number | null)[][]]>([
  ['t, u', ['t', 'u'], [[1, 3], [2, 4]]],
  ['none, t, u', ['', 't', 'u'], [[1, 3], [2, 4], [5, null]]],
  ['t, t, u', ['t', 't', 'u'], [[1, 3], [2, 5]]],
])('keeps the results of a call recorded twice without a turn apart by their turns: %s', (_, turns, pairs) => {
  const results = turns.map((turnId, i) => failure(i + 3, 'denied', { turnId }));
  expect(shown([call(1, {}, { turnId: '' }), call(2, {}, { turnId: '' }), ...results]).pairs).toEqual(pairs);
});

// One ID, every transcript of up to five events: calls of two commands and a
// failure, each in turn t, in turn u or without a turn, and user messages. The
// later part of each is in the list too, as a page without its earlier one.
it('hides no result that can be another one in any short transcript of one ID', () => {
  const turns = ['t', 'u', ''];
  const alphabet = [
    ...['ls', 'pwd'].flatMap(text => turns.map(turnId => (seq: number) => call(seq, { text }, { turnId }))),
    ...turns.map(turnId => (seq: number) => failure(seq, 'denied', { turnId })),
    (seq: number) => message(seq, 'user'),
  ];
  const wrong: string[] = [];
  let different = 0, single = 0;
  const check = (events: LiveEvent[]) => {
    const results = events.filter(e => e.kind === 'result');
    const calls = events.filter(e => e.kind === 'tool');
    const asked = (e: LiveEvent) => events.filter(o => o.kind === 'user' && o.seq < e.seq).length;
    const pairs = timeline(events).flatMap(row => 'calls' in row ? row.calls.map(c => [c.event.seq, c.result?.seq ?? null]) : []);
    const visible = results.filter(r => pairs.flat().includes(r.seq));
    const requested = pairs.filter(([seq, result]) => result === null && calls.some(c => c.seq === seq)).length;
    const turnsOf = (list: LiveEvent[]) => new Set(list.map(r => r.fact!.turnId));
    const tell = () => wrong.push(events.map(e => e.kind === 'user' ? 'user' : `${e.text}/${e.fact!.turnId}`).join(', ') + ' shows ' + JSON.stringify(pairs));
    if (new Set(calls.map(e => [e.text, e.fact!.turnId, asked(e)].join())).size > 1) {
      different++;
      if (visible.length !== results.length) tell();
    } else if (events[0]?.kind === 'tool' && !events.some(e => e.kind === 'user')) {
      // All records are of one call. Results in one turn are one failure, those
      // in more turns at least one for each, and no request shows beside them.
      // A result of another turn than the call's is none of its own.
      single++;
      const { turnId } = calls[0].fact!;
      const others = turnId ? results.filter(r => !['', turnId].includes(r.fact!.turnId)) : [];
      const own = turnsOf(results.filter(r => !others.includes(r))).size;
      const shows = visible.length - others.length;
      if (shows < own || (own < 2 && shows !== own) || requested !== (own ? 0 : 1)) tell();
    }
    // On any page, also one that starts after the call
    if (turnsOf(visible).size !== turnsOf(results).size) tell();
  };
  const grow = (events: LiveEvent[]) => {
    check(events);
    if (events.length < 5) for (const make of alphabet) grow([...events, make(events.length + 1)]);
  };
  grow([]);
  expect(wrong.slice(0, 5)).toEqual([]);
  expect([different, single].every(n => n > 1000)).toBe(true);
}, 30_000);

it('joins a repeated result only while every call with its ID is the same one', () => {
  expect(shown([call(1), failure(2), failure(3)]).pairs).toEqual([[1, 2]]);
  // Each other call might own it: in another turn, made after it, or asked for anew.
  expect(shown([call(1), call(2, {}, { turnId: 'u' }), failure(3, 'denied', { turnId: 'u' }), failure(4, 'denied', { turnId: 'u' })]).pairs)
    .toEqual([[1, null], [2, 3], [4, null]]);
  expect(shown([call(1), failure(2), failure(3), call(4, { text: '{"cmd":"pwd"}' })]).pairs).toEqual([[1, 2], [3, null], [4, null]]);
  expect(shown([call(1), message(2, 'user'), call(3), failure(4), failure(5)]).pairs).toEqual([[1, null], [3, 4], [5, null]]);
});
