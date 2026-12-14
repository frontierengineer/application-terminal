import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newTerminal } from '../src/actions.ts';
import { endTerminal, type Group, namesKey, namesTerminals, nextNumber, renameTerminal, showTerminal, type SlotView, startInSlot, startTerminal, watchTerminals } from '../src/terminals.ts';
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
    { workerId: 'w1', title: 'Laptop', connected: true, rows: [], problem: '', workspaces: [], workspacesProblem: '' },
    { workerId: 'w2', title: 'Build server', connected: false, rows: [], problem: '', workspaces: [], workspacesProblem: '' },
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
  laptop.terminals.push({ id: 'theirs', title: '', command: 'top', cwd: '/srv', openedAt: '2026-01-01T00:00:00.000Z', exited: false, exitCode: null });
  laptop.terminals.push({ id: 'core-1', title: '', command: '/bin/bash', cwd: '/home/me/notes', openedAt: '2026-01-01T00:00:00.500Z', exited: false, exitCode: null });
  laptop.terminals.push({ id: 'bare', title: '', command: '', cwd: '', openedAt: '2026-01-01T00:00:00.700Z', exited: false, exitCode: null });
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
  installation.openElsewhere('w1', { id: 'theirs', title: '', command: '/usr/bin/htop', cwd: '/srv', openedAt: '2026-01-01T00:00:00.000Z', exited: false, exitCode: null });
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
  assert.deepEqual(watching.latest()[0], { workerId: 'w1', title: 'Laptop', connected: false, rows: [], problem: '', workspaces: [], workspacesProblem: '' });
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

test('a terminal is listed by the name a person gave it, here or at its tab, whoever opened it, in place of the one it was started under and of its program, and its tab opens on that name', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  const context = installation.context();
  assert.equal(namesTerminals(context), true);
  await start(installation, 'w1');
  installation.openElsewhere('w1', { id: 'agent-1', title: '', command: '/usr/bin/make', cwd: '/src', openedAt: '2026-01-01T00:00:09.000Z', exited: false, exitCode: null });
  const watching = watched(installation);
  await settled();
  const titles = (): string[] => watching.latest().flatMap((group) => group.rows.map((row) => row.title));
  assert.deepEqual(titles(), ['Laptop: 1', 'make']);
  assert.ok((await renameTerminal(context, 'w1', 'term-1', 'Build')).ok);
  assert.ok((await renameTerminal(context, 'w1', 'agent-1', 'Release')).ok);
  await settled();
  assert.deepEqual(titles(), ['Build', 'Release']);
  assert.deepEqual([...installation.tabs!], [['term-1', 'Build']]);
  installation.tabs!.clear();
  const row = watching.latest()[0]!.rows[1]!;
  assert.ok((await showTerminal(context, 'w1', row)).ok);
  assert.deepEqual(installation.opened.at(-1), { workerId: 'w1', terminalId: 'agent-1', title: 'Release' });
  watching.stop();
});

test('a terminal named anew keeps its number, so the next one started takes another, and a number whose name a person gave to a terminal is passed over', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  const context = installation.context();
  await start(installation, 'w1');
  await renameTerminal(context, 'w1', 'term-1', 'Laptop: 3');
  await start(installation, 'w1');
  await start(installation, 'w1');
  assert.deepEqual(installation.opened.map((request) => request.title), ['Laptop: 1', 'Laptop: 2', 'Laptop: 4']);
  assert.deepEqual((await groups(installation))[0]!.rows.map((row) => row.title), ['Laptop: 3', 'Laptop: 2', 'Laptop: 4']);
  await endTerminal(context, 'w1', 'term-1');
  await start(installation, 'w1');
  assert.equal(installation.opened.at(-1)!.title, 'Laptop: 1', 'its number is free once it is ended');
});

test('on a Frontier older than terminals that are named, the list keeps the names it started them under', async () => {
  const installation = new FakeInstallation();
  installation.older = true;
  installation.worker('w1', 'Laptop');
  assert.equal(namesTerminals(installation.context()), false);
  await start(installation, 'w1');
  for (const terminal of installation.workers[0]!.terminals) delete (terminal as { title?: string }).title;
  await start(installation, 'w1');
  assert.deepEqual((await groups(installation))[0]!.rows.map((row) => row.title), ['Laptop: 1', 'Laptop: 2']);
});

test('the lowest free number is taken, among the terminals started for the same place', () => {
  assert.equal(nextNumber({}), 1);
  assert.equal(nextNumber({ a: { title: 'x', number: 1 }, b: { title: 'y', number: 3 } }), 2);
  assert.equal(nextNumber({ a: { title: 'x', number: 1 }, b: { title: 'y: 1', number: 1, place: 'y' } }, 'y'), 2);
  assert.equal(nextNumber({ a: { title: 'y: 1', number: 1, place: 'y' } }), 1, 'a slot\'s terminal takes no number of the home\'s');
});

