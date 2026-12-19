import type { Failure, PanelContext, PanelMountAnswer, Result, Unavailable } from '../../../application';
import { type Group, type ProjectView, type Row, type WorkspaceView, endTerminal, longestTitle, namesTerminals, renameTerminal, showTerminal, startInWorkspace, startTerminal, watchTerminals } from '../terminals.ts';
import { failedToast, sentence, text } from '../text.ts';
import { ds, h, icon, style } from './dom.ts';
import { css } from './styles.ts';

// The Terminals panel: every worker by name, a plus on each that starts a terminal in its home and opens it as a
// tab, and under each worker every terminal open on it, whoever opened it, each pressed to bring its tab forward
// and ended by its cross, and named in its row by its pencil, a double click on its name or F2; then the worker's
// projects with their workspaces, the checkout and each worktree by its branch, each pressed to open a terminal in
// its directory. The list follows each worker's terminals as the worker sends them, and the projects as they change.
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
  let latest: Group[] = [];
  // The terminal being named, '' for none. The list is not drawn again over its field until the name is left.
  let naming = '';

  // An older Frontier gives no toasts, and the act finishes there all the same.
  const failed = (undone: string, why: Failure | Unavailable): void => void context.toasts?.show(failedToast(t, undone, why));

  // What an act did shows in the list or as a tab, so only why it did not is said.
  const act = async (undone: string, run: () => Promise<Result<unknown>>): Promise<void> => {
    const answer = await run();
    if (!answer.ok) failed(undone, answer);
  };

  const end = async (group: Group, row: Row): Promise<void> => {
    if (!row.exited) {
      const confirmed = await context.modals.confirm({ title: t('end.title', { title: row.title }), message: t('end.message', { title: row.title }), confirmLabel: t('end.confirm'), danger: true });
      if (!confirmed.ok || confirmed.value !== true) return;
    }
    const kept = await endTerminal(context, group.workerId, row.id);
    if (kept?.left === 'terminal') failed(t('end.failed', { title: row.title }), kept.why);
    // Its row has left the list with its shell, so the tab is the person's to close.
    if (kept?.left === 'tab') void context.toasts?.show({ text: t('end.tab_kept', { title: row.title, reason: sentence(kept.why.message) }), tone: 'warning', priority: 'normal' });
  };

  const renames = namesTerminals(context);

  // The name is shown as soon as it is left, and as it was again where its worker did not take it.
  const rename = async (group: Group, row: Row, title: string): Promise<void> => {
    latest = latest.map((each) => (each.workerId !== group.workerId ? each : { ...each, rows: each.rows.map((other) => (other.id === row.id ? { ...other, title } : other)) }));
    draw();
    const answer = await renameTerminal(context, group.workerId, row.id, title);
    if (answer.ok) return;
    failed(t('list.not_renamed', { title: row.title }), answer);
    await watching.again();
  };

  const name = (group: Group, row: Row): void => {
    const at = list.querySelector<HTMLElement>(`[data-terminal="${CSS.escape(row.id)}"]`);
    if (!renames || naming !== '' || at === null) return;
    naming = row.id;
    const label = t('list.name', { title: row.title });
    const field = h('input', { type: 'text', class: 'name', 'data-size': 'small', maxlength: String(longestTitle), value: row.title, 'aria-label': label, 'data-info-title': label, 'data-info': t('info.name') });
    const leave = (keep: boolean, byKey: boolean): void => {
      if (naming !== row.id) return;
      naming = '';
      const title = field.value.trim();
      if (keep && title !== '' && title !== row.title) void rename(group, row, title);
      drawn = '';
      draw();
      if (byKey) list.querySelector<HTMLElement>(`[data-terminal="${CSS.escape(row.id)}"] .entry`)?.focus();
    };
    field.addEventListener('keydown', (event) => {
      if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
      event.preventDefault();
      event.stopPropagation();
      leave(event.key === 'Enter', true);
    });
    field.addEventListener('blur', () => leave(true, false));
    at.replaceChildren(h('div', { class: 'naming' }, icon('terminal'), field));
    field.focus();
    field.select();
  };

  const rowOf = (group: Group, row: Row): HTMLElement => {
    const meta = row.exited ? (row.exitCode === null ? t('list.exited') : t('list.exited_code', { code: row.exitCode })) : '';
    const opens = row.cwd === '' ? t(renames ? 'info.entry_named' : 'info.entry') : t(renames ? 'info.entry_in_named' : 'info.entry_in', { cwd: row.cwd });
    // The second press of a double click names the terminal, and opens nothing again.
    const press = (event: Event): void => {
      if ((event as MouseEvent).detail > 1) return;
      void act(t('list.not_opened', { title: row.title }), () => showTerminal(context, group.workerId, row));
    };
    const keyed = (event: Event): void => {
      if ((event as KeyboardEvent).key !== 'F2' || !renames) return;
      event.preventDefault();
      name(group, row);
    };
    return h('li', { class: 'entry-row', 'data-exited': String(row.exited), 'data-terminal': row.id, onkeydown: keyed },
      h('button', { type: 'button', class: 'entry', 'data-info-title': row.title, 'data-info': opens, onclick: press },
        icon('terminal'),
        h('span', { class: 'entry-title', ondblclick: () => name(group, row) }, row.title),
        meta !== '' && h('span', { class: 'entry-meta' }, meta),
      ),
      renames && h('button', { type: 'button', class: 'rename', 'data-variant': 'ghost', 'data-size': 'small', title: t('list.rename', { title: row.title }), 'aria-label': t('list.rename', { title: row.title }), 'data-info-title': t('list.rename', { title: row.title }), 'data-info': t('info.rename'), onclick: () => name(group, row) }, icon('pencil')),
      h('button', { type: 'button', class: 'end', 'data-variant': 'ghost', 'data-size': 'small', title: t('list.end', { title: row.title }), 'aria-label': t('list.end', { title: row.title }), 'data-info-title': t('list.end', { title: row.title }), 'data-info': t(row.exited ? 'info.end_exited' : 'info.end'), onclick: () => void end(group, row) }, icon('close')),
    );
  };

  const workspaceOf = (group: Group, project: ProjectView, workspace: WorkspaceView): HTMLElement => {
    const unavailable = workspace.problem !== '';
    const opens = group.connected && !unavailable;
    const info = unavailable
      ? t('info.workspace_unavailable', { reason: workspace.problem })
      : group.connected ? t('info.workspace', { directory: workspace.directory }) : t('info.workspace_offline', { directory: workspace.directory, worker: group.title });
    const sessions = workspace.sessions === 0 ? t('workspace.no_sessions') : workspace.sessions === 1 ? t('workspace.one_session') : t('workspace.sessions', { count: workspace.sessions });
    const label = t('workspace.open', { workspace: workspace.label, project: project.name });
    return h('li', { class: 'entry-row workspace', 'data-workspace': workspace.id, 'data-kind': workspace.kind, 'data-unavailable': String(unavailable) },
      h('button', { type: 'button', class: 'entry', disabled: !opens, 'aria-label': label, title: label, 'data-info-title': label, 'data-info': info, onclick: () => void act(t('workspace.not_started', { workspace: workspace.label, project: project.name }), () => startInWorkspace(context, group.workerId, workspace)) },
        icon(workspace.kind === 'checkout' ? 'folder' : 'branch'),
        h('span', { class: 'entry-title' }, workspace.label),
        h('span', { class: 'entry-meta', 'data-tone': unavailable ? 'danger' : undefined }, unavailable ? t('workspace.unavailable', { reason: workspace.problem }) : sessions),
      ),
    );
  };

  const projectOf = (group: Group, project: ProjectView): HTMLElement =>
    h('li', { class: 'project', 'data-project': project.id },
      h('h3', { title: project.directory }, project.name),
      project.workspaces.length > 0 && h('ul', { 'aria-label': t('list.workspaces', { project: project.name }) }, project.workspaces.map((workspace) => workspaceOf(group, project, workspace))),
    );

  const projectsOf = (group: Group): HTMLElement | false =>
    (group.projects.length > 0 || group.projectsProblem !== '') && h('div', { class: 'projects' },
      group.projectsProblem !== '' && h('p', { class: 'none', role: 'status' }, t('list.projects_unreachable', { reason: group.projectsProblem })),
      group.projects.length > 0 && h('ul', { 'aria-label': t('list.projects', { worker: group.title }) }, group.projects.map((project) => projectOf(group, project))),
    );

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
        h('button', { type: 'button', class: 'new', 'data-variant': 'ghost', 'data-size': 'small', disabled: !group.connected, title: t('list.new', { worker: group.title }), 'aria-label': t('list.new', { worker: group.title }), 'data-info-title': t('list.new', { worker: group.title }), 'data-info': t(group.connected ? 'info.new' : 'info.new_offline', { worker: group.title }), onclick: () => void act(t('list.not_started', { worker: group.title }), start) }, icon('plus')),
      ),
      group.problem !== '' && h('p', { class: 'none', role: 'status' }, t('list.unreachable', { reason: group.problem })),
      group.rows.length > 0 && h('ul', { 'aria-label': group.title }, group.rows.map((row) => rowOf(group, row))),
      group.rows.length === 0 && group.problem === '' && h('p', { class: 'none' }, t(group.connected ? 'list.none' : 'list.offline')),
      projectsOf(group),
    );
  };

  const draw = (): void => {
    const next = JSON.stringify(latest);
    if (naming !== '' || next === drawn) return;
    drawn = next;
    if (latest.length === 0) {
      list.replaceChildren(h('li', {}, ds('frontier-empty', {}, icon('terminal'), h('h2', {}, t('list.empty_heading')), h('p', {}, t('list.empty')))));
      return;
    }
    list.replaceChildren(...latest.map(groupOf));
  };

  const watching = watchTerminals(context, (groups) => {
    problem.textContent = groups.ok ? '' : groups.message;
    if (!groups.ok) return;
    latest = groups.value;
    draw();
  });
  const focused = context.lifecycle.onFocus(() => void watching.again());
  context.lifecycle.onUnmount(() => {
    focused.unsubscribe();
    watching.stop();
    root.remove();
  });
}
