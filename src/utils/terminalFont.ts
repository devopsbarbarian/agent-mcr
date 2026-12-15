import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

/** What hosted terminals draw their text in (Settings → Terminal). */
export interface TerminalFont {
  /** One font family's name; empty for the default list. */
  family: string;
  /** In CSS pixels. */
  size: number;
}

export const TERMINAL_FONT_SIZE = { min: 8, max: 32 } as const;
export const DEFAULT_TERMINAL_FONT: TerminalFont = { family: '', size: 13 };
/** What a terminal falls back on, and all it had before the setting. */
export const TERMINAL_FONT_FALLBACK = '"SF Mono", Menlo, Monaco, monospace';
const MAX_FAMILY = 64;

/** Monospaced families offered in Settings, those this window can draw. */
export const SUGGESTED_FONTS = [
  'SF Mono', 'Menlo', 'Monaco', 'Courier New', 'Andale Mono', 'PT Mono',
  'JetBrains Mono', 'Fira Code', 'Fira Mono', 'Cascadia Code', 'Cascadia Mono', 'Consolas', 'Lucida Console',
  'Hack', 'Hack Nerd Font Mono', 'MesloLGS NF', 'Source Code Pro', 'IBM Plex Mono', 'Ubuntu Mono',
  'DejaVu Sans Mono', 'Liberation Mono', 'Noto Sans Mono', 'Roboto Mono', 'Inconsolata', 'Iosevka', 'Victor Mono',
];

/**
 * A family name as one CSS name. Everything but letters, digits, spaces and
 * `._+-` goes: a quote, comma or backslash would end the name the terminal
 * quotes, or add another family after it.
 */
export function cleanFamily(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/gu, ' ').replace(/[^\p{L}\p{N} ._+-]/gu, '').replace(/ +/g, ' ').trim().slice(0, MAX_FAMILY).trim();
}

/** A whole number of pixels inside the allowed range; the default for anything that is not a number. */
export function cleanSize(raw: unknown): number {
  const n = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_TERMINAL_FONT.size;
  return Math.min(TERMINAL_FONT_SIZE.max, Math.max(TERMINAL_FONT_SIZE.min, Math.round(n)));
}

/** The setting as it was stored, with anything out of shape replaced by the default. */
export function normalizeTerminalFont(stored: unknown): TerminalFont {
  const v = (stored ?? {}) as Partial<Record<keyof TerminalFont, unknown>>;
  return { family: cleanFamily(v.family), size: cleanSize(v.size) };
}

/** The CSS font list a terminal is given: the chosen family first, then the fallback. */
export function terminalFontFamily(family: string): string {
  const name = cleanFamily(family);
  return name ? `"${name}", ${TERMINAL_FONT_FALLBACK}` : TERMINAL_FONT_FALLBACK;
}

/** The page's web font faces of a family, such as the JetBrains Mono the app bundles. */
function webFaces(name: string): FontFace[] {
  const fonts = typeof document === 'undefined' ? undefined : document.fonts;
  const faces: FontFace[] = [];
  if (!name || !fonts || typeof fonts.forEach !== 'function') return faces;
  const wanted = name.toLowerCase();
  fonts.forEach((face) => { if (face.family.replace(/^["']|["']$/g, '').toLowerCase() === wanted) faces.push(face); });
  return faces;
}

/**
 * Whether this window can draw each family, or null where it cannot tell (no
 * layout). Text in a missing family falls back to the generic one, so its
 * width matches that of the generic family alone for each of three.
 *
 * Measured as page text, never on a canvas: WebKit's canvas does not draw a
 * user-installed font (~/Library/Fonts) even where the page does.
 */
export function fontsAvailable(families: readonly string[]): Map<string, boolean | null> {
  const found = new Map<string, boolean | null>();
  const unknown: string[] = [];
  for (const family of families) {
    const name = cleanFamily(family);
    if (!name || webFaces(name).length) found.set(family, true);
    else unknown.push(family);
  }
  if (!unknown.length) return found;
  if (typeof document === 'undefined' || !document.body) {
    for (const family of unknown) found.set(family, null);
    return found;
  }
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.textContent = 'mmmmmmmmmmlli10OQ@#';
  Object.assign(probe.style, { position: 'absolute', left: '-9999px', top: '0', visibility: 'hidden', whiteSpace: 'pre', fontSize: '72px' });
  document.body.appendChild(probe);
  try {
    const width = (font: string) => { probe.style.fontFamily = font; return probe.getBoundingClientRect().width; };
    const generics = ['monospace', 'serif', 'sans-serif'];
    const alone = generics.map(width);
    const laidOut = alone.some((w) => w > 0);
    for (const family of unknown) {
      const name = cleanFamily(family);
      found.set(family, laidOut ? generics.some((generic, i) => width(`"${name}", ${generic}`) !== alone[i]) : null);
    }
  } finally {
    probe.remove();
  }
  return found;
}

/** One family's answer from `fontsAvailable`. */
export function fontAvailable(family: string): boolean | null {
  return fontsAvailable([family]).get(family) ?? null;
}

/**
 * Calls `then` each time a web font of `family` finishes loading a face that
 * was not loaded yet, regular or bold. xterm measures its cells when the font
 * is set, so a web font that loads later would leave it with the fallback's
 * cells.
 *
 * Asks each face's status, not `document.fonts.check`: WebKit answers true
 * for a web font that has not loaded.
 */
export function whenFontLoads(family: string, size: number, then: () => void): void {
  const name = cleanFamily(family);
  const pending = new Set(webFaces(name).filter((face) => face.status !== 'loaded'));
  if (!pending.size) return;
  for (const weight of ['', 'bold ']) {
    document.fonts.load(`${weight}${size}px "${name}"`).then((loaded) => { if (loaded.some((face) => pending.has(face))) then(); }, () => {});
  }
}

interface TerminalFontState extends TerminalFont {
  /** Change the family, the size or both; each is cleaned first. */
  setFont: (change: Partial<TerminalFont>) => void;
  reset: () => void;
}

export const useTerminalFont = create<TerminalFontState>()(
  persist(
    (set) => ({
      ...DEFAULT_TERMINAL_FONT,
      setFont: (change) => set((state) => normalizeTerminalFont({ family: state.family, size: state.size, ...change })),
      reset: () => set({ ...DEFAULT_TERMINAL_FONT }),
    }),
    {
      name: 'agent-mcr-terminal-font',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({ family: state.family, size: state.size }),
      merge: (persisted, current) => ({ ...current, ...normalizeTerminalFont(persisted) }),
    },
  ),
);
