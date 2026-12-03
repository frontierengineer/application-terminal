import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newTerminal } from '../src/actions.ts';
import { endTerminal, type Group, namesKey, nextNumber, showTerminal, startTerminal, watchTerminals } from '../src/terminals.ts';
import { FakeInstallation } from './fake.ts';

async function settled(): Promise<void> {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

function watched(installation: FakeInstallation) {
  const shown: Group[][] = [];
  const watching = watchTerminals(installation.context(), (groups) => { if (groups.ok) shown.push(groups.value); });
  return { latest: (): Group[] => shown.at(-1) ?? [], stop: watching.stop };
}

async function groups(installation: FakeInstallation): Promise<Group[]> {
  const watching = watched(installation);
  await settled();
  watching.stop();
  return watching.latest();
}

async function start(installation: FakeInstallation, workerId: string) {
  const workers = await installation.context().workers.list();
  assert.ok(workers.ok);
  const worker = workers.value.find((each) => each.id === workerId);
  assert.ok(worker);
  return startTerminal(installation.context(), worker);
}

test('every worker is listed by name with whether it is connected, with no terminals until one is started', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  installation.worker('w2', 'Build server', false);
  assert.deepEqual(await groups(installation), [
    { workerId: 'w1', title: 'Laptop', connected: true, rows: [], problem: '' },
    { workerId: 'w2', title: 'Build server', connected: false, rows: [], problem: '' },
  ]);
});

test('a terminal started on a worker opens as a tab keyed by its id and named by the worker and the lowest number free there, and is listed under that worker', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  installation.worker('w2', 'Build server');
  const first = await start(installation, 'w1');
  const second = await start(installation, 'w1');
  const third = await start(installation, 'w2');
  assert.ok(first.ok && second.ok && third.ok);
  assert.deepEqual(installation.opened, [{ workerId: 'w1', title: 'Laptop: 1' }, { workerId: 'w1', title: 'Laptop: 2' }, { workerId: 'w2', title: 'Build server: 1' }]);
  assert.deepEqual([...installation.tabs!], [['term-1', 'Laptop: 1'], ['term-2', 'Laptop: 2'], ['term-3', 'Build server: 1']]);
  assert.deepEqual((await groups(installation)).map((group) => [group.title, group.rows.map((row) => row.title)]), [['Laptop', ['Laptop: 1', 'Laptop: 2']], ['Build server', ['Build server: 1']]]);
  assert.deepEqual(installation.store.get(namesKey('w1')), { 'term-1': { title: 'Laptop: 1', number: 1 }, 'term-2': { title: 'Laptop: 2', number: 2 } });
});

test('a listed terminal pressed brings its tab forward on the same key, and opens a tab on it again, by its name, where its tab was closed: closing a tab ends no shell', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  await start(installation, 'w1');
  await start(installation, 'w1');
  const [laptop] = await groups(installation);
  const row = laptop!.rows[0]!;
  const fronted = await showTerminal(installation.context(), 'w1', row);
  assert.deepEqual(fronted.ok && [fronted.value.created, fronted.value.terminalId, installation.front], [false, 'term-1', 'term-1']);
  installation.tabs!.delete('term-1');
  assert.deepEqual((await groups(installation))[0]!.rows.map((each) => each.title), ['Laptop: 1', 'Laptop: 2'], 'a terminal whose tab was closed stays listed');
  const reopened = await showTerminal(installation.context(), 'w1', row);
  assert.deepEqual(reopened.ok && [reopened.value.created, installation.tabs!.get('term-1')], [true, 'Laptop: 1']);
  assert.deepEqual(installation.ended, []);
});

test('ending a terminal ends its shell and takes it off the list, and its number is free for the next one', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  await start(installation, 'w1');
  await start(installation, 'w1');
  assert.equal(await endTerminal(installation.context(), 'w1', 'term-1'), undefined);
  assert.deepEqual(installation.ended, ['term-1']);
  assert.deepEqual((await groups(installation))[0]!.rows.map((row) => row.title), ['Laptop: 2']);
  await start(installation, 'w1');
  assert.deepEqual((await groups(installation))[0]!.rows.map((row) => row.title), ['Laptop: 2', 'Laptop: 1']);
  assert.equal(await endTerminal(installation.context(), 'w1', 'term-9'), undefined, 'one its worker no longer has is forgotten all the same');
});

