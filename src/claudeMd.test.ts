import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Claude Code loads the whole CLAUDE.md into every session in this folder.
// It had grown to 195 KB (about 45k tokens a session) because every pull
// request added its design there (MCR-268). Decisions, rules and known limits
// of a module go into its file in docs/architecture (index: docs/ARCHITECTURE.md,
// sizes: architectureDocs.test.ts), other detail into neither (MCR-509).
const LIMIT = 8192;

// The size with line endings as LF: a Windows checkout has CRLF (one byte more
// per line), and the limit must not depend on the platform that checks out.
const lfBytes = (text: string) => Buffer.byteLength(text.replace(/\r\n/g, '\n'), 'utf8');

describe('CLAUDE.md', () => {
  const read = (path: string) => readFileSync(`${process.cwd()}/${path}`);

  it(`stays at or under ${LIMIT} bytes`, () => {
    const size = lfBytes(read('CLAUDE.md').toString('utf8'));
    expect(size, `CLAUDE.md is ${size} bytes: cut it; only decisions, rules and known limits go to the module's file in docs/architecture`).toBeLessThanOrEqual(LIMIT);
  });

  it('measures a CRLF copy the same as the LF file', () => {
    const lf = read('CLAUDE.md').toString('utf8').replace(/\r\n/g, '\n');
    const crlf = lf.replace(/\n/g, '\r\n');
    expect(Buffer.byteLength(crlf, 'utf8')).toBeGreaterThan(Buffer.byteLength(lf, 'utf8'));
    expect(lfBytes(crlf)).toBe(lfBytes(lf));
    expect(lfBytes(lf)).toBe(Buffer.byteLength(lf, 'utf8'));
  });

  it('points at docs/ARCHITECTURE.md, which exists', () => {
    expect(read('CLAUDE.md').toString('utf8')).toContain('docs/ARCHITECTURE.md');
    expect(read('docs/ARCHITECTURE.md').byteLength).toBeGreaterThan(0);
  });
});
