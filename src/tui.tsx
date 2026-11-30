import { Plugin, usePlugin } from '@opencode/plugin/tui'
import { createTextAttributes, type RGBA } from '@opentui/core'
import { createSignal, For, Show } from 'solid-js'

import { loadArchived, loadChanges } from './openspec'
import type { Change, Stage } from './types'

const PANEL = 'openspec.pane'
const BOLD = createTextAttributes({ bold: true })
const DIM = createTextAttributes({ dim: true })

/** Label of the button that sends a task or section to the model. */
const APPLY = ' apply ▶ '

/** Spinner frames for the task a running turn is on. */
const SPINNER = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠽'

/** The tabs, one per OpenSpec workflow stage, in flow order. */
const TABS: ReadonlyArray<{ id: Stage; label: string }> = [
  { id: 'planning', label: 'Planning' },
  { id: 'apply', label: 'Apply' },
  { id: 'ready', label: 'Ready' },
  { id: 'archived', label: 'Archived' },
]

function spinnerFrame(tick: number): string {
  const index = ((tick % SPINNER.length) + SPINNER.length) % SPINNER.length
  return SPINNER.charAt(index)
}

/** `███░░░░░░░` for 3 of 10. */
function bar(done: number, total: number): string {
  const filled = total > 0 ? Math.round((done / total) * 10) : 0
  return '█'.repeat(filled) + '░'.repeat(10 - filled)
}

/**
 * One line of the pane, cut with an ellipsis at the width the pane really
 * has, and never wrapped, since a wrapped line spills over the next one.
 */
function fit(text: string, width: number): string {
  return width > 0 && text.length > width
    ? `${text.slice(0, Math.max(0, width - 1))}…`
    : text
}

/**
 * A non-clickable line. Text is not selectable: a selectable text node takes
 * the mouse press for itself, so clicks never reach the row that owns them.
 */
function Line(props: {
  width: number
  fg?: RGBA
  attributes?: number
  children: string
}) {
  return (
    <text
      fg={props.fg}
      attributes={props.attributes}
      wrapMode="none"
      flexShrink={0}
      selectable={false}
    >
      {fit(props.children, props.width)}
    </text>
  )
}

/**
 * A clickable full-width row. The handler lives on the box: OpenTUI hit tests
 * the painted cell, and a `<text>` node would swallow the press as a text
 * selection instead of bubbling it to a handler.
 */
function Row(props: {
  width: number
  fg?: RGBA
  attributes?: number
  onMouseDown?: () => void
  /** An "apply" button at the end of the row. */
  action?: { color: RGBA; run: () => void }
  children: string
}) {
  return (
    <box flexDirection="row" flexShrink={0} height={1} width="100%">
      <box flexDirection="row" flexGrow={1} flexShrink={1} height={1} onMouseDown={props.onMouseDown}>
        <text
          fg={props.fg}
          attributes={props.attributes}
          wrapMode="none"
          flexShrink={1}
          selectable={false}
        >
          {fit(props.children, props.action ? props.width - APPLY.length : props.width)}
        </text>
      </box>
      {props.action
        ? (
            <box flexShrink={0} width={APPLY.length} height={1} onMouseDown={() => props.action?.run()}>
              <text fg={props.action.color} attributes={BOLD} wrapMode="none" flexShrink={0} selectable={false}>{APPLY}</text>
            </box>
          )
        : null}
    </box>
  )
}

/** Artifact marks: proposal · specs · design · tasks. */
function artifactMarks(change: Change): string {
  const mark = (status: string) => (status === 'done' ? '✓' : '○')
  return `proposal ${mark(change.artifacts.proposal)} · specs ${mark(change.artifacts.specs)} · design ${mark(change.artifacts.design)} · tasks ${mark(change.artifacts.tasks)}`
}

