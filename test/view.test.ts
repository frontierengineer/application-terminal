import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type DesignSystemPage, frameDocument, loadDesignSystem } from './view/design-system.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const frontier = process.env.FRONTIER_REPO || join(root, '..', '..', 'frontier');
const playwrightEntry = join(frontier, 'node_modules', 'playwright', 'index.mjs');
const esbuildEntry = join(frontier, 'node_modules', 'esbuild', 'lib', 'main.js');
const undescribedEntry = join(frontier, 'scripts', 'tools', 'ui', 'undescribed.ts');
const available = existsSync(playwrightEntry) && existsSync(esbuildEntry);

type Locator = { waitFor(options?: Record<string, unknown>): Promise<void>; focus(): Promise<void>; click(): Promise<void>; dblclick(): Promise<void>; hover(): Promise<void> };
type Page = {
  setContent(html: string): Promise<void>;
  addScriptTag(options: { content: string }): Promise<unknown>;
  evaluate<T>(code: string): Promise<T>;
  locator(selector: string, options?: Record<string, unknown>): Locator;
  screenshot(options: { path: string }): Promise<unknown>;
  keyboard: { press(key: string): Promise<void>; type(text: string): Promise<void> };
  waitForFunction(code: string): Promise<unknown>;
};

let browser: { newPage(options?: Record<string, unknown>): Promise<Page>; close(): Promise<void> } | null = null;
let bundle = '';
let designSystem: DesignSystemPage = { stylesheet: '', behaviorsScript: '' };
// Frontier's one check of a view: every control it shows that says nothing in data-info, by its name.
let undescribed = '';
// A directory to keep screenshots of the views in, in each colour scheme.
const shots = process.env.VIEW_SHOTS;

before(async () => {
  if (!available) return;
  const { buildSync } = (await import(esbuildEntry)) as { buildSync: (options: Record<string, unknown>) => { outputFiles: { text: string }[] } };
  designSystem = await loadDesignSystem(frontier, buildSync);
  bundle = buildSync({ entryPoints: [join(root, 'test', 'view', 'page.ts')], bundle: true, format: 'iife', platform: 'browser', write: false, absWorkingDir: root }).outputFiles[0]!.text;
  const { undescribedIn } = (await import(undescribedEntry)) as { undescribedIn: (root: unknown) => string[] };
  undescribed = `(${undescribedIn.toString()})(document)`;
  const { chromium } = (await import(playwrightEntry)) as { chromium: { launch(): Promise<typeof browser> } };
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
});

async function open(mode: 'dark' | 'light', mount: string): Promise<Page> {
  const page = await browser!.newPage({ viewport: { width: 360, height: 640 } });
  await page.setContent(frameDocument(designSystem, mode));
  await page.addScriptTag({ content: designSystem.behaviorsScript });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(mount);
  return page;
}

const skip = available ? false : 'Playwright or esbuild is not in the Frontier checkout';

for (const mode of ['dark', 'light'] as const) {
  test(`every control of the list says what it does in data-info: each terminal, its end, each worker's new terminal and each slot (${mode})`, { skip }, async () => {
    const page = await open(mode, 'window.mountView()');
    await page.locator('[data-terminal="t2"]').waitFor();
    await page.locator('[data-worker="w3"]').waitFor();
    await page.locator('[data-slot="ws-1-slot-3"]').waitFor();
    await page.locator('[data-slot="ws-3-slot-1"]').waitFor();
    if (shots) await page.screenshot({ path: join(shots, `terminals-${mode}.png`) });
    assert.deepEqual(await page.evaluate<string[]>(undescribed), []);
  });

  test(`a list with no worker shows no control that says nothing (${mode})`, { skip }, async () => {
    const page = await open(mode, 'window.mountEmpty()');
    await page.locator('frontier-empty').waitFor();
    assert.deepEqual(await page.evaluate<string[]>(undescribed), []);
  });
}

