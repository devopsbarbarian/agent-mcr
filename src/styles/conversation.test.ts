// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';

// The real stylesheet. happy-dom has no layout: the values only, not the lines they give.
beforeEach(() => {
  const style = document.createElement('style');
  style.textContent = readFileSync(`${process.cwd()}/src/styles/conversation.css`, 'utf8');
  document.head.append(style);
});
afterEach(() => { document.head.replaceChildren(); document.body.replaceChildren(); });

function styleOf(html: string, selector: string) {
  document.body.innerHTML = `<div class="hs-feed"><article>${html}</article></div>`;
  return getComputedStyle(document.querySelector(selector)!);
}

it('hides the name of the speaker from sight and from a selection, not from a screen reader (MCR-507)', () => {
  const { position, width, height, overflow, clipPath, userSelect, display, visibility } = styleOf('<span class="hs-speaker">You</span>', '.hs-speaker');
  expect({ position, width, height, overflow, clipPath, userSelect }).toEqual({ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)', userSelect: 'none' });
  expect(display).not.toBe('none');
  expect(visibility).not.toBe('hidden');
});

it('hides nothing inside a message, whatever its class (MCR-507)', () => {
  const values = (name: string) => {
    const { position, width, height, overflow, clipPath, userSelect } = styleOf(`<div class="markdown-body"><pre class="${name}"><code>copy this line</code></pre></div>`, 'pre');
    return { position, width, height, overflow, clipPath, userSelect };
  };
  expect(values('language-txt hs-speaker')).toEqual(values('language-txt'));
});

it('keeps a ticket key on one line in a table cell, and lets other text wrap (MCR-505)', () => {
  for (const cell of ['td', 'th']) {
    const table = `<table><tr><${cell}><a class="hs-reference">MCR-502</a> <a class="long">a longer label</a></${cell}></tr></table>`;
    expect(styleOf(table, '.hs-reference').whiteSpace).toBe('nowrap');
    expect(styleOf(table, '.long').whiteSpace).not.toBe('nowrap');
    expect(styleOf(table, 'table').overflowX).toBe('auto');
  }
});
