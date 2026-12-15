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
  calls: { event: LiveEvent; result?: LiveEvent }[];
}

// Keep unpaired results (including failures) when the call is on an earlier page.
// Claude puts a message id on the call but can leave the result's turn empty.
export function timeline(events: LiveEvent[]) {
  const rows: (LiveEvent | Activity)[] = [];
  const pending = new Map<string, Activity['calls'][number]>();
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
    const call = id && pending.get(id);
    if (event.kind === 'result' && call && (!turn || !call.event.fact?.turnId || turn === call.event.fact.turnId)) {
      call.result = event;
      pending.delete(id);
      continue;
    }
    if (!group || (turn && group.turn && turn !== group.turn)) {
      group = { seq: event.seq, turn, calls: [] };
      rows.push(group);
    }
    if (turn) group.turn = turn;
    const entry = { event };
    group.calls.push(entry);
    if (event.kind === 'tool' && id) pending.set(id, entry);
  }
  return rows;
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