const slotSeen = (slotId: string): string => `(() => {
  const row = document.querySelector('[data-slot="${slotId}"]');
  const button = row?.querySelector('button');
  return row ? { text: row.textContent, disabled: button.disabled, label: button.getAttribute('aria-label'), info: button.getAttribute('data-info') } : null;
})()`;

test('under a worker its workspaces list their slots: a free one, one held by a session with what its provisioner shows, and one whose directory is gone as unavailable, which opens nothing', { skip }, async () => {
  const page = await open('dark', 'window.mountView()');
  await page.locator('[data-slot="ws-1-slot-3"]').waitFor();
  assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('[data-worker="w1"] [data-workspace]')].map((each) => each.querySelector('h3').textContent)`), ['frontier', 'notes']);
  assert.deepEqual(await page.evaluate(slotSeen('ws-1-slot-1')), { text: 'wt-1Free857f56c', disabled: false, label: 'Open a terminal in wt-1 of frontier', info: 'Opens a terminal in /src/frontier/.worktrees/wt-1, as a tab beside this list. The slot is not held: a session can still take it. Worktree: wt-1, Branch: Free, Commit: 857f56c.' }, 'what its Provisioner shows is said once: its name and Free are not repeated');
  assert.deepEqual(await page.evaluate(slotSeen('ws-1-slot-2')), { text: 'wt-2Held by session session-7fix-login \u00b7 1a2b3c4', disabled: false, label: 'Open a terminal in wt-2 of frontier', info: 'Opens a terminal in /src/frontier/.worktrees/wt-2, as a tab beside this list. The slot is not held: a session can still take it. Branch: fix-login, Commit: 1a2b3c4.' });
  assert.deepEqual(await page.evaluate(slotSeen('ws-1-slot-3')), { text: 'wt-3Unavailable: Its directory is gone from the worker.', disabled: true, label: 'Open a terminal in wt-3 of frontier', info: 'Opens nothing while no session can work in it: Its directory is gone from the worker.' });
  assert.deepEqual(await page.evaluate(slotSeen('ws-2-slot-1')), { text: 'notesFree', disabled: false, label: 'Open a terminal in notes of notes', info: 'Opens a terminal in /home/me/notes, as a tab beside this list. The slot is not held: a session can still take it.' }, 'a shared directory lists its free slot before any session');
  assert.equal((await page.evaluate<{ disabled: boolean }>(slotSeen('ws-3-slot-1'))).disabled, true, 'a slot of an offline worker opens nothing');
});

test('a slot pressed by keyboard opens a terminal in its directory, and the list follows a workspace as it changes', { skip }, async () => {
  const page = await open('light', 'window.mountView()');
  await page.locator('[data-slot="ws-1-slot-1"] button').focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(`window.installation.opened.length === 1`);
  assert.deepEqual(await page.evaluate(`window.installation.opened`), [{ workerId: 'w1', title: 'frontier wt-1: 1', cwd: '/src/frontier/.worktrees/wt-1' }]);
  await page.waitForFunction(`document.querySelector('[data-worker="w1"] [data-terminal="term-1"]')?.textContent === 'frontier wt-1: 1'`);
  await page.evaluate(`(() => {
    const installation = window.installation;
    installation.workspaces[0].slots[0].sessionId = 'session-9';
    installation.workspaces[0].slots[0].display = [{ label: 'Worktree', value: 'wt-1' }, { label: 'Branch', value: 'tidy-up' }, { label: 'Commit', value: '857f56c' }];
    installation.workspaces[0].slots.pop();
    installation.workspaceChanged('ws-1');
  })()`);
  await page.waitForFunction(`document.querySelector('[data-slot="ws-1-slot-1"]')?.dataset.held === 'true' && document.querySelector('[data-slot="ws-1-slot-3"]') === null`);
  assert.equal(await page.evaluate(`document.querySelector('[data-slot="ws-1-slot-1"]').textContent`), 'wt-1Held by session session-9tidy-up \u00b7 857f56c');
});

interface Toasted { text: string; tone: string; priority?: string }
const toasted = async (page: Page): Promise<Toasted[]> => {
  await page.waitForFunction('window.toasts.length > 0');
  return page.evaluate<Toasted[]>('window.toasts.splice(0)');
};
const inline = "[...document.querySelectorAll('[role=\"alert\"]')].map((each) => each.textContent).join('')";
const press = async (page: Page, selector: string): Promise<void> => {
  await page.locator(selector).focus();
  await page.keyboard.press('Enter');
};

test('what did not come of an act is said in a toast by what was pressed, staying only where something has to change first, and nothing is said of it in the list', { skip }, async () => {
  const page = await open('light', 'window.mountView()');
  await page.locator('[data-terminal="t2"]').waitFor();
  await page.evaluate('window.installation.tabs = null');
  const noTarget = 'This deck has no target for Terminal to open in.';
  await press(page, '[data-terminal="t1"] .entry');
  assert.deepEqual(await toasted(page), [{ text: `zsh was not opened. ${noTarget}`, tone: 'danger' }]);
  await press(page, '[data-worker="w2"] .new');
  assert.deepEqual(await toasted(page), [{ text: `No terminal was started on Studio. ${noTarget}`, tone: 'danger' }]);
  await press(page, '[data-slot="ws-1-slot-1"] button');
  assert.deepEqual(await toasted(page), [{ text: `No terminal was started in wt-1 of frontier. ${noTarget}`, tone: 'danger' }]);

  await page.evaluate("window.installation.ending = { ok: false, retriable: true, message: 'the worker did not answer' }");
  await press(page, '[data-terminal="t2"] .end');
  assert.deepEqual(await toasted(page), [{ text: 'htop was not ended. The worker did not answer. Try again.', tone: 'danger' }]);
  await page.evaluate("window.installation.ending = null; window.installation.closing = { ok: false, retriable: true, message: 'The deck could not be kept.' }");
  await press(page, '[data-terminal="t2"] .end');
  assert.deepEqual(await toasted(page), [{ text: 'htop ended, but its tab was not closed. The deck could not be kept. Close the tab yourself.', tone: 'warning', priority: 'normal' }]);
  assert.equal(await page.evaluate(inline), '');

  await page.evaluate("window.installation.tabs = new Map(); window.installation.workers = window.installation.workers.filter((worker) => worker.id !== 'w2')");
  await press(page, '[data-worker="w2"] .new');
  assert.deepEqual(await toasted(page), [{ text: 'No terminal was started on Studio. That worker is no longer part of this installation.', tone: 'danger', priority: 'high' }]);
  await press(page, '[data-terminal="t1"] .entry');
  await page.waitForFunction("window.installation.front === 't1'");
  assert.deepEqual(await page.evaluate('window.toasts'), [], 'a tab that opened says so itself');
});

const naming = `(() => {
  const field = document.activeElement;
  return field instanceof HTMLInputElement ? [field.closest('[data-terminal]').dataset.terminal, field.value, field.value.slice(field.selectionStart, field.selectionEnd)] : null;
})()`;
const called = (terminalId: string): string => `(document.querySelector('[data-terminal="${terminalId}"] .entry-title')?.textContent ?? '')`;

test('a terminal is named in its row, by its pencil, a double click on its name or F2: Enter or leaving it keeps the name, Escape or an empty one leaves it as it was, and every control says what it does meanwhile', { skip }, async () => {
  const page = await open('dark', 'window.mountView()');
  await page.locator('[data-terminal="t2"]').waitFor();
  await page.locator('[data-terminal="t1"] .entry').hover();
  if (shots) await page.screenshot({ path: join(shots, 'terminals-row-dark.png') });
  await page.locator('[data-terminal="t1"] .rename').click();
  assert.deepEqual(await page.evaluate(naming), ['t1', 'zsh', 'zsh'], 'the name it has is selected');
  assert.deepEqual(await page.evaluate<string[]>(undescribed), []);
  if (shots) await page.screenshot({ path: join(shots, 'terminals-naming-dark.png') });
  await page.keyboard.type('Build');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(called('t1')), 'Build', 'shown as soon as it is kept');
  assert.deepEqual(await page.evaluate('window.installation.renamed'), [['w1', 't1', 'Build']]);
  assert.equal(await page.evaluate(`document.activeElement.closest('[data-terminal]')?.dataset.terminal`), 't1', 'the focus is back on its row');

  await page.keyboard.press('F2');
  assert.deepEqual(await page.evaluate(naming), ['t1', 'Build', 'Build']);
  await page.keyboard.type('Other');
  await page.keyboard.press('Escape');
  assert.equal(await page.evaluate(called('t1')), 'Build');
  await page.keyboard.press('F2');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(called('t1')), 'Build');
  assert.equal(await page.evaluate('window.installation.renamed.length'), 1, 'a name left as it was is asked of nobody');

  await page.evaluate('window.installation.opened.length = 0');
  await page.locator('[data-terminal="t2"] .entry-title').dblclick();
  assert.deepEqual(await page.evaluate(naming), ['t2', 'htop', 'htop']);
  assert.equal(await page.evaluate('window.installation.opened.length'), 1, 'its tab is opened once, by the first press');
  await page.keyboard.type('Mon');
  await page.evaluate(`window.installation.openElsewhere('w1', { id: 't9', title: 'Agent', command: '/bin/sh', cwd: '/', openedAt: '2026-01-01T00:00:03.000Z', exited: false, exitCode: null })`);
  await page.keyboard.type('itor');
  assert.deepEqual(await page.evaluate(naming), ['t2', 'Monitor', ''], 'a list that changes meanwhile waits for the name');
  await page.locator('[data-worker="w1"] h2').click();
  await page.waitForFunction(`${called('t2')} === 'Monitor' && ${called('t9')} === 'Agent'`);
  assert.deepEqual(await page.evaluate('window.installation.renamed.at(-1)'), ['w1', 't2', 'Monitor']);
  assert.deepEqual(await page.evaluate('window.toasts'), []);

  await page.evaluate("window.installation.naming = { ok: false, unavailable: true, message: 'the worker cannot be reached' }");
  await page.locator('[data-terminal="t1"] .rename').click();
  await page.keyboard.type('Lost');
  await page.keyboard.press('Enter');
  assert.deepEqual(await toasted(page), [{ text: 'Build was not renamed. The worker cannot be reached.', tone: 'danger' }]);
  await page.waitForFunction(`${called('t1')} === 'Build'`);
});

test('on a Frontier older than terminals that are named, a row offers no name and its double click opens its tab alone', { skip }, async () => {
  const page = await open('light', 'window.mountOlder()');
  await page.locator('[data-terminal="t1"] .entry-title').dblclick();
  await page.keyboard.press('F2');
  assert.deepEqual([await page.evaluate(naming), await page.evaluate(`document.querySelectorAll('.rename').length`)], [null, 0]);
  assert.equal(await page.evaluate('window.installation.opened.length'), 1);
});

test('a list of workers that could not be read is said in the list while it is so, and in no toast', { skip }, async () => {
  const page = await open('light', 'window.mountView()');
  await page.locator('[data-terminal="t2"]').waitFor();
  await page.evaluate("window.installation.workersListing = { ok: false, retriable: true, message: 'The Host is away.' }; window.installation.reconnect('w1')");
  await page.waitForFunction(`${inline} === 'The Host is away.'`);
  await page.evaluate("window.installation.workersListing = null; window.installation.reconnect('w1')");
  await page.waitForFunction(`${inline} === ''`);
  assert.deepEqual(await page.evaluate('window.toasts'), []);
});
