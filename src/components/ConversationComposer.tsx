import { useLayoutEffect, useRef } from 'react';
import '../styles/conversationComposer.css';

export type ConversationDrafts = Map<string, { text: string; start: number; end: number }>;

// No PTY writes here. Even an idle hook can't tell us what will consume
// the next byte. Only the operator can paste into the visible terminal.
export function ConversationComposer({ drafts, binding, reviewing, warning, opener, review }: {
  drafts: ConversationDrafts; binding: string; reviewing: boolean; warning: string; opener: HTMLElement | null; review: () => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const saved = drafts.get(binding);
  useLayoutEffect(() => {
    const el = input.current!;
    if (saved) el.setSelectionRange(saved.start, saved.end);
  }, [binding]);
  useLayoutEffect(() => {
    // A delayed validation must not take focus from another pane or xterm.
    if (document.activeElement === opener || document.activeElement === document.body) {
      input.current?.focus({ preventScroll: true });
    }
  }, [reviewing, opener]);

  function remember() {
    const el = input.current!;
    if (el.value) drafts.set(binding, { text: el.value, start: el.selectionStart, end: el.selectionEnd });
    else drafts.delete(binding);
  }

  return <div className="hs-composer">
    <textarea ref={input} rows={2} defaultValue={saved?.text} aria-label="Conversation draft"
      placeholder="Draft a message…" autoComplete="off" onInput={remember} onSelect={remember}/>
    <div>
      <span role="status">{warning || (reviewing
        ? 'Check the prompt and input line before copying and pasting manually. A paste can submit lines.'
        : 'Nothing is sent automatically. Check Terminal for prompts.')}</span>
      {reviewing
        ? <button type="button" onClick={() => { input.current?.focus(); input.current?.select(); }}>Select draft</button>
        : <button type="button" onClick={() => { input.current?.focus(); review(); }}>Review in Terminal</button>}
    </div>
  </div>;
}