test('a terminal whose shell exited says so until it is ended, one its worker no longer lists is forgotten, and one whose worker cannot be asked is kept', async () => {
  const installation = new FakeInstallation();
  const laptop = installation.worker('w1', 'Laptop');
  await start(installation, 'w1');
  await start(installation, 'w1');
  laptop.terminals[0] = { ...laptop.terminals[0]!, exited: true, exitCode: 2 };
  assert.deepEqual((await groups(installation))[0]!.rows, [{ id: 'term-1', title: 'Laptop: 1', cwd: '/home/me', exited: true, exitCode: 2 }, { id: 'term-2', title: 'Laptop: 2', cwd: '/home/me', exited: false, exitCode: null }]);
  laptop.reachable = false;
  const unreachable = (await groups(installation))[0]!;
  assert.deepEqual([unreachable.rows, unreachable.problem], [[], 'The worker cannot be reached.']);
  assert.equal(Object.keys(installation.store.get(namesKey('w1')) as object).length, 2, 'names are kept while their worker cannot be asked');
  laptop.reachable = true;
  laptop.terminals = laptop.terminals.filter((terminal) => terminal.id !== 'term-2');
  assert.deepEqual((await groups(installation))[0]!.rows.map((row) => row.id), ['term-1']);
  assert.deepEqual(Object.keys(installation.store.get(namesKey('w1')) as object), ['term-1']);
  laptop.terminals = [];
  await groups(installation);
  assert.equal(installation.store.has(namesKey('w1')), false);
});

test('every terminal open on the worker is listed once, whoever opened it: by its name where Terminals started it, by its program otherwise, and one a core Terminal tab shows comes forward in that tab', async () => {
  const installation = new FakeInstallation();
  const laptop = installation.worker('w1', 'Laptop');
  laptop.terminals.push({ id: 'theirs', command: 'top', cwd: '/srv', openedAt: '2026-01-01T00:00:00.000Z', exited: false, exitCode: null });
  laptop.terminals.push({ id: 'core-1', command: '/bin/bash', cwd: '/home/me/notes', openedAt: '2026-01-01T00:00:00.500Z', exited: false, exitCode: null });
  laptop.terminals.push({ id: 'bare', command: '', cwd: '', openedAt: '2026-01-01T00:00:00.700Z', exited: false, exitCode: null });
  installation.tabs!.set('core-1', 'Notes source');
  await start(installation, 'w1');
  const rows = (await groups(installation))[0]!.rows;
  assert.deepEqual(rows.map((row) => [row.id, row.title, row.cwd]), [['theirs', 'top', '/srv'], ['core-1', 'bash', '/home/me/notes'], ['bare', 'Shell', ''], ['term-1', 'Laptop: 1', '/home/me']]);
  const fronted = await showTerminal(installation.context(), 'w1', rows[1]!);
  assert.deepEqual(fronted.ok && [fronted.value.created, [...installation.tabs!.keys()]], [false, ['core-1', 'term-1']], 'the tab the core Terminal already shows comes forward, and no second one opens');
});

test('the list follows the terminals as each worker sends them: one opened elsewhere, one exiting and one ended show without asking again; a worker that drops is watched again once it is back, and stopping leaves no follower', async () => {
  const installation = new FakeInstallation();
  const laptop = installation.worker('w1', 'Laptop');
  installation.worker('w2', 'Tower', false);
  const watching = watched(installation);
  await settled();
  assert.deepEqual(watching.latest().map((group) => [group.workerId, group.connected, group.rows.length]), [['w1', true, 0], ['w2', false, 0]]);
  assert.deepEqual([installation.watches.get('w1'), installation.watches.get('w2')], [1, undefined], 'only a connected worker is watched');
  installation.openElsewhere('w1', { id: 'theirs', command: '/usr/bin/htop', cwd: '/srv', openedAt: '2026-01-01T00:00:00.000Z', exited: false, exitCode: null });
  await settled();
  assert.deepEqual(watching.latest()[0]!.rows.map((row) => row.title), ['htop']);
  await start(installation, 'w1');
  await settled();
  assert.deepEqual(watching.latest()[0]!.rows.map((row) => row.title), ['htop', 'Laptop: 1']);
  laptop.terminals[0] = { ...laptop.terminals[0]!, exited: true, exitCode: 0 };
  installation.announce('w1');
  await settled();
  assert.deepEqual(watching.latest()[0]!.rows.map((row) => [row.title, row.exited]), [['htop', true], ['Laptop: 1', false]]);
  await endTerminal(installation.context(), 'w1', 'term-1');
  await settled();
  assert.deepEqual(watching.latest()[0]!.rows.map((row) => row.title), ['htop']);
  assert.equal(installation.watches.get('w1'), 1, 'every change came by the one watch');
  installation.drop('w1');
  await settled();
  assert.deepEqual(watching.latest()[0], { workerId: 'w1', title: 'Laptop', connected: false, rows: [], problem: '' });
  installation.reconnect('w1');
  await settled();
  assert.equal(installation.watches.get('w1'), 2, 'watched again once it is back');
  assert.deepEqual(watching.latest()[0]!.rows.map((row) => row.title), ['htop']);
  installation.reconnect('w2');
  await settled();
  assert.equal(installation.following('w2'), 1);
  watching.stop();
  assert.deepEqual([installation.following('w1'), installation.following('w2')], [0, 0]);
});

