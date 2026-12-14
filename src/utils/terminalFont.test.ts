// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TERMINAL_FONT, TERMINAL_FONT_FALLBACK, cleanFamily, cleanSize, fontAvailable, normalizeTerminalFont, terminalFontFamily, useTerminalFont } from './terminalFont';

describe('the terminal font setting', () => {
  beforeEach(() => { useTerminalFont.getState().reset(); });

  it('keeps a family one CSS name: no quote, comma, backslash or brace that would end it or add another', () => {
    expect(cleanFamily('JetBrains Mono')).toBe('JetBrains Mono');
    expect(cleanFamily('  Hack   Nerd Font Mono ')).toBe('Hack Nerd Font Mono');
    expect(cleanFamily('Evil", serif; } body { color: red')).toBe('Evil serif body color red');
    expect(cleanFamily('a\\b,c\'d')).toBe('abcd');
    expect(cleanFamily('Font+One_2.0-x')).toBe('Font+One_2.0-x');
    expect(cleanFamily('x'.repeat(80))).toHaveLength(64);
    expect(cleanFamily(42)).toBe('');
    expect(cleanFamily(undefined)).toBe('');
  });

  it('takes a whole size inside 8 to 32, and the default for anything that is not a number', () => {
    expect(cleanSize(14)).toBe(14);
    expect(cleanSize(14.6)).toBe(15);
    expect(cleanSize('16')).toBe(16);
    expect(cleanSize(2)).toBe(8);
    expect(cleanSize(100)).toBe(32);
    expect(cleanSize('')).toBe(DEFAULT_TERMINAL_FONT.size);
    expect(cleanSize('big')).toBe(DEFAULT_TERMINAL_FONT.size);
    expect(cleanSize(Number.NaN)).toBe(DEFAULT_TERMINAL_FONT.size);
    expect(cleanSize(null)).toBe(DEFAULT_TERMINAL_FONT.size);
  });

  it('reads a stored setting of any shape as a valid one', () => {
    expect(normalizeTerminalFont(undefined)).toEqual(DEFAULT_TERMINAL_FONT);
    expect(normalizeTerminalFont({ family: 'Fira Code', size: 15 })).toEqual({ family: 'Fira Code', size: 15 });
    expect(normalizeTerminalFont({ family: ['x'], size: '40' })).toEqual({ family: '', size: 32 });
  });

  it('gives a terminal the chosen family first, quoted, then the fallback it always had', () => {
    expect(terminalFontFamily('')).toBe(TERMINAL_FONT_FALLBACK);
    expect(terminalFontFamily('Fira Code')).toBe(`"Fira Code", ${TERMINAL_FONT_FALLBACK}`);
    expect(terminalFontFamily('"; color: red')).toBe(`"color red", ${TERMINAL_FONT_FALLBACK}`);
  });

  it('cleans what is set, keeps the other part, resets to the default, and stores only the family and size', () => {
    useTerminalFont.getState().setFont({ family: ' Fira  Code ' });
    useTerminalFont.getState().setFont({ size: 99 });
    expect(useTerminalFont.getState()).toMatchObject({ family: 'Fira Code', size: 32 });
    expect(JSON.parse(localStorage.getItem('agent-mcr-terminal-font') ?? '{}').state).toEqual({ family: 'Fira Code', size: 32 });
    useTerminalFont.getState().reset();
    expect(useTerminalFont.getState()).toMatchObject(DEFAULT_TERMINAL_FONT);
  });
});

describe('whether a font can be drawn', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  /** Text is as wide as its first family this window has; generic families differ from each other. */
  const layout = (installed: string[]) => {
    const widths: Record<string, number> = { monospace: 600, serif: 520, 'sans-serif': 540 };
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const first = this.style.fontFamily.split(',').map(f => f.trim().replace(/^"|"$/g, '')).find(f => installed.includes(f) || f in widths) ?? 'serif';
      return { width: installed.includes(first) ? 610 : widths[first] } as DOMRect;
    });
  };

  it('says yes for a family the page draws in and no for one that falls back, and leaves no probe behind', () => {
    layout(['Fira Code']);
    expect(fontAvailable('Fira Code')).toBe(true);
    expect(fontAvailable('Nope Mono')).toBe(false);
    expect(document.body.querySelector('[aria-hidden="true"]')).toBeNull();
  });

  it('cannot tell without layout, and the default list is always there', () => {
    expect(fontAvailable('Fira Code')).toBeNull();
    expect(fontAvailable('')).toBe(true);
  });
});
