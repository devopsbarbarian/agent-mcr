// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { invoke } from '@tauri-apps/api/core';
import type { Hosted } from '../utils/harness';
import type { LiveEvent } from '../utils/liveConversation';
import { commandOutput, detail } from '../utils/activity';
import { LiveSession } from './LiveConversation';

vi.mock('@tauri-apps/api/core', async original => ({ ...await original<object>(), invoke: vi.fn() }));

function call(seq: number, tool: string | null, text: string, callId: string): LiveEvent {
  return { seq, tool, text, at: '', kind: tool ? 'tool' : 'result', truncated: false,
    fact: { callId, turnId: 't', explicitError: null, exitCode: null } };
}

const hostile = '<img src="file:///secret"><script>bad()</script>\u202e';
const patch = ['*** Begin Patch', '*** Update File: ../a', '@@', '-before', '+' + hostile, '*** End Patch'].join('\n');
const edit = JSON.stringify({ file_path: '../a', old_string: 'before', new_string: hostile });

it.each(['claude', 'codex'] as const)('expands inert %s activity with independent progress and a failed edit', async provider => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div');
  const root = createRoot(host);
  const claude = provider === 'claude';
  const cmd = (seq: number, id: string) => call(seq, claude ? 'Bash' : 'exec_command',
    JSON.stringify(claude ? { command: id } : { cmd: id }), id);
  const denied = call(5, null, 'denied', 'change');
  denied.fact!.explicitError = true;
  vi.mocked(invoke).mockReset().mockResolvedValue({
    sessionId: 'pty', id: 'a', provider, revision: 'r', reset: true, events: [
      cmd(1, 'one'), cmd(2, 'two'), call(3, claude ? 'Edit' : 'apply_patch', claude ? edit : patch, 'change'),
      call(4, null, '2%\r\x1b[2Kdone\r\n' + hostile, 'two'), denied,
      { ...call(6, null, 'first\nold\rnew', 'one'), truncated: true }, cmd(7, 'inspect'),
    ],
  });
  const session = { id: 'pty', harness: { profile: provider, agentSession: 'a' } } as Hosted;
  const click = async (label: string) => {
    await act(async () => host.querySelectorAll('button').forEach(b => {
      if (b.textContent?.includes(label)) b.click();
    }));
  };
  try {
    act(() => root.render(<LiveSession session={session} granted linked={false} places={new Map()} focusTerminal={vi.fn()}>
      {() => null}
    </LiveSession>));
    await click('Conversation');
    expect(host.textContent).toContain('failed · denied');
    expect(host.querySelector('section')).toBeNull();
    expect(host.textContent).toContain('No result shown · inspect');
    await click('Ran 3 commands');
    const sections = host.querySelectorAll('section');
    expect(sections[0].textContent).toContain('oneOutputfirst\nnewPreview truncated');
    expect(sections[1].textContent).toContain('twoOutputdone\n<img');
    expect(sections[1].textContent).not.toContain('2%');
    sections[0].querySelector('summary')!.click();
    expect(sections[0].querySelector('details')!.open).toBe(false);
    expect(sections[1].querySelector('details')!.open).toBe(true);
    expect(sections[3].textContent).toContain('No matching result');
    expect(sections[2].textContent).toContain('Requested change');
    expect(sections[2].querySelector('.removed')?.textContent).toContain('-before');
    expect(sections[2].querySelector('.added')?.textContent).toContain('+<img');
    expect(host.textContent).toContain('\\u202e');
    expect(host.querySelector('img, a, script, iframe')).toBeNull();
    expect(invoke).toHaveBeenCalledTimes(1);
    await click('Ran 3 commands');
    expect(host.querySelector('section')).toBeNull();
    expect(host.textContent).toContain('denied');
  } finally { act(() => root.unmount()); }
});

it('does not infer edits from tool output, shell scripts, namespaced calls or incomplete input', () => {
  const change = call(1, 'apply_patch', patch, 'p');
  expect(detail('codex', call(2, null, patch, 'p'))).toBeNull();
  expect(detail('claude', change)).toBeNull();
  expect(detail('codex', { ...change, fact: { ...change.fact!, namespace: 'other' } })).toBeNull();
  expect(detail('codex', call(1, 'exec_command', JSON.stringify({ cmd: patch }), 'p'))?.kind).toBe('command');
  expect(detail('codex', { ...change, truncated: true })?.kind).toBe('fallback');
  expect(detail('codex', { ...change, text: patch.slice(0, -1) })?.kind).toBe('fallback');
  expect(detail('claude', call(1, 'Write', edit, 'p'))?.kind).toBe('fallback');
  expect(detail('claude', call(1, 'Edit', '{}', 'p'))?.kind).toBe('fallback');
  expect(detail('claude', call(1, 'Edit', edit.replace('before', '\\n'.repeat(301)), 'p'))).toMatchObject({ reason: 'Diff exceeds 300 lines' });
});

it('limits redraws to one line, keeps Unicode and strips terminal links and styles', () => {
  expect(commandOutput('a\r\nb\r10%\r100%\r')).toBe('a\n100%');
  expect(commandOutput('🌱x\b\x1b[31mred\x1b[0m\x1b]8;;file:///x\x07link\x1b]8;;\x07')).toBe('🌱redlink');
});
