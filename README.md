# Terminals

A Frontier Application for terminals on every Worker of an installation: tmux
across machines. It is written against Frontier's Application Interface
(`interfaces/application.d.ts`) like any other Application.

## What it does

Terminals contributes one **panel**, **Terminals**: every Worker by name, with
whether it is connected, and a plus on each that starts a terminal in its home. Each
terminal opens as a tab in a target of the same deck, keyed by the terminal's
id and titled `<worker>: <n>`, where n is the lowest number free on that
Worker. Under each Worker the panel lists every terminal open on it, once,
whoever opened it: by the name a person gave it, else the name Terminals
started it under, else its program. The list follows each Worker's terminals with
`context.terminals.watch`, so one opening, exiting or ending anywhere shows at
once. A listed terminal pressed brings its tab forward, or opens a tab on it
again where its tab was closed.

A terminal is renamed in its row, by its pencil, a double click on its name or
F2, or at its own tab. Enter or leaving the name keeps it; Escape, or an empty
one, leaves it as it was. The name is its Worker's
(`context.terminals.setTitle`), whoever opened the terminal, so the list and
the tab say the same on every Surface, for as long as the terminal is listed.
On a Frontier older than that the list offers no name.

Under each Worker the panel also lists that Worker's **Workspaces** by name,
each with its Slots in its provisioner's order, followed live with
`context.workspaces.onChanged`. A Slot is called by the last part of its
directory (or `Slot <n>` where its provisioner keeps none), and says which
Session holds it, or that it is free, with what its provisioner shows of it,
such as its branch. Pressing a Slot opens a terminal in that Slot's directory,
titled `<workspace> <slot>: <n>`, or `<workspace>: <n>` where every Slot of the
Workspace shares one directory, n being the lowest number free among the
terminals opened there. The terminal never holds the Slot: a Session can take
it, or keep it, all the while. A Slot no Session can work in, such as one whose
directory is gone from its Worker, is listed as unavailable with the reason,
and opens nothing; so does a Slot with no directory, and any Slot while its
Worker is offline. A Workspace with no limit on its Slots has one for each
Session in it, so it lists none while no Session works there.

The tabs are Frontier's own Terminal, which the panel opens with
`context.terminals.open`; Terminals draws no terminal itself. In a multi
target the tabs are dragged apart and tiled as any other.

Closing a tab ends no shell: the terminal stays listed under its Worker, and
opening it again replays what the Worker kept of its output. A terminal is
ended from the list by its cross, confirmed first while its shell still runs.
A terminal whose shell exited says so until it is ended from the list.
Ending a terminal closes its tab with it.

The **Terminals** deck preset places the list beside a multi target named
Terminals. The **New terminal** action starts one on the Worker chosen, or on
the first connected Worker.

The names Terminals starts terminals under are kept in the Application's store,
one document per Worker under `terminals/<worker id>`, so every Surface lists
the same terminals; each name keeps the place it was opened for, the Worker's
home or a Slot's, so each place numbers its terminals from 1. One renamed keeps
its number until it ends, and a number is passed over where a person gave its
name to another terminal. A terminal its Worker no
longer has is forgotten.

## Working on it

    FRONTIER_REPO=/path/to/frontier node scripts/check.mjs

runs the typecheck, the tests and the bundle, as the other Applications do.
