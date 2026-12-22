import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newTerminal } from '../src/actions.ts';
import { endTerminal, type Group, namesKey, namesTerminals, nextNumber, renameTerminal, showTerminal, startInWorkspace, startTerminal, watchTerminals, type WorkspaceView } from '../src/terminals.ts';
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
    { workerId: 'w1', title: 'Laptop', connected: true, rows: [], problem: '', projects: [], projectsProblem: '' },
    { workerId: 'w2', title: 'Build server', connected: false, rows: [], problem: '', projects: [], projectsProblem: '' },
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
  assert.deepEqual(watching.latest()[0], { workerId: 'w1', title: 'Laptop', connected: false, rows: [], problem: '', projects: [], projectsProblem: '' });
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

test('terminals whose subscription is lost while their worker stays connected are followed again at once; where they cannot be followed, or the loss cannot be tried again, the list says why until the workers change', async () => {
  const installation = new FakeInstallation();
  const laptop = installation.worker('w1', 'Laptop');
  const watching = watched(installation);
  await settled();
  installation.lose('w1');
  laptop.terminals.push({ id: 'theirs', title: '', command: '/usr/bin/htop', cwd: '/srv', openedAt: '2026-01-01T00:00:00.000Z', exited: false, exitCode: null });
  await settled();
  assert.equal(installation.watches.get('w1'), 2, 'followed again at once');
  assert.deepEqual([watching.latest()[0]!.rows.map((row) => row.title), watching.latest()[0]!.problem], [['htop'], ''], 'and what changed meanwhile shows');

  laptop.reachable = false;
  installation.lose('w1');
  await settled();
  assert.deepEqual([installation.watches.get('w1'), watching.latest()[0]!.problem], [3, 'The worker cannot be reached.'], 'asked once, and not again by itself');
  laptop.reachable = true;
  installation.reconnect('w1');
  await settled();
  assert.deepEqual([installation.watches.get('w1'), watching.latest()[0]!.rows.map((row) => row.title), watching.latest()[0]!.problem], [4, ['htop'], '']);

  installation.lose('w1', false);
  await settled();
  assert.deepEqual([installation.watches.get('w1'), watching.latest()[0]!.problem], [4, 'The terminals of w1 are no longer followed.'], 'a loss that cannot be tried again says why and is left');
  watching.stop();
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
  assert.equal(nextNumber({ a: { title: 'y: 1', number: 1, place: 'y' } }), 1, 'a workspace\'s terminal takes no number of the home\'s');
});

function workspaceOf(group: Group | undefined, projectName: string, label: string): WorkspaceView {
  const workspace = group?.projects.find((project) => project.name === projectName)?.workspaces.find((each) => each.label === label);
  assert.ok(workspace, `no workspace ${label} of ${projectName}`);
  return workspace;
}

test('under each worker its projects are listed by name, each with its checkout and then its worktrees by branch, with how many sessions work in each', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  installation.worker('w2', 'Tower', false);
  const frontier = installation.project('w1', 'p1', 'frontier', '/src/frontier', ['fix-login', 'carve-lantern']);
  frontier.workspaces[1]!.sessionIds = ['session-7', 'session-8'];
  frontier.workspaces[0]!.sessionIds = ['session-1'];
  installation.project('w1', 'p2', 'archive', '/home/me/archive');
  const api = installation.project('w2', 'p3', 'api', '/srv/api', ['tidy-up']);
  api.workspaces[1] = { ...api.workspaces[1]!, state: 'making', problem: 'It is being made.' };
  const [laptop, tower] = await groups(installation);
  assert.deepEqual(laptop!.projects, [
    { id: 'p2', name: 'archive', directory: '/home/me/archive', problem: '', workspaces: [
      { id: 'p2-0', kind: 'checkout', label: 'Checkout', branch: null, directory: '/home/me/archive', sessions: 0, problem: '', place: 'archive' },
    ] },
    { id: 'p1', name: 'frontier', directory: '/src/frontier', problem: '', workspaces: [
      { id: 'p1-0', kind: 'checkout', label: 'Checkout', branch: null, directory: '/src/frontier', sessions: 1, problem: '', place: 'frontier' },
      { id: 'p1-1', kind: 'worktree', label: 'fix-login', branch: 'fix-login', directory: '/home/me/.frontier/worktrees/frontier/fix-login', sessions: 2, problem: '', place: 'frontier fix-login' },
      { id: 'p1-2', kind: 'worktree', label: 'carve-lantern', branch: 'carve-lantern', directory: '/home/me/.frontier/worktrees/frontier/carve-lantern', sessions: 0, problem: '', place: 'frontier carve-lantern' },
    ] },
  ]);
  assert.deepEqual(tower!.projects.map((project) => [project.name, project.workspaces.map((workspace) => [workspace.label, workspace.problem])]), [['api', [['Checkout', ''], ['tidy-up', 'It is being made.']]]], 'a worker offline still lists its projects, each only under its own worker');
});

