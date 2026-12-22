import type { Failure, ListedTerminal, OpenedTerminal, Project, Result, Subscription, SurfaceContext, Unavailable, Worker } from '../../application';
import { failure, text } from './text.ts';
import { watchStore } from './watching.ts';

// What Terminals remembers of a terminal it started: the name its tab was given and the number in it, and the
// place it was started for: absent for the worker's home, else the name its workspace's terminals share. The names of
// one worker's terminals are one value in the store, so every surface lists the same terminals by the same names.
// A name a person gives is not kept here: its worker keeps it, and it is what the list and the tab both say. The
// number stays the terminal's all the while, so no other is started under the name it would go back to.
export interface Named { title: string; number: number; place?: string }
export type Names = Record<string, Named>;

// One terminal as the list shows it: by the name a person gave it, else the one Terminals started it under, else
// its program, with the directory it started in.
export interface Row { id: string; title: string; cwd: string; exited: boolean; exitCode: number | null }

// One workspace of a project as the list shows it: its own checkout, or a worktree called by its branch; its
// directory; how many sessions work in it; and why it cannot be worked in now, '' while it can. `place` is what the
// terminals opened in it are named by.
export interface WorkspaceView { id: string; kind: 'checkout' | 'worktree'; label: string; branch: string | null; directory: string; sessions: number; problem: string; place: string }

// One project of the worker as the list shows it, with its checkout first and then its worktrees, oldest first, and
// why it cannot be worked in now, '' while it can.
export interface ProjectView { id: string; name: string; directory: string; problem: string; workspaces: WorkspaceView[] }

// One worker as the list shows it: its terminals oldest first, or why they could not be listed; and its
// projects by name, or why the projects could not be listed.
export interface Group { workerId: string; title: string; connected: boolean; rows: Row[]; problem: string; projects: ProjectView[]; projectsProblem: string }

export const namesKey = (workerId: string): string => `terminals/${workerId}`;

function isNamed(value: unknown): value is Named {
  if (typeof value !== 'object' || value === null) return false;
  const named = value as Named;
  return typeof named.title === 'string' && Number.isInteger(named.number) && (named.place === undefined || typeof named.place === 'string');
}

export async function readNames(context: SurfaceContext, workerId: string): Promise<Names> {
  const read = await context.store.getJson<unknown>(namesKey(workerId));
  if (!read.ok || typeof read.value !== 'object' || read.value === null) return {};
  return Object.fromEntries(Object.entries(read.value).filter((entry): entry is [string, Named] => isNamed(entry[1])));
}

async function writeNames(context: SurfaceContext, workerId: string, names: Names): Promise<void> {
  if (Object.keys(names).length === 0) await context.store.delete(namesKey(workerId));
  else await context.store.putJson({ key: namesKey(workerId), value: names });
}

// The lowest number no terminal of the worker started for the same place has, so the names stay short as
// terminals come and go. The place '' is the worker's home. A number is passed over too where `said` finds its
// name on a terminal already, as one a person gave.
export function nextNumber(names: Names, place = '', said: (number: number) => boolean = () => false): number {
  const taken = new Set(Object.values(names).filter((named) => (named.place ?? '') === place).map((named) => named.number));
  let number = 1;
  while (taken.has(number) || said(number)) number += 1;
  return number;
}

// Every terminal open on the worker, oldest first, each once, whoever opened it.
export function rowsOf(context: SurfaceContext, listed: readonly ListedTerminal[], names: Names): Row[] {
  return listed.map((terminal) => {
    const program = terminal.command.slice(terminal.command.lastIndexOf('/') + 1);
    const title = terminal.title || names[terminal.id]?.title || program || text(context, 'terminal.shell');
    return { id: terminal.id, title, cwd: terminal.cwd, exited: terminal.exited, exitCode: terminal.exitCode };
  });
}

// A name whose terminal its worker no longer lists is forgotten.
async function forgetGone(context: SurfaceContext, workerId: string, listed: readonly ListedTerminal[]): Promise<void> {
  const names = await readNames(context, workerId);
  const open = new Set(listed.map((terminal) => terminal.id));
  const kept = Object.fromEntries(Object.entries(names).filter(([terminalId]) => open.has(terminalId)));
  if (Object.keys(kept).length !== Object.keys(names).length) await writeNames(context, workerId, kept);
}