function slotOf(group: Group | undefined, workspaceName: string, slotLabel: string): SlotView {
  const slot = group?.workspaces.find((workspace) => workspace.name === workspaceName)?.slots.find((each) => each.label === slotLabel);
  assert.ok(slot, `no slot ${slotLabel} of ${workspaceName}`);
  return slot;
}

test('under each worker its workspaces are listed by name with their slots in order: each called by its directory, with the session holding it and what its provisioner shows of it', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  installation.worker('w2', 'Tower', false);
  const frontier = installation.workspace('w1', 'ws-1', 'frontier', ['/src/frontier/.worktrees/wt-1', '/src/frontier/.worktrees/wt-2/']);
  frontier.slots[1] = { ...frontier.slots[1]!, sessionId: 'session-7', display: [{ label: 'Branch', value: 'fix-login' }, { label: 'Commit', value: '1a2b3c4' }] };
  installation.workspace('w1', 'ws-2', 'notes', [], null);
  installation.workspace('w1', 'ws-3', 'archive', ['']);
  const api = installation.workspace('w2', 'ws-4', 'api', []);
  api.problem = 'Its slots are being made.';
  const [laptop, tower] = await groups(installation);
  assert.deepEqual(laptop!.workspaces, [
    { id: 'ws-3', name: 'archive', unlimited: false, problem: '', slots: [{ id: 'ws-3-slot-1', label: 'Slot 1', directory: '', display: [], sessionId: null, gone: '', place: 'archive' }] },
    { id: 'ws-1', name: 'frontier', unlimited: false, problem: '', slots: [
      { id: 'ws-1-slot-1', label: 'wt-1', directory: '/src/frontier/.worktrees/wt-1', display: [], sessionId: null, gone: '', place: 'frontier wt-1' },
      { id: 'ws-1-slot-2', label: 'wt-2', directory: '/src/frontier/.worktrees/wt-2/', display: [{ label: 'Branch', value: 'fix-login' }, { label: 'Commit', value: '1a2b3c4' }], sessionId: 'session-7', gone: '', place: 'frontier wt-2' },
    ] },
    { id: 'ws-2', name: 'notes', unlimited: true, problem: '', slots: [] },
  ]);
  assert.deepEqual(tower!.workspaces, [{ id: 'ws-4', name: 'api', unlimited: false, problem: 'Its slots are being made.', slots: [] }], 'a worker offline still lists its workspaces, each only under its own worker');
});

test('a slot pressed opens a terminal in its directory as a tab, named by its workspace and slot and the lowest number free for it, listed under its worker, and holds no slot', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  installation.workspace('w1', 'ws-1', 'frontier', ['/src/frontier/.worktrees/wt-1', '/src/frontier/.worktrees/wt-2']);
  const notes = installation.workspace('w1', 'ws-2', 'notes', [], null);
  notes.slots.push({ id: 'n-1', directory: '/home/me/notes', display: [], sessionId: 'session-1', goneReason: null }, { id: 'n-2', directory: '/home/me/notes', display: [], sessionId: 'session-2', goneReason: null });
  const [before] = await groups(installation);
  const context = installation.context();
  assert.ok((await startInSlot(context, 'w1', slotOf(before, 'frontier', 'wt-1'))).ok);
  assert.ok((await startInSlot(context, 'w1', slotOf(before, 'frontier', 'wt-1'))).ok);
  assert.ok((await startInSlot(context, 'w1', slotOf(before, 'frontier', 'wt-2'))).ok);
  assert.ok((await start(installation, 'w1')).ok);
  assert.ok((await startInSlot(context, 'w1', before!.workspaces[1]!.slots[1]!)).ok, 'a slot a session holds opens a terminal all the same');
  assert.deepEqual(installation.opened, [
    { workerId: 'w1', title: 'frontier wt-1: 1', cwd: '/src/frontier/.worktrees/wt-1' },
    { workerId: 'w1', title: 'frontier wt-1: 2', cwd: '/src/frontier/.worktrees/wt-1' },
    { workerId: 'w1', title: 'frontier wt-2: 1', cwd: '/src/frontier/.worktrees/wt-2' },
    { workerId: 'w1', title: 'Laptop: 1' },
    { workerId: 'w1', title: 'notes: 1', cwd: '/home/me/notes' },
  ], 'a workspace whose slots share one directory names its terminals by the workspace alone');
  const [after] = await groups(installation);
  assert.deepEqual(after!.rows.map((row) => [row.title, row.cwd]), [
    ['frontier wt-1: 1', '/src/frontier/.worktrees/wt-1'],
    ['frontier wt-1: 2', '/src/frontier/.worktrees/wt-1'],
    ['frontier wt-2: 1', '/src/frontier/.worktrees/wt-2'],
    ['Laptop: 1', '/home/me'],
    ['notes: 1', '/home/me/notes'],
  ]);
  assert.deepEqual(after!.workspaces, before!.workspaces, 'no slot was taken or freed by a terminal');
  await endTerminal(context, 'w1', 'term-1');
  assert.ok((await startInSlot(context, 'w1', slotOf(before, 'frontier', 'wt-1'))).ok);
  assert.deepEqual(installation.opened.at(-1), { workerId: 'w1', title: 'frontier wt-1: 1', cwd: '/src/frontier/.worktrees/wt-1' }, 'an ended terminal frees its number for its slot');
});

