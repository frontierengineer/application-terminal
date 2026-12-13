import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Contributions } from '../../application';
import { registration } from '../surface.ts';

const root = new URL('..', import.meta.url).pathname;
const contributions = JSON.parse(readFileSync(join(root, 'contributions.json'), 'utf8')) as Contributions;
const translations = JSON.parse(readFileSync(join(root, 'translations.json'), 'utf8')) as Record<string, Record<string, string>>;

const ids = (list: readonly { id: string }[] | undefined): string[] => (list ?? []).map((item) => item.id).sort();

test('the id, title and color are what the interface allows', () => {
  assert.equal(contributions.id, 'github.com/frontierengineer/application-terminal');
  assert.match(contributions.color, /^#[0-9a-fA-F]{6}$/);
  assert.ok(contributions.title.length > 0);
});

test('every panel and action declared is registered, and nothing is registered that is not declared', () => {
  assert.deepEqual(Object.keys(registration.panels).sort(), ids(contributions.surface?.panels));
  assert.deepEqual(Object.keys(registration.actions).sort(), ids(contributions.surface?.actions));
});

test('the list opens Frontier\'s own Terminal and no panel of its own, so it draws no terminal', () => {
  const panels = contributions.surface?.panels ?? [];
  assert.deepEqual(panels.map((panel) => [panel.id, panel.opens]), [['terminals', ['frontier:terminal']]]);
});

test('the deck preset places the list beside a multi target named Terminals, which starts empty', () => {
  assert.deepEqual(contributions.surface?.deckPresets?.map((preset) => [preset.id, preset.title, preset.layout]), [
    ['terminals', 'Terminals', { split: 'across', children: [{ stack: ['terminals'] }, { target: 'Terminals', mode: 'multi' }], shares: [1, 3.4] }],
  ]);
});

test('every word the code asks for is translated, and every translation is asked for', () => {
  const source = ['surface.ts', 'src/actions.ts', 'src/terminals.ts', 'src/text.ts', 'src/view/list.ts'].map((file) => readFileSync(join(root, file), 'utf8')).join('\n');
  const asked = new Set([...source.matchAll(/'((?:action|end|info|list|slot|terminal|toast|worker|workspace)\.[a-z_]+)'/g)].map((match) => match[1]!));
  const known = Object.keys(translations.en ?? {});
  assert.deepEqual([...asked].filter((token) => !known.includes(token)), [], 'asked for and not translated');
  assert.deepEqual(known.filter((token) => !asked.has(token)), [], 'translated and never asked for');
});

test('package.json has its lock beside it, which the Host needs before it installs and builds the application', () => {
  assert.ok(existsSync(join(root, 'package-lock.json')));
});
