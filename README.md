# opencode-openspec-pane

An [OpenCode](https://opencode.ai) plugin: a side pane with the tasks of the active [OpenSpec](https://github.com/Fission-AI/OpenSpec) changes of the current project, refreshed as work goes on. It opens by itself when a session starts inside a project with active changes.

It works in any project that uses OpenSpec: it reads `openspec/changes/*/tasks.md` from the project root, and needs no configuration.

## Install

Add the package to `cli.json` (recommended, so it stays active even when the CLI connects to a remote server):

```json
{
  "plugins": ["opencode-openspec-pane"]
}
```

Or to `opencode.json(c)` of your global or project configuration, where packages are declared as objects:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [{ "package": "opencode-openspec-pane" }]
}
```

To try it from a checkout without publishing, point `cli.json` (in `~/.config/opencode/`) at the `src` directory of the checkout. For a local path OpenCode does not read the `exports` of `package.json`: it looks for a `tui` file inside the directory it is given, so the path must end in `/src`:

```json
{
  "plugins": ["/absolute/path/to/openspec-pane-opencode/src"]
}
```

## Use

- The pane opens on its own at startup when the project has active OpenSpec changes (one or more folders under `openspec/changes/`, other than `archive`). `/openspec` opens or refreshes it by hand (also in the command palette), and `Ctrl+Shift+O` toggles it open or closed.
- **Stages.** The tabs follow the OpenSpec flow, each with its count and color:
  - **Planning** (faint): some artifact is still missing, shown as `○` in `proposal · specs · design · tasks` (`✓` when it exists).
  - **Apply** (amber): all four artifacts exist, but tasks are still pending.
  - **Ready** (green): every task is done, so the change can be archived.
  - **Archived** (faint): changes under `openspec/changes/archive`, read only when that tab is opened.
- Each change shows a progress bar, its `done/total`, and its task groups with `☑`/`☐` per task, read from the `- [ ]`/`- [x]` checkboxes of its `tasks.md`.
- **Accordion.** Three nested levels: the change (`▾ demo-spinner`), its sections (`## 1. …` of `tasks.md`, indented once, in bold) and their tasks (indented twice). Click a change or a section to fold or unfold it (`▾` open, `▸` folded).
- **Spinner.** While a turn runs in the session, the change being worked on turns green and its first pending task shows a spinner.
- **Keys** (while the pane has focus): `←` `→` move between stages, `c` folds or unfolds everything.
- It refreshes when a turn ends, as steps complete, when a session is selected, and every 20 seconds.

## License

MIT, see [LICENSE](./LICENSE).
