import type { PanelContext, ToastInput } from '../../../application';
import { registration } from '../../surface.ts';
import { FakeInstallation } from '../fake.ts';

// The Terminals list drawn in a browser on a fake installation: a connected worker with a running and an exited
// terminal and a project whose checkout has no session, one worktree has two and another is being removed, and a
// project whose directory is gone; a connected worker with none; and one offline with a project; or an installation
// with no worker at all. The installation is kept on
// the window for a test to read and change, with each toast asked for.
const toasts: ToastInput[] = [];

const mounted = (installation: FakeInstallation): void => {
  const context = {
    ...installation.context(),
    lifecycle: { onFocus: () => ({ unsubscribe() {} }), onBlur: () => ({ unsubscribe() {} }), isFocused: () => false, onUnmount: () => ({ unsubscribe() {} }) },
    modals: { confirm: async () => ({ ok: true, value: true }) },
    toasts: { show: async (toast: ToastInput) => { toasts.push(toast); return { ok: true, value: undefined }; } },
  } as unknown as PanelContext;
  registration.panels.terminals.mount(context);
};

Object.assign(window, {
  toasts,
  mountView: () => {
    const installation = new FakeInstallation();
    installation.worker('w1', 'Laptop').terminals.push(
      { id: 't1', title: '', command: '/bin/zsh', cwd: '/home/me', openedAt: '2026-01-01T00:00:01.000Z', exited: false, exitCode: null },
      { id: 't2', title: '', command: '/usr/bin/htop', cwd: '/home/me', openedAt: '2026-01-01T00:00:02.000Z', exited: true, exitCode: 0 },
    );
    const frontier = installation.project('w1', 'p1', 'frontier', '/src/frontier', ['fix-login', 'tidy-up']);
    frontier.workspaces[1]!.sessionIds = ['session-7', 'session-8'];
    frontier.workspaces[2] = { ...frontier.workspaces[2]!, state: 'removing', problem: 'It is being removed.' };
    installation.project('w1', 'p2', 'notes', '/home/me/notes').problem = 'Its directory is gone from Laptop.';
    installation.worker('w2', 'Studio');
    installation.worker('w3', 'Server', false);
    installation.project('w3', 'p3', 'api', '/srv/api');
    mounted(installation);
    Object.assign(window, { installation });
  },
  mountEmpty: () => mounted(new FakeInstallation()),
  mountOlder: () => {
    const installation = new FakeInstallation();
    installation.older = true;
    installation.worker('w1', 'Laptop').terminals.push({ id: 't1', title: '', command: '/bin/zsh', cwd: '/home/me', openedAt: '2026-01-01T00:00:01.000Z', exited: false, exitCode: null });
    mounted(installation);
    Object.assign(window, { installation });
  },
});
