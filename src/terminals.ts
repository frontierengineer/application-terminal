import type { Failure, ListedTerminal, OpenedTerminal, Result, Subscription, SurfaceContext, Unavailable, Worker } from '../../application';
import { text } from './text.ts';

// What Terminals remembers of a terminal it started: the name its tab was given and the number in it. The names
// of one worker's terminals are one value in the store, so every surface lists the same terminals by the same
// names.
export interface Named { title: string; number: number }
export type Names = Record<string, Named>;

// One terminal as the list shows it: by the name Terminals gave it, or by its program where something else opened
// it, with the directory it started in.
export interface Row { id: string; title: string; cwd: string; exited: boolean; exitCode: number | null }

// One worker as the list shows it: its terminals oldest first, or why they could not be listed.
export interface Group { workerId: string; title: string; connected: boolean; rows: Row[]; problem: string }

export const namesKey = (workerId: string): string => `terminals/${workerId}`;

function isNamed(value: unknown): value is Named {
  return typeof value === 'object' && value !== null && typeof (value as Named).title === 'string' && Number.isInteger((value as Named).number);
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

// The lowest number no terminal of the worker has, so the names stay short as terminals come and go.
export function nextNumber(names: Names): number {
  const taken = new Set(Object.values(names).map((named) => named.number));
  let number = 1;
  while (taken.has(number)) number += 1;
  return number;
}

// Every terminal open on the worker, oldest first, each once, whoever opened it.
export function rowsOf(context: SurfaceContext, listed: readonly ListedTerminal[], names: Names): Row[] {
  return listed.map((terminal) => {
    const program = terminal.command.slice(terminal.command.lastIndexOf('/') + 1);
    const title = names[terminal.id]?.title ?? (program === '' ? text(context, 'terminal.shell') : program);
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

interface Watched { listed: readonly ListedTerminal[] | null; problem: string; subscription: Subscription | null; ended: boolean }

// Follows every worker and the terminals open on each connected one, as each worker sends them, handing `shown`
// the workers and their terminals at first and after every change. A worker that drops is watched again once it
// is connected; one whose terminals could not be followed says why, and is asked again when the workers change or
// `again` is called.
export function watchTerminals(context: SurfaceContext, shown: (groups: Result<Group[]>) => void): { ready: Promise<void>; again(): Promise<void>; stop(): void } {
  const watched = new Map<string, Watched>();
  let workers: readonly Worker[] = [];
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
      return { workerId: worker.id, title: worker.title(), connected, rows: at?.listed ? rowsOf(context, at.listed, names) : [], problem: at?.problem ?? '' };
    }));
    if (!stopped && asked === shownLast) shown({ ok: true, value: groups });
  };

  const heard = async (workerId: string, at: Watched, terminals: Result<readonly ListedTerminal[]>): Promise<void> => {
    if (stopped || watched.get(workerId) !== at) return;
    if (terminals.ok) {
      at.listed = terminals.value;
      at.problem = '';
      await forgetGone(context, workerId, terminals.value);
    } else {
      at.ended = true;
      at.listed = null;
      at.subscription = null;
      at.problem = terminals.message;
    }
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
    if (answer.ok) at.subscription = answer.value;
    else {
      at.ended = true;
      at.problem = answer.message;
    }
  };

  const sync = async (): Promise<void> => {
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

  const changes = [
    context.workers.onChanged(() => void again()),
    context.store.watch('terminals/', () => void show()),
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

// Starts a terminal on the worker and opens it as a tab, named by the worker and the lowest number free there.
export async function startTerminal(context: SurfaceContext, worker: Worker): Promise<Result<OpenedTerminal>> {
  const names = await readNames(context, worker.id);
  const number = nextNumber(names);
  const title = text(context, 'terminal.title', { worker: worker.title(), number });
  const opened = await context.terminals.open({ workerId: worker.id, title });
  if (!opened.ok) return opened;
  await writeNames(context, worker.id, { ...(await readNames(context, worker.id)), [opened.value.terminalId]: { title, number } });
  return opened;
}

// Brings the terminal's tab forward, or opens one on it again where its tab was closed.
export function showTerminal(context: SurfaceContext, workerId: string, row: Row): Promise<Result<OpenedTerminal>> {
  return context.terminals.open({ workerId, terminalId: row.id, title: row.title });
}

// Ends the terminal's shell, forgets its name and closes its tab. One its worker no longer has is forgotten, and
// its tab closed, all the same. A tab that could not be closed is said; with no deck showing there is none.
export async function endTerminal(context: SurfaceContext, workerId: string, terminalId: string): Promise<void | Failure | Unavailable> {
  const ended = await context.terminals.end(workerId, terminalId);
  if (!ended.ok && (ended.unavailable || ended.retriable)) return ended;
  const { [terminalId]: gone, ...kept } = await readNames(context, workerId);
  if (gone !== undefined) await writeNames(context, workerId, kept);
  const closed = await context.terminals.close(terminalId);
  if (!closed.ok && !closed.unavailable) return closed;
}