test('where the deck has no target, starting a terminal says why and remembers nothing', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  installation.tabs = null;
  const refused = await start(installation, 'w1');
  assert.deepEqual(refused, { ok: false, unavailable: true, message: 'This deck has no target for Terminal to open in.' });
  assert.equal(installation.store.size, 0);
});

test('the New terminal action starts one on the worker chosen, or on the first connected one, and says so when there is none', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop', false);
  assert.deepEqual(await newTerminal(installation.context(), {}), { ok: false, retriable: false, field: 'worker', message: 'No worker is connected, so there is nowhere to start a terminal.' });
  installation.worker('w2', 'Build server');
  installation.worker('w3', 'Tower');
  assert.equal(await newTerminal(installation.context(), {}), undefined);
  assert.equal(await newTerminal(installation.context(), { worker: 'w3' }), undefined);
  assert.deepEqual(installation.opened, [{ workerId: 'w2', title: 'Build server: 1' }, { workerId: 'w3', title: 'Tower: 1' }]);
  assert.deepEqual(await newTerminal(installation.context(), { worker: 'gone' }), { ok: false, retriable: false, field: 'worker', message: 'That worker is no longer part of this installation.' });
});

test('the lowest free number is taken', () => {
  assert.equal(nextNumber({}), 1);
  assert.equal(nextNumber({ a: { title: 'x', number: 1 }, b: { title: 'y', number: 3 } }), 2);
});

test('ending a terminal closes its tab once its shell has ended, also for one its worker no longer has; a deck that could not be kept is said, and with no deck showing there is no tab to close', async () => {
  const installation = new FakeInstallation();
  const worker = installation.worker('w1', 'Build server');
  const context = installation.context();
  const [workerSeen] = (await context.workers.list() as { ok: true; value: Parameters<typeof startTerminal>[1][] }).value;
  await startTerminal(context, workerSeen!);
  await startTerminal(context, workerSeen!);
  assert.deepEqual([...installation.tabs!.keys()], ['term-1', 'term-2']);
  assert.equal(await endTerminal(context, 'w1', 'term-1'), undefined);
  assert.deepEqual([installation.ended, installation.closed, [...installation.tabs!.keys()]], [['term-1'], ['term-1'], ['term-2']], 'its shell is ended first, then its tab closed, and no other tab');
  worker.terminals = [];
  assert.equal(await endTerminal(context, 'w1', 'term-2'), undefined);
  assert.deepEqual([installation.closed, [...installation.tabs!.keys()]], [['term-1', 'term-2'], []], 'a tab left on a terminal that is gone is closed all the same');
  await startTerminal(context, workerSeen!);
  installation.closing = { ok: false, retriable: true, message: 'The deck could not be kept.' };
  assert.deepEqual(await endTerminal(context, 'w1', 'term-3'), { ok: false, retriable: true, message: 'The deck could not be kept.' }, 'a tab that could not be closed is said');
  assert.deepEqual(installation.ended, ['term-1', 'term-3'], 'its shell is ended all the same');
  await startTerminal(context, workerSeen!);
  installation.closing = { ok: false, unavailable: true, message: 'No deck shows.' };
  assert.equal(await endTerminal(context, 'w1', 'term-4'), undefined, 'with no deck showing there is no tab to close, and nothing to say');
  worker.connected = false;
  installation.closed = [];
  assert.equal((await endTerminal(context, 'w1', 'term-9') as { unavailable?: boolean }).unavailable, true);
  assert.deepEqual(installation.closed, [], 'a terminal that could not be ended keeps its tab');
});
