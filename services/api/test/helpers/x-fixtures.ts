import fs from 'node:fs';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type XFixture = any;

export function loadXFixture(name: 'x-article' | 'x-note-tweet'): XFixture {
  return JSON.parse(
    fs.readFileSync(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'),
  );
}