test('a workspace pressed opens a terminal in its directory as a tab, named by its project, and its branch for a worktree, and the lowest number free there, listed under its worker', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  const frontier = installation.project('w1', 'p1', 'frontier', '/src/frontier', ['fix-login']);
  frontier.workspaces[1]!.sessionIds = ['session-1'];
  const [before] = await groups(installation);
  const context = installation.context();
  assert.ok((await startInWorkspace(context, 'w1', workspaceOf(before, 'frontier', 'Checkout'))).ok);
  assert.ok((await startInWorkspace(context, 'w1', workspaceOf(before, 'frontier', 'Checkout'))).ok);
  assert.ok((await startInWorkspace(context, 'w1', workspaceOf(before, 'frontier', 'fix-login'))).ok, 'a workspace a session works in opens a terminal all the same');
  assert.ok((await start(installation, 'w1')).ok);
  assert.deepEqual(installation.opened, [
    { workerId: 'w1', title: 'frontier: 1', cwd: '/src/frontier' },
    { workerId: 'w1', title: 'frontier: 2', cwd: '/src/frontier' },
    { workerId: 'w1', title: 'frontier fix-login: 1', cwd: '/home/me/.frontier/worktrees/frontier/fix-login' },
    { workerId: 'w1', title: 'Laptop: 1' },
  ]);
  const [after] = await groups(installation);
  assert.deepEqual(after!.rows.map((row) => [row.title, row.cwd]), [
    ['frontier: 1', '/src/frontier'],
    ['frontier: 2', '/src/frontier'],
    ['frontier fix-login: 1', '/home/me/.frontier/worktrees/frontier/fix-login'],
    ['Laptop: 1', '/home/me'],
  ]);
  assert.deepEqual(after!.projects, before!.projects, 'a terminal changes nothing of a project');
  await endTerminal(context, 'w1', 'term-1');
  assert.ok((await startInWorkspace(context, 'w1', workspaceOf(before, 'frontier', 'Checkout'))).ok);
  assert.deepEqual(installation.opened.at(-1), { workerId: 'w1', title: 'frontier: 1', cwd: '/src/frontier' }, 'an ended terminal frees its number for its workspace');
});

test('a workspace that cannot be worked in, and every workspace of a project whose directory is gone, is listed as unavailable with why, and opens nothing and remembers nothing', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  const frontier = installation.project('w1', 'p1', 'frontier', '/src/frontier', ['fix-login']);
  frontier.workspaces[1] = { ...frontier.workspaces[1]!, state: 'removing', problem: 'It is being removed.' };
  const gone = installation.project('w1', 'p2', 'notes', '/home/me/notes', ['draft']);
  gone.problem = 'Its directory is gone from Laptop.';
  const [laptop] = await groups(installation);
  const removing = workspaceOf(laptop, 'frontier', 'fix-login');
  assert.equal(removing.problem, 'It is being removed.');
  assert.equal(workspaceOf(laptop, 'frontier', 'Checkout').problem, '');
  assert.deepEqual(laptop!.projects.find((project) => project.name === 'notes')?.workspaces.map((workspace) => workspace.problem), ['Its directory is gone from Laptop.', 'Its directory is gone from Laptop.']);
  assert.deepEqual(await startInWorkspace(installation.context(), 'w1', removing), { ok: false, retriable: false, message: 'Unavailable: It is being removed.' });
  assert.deepEqual(await startInWorkspace(installation.context(), 'w1', workspaceOf(laptop, 'notes', 'Checkout')), { ok: false, retriable: false, message: 'Unavailable: Its directory is gone from Laptop.' });
  assert.deepEqual([installation.opened, installation.store.size], [[], 0]);
});

test('the projects are followed as they change: one added, a worktree made and joined, one gone and one removed show without asking again; a listing that fails is said, and stopping leaves no follower', async () => {
  const installation = new FakeInstallation();
  installation.worker('w1', 'Laptop');
  const watching = watched(installation);
  await settled();
  assert.deepEqual(watching.latest()[0]!.projects, []);
  installation.project('w1', 'p1', 'frontier', '/src/frontier');
  installation.projectChanged('p1', 'added');
  await settled();
  const workspaces = () => watching.latest()[0]!.projects.flatMap((project) => project.workspaces.map((workspace) => [project.name, workspace.label, workspace.sessions, workspace.problem]));
  assert.deepEqual(workspaces(), [['frontier', 'Checkout', 0, '']]);
  installation.projects = [];
  const frontier = installation.project('w1', 'p1', 'frontier', '/src/frontier', ['fix-login']);
  frontier.workspaces[1]!.sessionIds = ['session-3'];
  installation.projectChanged('p1');
  await settled();
  assert.deepEqual(workspaces(), [['frontier', 'Checkout', 0, ''], ['frontier', 'fix-login', 1, '']]);
  frontier.problem = 'Its directory is gone from Laptop.';
  installation.projectChanged('p1');
  await settled();
  assert.deepEqual(workspaces(), [['frontier', 'Checkout', 0, 'Its directory is gone from Laptop.'], ['frontier', 'fix-login', 1, 'Its directory is gone from Laptop.']]);
  installation.projectsListing = { ok: false, retriable: true, message: 'The installation could not be read.' };
  installation.projectChanged('p1');
  await settled();
  assert.equal(watching.latest()[0]!.projectsProblem, 'The installation could not be read.');
  assert.equal(workspaces().length, 2, 'the projects last listed stay listed');
  installation.projectsListing = null;
  installation.projects = [];
  installation.projectChanged('p1', 'removed');
  await settled();
  assert.deepEqual([watching.latest()[0]!.projects, watching.latest()[0]!.projectsProblem], [[], '']);
  assert.equal(installation.projectFollowers(), 1);
  watching.stop();
  assert.equal(installation.projectFollowers(), 0);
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
