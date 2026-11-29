export type Task = { label: string; isDone: boolean }
export type Group = { title: string; tasks: Task[] }

/** OpenSpec workflow stages. Archived changes live in their own list. */
export type Stage = 'planning' | 'apply' | 'ready' | 'archived'

export type ArtifactStatus = 'done' | 'pending'
export type ArtifactsMap = {
  proposal: ArtifactStatus
  specs: ArtifactStatus
  design: ArtifactStatus
  tasks: ArtifactStatus
}

export type Change = {
  name: string
  done: number
  total: number
  groups: Group[]
  artifacts: ArtifactsMap
  /** Active changes only: never 'archived'. */
  stage: Exclude<Stage, 'archived'>
  /** mtime of tasks.md, used to guess which change is being worked on. */
  touched: number
}
