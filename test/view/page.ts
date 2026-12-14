import type { PanelContext, ToastInput } from '../../../application';
import { registration } from '../../surface.ts';
import { FakeInstallation } from '../fake.ts';

// The Terminals list drawn in a browser on a fake installation: a connected worker with a running and an exited
// terminal and a workspace whose slots are free, held and gone, a connected worker with none, and one offline with
// a workspace whose slots are being made; or an installation with no worker at all. The installation is kept on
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
    const frontier = installation.workspace('w1', 'ws-1', 'frontier', ['/src/frontier/.worktrees/wt-1', '/src/frontier/.worktrees/wt-2', '/src/frontier/.worktrees/wt-3']);
    frontier.slots[1] = { ...frontier.slots[1]!, sessionId: 'session-7', display: [{ label: 'Branch', value: 'fix-login' }, { label: 'Commit', value: '1a2b3c4' }] };
    frontier.slots[0] = { ...frontier.slots[0]!, display: [{ label: 'Worktree', value: 'wt-1' }, { label: 'Branch', value: 'Free' }, { label: 'Commit', value: '857f56c' }] };
    frontier.slots[2] = { ...frontier.slots[2]!, goneReason: 'Its directory is gone from the worker.' };
    installation.workspace('w1', 'ws-2', 'notes', ['/home/me/notes'], null);
    installation.worker('w2', 'Studio');
    installation.worker('w3', 'Server', false);
    installation.workspace('w3', 'ws-3', 'api', ['/srv/api']);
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
