import type { PanelContext, PanelMountAnswer, Result } from '../../../application';
import { type Group, type Row, endTerminal, showTerminal, startTerminal, watchTerminals } from '../terminals.ts';
import { text } from '../text.ts';
import { ds, h, icon, style } from './dom.ts';
import { css } from './styles.ts';

// The Terminals panel: every worker by name, a plus on each that starts a terminal there and opens it as a tab,
// and under each worker every terminal open on it, whoever opened it, each pressed to bring its tab forward and
// ended by its cross. The list follows each worker's terminals as the worker sends them.
export function mountTerminals(context: PanelContext): PanelMountAnswer {
  const t = (token: string, values: Record<string, string | number> = {}): string => text(context, token, values);
  const list = h('ul', { class: 'workers', 'aria-label': t('list.label') });
  const problem = h('p', { class: 'problem', 'data-tone': 'danger', role: 'alert' });
  const root = h('nav', { class: 'terminals', 'aria-label': t('list.label') },
    ds('frontier-stack', { fill: true, gap: '0' },
      ds('frontier-row', { padding: '3' }, h('h1', {}, t('list.heading'))),
      problem,
      ds('frontier-scroll', {}, ds('frontier-stack', { padding: '2', gap: '1' }, list)),
    ),
  );
  document.head.append(style(css));
  document.body.append(root);

  let drawn = '';

  const said = (answer: Result<unknown> | void | { ok: false; message: string }): void => {
    problem.textContent = answer && !answer.ok ? answer.message : '';
  };

  const act = async (run: () => Promise<Result<unknown> | void | { ok: false; message: string }>): Promise<void> => {
    said(await run());
  };

  const end = async (group: Group, row: Row): Promise<void> => {
    if (!row.exited) {
      const confirmed = await context.modals.confirm({ title: t('end.title', { title: row.title }), message: t('end.message', { title: row.title }), confirmLabel: t('end.confirm'), danger: true });
      if (!confirmed.ok || confirmed.value !== true) return;
    }
    await act(() => endTerminal(context, group.workerId, row.id));
  };

  const rowOf = (group: Group, row: Row): HTMLElement => {
    const meta = row.exited ? (row.exitCode === null ? t('list.exited') : t('list.exited_code', { code: row.exitCode })) : '';
    return h('li', { class: 'entry-row', 'data-exited': String(row.exited), 'data-terminal': row.id },
      h('button', { type: 'button', class: 'entry', 'data-info-title': row.title, 'data-info': row.cwd === '' ? t('info.entry') : t('info.entry_in', { cwd: row.cwd }), onclick: () => void act(() => showTerminal(context, group.workerId, row)) },
        icon('terminal'),
        h('span', { class: 'entry-title' }, row.title),
        meta !== '' && h('span', { class: 'entry-meta' }, meta),
      ),
      h('button', { type: 'button', class: 'end', 'data-variant': 'ghost', 'data-size': 'small', title: t('list.end', { title: row.title }), 'aria-label': t('list.end', { title: row.title }), 'data-info-title': t('list.end', { title: row.title }), 'data-info': t(row.exited ? 'info.end_exited' : 'info.end'), onclick: () => void end(group, row) }, icon('close')),
    );
  };

  const groupOf = (group: Group): HTMLElement => {
    const start = async (): Promise<Result<unknown>> => {
      const workers = await context.workers.list();
      const worker = workers.ok ? workers.value.find((each) => each.id === group.workerId) : undefined;
      return worker === undefined ? { ok: false, retriable: false, message: t('action.worker_gone') } : startTerminal(context, worker);
    };
    return h('li', { class: 'worker', 'data-connected': String(group.connected), 'data-worker': group.workerId },
      h('div', { class: 'worker-head' },
        h('span', { class: 'dot', 'data-connected': String(group.connected), role: 'img', 'aria-label': t(group.connected ? 'list.connected' : 'list.offline'), title: t(group.connected ? 'list.connected' : 'list.offline') }),
        h('h2', { title: group.title }, group.title),
        h('button', { type: 'button', class: 'new', 'data-variant': 'ghost', 'data-size': 'small', disabled: !group.connected, title: t('list.new', { worker: group.title }), 'aria-label': t('list.new', { worker: group.title }), 'data-info-title': t('list.new', { worker: group.title }), 'data-info': t(group.connected ? 'info.new' : 'info.new_offline', { worker: group.title }), onclick: () => void act(start) }, icon('plus')),
      ),
      group.problem !== '' && h('p', { class: 'none', role: 'status' }, t('list.unreachable', { reason: group.problem })),
      group.rows.length > 0 && h('ul', { 'aria-label': group.title }, group.rows.map((row) => rowOf(group, row))),
      group.rows.length === 0 && group.problem === '' && h('p', { class: 'none' }, t(group.connected ? 'list.none' : 'list.offline')),
    );
  };

  const draw = (groups: Group[]): void => {
    const next = JSON.stringify(groups);
    if (next === drawn) return;
    drawn = next;
    if (groups.length === 0) {
      list.replaceChildren(h('li', {}, ds('frontier-empty', {}, icon('terminal'), h('h2', {}, t('list.empty_heading')), h('p', {}, t('list.empty')))));
      return;
    }
    list.replaceChildren(...groups.map(groupOf));
  };

  const watching = watchTerminals(context, (groups) => {
    if (groups.ok) draw(groups.value);
    else said(groups);
  });
  const focused = context.lifecycle.onFocus(() => void watching.again());
  context.lifecycle.onUnmount(() => {
    focused.unsubscribe();
    watching.stop();
    root.remove();
  });
}
