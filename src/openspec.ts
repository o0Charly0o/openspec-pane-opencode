import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { parse } from 'yaml'

import type { ArtifactsMap, Change, Group } from './types'

const PENDING: ArtifactsMap = { proposal: 'pending', specs: 'pending', design: 'pending', tasks: 'pending' }
const DONE: ArtifactsMap = { proposal: 'done', specs: 'done', design: 'done', tasks: 'done' }

/**
 * Parses the tasks.md of one change: `##` headings become task groups and
 * `- [ ]` / `- [x]` lines become tasks. Groups without tracked tasks
 * (notes, follow-ups) are dropped.
 */
export function parseTasks(name: string, text: string): Change {
  const groups: Group[] = []
  for (const line of text.split('\n')) {
    const heading = line.match(/^##\s+(.+)$/)?.[1]
    if (heading !== undefined) {
      groups.push({ title: heading.trim(), tasks: [] })
      continue
    }
    const task = line.match(/^\s*- \[([ xX])\]\s+(.+)$/)
    const current = groups.at(-1)
    if (task && current) {
      current.tasks.push({ label: (task[2] ?? '').replace(/`/g, ''), isDone: task[1] !== ' ' })
    }
  }
  const tracked = groups.filter(group => group.tasks.length > 0)
  const all = tracked.flatMap(group => group.tasks)
  return {
    name,
    done: all.filter(task => task.isDone).length,
    total: all.length,
    groups: tracked,
    artifacts: PENDING,
    stage: 'planning',
    touched: 0,
  }
}

/** Whether a path exists (file or directory). */
async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  }
  catch {
    return false
  }
}

/** Whether a folder holds a spec.md, at the depth OpenSpec nests capabilities. */
async function hasSpecs(dir: string, depth = 0): Promise<boolean> {
  if (depth > 2) {
    return false
  }
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  }
  catch {
    return false
  }
  for (const entry of entries) {
    if (entry.isFile() && entry.name === 'spec.md') {
      return true
    }
    if (entry.isDirectory() && (await hasSpecs(join(dir, entry.name), depth + 1))) {
      return true
    }
  }
  return false
}

/**
 * Which of the four artifacts of the spec-driven schema exist.
 *
 * An explicit `artifacts` block in `.openspec.yaml` wins, so a hand-written
 * change can declare its state; otherwise the real files decide.
 */
async function readArtifacts(dir: string, hasTasks: boolean, meta: any): Promise<ArtifactsMap> {
  const explicit = meta?.artifacts
  if (explicit && typeof explicit === 'object') {
    const on = (key: string) => explicit[key] === true
    return {
      proposal: on('proposal') ? 'done' : 'pending',
      specs: on('specs') ? 'done' : 'pending',
      design: on('design') ? 'done' : 'pending',
      tasks: on('tasks') ? 'done' : 'pending',
    }
  }
  // Other schemas have other artifacts: those changes are staged by their tasks.
  const schema = typeof meta?.schema === 'string' ? meta.schema : 'spec-driven'
  if (schema !== 'spec-driven') {
    return DONE
  }
  const [proposal, design, specs] = await Promise.all([
    exists(join(dir, 'proposal.md')),
    exists(join(dir, 'design.md')),
    hasSpecs(join(dir, 'specs')),
  ])
  return {
    proposal: proposal ? 'done' : 'pending',
    specs: specs ? 'done' : 'pending',
    design: design ? 'done' : 'pending',
    tasks: hasTasks ? 'done' : 'pending',
  }
}

/**
 * The stage of an active change, as OpenSpec's own states give it: every task
 * done is ready to archive; a missing artifact (proposal, specs, design,
 * tasks) is still planning; the rest is being applied.
 */
export function computeStage(done: number, total: number, artifacts: ArtifactsMap): Change['stage'] {
  if (total > 0 && done === total) {
    return 'ready'
  }
  const complete = artifacts.proposal === 'done'
    && artifacts.specs === 'done'
    && artifacts.design === 'done'
    && artifacts.tasks === 'done'
  return complete ? 'apply' : 'planning'
}

/** Reads one change folder: its tasks, its metadata and its artifacts. */
async function readChange(dir: string, name: string): Promise<Change> {
  let text = ''
  let hasTasks = false
  try {
    text = await readFile(join(dir, 'tasks.md'), 'utf8')
    hasTasks = true
  }
  catch {
    // No tasks.md yet.
  }
  let meta: any = {}
  try {
    meta = parse(await readFile(join(dir, '.openspec.yaml'), 'utf8'))
  }
  catch {
    // No .openspec.yaml: defaults to the spec-driven schema.
  }
  let touched = 0
  try {
    touched = (await stat(join(dir, 'tasks.md'))).mtimeMs
  }
  catch {
    try {
      touched = (await stat(dir)).mtimeMs
    }
    catch {
      touched = 0
    }
  }
  const base = parseTasks(name, text)
  const artifacts = await readArtifacts(dir, hasTasks, meta)
  return {
    ...base,
    artifacts,
    stage: computeStage(base.done, base.total, artifacts),
    touched,
  }
}

/**
 * Reads openspec/changes/<change> of every active change.
 *
 * From the project root, not the working directory, so the pane does not
 * empty when a session moves into a module or a frontend.
 */
export async function loadChanges(root: string): Promise<Change[]> {
  const dir = join(root, 'openspec', 'changes')
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  }
  catch {
    return []
  }
  const found: Change[] = []
  // readdir order is filesystem-dependent; sort so the pane is stable.
  for (const entry of entries.toSorted((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory() || entry.name === 'archive') {
      continue
    }
    found.push(await readChange(join(dir, entry.name), entry.name))
  }
  return found
}

/** Reads openspec/changes/archive/<change> of every archived change. */
export async function loadArchived(root: string): Promise<Change[]> {
  const dir = join(root, 'openspec', 'changes', 'archive')
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  }
  catch {
    return []
  }
  const found: Change[] = []
  for (const entry of entries.toSorted((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory()) {
      continue
    }
    const change = await readChange(join(dir, entry.name), entry.name)
    // Archived changes are complete by definition.
    found.push({ ...change, artifacts: DONE, stage: 'ready' })
  }
  return found
}
