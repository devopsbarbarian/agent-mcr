import { memo } from 'react';
import { commandOutput, detail, literal } from '../utils/activity';
import type { Conversation, LiveEvent } from '../utils/liveConversation';
import '../styles/activity.css';

type Props = { provider: Conversation['provider']; event: LiveEvent; result?: LiveEvent };

// A missing result says nothing about whether the process is still running.
export function ActivityHint({ provider, event }: Props) {
  const data = detail(provider, event);
  const label = data?.kind === 'command' ? data.command : data?.kind === 'diff' ? data.lines[0] : null;
  if (!label) return null;
  const text = literal(label);
  return <small className="hs-activity-hint">No result shown · {text.slice(0, 100)}{text.length > 100 && '… (truncated)'}</small>;
}

function Plain({ event, command = false }: { event: LiveEvent; command?: boolean }) {
  const text = command ? commandOutput(event.text) : literal(event.text);
  return <>
    <pre>{text || (event.kind === 'result' ? 'No output recorded' : 'Input unavailable')}</pre>
    {command && /\r(?!\n)|[\b\x1b\x9b]/.test(event.text) && <details>
      <summary>Original output with controls shown</summary>
      <pre>{literal(event.text)}</pre>
    </details>}
    {event.truncated && <small>Preview truncated</small>}
  </>;
}

export const ActivityDetail = memo(function ActivityDetail({ provider, event, result }: Props) {
  const data = detail(provider, event);
  const command = data?.kind === 'command';
  return <section className="hs-activity">
    <strong>{literal(event.tool || (event.kind === 'result' ? 'Result' : 'Tool'))}</strong>
    {command && data.command ? <pre>{literal(data.command)}</pre> : data?.kind === 'diff' ? <>
      <small>Requested change</small>
      <pre className="hs-activity-diff">{data.lines.map((line, i) =>
        <span key={i} className={i && line.startsWith('+') ? 'added' : i && line.startsWith('-') ? 'removed' : ''}>
          {literal(line)}{'\n'}
        </span>)}</pre>
    </> : <>
      {data && <small>{command ? 'Command unavailable' : data.reason} · Recorded preview</small>}
      <Plain event={event}/>
    </>}
    {result && (command ? <details open>
      <summary>Output</summary>
      <Plain event={result} command/>
    </details> : <><strong>Result</strong><Plain event={result}/></>)}
    {!result && data && <small>No matching result in this view</small>}
  </section>;
});
