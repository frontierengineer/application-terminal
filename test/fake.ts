import type { ActionContext, ListedTerminal, OpenTerminalRequest, Result } from '../../application';
import translations from '../translations.json' with { type: 'json' };

// An installation as Terminals sees it through its context: workers, the terminals open on each and who follows
// them, the store, and a deck whose target takes Frontier's Terminal, or has none.
export interface FakeWorker { id: string; title: string; connected: boolean; reachable: boolean; terminals: ListedTerminal[] }

type Heard = (terminals: Result<readonly ListedTerminal[]>) => void;

export class FakeInstallation {
  workers: FakeWorker[] = [];
  store = new Map<string, unknown>();
  // What the target's tabs say, by terminal id; null for a deck with no target.
  tabs: Map<string, string> | null = new Map();
  front = '';
  opened: OpenTerminalRequest[] = [];
  ended: string[] = [];
  closed: string[] = [];
  // What closing a tab answers in place of closing it; null closes it.
  closing: { ok: false; retriable?: boolean; unavailable?: true; message: string } | null = null;
  minted = 0;
  // Who follows each worker's terminals, and how many times a watch was asked of it.
  followers = new Map<string, Set<Heard>>();
  watches = new Map<string, number>();
  private workerHandlers = new Set<() => void>();
  private storeHandlers = new Set<{ prefix: string; handler: (change: { key: string }) => void }>();

  worker(id: string, title: string, connected = true): FakeWorker {
    const worker = { id, title, connected, reachable: true, terminals: [] };
    this.workers.push(worker);
    return worker;
  }

  // A terminal opened on the worker by someone else, as its Worker announces it.
  openElsewhere(workerId: string, terminal: ListedTerminal): void {
    this.find(workerId).terminals.push(terminal);
    this.announce(workerId);
  }

  // The worker's list as its Worker sends it again to everyone following, after a change.
  announce(workerId: string): void {
    const worker = this.find(workerId);
    for (const heard of [...(this.followers.get(workerId) ?? [])]) heard({ ok: true, value: worker.terminals.map((terminal) => ({ ...terminal })) });
  }

  // The worker drops: whoever followed it is told so, retriably, and nothing more arrives.
  drop(workerId: string): void {
    this.find(workerId).connected = false;
    const following = [...(this.followers.get(workerId) ?? [])];
    this.followers.delete(workerId);
    for (const heard of following) heard({ ok: false, retriable: true, message: `The terminals of ${workerId} are no longer followed.` });
    this.workersChanged();
  }

  reconnect(workerId: string): void {
    this.find(workerId).connected = true;
    this.workersChanged();
  }

  following(workerId: string): number {
    return this.followers.get(workerId)?.size ?? 0;
  }

  private find(workerId: string): FakeWorker {
    const worker = this.workers.find((each) => each.id === workerId);
    if (worker === undefined) throw new Error(`no worker ${workerId}`);
    return worker;
  }

  private workersChanged(): void {
    for (const handler of [...this.workerHandlers]) handler();
  }

  private stored(key: string): void {
    for (const each of [...this.storeHandlers]) if (key.startsWith(each.prefix)) each.handler({ key });
  }

  context(): ActionContext {
    const ok = <T>(value: T) => ({ ok: true as const, value });
    const words = translations.en as Record<string, string>;
    return {
      translate: (token: string) => words[token] ?? token,
      workers: {
        list: async () => ok(this.workers.map((worker) => ({ id: worker.id, title: () => worker.title, isConnected: () => worker.connected }))),
        onChanged: (handler: () => void) => {
          this.workerHandlers.add(handler);
          return { unsubscribe: () => { this.workerHandlers.delete(handler); } };
        },
      },
      store: {
        getJson: async (key: string) => ok(structuredClone(this.store.get(key) ?? null)),
        putJson: async ({ key, value }: { key: string; value: unknown }) => { this.store.set(key, structuredClone(value)); this.stored(key); return ok(undefined); },
        delete: async (key: string) => { this.store.delete(key); this.stored(key); return ok(undefined); },
        watch: (prefix: string, handler: (change: { key: string }) => void) => {
          const each = { prefix, handler };
          this.storeHandlers.add(each);
          return { unsubscribe: () => { this.storeHandlers.delete(each); } };
        },
      },
      terminals: {
        list: async (workerId: string) => {
          const worker = this.workers.find((each) => each.id === workerId);
          if (worker === undefined || !worker.connected || !worker.reachable) return { ok: false, unavailable: true, message: 'The worker cannot be reached.' };
          return ok(worker.terminals.map((terminal) => ({ ...terminal })));
        },
        watch: async (workerId: string, heard: Heard) => {
          this.watches.set(workerId, (this.watches.get(workerId) ?? 0) + 1);
          const worker = this.workers.find((each) => each.id === workerId);
          if (worker === undefined || !worker.connected || !worker.reachable) return { ok: false, unavailable: true, message: 'The worker cannot be reached.' };
          const following = this.followers.get(workerId) ?? new Set<Heard>();
          this.followers.set(workerId, following);
          following.add(heard);
          queueMicrotask(() => { if (following.has(heard)) heard(ok(worker.terminals.map((terminal) => ({ ...terminal })))); });
          return ok({ unsubscribe: () => { following.delete(heard); } });
        },
        open: async (request: OpenTerminalRequest) => {
          this.opened.push({ ...request });
          const worker = this.workers.find((each) => each.id === request.workerId);
          if (this.tabs === null) return { ok: false, unavailable: true, message: 'This deck has no target for Terminal to open in.' };
          if (worker === undefined || !worker.connected) return { ok: false, unavailable: true, message: 'The worker cannot be reached.' };
          let terminalId = request.terminalId ?? '';
          if (terminalId === '') {
            this.minted += 1;
            terminalId = `term-${this.minted}`;
            worker.terminals.push({ id: terminalId, command: '/bin/zsh', cwd: request.cwd ?? '/home/me', openedAt: `2026-01-01T00:00:0${this.minted}.000Z`, exited: false, exitCode: null });
            this.announce(worker.id);
          }
          const created = !this.tabs.has(terminalId);
          if (created || request.title) this.tabs.set(terminalId, request.title || this.tabs.get(terminalId) || 'Terminal');
          this.front = terminalId;
          return ok({ instanceId: `tab-${terminalId}`, targetId: 'target-1', created, terminalId });
        },
        end: async (workerId: string, terminalId: string) => {
          const worker = this.workers.find((each) => each.id === workerId);
          if (worker === undefined || !worker.connected) return { ok: false, unavailable: true, message: 'The worker cannot be reached.' };
          if (!worker.terminals.some((terminal) => terminal.id === terminalId)) return { ok: false, retriable: false, message: `No terminal ${terminalId} is open here.` };
          worker.terminals = worker.terminals.filter((terminal) => terminal.id !== terminalId);
          this.ended.push(terminalId);
          this.announce(workerId);
          return ok(undefined);
        },
        close: async (terminalId: string) => {
          this.closed.push(terminalId);
          if (this.closing !== null) return this.closing;
          this.tabs?.delete(terminalId);
          return ok(undefined);
        },
      },
    } as unknown as ActionContext;
  }
}
