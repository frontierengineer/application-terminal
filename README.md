# Terminals

A Frontier Application for terminals on every Worker of an installation: tmux
across machines. It is written against Frontier's Application Interface
(`interfaces/application.d.ts`) like any other Application.

## What it does

Terminals contributes one **panel**, **Terminals**: every Worker by name, with
whether it is connected, and a plus on each that starts a terminal there. Each
terminal opens as a tab in a target of the same deck, keyed by the terminal's
id and titled `<worker>: <n>`, where n is the lowest number free on that
Worker. Under each Worker the panel lists every terminal open on it, once,
whoever opened it: one Terminals started by its name, any other by its
program. The list follows each Worker's terminals with
`context.terminals.watch`, so one opening, exiting or ending anywhere shows at
once. A listed terminal pressed brings its tab forward, or opens a tab on it
again where its tab was closed.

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

The names of the terminals are kept in the Application's store, one document
per Worker under `terminals/<worker id>`, so every Surface lists the same
terminals. A terminal its Worker no longer has is forgotten.

## Working on it

    FRONTIER_REPO=/path/to/frontier node scripts/check.mjs

runs the typecheck, the tests and the bundle, as the other Applications do.
