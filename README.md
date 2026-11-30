# opencode-openspec-pane

An [OpenCode](https://opencode.ai) plugin: a side pane with the tasks of the active [OpenSpec](https://github.com/Fission-AI/OpenSpec) changes of the current project, refreshed as work goes on. It opens by itself when a session starts inside a project with active changes.

It works in any project that uses OpenSpec: it reads `openspec/changes/*/tasks.md` from the project root, and needs no configuration.

![The OpenSpec pane showing two changes in the Apply stage](docs/screenshot.png)

## Install

The plugin is not published on npm yet, so it is installed from a clone of this repository.

1. Clone it and install its dependencies:

   ```sh
   git clone https://github.com/o0Charly0o/openspec-pane-opencode.git
   cd openspec-pane-opencode
   npm install
   ```

2. Point OpenCode at its `src` directory. Edit `cli.json` in `~/.config/opencode/` (recommended, so it stays active even when the CLI connects to a remote server) and add the absolute path of the clone. For a local path OpenCode does not read the `exports` of `package.json`: it looks for a `tui` file inside the directory it is given, so the path must end in `/src`:

   ```json
   {
     "plugins": ["/absolute/path/to/openspec-pane-opencode/src"]
   }
   ```

   Or add it to the `opencode.json(c)` of your global or project configuration, where plugins are declared as objects:

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": [{ "package": "/absolute/path/to/openspec-pane-opencode/src" }]
   }
   ```

3. Restart OpenCode. Open a session in a project that uses OpenSpec and the pane appears, or run `/openspec`.

## Update

Pull the latest changes in your clone, refresh the dependencies, and restart OpenCode (the plugin is loaded at startup, so a running session keeps the old version):

```sh
cd /absolute/path/to/openspec-pane-opencode
git pull
npm install
```

To check that everything is fine after updating: `npm run typecheck && npm test`.

## Use

- The pane opens on its own at startup when the project has active OpenSpec changes (one or more folders under `openspec/changes/`, other than `archive`). `/openspec` opens or refreshes it by hand (also in the command palette), and `Ctrl+Shift+O` toggles it open or closed.
- **Stages.** The tabs follow the OpenSpec flow, each with its count and color:
  - **Planning** (faint): some artifact is still missing, shown as `○` in `proposal · specs · design · tasks` (`✓` when it exists).
  - **Apply** (amber): all four artifacts exist, but tasks are still pending.
  - **Ready** (green): every task is done, so the change can be archived.
  - **Archived** (faint): changes under `openspec/changes/archive`, read only when that tab is opened.
- Each change shows a progress bar, its `done/total`, and its task groups with `☑`/`☐` per task, read from the `- [ ]`/`- [x]` checkboxes of its `tasks.md`.
- **Accordion.** Three nested levels: the change (`▾ demo-spinner`), its sections (`## 1. …` of `tasks.md`, indented once, in bold) and their tasks (indented twice). Click a change or a section to fold or unfold it (`▾` open, `▸` folded).
- **Apply.** Every group and every pending task has an `apply ▶` button. Click it and the pane asks the current session to implement just that task (or the pending tasks of that group) and mark it `- [x]`. While the turn runs, the change turns green and the applied task shows a spinner; when it ends, the pane refreshes and the finished tasks show as done.
- **Keys** (while the pane has focus): `←` `→` move between stages, `c` folds or unfolds everything.
- It refreshes when a turn ends, as steps complete, when a session is selected, and every 20 seconds.

## License

MIT, see [LICENSE](./LICENSE).
