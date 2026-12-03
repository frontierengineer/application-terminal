import type { SurfaceRegistration } from '../application';
import { newTerminal } from './src/actions.ts';
import { mountTerminals } from './src/view/list.ts';

export const registration = {
  panels: {
    terminals: { mount: (context) => mountTerminals(context) },
  },
  actions: {
    'new-terminal': { run: (context, input) => newTerminal(context, input) },
  },
} satisfies SurfaceRegistration;