test('a slot whose directory is gone is listed as unavailable with why, and like a slot with no directory opens nothing and remembers nothing', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  const frontier = installation.workspace('w1', 'ws-1', 'frontier', ['/src/frontier/.worktrees/wt-1']);
  frontier.slots[0] = { ...frontier.slots[0]!, goneReason: 'Its directory is gone from the worker.' };
  installation.workspace('w1', 'ws-2', 'remote', ['']);
  const [laptop] = await groups(installation);
  const gone = slotOf(laptop, 'frontier', 'wt-1');
  assert.equal(gone.gone, 'Its directory is gone from the worker.');
  assert.deepEqual(await startInSlot(installation.context(), 'w1', gone), { ok: false, retriable: false, message: 'Unavailable: Its directory is gone from the worker.' });
  assert.deepEqual(await startInSlot(installation.context(), 'w1', slotOf(laptop, 'remote', 'Slot 1')), { ok: false, retriable: false, message: 'That slot has no directory to start a terminal in.' });
  assert.deepEqual([installation.opened, installation.store.size], [[], 0]);
});

test('the workspaces are followed as they change: one set up, a slot taken by a session, freed and gone, and one removed show without asking again; a listing that fails is said, and stopping leaves no follower', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  const watching = watched(installation);
  await settled();
  assert.deepEqual(watching.latest()[0]!.workspaces, []);
  const frontier = installation.workspace('w1', 'ws-1', 'frontier', ['/src/frontier/.worktrees/wt-1']);
  installation.workspaceChanged('ws-1', 'added');
  await settled();
  const slots = () => watching.latest()[0]!.workspaces.flatMap((workspace) => workspace.slots.map((slot) => [workspace.name, slot.label, slot.sessionId, slot.gone]));
  assert.deepEqual(slots(), [['frontier', 'wt-1', null, '']]);
  frontier.slots[0]!.sessionId = 'session-3';
  installation.workspaceChanged('ws-1');
  await settled();
  assert.deepEqual(slots(), [['frontier', 'wt-1', 'session-3', '']]);
  frontier.slots[0]!.sessionId = null;
  frontier.slots[0]!.goneReason = 'Its directory is gone from the worker.';
  installation.workspaceChanged('ws-1');
  await settled();
  assert.deepEqual(slots(), [['frontier', 'wt-1', null, 'Its directory is gone from the worker.']]);
  installation.workspacesListing = { ok: false, retriable: true, message: 'The installation could not be read.' };
  installation.workspaceChanged('ws-1');
  await settled();
  assert.equal(watching.latest()[0]!.workspacesProblem, 'The installation could not be read.');
  assert.deepEqual(slots(), [['frontier', 'wt-1', null, 'Its directory is gone from the worker.']], 'the workspaces last listed stay listed');
  installation.workspacesListing = null;
  installation.workspaces = [];
  installation.workspaceChanged('ws-1', 'removed');
  await settled();
  assert.deepEqual([watching.latest()[0]!.workspaces, watching.latest()[0]!.workspacesProblem], [[], '']);
  assert.equal(installation.workspaceFollowers(), 1);
  watching.stop();
  assert.equal(installation.workspaceFollowers(), 0);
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
  assert.deepEqual(await endTerminal(context, 'w1', 'term-3'), { left: 'tab', why: { ok: false, retriable: true, message: 'The deck could not be kept.' } }, 'a tab that could not be closed is said');
  assert.deepEqual(installation.ended, ['term-1', 'term-3'], 'its shell is ended all the same');
  await startTerminal(context, workerSeen!);
  installation.closing = { ok: false, unavailable: true, message: 'No deck shows.' };
  assert.equal(await endTerminal(context, 'w1', 'term-4'), undefined, 'with no deck showing there is no tab to close, and nothing to say');
  worker.connected = false;
  installation.closed = [];
  assert.deepEqual(await endTerminal(context, 'w1', 'term-9'), { left: 'terminal', why: { ok: false, unavailable: true, message: 'The worker cannot be reached.' } });
  assert.deepEqual(installation.closed, [], 'a terminal that could not be ended keeps its tab');
});
