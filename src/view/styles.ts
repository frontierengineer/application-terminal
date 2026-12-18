// Terminals' own CSS: only the arrangement of the list, written with the Design System's tokens. The view frame
// already holds the tokens, the stylesheet and the frontier-* elements, which draw every control and badge.
export const css = `
html, body { block-size: 100%; margin: 0; }
body { overflow: hidden; background: var(--frontier-color-surface-sunken); }
.terminals { block-size: 100vh; display: flex; flex-direction: column; }
.terminals > * { flex: 1; min-block-size: 0; }
.terminals h1 { font-size: var(--frontier-font-size-heading-3); margin: 0; }
.workers, .workers ul { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--frontier-space-1); }
.workers { gap: var(--frontier-space-4); }
.worker-head { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--frontier-space-2); align-items: center; padding-inline: var(--frontier-space-2) var(--frontier-space-1); }
.worker-head h2 { margin: 0; font-size: var(--frontier-font-size-body); font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dot { inline-size: 8px; block-size: 8px; border-radius: 50%; background: var(--frontier-color-text-muted); }
.dot[data-connected="true"] { background: var(--frontier-color-success); }
.worker[data-connected="false"] h2 { color: var(--frontier-color-text-muted); }
.entry-row { display: grid; grid-template-columns: minmax(0, 1fr); grid-auto-flow: column; grid-auto-columns: auto; gap: var(--frontier-space-1); align-items: center; border-radius: var(--frontier-radius-medium); }
.entry-row:hover, .entry-row:focus-within { background: var(--frontier-color-hover); }
.entry-row button.entry {
  display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px var(--frontier-space-2); align-items: center;
  inline-size: 100%; block-size: auto; padding: var(--frontier-space-2) var(--frontier-space-3);
  text-align: start; font-weight: inherit; color: inherit; background: transparent;
  border-radius: var(--frontier-radius-medium);
}
.entry-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.entry-meta { grid-column: 2; color: var(--frontier-color-text-muted); font-size: var(--frontier-font-size-small); }
.entry-row[data-exited="true"] .entry-title { color: var(--frontier-color-text-muted); }
.entry-row :is(.rename, .end) { opacity: 0; }
.entry-row:is(:hover, :focus-within) :is(.rename, .end) { opacity: 1; }
@media (hover: none) { .entry-row :is(.rename, .end) { opacity: 1; } }
.entry-row .naming { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--frontier-space-2); align-items: center; padding: 2px var(--frontier-space-1) 2px var(--frontier-space-3); }
.entry-row .name { inline-size: 100%; min-inline-size: 0; }
.projects { display: grid; gap: var(--frontier-space-2); margin-block-start: var(--frontier-space-1); }
.project { display: grid; gap: var(--frontier-space-1); }
.project h3 { margin: 0; padding-inline: var(--frontier-space-3); font-family: inherit; letter-spacing: normal; font-size: var(--frontier-font-size-small); font-weight: 600; color: var(--frontier-color-text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.entry-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.entry-meta[data-tone="danger"] { color: var(--frontier-color-danger); }
.entry-row button.entry:disabled { cursor: default; }
.entry-row.workspace:has(button:disabled):hover { background: transparent; }
.entry-row.workspace[data-unavailable="true"] .entry-title { color: var(--frontier-color-text-muted); }
.none { margin: 0; padding: var(--frontier-space-1) var(--frontier-space-3); color: var(--frontier-color-text-muted); font-size: var(--frontier-font-size-small); }
.problem { margin: 0; padding: var(--frontier-space-2) var(--frontier-space-3); font-size: var(--frontier-font-size-small); }
.problem:empty { display: none; }
`;
