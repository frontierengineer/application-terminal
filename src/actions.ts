import type { ActionContext, Failure, Unavailable } from '../../application';
import { startTerminal } from './terminals.ts';
import { failure, text } from './text.ts';

// Starts a terminal on the worker chosen, or on the first connected one, and opens it in a target of the deck
// shown. Where nothing can open, such as a deck with no target, the answer says why and no terminal is left
// running.
export async function newTerminal(context: ActionContext, input: Record<string, unknown>): Promise<void | Failure | Unavailable> {
  const workers = await context.workers.list();
  if (!workers.ok) return workers;
  const chosen = typeof input.worker === 'string' ? input.worker.trim() : '';
  const worker = chosen === '' ? workers.value.find((each) => each.isConnected()) : workers.value.find((each) => each.id === chosen);
  if (worker === undefined) return failure(text(context, chosen === '' ? 'action.no_worker' : 'action.worker_gone'), false, 'worker');
  const opened = await startTerminal(context, worker);
  if (!opened.ok) return opened;
}