function lastSegment(directory: string): string {
  const trimmed = directory.replace(/[\\/]+$/, '');
  const segment = trimmed.slice(Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\')) + 1);
  return segment === '' ? directory : segment;
}

// The worker's projects by name, each with its workspaces in the project's order: its own checkout, whose terminals
// are named by the project alone, then its worktrees, each called by its branch and its terminals named by the
// project and the branch. A project that cannot be worked in, as one whose directory is gone, can be worked in in
// none of its workspaces.
export function projectsOf(context: SurfaceContext, projects: readonly Project[], workerId: string): ProjectView[] {
  return projects
    .filter((project) => project.workerId === workerId)
    .map((project): ProjectView => ({
      id: project.id,
      name: project.name,
      directory: project.directory,
      problem: project.problem ?? '',
      workspaces: project.workspaces.map((workspace): WorkspaceView => {
        const checkout = workspace.kind === 'checkout';
        const label = checkout ? text(context, 'workspace.checkout') : workspace.branch ?? lastSegment(workspace.directory);
        return {
          id: workspace.id,
          kind: workspace.kind,
          label,
          branch: workspace.branch,
          directory: workspace.directory,
          sessions: workspace.sessionIds.length,
          problem: project.problem ?? workspace.problem ?? '',
          place: checkout ? project.name : text(context, 'workspace.place', { project: project.name, workspace: label }),
        };
      }),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

interface Watched { listed: readonly ListedTerminal[] | null; problem: string; subscription: Subscription | null; ended: boolean }

// Follows every worker and the terminals open on each connected one, as each worker sends them, handing `shown`
// the workers and their terminals at first and after every change. A worker that drops is watched again once it
// is connected. Terminals lost while their worker stays connected, as when the Host starts again, are followed
// again at once where the loss can be tried again. Terminals that could not be followed say why, and are asked
// for again when the workers change or `again` is called.
export function watchTerminals(context: SurfaceContext, shown: (groups: Result<Group[]>) => void): { ready: Promise<void>; again(): Promise<void>; stop(): void } {
  const watched = new Map<string, Watched>();
  let workers: readonly Worker[] = [];
  let projects: readonly Project[] = [];
  let projectsProblem = '';
  let stopped = false;
  let shownLast = 0;
  let syncing: Promise<void> = Promise.resolve();

  const show = async (): Promise<void> => {
    shownLast += 1;
    const asked = shownLast;
    const groups = await Promise.all(workers.map(async (worker): Promise<Group> => {
      const connected = worker.isConnected();
      const at = connected ? watched.get(worker.id) : undefined;
      const names = await readNames(context, worker.id);
      return {
        workerId: worker.id,
        title: worker.title(),
        connected,
        rows: at?.listed ? rowsOf(context, at.listed, names) : [],
        problem: at?.problem ?? '',
        projects: projectsOf(context, projects, worker.id),
        projectsProblem,
      };
    }));
    if (!stopped && asked === shownLast) shown({ ok: true, value: groups });
  };

  const lost = async (workerId: string, at: Watched, said: Failure | Unavailable, followed: boolean): Promise<void> => {
    if (stopped || watched.get(workerId) !== at || at.ended) return;
    at.ended = true;
    at.listed = null;
    at.subscription = null;
    at.problem = said.message;
    if (followed && !('unavailable' in said) && said.retriable) {
      void again();
      return;
    }
    return show();
  };

  const heard = async (workerId: string, at: Watched, terminals: Result<readonly ListedTerminal[]>): Promise<void> => {
    if (!terminals.ok) return lost(workerId, at, terminals, true);
    if (stopped || watched.get(workerId) !== at) return;
    at.listed = terminals.value;
    at.problem = '';
    await forgetGone(context, workerId, terminals.value);
    await show();
  };

  const watch = async (worker: Worker): Promise<void> => {
    const at: Watched = { listed: null, problem: '', subscription: null, ended: false };
    watched.set(worker.id, at);
    const answer = await context.terminals.watch(worker.id, (terminals) => { void heard(worker.id, at, terminals); });
    if (stopped || watched.get(worker.id) !== at || at.ended) {
      if (answer.ok) answer.value.unsubscribe();
      return;
    }
    if (!answer.ok) return lost(worker.id, at, answer, false);
    at.subscription = answer.value;
    answer.value.onLost?.((failure) => { void lost(worker.id, at, failure, true); });
  };

  const readProjects = async (): Promise<void> => {
    const listed = await context.projects.list();
    if (stopped) return;
    if (listed.ok) {
      projects = listed.value;
      projectsProblem = '';
    } else projectsProblem = listed.message;
  };

  const sync = async (): Promise<void> => {
    await readProjects();
    const listed = await context.workers.list();
    if (stopped) return;
    if (!listed.ok) {
      shown(listed);
      return;
    }
    workers = listed.value;
    const connected = new Set(workers.filter((worker) => worker.isConnected()).map((worker) => worker.id));
    for (const [workerId, at] of watched) {
      if (connected.has(workerId)) continue;
      at.subscription?.unsubscribe();
      watched.delete(workerId);
    }
    await Promise.all(workers.filter((worker) => connected.has(worker.id) && (watched.get(worker.id)?.ended ?? true)).map(watch));
    await show();
  };

  const again = (): Promise<void> => {
    syncing = syncing.then(sync);
    return syncing;
  };

  const projectsChanged = (): void => {
    syncing = syncing.then(async () => {
      await readProjects();
      if (!stopped) await show();
    });
  };

  const changes = [
    context.workers.onChanged(() => void again()),
    context.projects.onChanged(projectsChanged),
    watchStore(context.store, 'terminals/', () => void show(), () => void show()),
  ];
  return {
    ready: again(),
    again,
    stop: () => {
      stopped = true;
      for (const change of changes) change.unsubscribe();
      for (const at of watched.values()) at.subscription?.unsubscribe();
      watched.clear();
    },
  };
}

export const longestTitle = 120;
const numberRoom = 10;

function placeOf(name: string): string {
  const room = longestTitle - numberRoom;
  return name.length <= room ? name : `${name.slice(0, room - 1)}\u2026`;
}

async function startNamed(context: SurfaceContext, workerId: string, name: string, place: string, cwd: string): Promise<Result<OpenedTerminal>> {
  const titled = (number: number): string => text(context, 'terminal.title', { place: placeOf(name), number: String(number) });
  const listed = await context.terminals.list(workerId);
  const given = new Set(listed.ok ? listed.value.map((terminal) => terminal.title) : []);
  const number = nextNumber(await readNames(context, workerId), place, (each) => given.has(titled(each)));
  const title = titled(number);
  const opened = await context.terminals.open(cwd === '' ? { workerId, title } : { workerId, title, cwd });
  if (!opened.ok) return opened;
  const named: Named = place === '' ? { title, number } : { title, number, place };
  await writeNames(context, workerId, { ...(await readNames(context, workerId)), [opened.value.terminalId]: named });
  return opened;
}

// Starts a terminal in the worker's home and opens it as a tab, named by the worker and the lowest number free
// among the terminals started there.
export function startTerminal(context: SurfaceContext, worker: Worker): Promise<Result<OpenedTerminal>> {
  return startNamed(context, worker.id, worker.title(), '', '');
}

// Starts a terminal in the workspace's directory and opens it as a tab, named by the workspace's place and the
// lowest number free among the terminals started for it. The sessions working there go on as they were. A
// workspace that cannot be worked in now, as one being made or whose directory is gone, opens nothing and says why.
export function startInWorkspace(context: SurfaceContext, workerId: string, workspace: WorkspaceView): Promise<Result<OpenedTerminal>> {
  if (workspace.problem !== '') return Promise.resolve(failure(text(context, 'workspace.unavailable', { reason: workspace.problem }), false));
  return startNamed(context, workerId, workspace.place, workspace.place, workspace.directory);
}

// Brings the terminal's tab forward, or opens one on it again where its tab was closed.
export function showTerminal(context: SurfaceContext, workerId: string, row: Row): Promise<Result<OpenedTerminal>> {
  return context.terminals.open({ workerId, terminalId: row.id, title: row.title });
}

// Whether this Frontier names a terminal: one older than `setTitle` does not, and the list offers no name there.
export function namesTerminals(context: SurfaceContext): boolean {
  return typeof context.terminals.setTitle === 'function';
}

// Names the terminal, whoever opened it. Its worker keeps the name and sends the list again with it, so every
// surface's list and every tab on the terminal says it.
export function renameTerminal(context: SurfaceContext, workerId: string, terminalId: string, title: string): Promise<Result> {
  return context.terminals.setTitle(workerId, terminalId, title);
}

// Ends the terminal's shell, forgets its name and closes its tab. One its worker no longer has is forgotten, and
// its tab closed, all the same. A tab that could not be closed is said; with no deck showing there is none.
export async function endTerminal(context: SurfaceContext, workerId: string, terminalId: string): Promise<undefined | { left: 'terminal' | 'tab'; why: Failure | Unavailable }> {
  const ended = await context.terminals.end(workerId, terminalId);
  if (!ended.ok && (ended.unavailable || ended.retriable)) return { left: 'terminal', why: ended };
  const { [terminalId]: gone, ...kept } = await readNames(context, workerId);
  if (gone !== undefined) await writeNames(context, workerId, kept);
  const closed = await context.terminals.close(terminalId);
  if (!closed.ok && !closed.unavailable) return { left: 'tab', why: closed };
}