export default Plugin.define({
  id: 'openspec-pane',
  async setup(context) {
    const [tick, setTick] = createSignal(0)
    const [state, setState] = context.storage.memory('state', {
      initial: {
        changes: [] as Change[],
        archived: [] as Change[],
        tab: 'planning' as Stage,
        collapsed: {} as Record<string, boolean>,
        /** Session id → a turn is running in it. */
        busy: {} as Record<string, boolean>,
        /** Session id → what the last apply click asked for (group and/or task label). */
        target: {} as Record<string, { change: string; group?: string; task?: string }>,
      },
    })

    /** Root directory: prefer location, fallback to cwd. */
    const root = () => {
      try {
        return (context.location ?? context.data.location.default()).directory
      }
      catch {
        return process.cwd()
      }
    }

    /** Color of a stage: planning/archived faint, apply amber, ready green. */
    const stageColor = (stage: Stage): RGBA => {
      if (stage === 'apply') {
        return context.theme.text.feedback.warning.base
      }
      if (stage === 'ready') {
        return context.theme.text.feedback.success.base
      }
      return context.theme.text.faint
    }

    const count = (stage: Stage) => stage === 'archived'
      ? state.archived.length
      : state.changes.filter(change => change.stage === stage).length

    const visible = () => state.tab === 'archived'
      ? []
      : state.changes.filter(change => change.stage === state.tab)

    const emptyLabel = () => {
      switch (state.tab) {
        case 'planning': return 'Nothing being planned.'
        case 'apply': return 'Nothing to apply.'
        case 'ready': return 'Nothing ready to archive.'
        default: return 'No archived changes.'
      }
    }

    /** The change a running turn is on: the most recently touched one. */
    const activeName = () => {
      const pending = state.changes.filter(change => change.groups.some(group => group.tasks.some(task => !task.isDone)))
      if (pending.length === 0) {
        return undefined
      }
      return pending.reduce((best, change) => (change.touched > best.touched ? change : best)).name
    }

    let initialized = false

    /**
     * The pane can only open inside a session. When it is wanted (at startup
     * with active changes, or by /openspec) and no session is open yet, the
     * wish is kept and retried until a session shows up.
     */
    let wantOpen = false
    function tryOpen(): boolean {
      if (!wantOpen) {
        return false
      }
      if (context.ui.panel.open(PANEL)) {
        wantOpen = false
        return true
      }
      return false
    }

    /** Sessions of the open panel, so the spinner can ask the host directly. */
    let panelSession: string | undefined

    /** When each session was last sent a task: the spinner starts at once, before the host reports the turn. */
    const sentAt: Record<string, number> = {}
    function recentlySent(sessionID: string): boolean {
      return Date.now() - (sentAt[sessionID] ?? 0) < 600000
    }

    /** Forgets the click, unless it is so fresh that an idle event can only belong to an earlier turn. */
    function clearSent(sessionID: string): boolean {
      if (Date.now() - (sentAt[sessionID] ?? 0) < 1500) {
        return false
      }
      delete sentAt[sessionID]
      return true
    }

    /**
     * A turn is running in the session or in any of its family (subagents):
     * the events we tracked, or else what the host reports.
     */
    function isBusy(sessionID: string): boolean {
      try {
        const family = context.data.session.family(sessionID)
        const ids = family.length > 0 ? family : [sessionID]
        return ids.some(id => state.busy[id] === true || context.data.session.status(id) === 'running') || recentlySent(sessionID)
      }
      catch {
        return state.busy[sessionID] === true || recentlySent(sessionID)
      }
    }

    /**
     * Reads the active changes, and the archived ones only when asked (at
     * startup, when opening the panel, every 20s or when the tab needs them),
     * so a step does not walk the whole archive.
     */
    async function refresh(options: { archived?: boolean } = {}): Promise<{ changes: Change[]; archived: Change[] }> {
      const changes = await loadChanges(root())
      const wantArchived = options.archived ?? state.tab === 'archived'
      const archived = wantArchived ? await loadArchived(root()) : state.archived
      // Skip the write when nothing changed: replacing the arrays rebuilds
      // every row of the pane, which shows as flicker.
      const same = initialized
        && JSON.stringify(changes) === JSON.stringify(state.changes)
        && JSON.stringify(archived) === JSON.stringify(state.archived)
      if (same) {
        return { changes, archived }
      }
      setState(draft => {
        draft.changes = changes
        draft.archived = archived
        if (!initialized) {
          initialized = true
          const order: Stage[] = ['apply', 'planning', 'ready', 'archived']
          const first = order.find(id => (id === 'archived' ? archived.length : changes.filter(change => change.stage === id).length) > 0)
          draft.tab = first ?? 'planning'
        }
      })
      return { changes, archived }
    }

    function setTab(tab: Stage): void {
      setState(draft => {
        draft.tab = tab
      })
      if (tab === 'archived') {
        void refresh({ archived: true })
      }
    }

    function cycleTab(delta: number): void {
      const index = TABS.findIndex(tab => tab.id === state.tab)
      const next = TABS[(index + delta + TABS.length) % TABS.length]
      if (next) {
        setTab(next.id)
      }
    }

    /** Sends a prompt to the session so the model applies part of a change. */
    function applyPrompt(sessionID: string, text: string, target: { change: string; group?: string; task?: string }): void {
      if (!sessionID) {
        return
      }
      sentAt[sessionID] = Date.now()
      setState(draft => {
        draft.target[sessionID] = target
      })
      // `resume` makes the host start a turn when the session is idle; a plain
      // queued prompt would just wait for the next one.
      context.client.session.prompt({ sessionID, text, delivery: 'queue', resume: true }).catch((error: unknown) => {
        delete sentAt[sessionID]
        setState(draft => {
          delete draft.target[sessionID]
        })
        context.ui.toast.show({
          title: 'OpenSpec',
          message: `Could not send the task: ${error instanceof Error ? error.message : String(error)}`,
          variant: 'warning',
        })
      })
    }

    function toggleGroup(key: string): void {
      setState(draft => {
        draft.collapsed[key] = !draft.collapsed[key]
      })
    }

    function toggleAll(): void {
      const keys = state.changes.flatMap(change => [`change:${change.name}`, ...change.groups.map(group => `${change.name}::${group.title}`)])
      setState(draft => {
        const anyExpanded = keys.some(key => !draft.collapsed[key])
        for (const key of keys) {
          draft.collapsed[key] = anyExpanded
        }
      })
    }

    /** The row of stage tabs; click a tab to show its changes. */
    const Tabs = () => (
      <box flexDirection="row" flexShrink={0} marginBottom={1}>
        <For each={TABS}>
          {(tab) => {
            const active = () => state.tab === tab.id
            return (
              <box flexShrink={0} onMouseDown={() => setTab(tab.id)}>
                <text
                  fg={active() ? stageColor(tab.id) : context.theme.text.faint}
                  attributes={active() ? BOLD : undefined}
                  wrapMode="none"
                  flexShrink={0}
                  selectable={false}
                >
                  {` ${tab.label} ${count(tab.id)} `}
                </text>
              </box>
            )
          }}
        </For>
      </box>
    )

    /** One active change: header, artifact marks, and collapsible groups. */
    const ChangeView = (props: { change: Change; width: number; sessionID: string }) => {
      const target = () => state.target[props.sessionID]
      const running = () => isBusy(props.sessionID)
        && (target() ? target()?.change === props.change.name : activeName() === props.change.name)
      const firstPending = () => props.change.groups.flatMap(group => group.tasks).find(task => !task.isDone)
      const headerColor = () => (running() ? context.theme.text.feedback.success.base : stageColor(props.change.stage))
      const changeKey = `change:${props.change.name}`
      const changeCollapsed = () => state.collapsed[changeKey] === true
      const header = () => {
        const spin = running() ? `${spinnerFrame(tick())} ` : ''
        return `${changeCollapsed() ? '▸' : '▾'} ${spin}${props.change.name} ${bar(props.change.done, props.change.total)} ${props.change.done}/${props.change.total}`
      }

      return (
        <box flexDirection="column" flexShrink={0} marginBottom={1}>
          <Row width={props.width} fg={headerColor()} attributes={BOLD} onMouseDown={() => toggleGroup(changeKey)}>{header()}</Row>
          <Show when={!changeCollapsed()}>
          <Line width={props.width} fg={context.theme.text.faint} attributes={DIM}>{artifactMarks(props.change)}</Line>
          <For each={props.change.groups}>
            {(group) => {
              const key = `${props.change.name}::${group.title}`
              const collapsed = () => state.collapsed[key] === true
              const done = group.tasks.filter(task => task.isDone).length
              return (
                <box flexDirection="column" flexShrink={0} marginTop={1}>
                  <Row
                    width={props.width}
                    fg={context.theme.text.base}
                    attributes={BOLD}
                    onMouseDown={() => toggleGroup(key)}
                    action={done < group.tasks.length
                      ? {
                          color: context.theme.text.feedback.success.base,
                          run: () => applyPrompt(
                            props.sessionID,
                            `Apply the OpenSpec change "${props.change.name}": implement the pending tasks of the group "${group.title}" in openspec/changes/${props.change.name}/tasks.md, and mark each one as done (- [x]) when finished. Do not touch other groups.`,
                            { change: props.change.name, group: group.title },
                          ),
                        }
                      : undefined}
                  >
                    {`  ${collapsed() ? '▸' : '▾'} ${group.title} ${done}/${group.tasks.length}`}
                  </Row>
                  <Show when={!collapsed()}>
                  <For each={group.tasks}>
                      {(task) => {
                        const isRunning = () => running() && (target()?.task
                          ? target()?.task === task.label
                          : target()?.group
                            ? target()?.group === group.title && !task.isDone && group.tasks.find(t => !t.isDone) === task
                            : firstPending() === task)
                        const fg = () => isRunning()
                          ? context.theme.text.feedback.success.base
                          : task.isDone
                            ? context.theme.text.faint
                            : context.theme.text.base
                        const marker = () => isRunning()
                          ? `${spinnerFrame(tick())} `
                          : task.isDone
                            ? '☑ '
                            : '☐ '
                        return (
                          <Row
                            width={props.width}
                            fg={fg()}
                            attributes={isRunning() ? BOLD : undefined}
                            action={task.isDone
                              ? undefined
                              : {
                                  color: context.theme.text.feedback.success.base,
                                  run: () => applyPrompt(
                                    props.sessionID,
                                    `Apply the OpenSpec change "${props.change.name}": implement only this task from openspec/changes/${props.change.name}/tasks.md, and mark it as done (- [x]) when finished: "${task.label}". Do not touch other tasks.`,
                                    { change: props.change.name, task: task.label },
                                  ),
                                }}
                          >
                            {`      ${marker()}${task.label}`}
                          </Row>
                        )
                      }}
                  </For>
                  </Show>
                </box>
              )
            }}
          </For>
          </Show>
        </box>
      )
    }

    /** Archived changes, complete by definition. */
    const Archived = (props: { width: number }) => (
      <Show
        when={state.archived.length > 0}
        fallback={<Line width={props.width} fg={context.theme.text.faint} attributes={DIM}>No archived changes.</Line>}
      >
        <For each={state.archived}>
          {(change) => (
            <Line width={props.width} fg={context.theme.text.faint} attributes={DIM}>
              {`☑ ${change.name} ${change.done}/${change.total}`}
            </Line>
          )}
        </For>
      </Show>
    )

    /** Global progress across every active change. */
    const Footer = (props: { width: number }) => {
      const total = () => state.changes.reduce((sum, change) => sum + change.total, 0)
      const done = () => state.changes.reduce((sum, change) => sum + change.done, 0)
      return (
        <Line width={props.width} fg={context.theme.text.faint} attributes={DIM}>
          {`${bar(done(), total())} ${done()}/${total()} · ← → stages · click apply to run`}
        </Line>
      )
    }

    const PanelBody = (props: {
      panel: { name: string; sessionID: string; width: number; focused: boolean }
    }) => {
      panelSession = props.panel.sessionID
      // Active only while the panel owns input: ← → move between stages,
      // c collapses or expands every group of the visible changes.
      context.keymap.layer(() => ({
        enabled: () => props.panel.focused,
        commands: [
          { id: 'openspec-pane.prev-tab', title: 'Previous OpenSpec stage', bind: 'left', run: () => cycleTab(-1) },
          { id: 'openspec-pane.next-tab', title: 'Next OpenSpec stage', bind: 'right', run: () => cycleTab(1) },
          { id: 'openspec-pane.toggle-groups', title: 'Collapse or expand all OpenSpec changes and sections', bind: 'c', run: () => toggleAll() },
        ],
      }))

      return (
        <box flexDirection="column" flexGrow={1}>
          <Tabs />
          <scrollbox
            flexDirection="column"
            flexGrow={1}
            focused={props.panel.focused}
            scrollY
            scrollbarOptions={{ visible: true }}
          >
            <Show
              when={state.tab === 'archived'}
              fallback={(
                <Show
                  when={visible().length > 0}
                  fallback={<Line width={props.panel.width} fg={context.theme.text.faint} attributes={DIM}>{emptyLabel()}</Line>}
                >
                  <For each={visible()}>
                    {(change) => <ChangeView change={change} width={props.panel.width} sessionID={props.panel.sessionID} />}
                  </For>
                </Show>
              )}
            >
              <Archived width={props.panel.width} />
            </Show>
            <Footer width={props.panel.width} />
          </scrollbox>
        </box>
      )
    }

    context.ui.slot({
      replace: 'session.panel',
      render: panel => (
        <Show when={panel.name === PANEL}>
          <PanelBody panel={panel} />
        </Show>
      ),
    })

    context.keymap.layer(() => ({
      mode: 'global',
      commands: [
        {
          id: 'openspec-pane.open',
          title: 'Show the tasks of the active OpenSpec changes in a side pane',
          group: 'OpenSpec',
          palette: true,
          slash: { name: 'openspec' },
          run: async () => {
            await refresh()
            wantOpen = true
            if (!tryOpen()) {
              context.ui.toast.show({
                title: 'OpenSpec',
                message: 'No session is open: the pane will open as soon as one is.',
                variant: 'info',
              })
            }
          },
        },
        {
          id: 'openspec-pane.toggle',
          title: 'Toggle the OpenSpec panel open/closed',
          group: 'OpenSpec',
          bind: 'ctrl+shift+o',
          run: () => {
            const panel = context.ui.panel.current()
            if (panel && panel.name === PANEL) {
              context.ui.panel.close()
            }
            else {
              void refresh().then(() => context.ui.panel.open(PANEL))
            }
          },
        },
      ],
    }))

    const stopIdle = context.data.on('session.idle', (event) => {
      if (!clearSent(event.data.sessionID)) {
        return
      }
      setState(draft => {
        delete draft.busy[event.data.sessionID]
        delete draft.target[event.data.sessionID]
      })
      void refresh()
    })
    const stopStep = context.data.on('session.step.ended', () => void refresh())
    const markBusy = (event: { data: { sessionID: string } }) => {
      setState(draft => {
        draft.busy[event.data.sessionID] = true
      })
    }
    const markIdle = (event: { data: { sessionID: string } }) => {
      if (!clearSent(event.data.sessionID)) {
        return
      }
      setState(draft => {
        delete draft.busy[event.data.sessionID]
        delete draft.target[event.data.sessionID]
      })
      void refresh()
    }
    const stopStarted = [
      context.data.on('session.execution.started', markBusy),
      context.data.on('session.step.started', markBusy),
    ]
    const stopEnded = [
      context.data.on('session.execution.succeeded', markIdle),
      context.data.on('session.execution.failed', markIdle),
      context.data.on('session.execution.interrupted', markIdle),
    ]
    // The spinner follows the real turn state: busy/retry means a turn is
    // running, idle means it finished. `session.execution.*` is about durable
    // background executions, not the turn the user is watching.
    const stopStatus = context.data.on('session.status', (event) => {
      const busy = event.data.status.type !== 'idle'
      if (!busy && !clearSent(event.data.sessionID)) {
        return
      }
      setState(draft => {
        if (busy) {
          draft.busy[event.data.sessionID] = true
        }
        else {
          delete draft.busy[event.data.sessionID]
          delete draft.target[event.data.sessionID]
        }
      })
      if (!busy) {
        void refresh()
      }
    })
    const stopSelect = context.data.on('tui.session.select', () => {
      void refresh().then(() => tryOpen())
    })
    const timer = setInterval(() => void refresh(), 20000)
    const spinnerTimer = setInterval(() => {
      if (!Object.values(state.busy).some(Boolean) && !(panelSession && isBusy(panelSession))) {
        return
      }
      setTick(value => (value + 1) % 100000)
    }, 100)

    // Open on its own at startup when the project has active changes, in
    // whichever session comes first: retried until the host accepts it.
    const initial = await refresh()
    wantOpen = initial.changes.length > 0
    tryOpen()
    const openTimer = setInterval(() => void tryOpen(), 500)

    return () => {
      stopIdle()
      stopStep()
      stopStarted.forEach(stop => stop())
      stopEnded.forEach(stop => stop())
      stopStatus()
      stopSelect()
      clearInterval(timer)
      clearInterval(spinnerTimer)
      clearInterval(openTimer)
    }
  },
})
