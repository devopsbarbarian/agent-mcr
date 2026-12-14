import type { Conversation, LiveEvent } from './liveConversation';

// Make controls visible in source, including bidi overrides that could disguise
// a path or a diff marker. Never interpret escape sequences in command inputs.
export function literal(text: string) {
  return text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,
    c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

// Only the current result owns a redraw buffer. A CR starts another frame
// on this line. A trailing CR alone does not erase the last frame.
export function commandOutput(text: string) {
  const clean = text.replace(/\x1b\][^\x07\x1b\r\n]*(?:\x07|\x1b\\)?|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n');
  const lines: string[] = [];
  let line: string[] = [];
  let redraw = false;
  for (const c of clean) {
    if (c === '\r') { redraw = true; continue; }
    if (c === '\n') { lines.push(line.join('')); line = []; }
    else {
      if (redraw) line = [];
      if (c === '\b') line.pop();
      else line.push(c);
    }
    redraw = false;
  }
  return literal([...lines, line.join('')].join('\n'));
}

type Command = { kind: 'command'; command: string | null };

type Detail =
  | Command
  | { kind: 'diff'; lines: string[] }
  | { kind: 'fallback'; reason: string };

const noDiff: Detail = { kind: 'fallback', reason: 'Diff unavailable' };
const noCommand: Command = { kind: 'command', command: null };
const maxLines = 300;

// Validate the complete envelope before coloring any part of a Codex patch.
// Unsupported operations and missing context stay in the plain preview.
function patch(text: string): Detail {
  const lines = text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  if (lines.shift() !== '*** Begin Patch' || lines.pop() !== '*** End Patch') return noDiff;
  let mode = '';
  let changed = false;
  for (const line of lines) {
    const header = /^\*\*\* (Update|Add) File: (.+)$/.exec(line);
    if (header) {
      if ((mode && !changed) || !header[2].trim()) return noDiff;
      mode = header[1];
      changed = false;
    } else if (mode && (line.startsWith('+') || (mode === 'Update' && line.startsWith('-')))) {
      changed = true;
    } else if (mode !== 'Update' || !/^(?:@@(?: |$)| |\*\*\* End of File$)/.test(line)) return noDiff;
  }
  return changed ? boundedDiff(lines) : noDiff;
}

function boundedDiff(lines: string[]): Detail {
  return lines.length > maxLines
    ? { kind: 'fallback', reason: `Diff exceeds ${maxLines} lines` }
    : { kind: 'diff', lines };
}

function argumentsOf(text: string): Record<string, unknown> {
  try {
    const value = JSON.parse(text);
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch { /* a custom tool can have plain input */ }
  return {};
}

function builtin(provider: Conversation['provider'], event: LiveEvent) {
  const { fact } = event;
  return event.kind === 'tool' && fact && (!fact.namespace || (provider === 'codex' && fact.namespace === 'functions'))
    ? event.tool : null;
}

export function commandDetail(provider: Conversation['provider'], event: LiveEvent): Command | null {
  const tool = builtin(provider, event);
  if (!tool || (provider === 'claude' ? tool !== 'Bash' : !['exec_command', 'shell_command', 'shell'].includes(tool))) return null;
  const { truncated, text } = event;
  if (truncated) return noCommand;
  const args = argumentsOf(text);
  const command = tool === 'exec_command' ? args.cmd : args.command;
  if (tool === 'shell' && Array.isArray(command) && command.length && command.every(c => typeof c === 'string')) {
    return { kind: 'command', command: JSON.stringify(command) };
  }
  return typeof command === 'string' && command.trim() ? { kind: 'command', command } : noCommand;
}

export function detail(provider: Conversation['provider'], event: LiveEvent): Detail | null {
  const tool = builtin(provider, event);
  const { text, truncated } = event;
  const claude = provider === 'claude';
  if (!claude && tool === 'apply_patch') {
    if (truncated) return noDiff;
    const input = argumentsOf(text).input;
    return patch(typeof input === 'string' ? input : text);
  }
  if (claude && tool === 'Edit') {
    if (truncated) return noDiff;
    const { file_path: path, old_string: old, new_string: next, replace_all: all } = argumentsOf(text);
    if (typeof path !== 'string' || !path.trim() || /[\r\n]/.test(path) ||
        typeof old !== 'string' || typeof next !== 'string' || old === next ||
        (all !== undefined && typeof all !== 'boolean')) return noDiff;
    const block = (s: string, prefix: string) => s ? s.split('\n').map(line => prefix + line) : [];
    return boundedDiff([path, all ? '@@ Replace all matches' : '@@ Replacement',
      ...block(old, '-'), ...block(next, '+')]);
  }
  if ((claude && tool === 'Write') || (!claude && tool === 'write_file')) return noDiff;
  return commandDetail(provider, event);
}
