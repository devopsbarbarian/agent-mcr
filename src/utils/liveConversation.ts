import { invoke } from '@tauri-apps/api/core';
import { commandDetail } from './activity';
import type { Hosted } from './harness';

export interface Conversation {
  sessionId: string;
  provider: 'claude' | 'codex';
  id: string;
}

export function conversationOf(h: Hosted, granted: boolean): Conversation | null {
  const provider = h.harness?.profile;
  const id = h.harness?.agentSession;
  return granted && h.harness?.foreign == null && id && (provider === 'claude' || provider === 'codex')
    ? { sessionId: h.id, provider, id } : null;
}

export interface LiveEvent {
  seq: number;
  at: string;
  kind: 'user' | 'assistant' | 'tool' | 'result' | 'error';
  text: string;
  tool: string | null;
  truncated: boolean;
  fact: { namespace?: string; callId: string; turnId: string; explicitError: boolean | null; exitCode: number | null } | null;
}

export interface Page extends Conversation {
  revision: string;
  reset: boolean;
  hasOlder: boolean;
  hasNewer: boolean;
  events: LiveEvent[];
}

export async function readPage(identity: Conversation, revision: string | null, before: number | null, after: number | null) {
  const page = await invoke<Page>('live_conversation', { ...identity, revision, before, after });
  if (page.sessionId !== identity.sessionId || page.provider !== identity.provider || page.id !== identity.id ||
      !page.revision || (!page.reset && revision !== page.revision)) throw new Error('Conversation changed');
  return page;
}

export const failed = (event: LiveEvent) => event.kind === 'error' || !!event.fact?.explicitError || !!event.fact?.exitCode;

interface Activity {
  seq: number;
  turn: string;
  // `copies` are the sequence numbers of repeated records this entry stands for.
  calls: { event: LiveEvent; result?: LiveEvent; copies: number[] }[];
}
type Call = Activity['calls'][number];

// A transcript can hold one call twice. Only the same ID, turn, tool and
// complete input prove it; a clipped input can differ after the cut.
function identity(event: LiveEvent) {
  const { fact } = event;
  return JSON.stringify([fact?.callId, fact?.turnId, fact?.namespace ?? '', event.tool, event.text,
    fact?.explicitError, fact?.exitCode, event.truncated && event.seq]);
}

// The index gives a Codex exit to the first copy of a reply only, so a copy
// may lack it. A copy that says anything new is another result, and so is one
// of another turn or with a turn where the first has none, and one that names
// another namespace than the first: in doubt both show.
function repeats(first: LiveEvent, next: LiveEvent) {
  const a = first.fact, b = next.fact;
  return a?.turnId === b?.turnId && (!b?.namespace || a?.namespace === b.namespace) &&
    first.text === next.text && !first.truncated && !next.truncated && (
    (a?.explicitError === b?.explicitError && a?.exitCode === b?.exitCode) ||
    (b?.explicitError == null && b?.exitCode == null));
}

// Keep unpaired results (including failures) when the call is on an earlier page.
// Claude puts a message id on the call but can leave the result's turn empty.
export function timeline(events: LiveEvent[]): (LiveEvent | Activity)[] {
  const rows: (LiveEvent | Activity)[] = [];
  // First which calls there are: records with one identity and no user message
  // between them are one call. By ID, all its calls in the loaded events.
  const records = new Map<LiveEvent, Call[]>();
  const known = new Map<string, Set<Call[]>>();
  const same = new Map<string, Call[]>();
  for (const event of events) {
    if (event.kind === 'user') same.clear();
    const id = event.fact?.callId;
    if (event.kind !== 'tool' || !id) continue;
    const key = identity(event);
    const call = same.get(key) ?? [];
    same.set(key, call);
    records.set(event, call);
    known.set(id, (known.get(id) ?? new Set()).add(call));
  }
  // By ID, the latest call since the last user message.
  const pending = new Map<string, Call[]>();
  let group: Activity | undefined;
  for (const event of events) {
    if (event.kind !== 'tool' && event.kind !== 'result') {
      rows.push(event);
      group = undefined;
      if (event.kind === 'user') pending.clear();
      continue;
    }
    const turn = event.fact?.turnId || '';
    const id = event.fact?.callId;
    const calls = id && pending.get(id);
    const owner = calls && calls[0].event.fact?.turnId;
    if (event.kind === 'result' && calls && (!turn || !owner || turn === owner)) {
      // With any other call under this ID, a repeated result can be that
      // one's outcome: it stays visible.
      const copy = known.get(id)!.size === 1 && calls.find(c => c.result && repeats(c.result, event));
      // A further result goes to a copy of the call only when it names no
      // other namespace than that one: the copy is no proof of a second call.
      const further = event.fact?.namespace && calls.some(c => c.result);
      const open = calls.find(c => !c.result && (!further || event.fact?.namespace === c.event.fact?.namespace));
      if (copy) copy.copies.push(event.seq);
      else if (open) open.result = event;
      if (copy || open) continue;
    }
    if (!group || (turn && group.turn && turn !== group.turn)) {
      group = { seq: event.seq, turn, calls: [] };
      rows.push(group);
    }
    if (turn) group.turn = turn;
    const entry: Call = { event, copies: [] };
    group.calls.push(entry);
    const call = records.get(event);
    if (id && call) {
      call.push(entry);
      pending.set(id, call);
    }
  }
  // Two different results prove two calls. A further record without a result
  // of its own is a copy of the first one.
  const copies = new Set<Call>();
  for (const [first, ...rest] of new Set(records.values())) {
    for (const entry of rest) {
      if (entry.result) continue;
      first.copies.push(entry.event.seq);
      copies.add(entry);
    }
  }
  if (!copies.size) return rows;
  return rows.flatMap<LiveEvent | Activity>(row => {
    if (!('calls' in row)) return [row];
    const calls = row.calls.filter(c => !copies.has(c));
    return calls.length ? [{ ...row, seq: calls[0].event.seq, calls }] : [];
  });
}

// Legacy facts could mistake stdout for a zero exit. A running header
// contradicts that fact. Never infer a successful exit from the preview.
function completed(provider: Conversation['provider'], result: LiveEvent) {
  if (result.fact?.exitCode !== 0) return false;
  return provider !== 'codex' ||
    !/^(?:Chunk ID: [^\r\n]*\r?\n)?(?:Wall time: [^\r\n]*\r?\n)?Process running with session ID /.test(result.text);
}

export function summary(group: Activity, provider: Conversation['provider']) {
  const commands = new Map<string, number>();
  const tools = new Map<string, number>();
  for (const { event, result } of group.calls) {
    if (commandDetail(provider, event)?.command) {
      // A paired tool reply can report a background process or a refusal.
      // Neither a request nor an arbitrary reply establishes a completed run.
      const state = failed(event) || (result && failed(result)) ? 'failed'
        : !result ? 'requested' : completed(provider, result) ? 'completed' : 'with a result';
      commands.set(state, (commands.get(state) ?? 0) + 1);
    } else {
      const prefix = event.fact?.namespace ? event.fact.namespace + '.' : '';
      const name = event.kind === 'result' ? 'Result' : prefix + (event.tool || 'Tool');
      const label = event.kind === 'tool' && !result && !failed(event) ? name + ' requested' : name;
      tools.set(label, (tools.get(label) ?? 0) + 1);
    }
  }
  return [
    ...Array.from(commands, ([state, n]) => `${n} command${n === 1 ? '' : 's'} ${state}`),
    ...Array.from(tools, ([name, n]) => n === 1 ? name : `${name} × ${n}`),
  ].join(' · ');
}
