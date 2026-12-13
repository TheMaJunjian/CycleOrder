/** Practice Link transport is an ordinary offline script shared with the vanilla JS app. */
export type Role = 'daily' | 'cycle' | 'growth'
export type Option = { id: string; name: string }
export type Step = { name: string; seconds: number; rest: boolean }
export type Plan = Option & { steps: Step[] }
export type Range = [number, number]
export type SharedTask = Option & { times: number; steps: Step[]; skill?: string; plan?: string }
export type Receipt = {
  id: string
  title: string
  at: number
  seconds: number
  skill?: string
  task?: string
  ranges?: Range[]
  mode: 'timer' | 'manual' | 'count'
}
type Contents = {
  daily: { tasks: SharedTask[]; records: Receipt[]; decided: string[] }
  cycle: { plans: Plan[]; results: Receipt[] }
  growth: { skills: Option[] }
}
export type Form = {
  heading: (s: string) => void
  note: (s: string) => void
  row: () => HTMLDivElement
  check: (label: string, checked?: boolean) => HTMLInputElement
  input: (label: string, value: string, max?: number) => HTMLInputElement
  select: (label: string, items: Option[], current?: string, empty?: string) => HTMLSelectElement
  button: (label: string, fn: () => unknown, style?: string, parent?: HTMLElement) => HTMLButtonElement
  close: () => void
}
type Connection<R extends Role> = {
  readonly active: boolean
  readonly error: string
  readonly mode: 'off' | 'folder' | 'browser'
  open: () => void
  get: <T extends Role>(source: T) => Partial<Contents[T]>
  publish: (payload: Contents[R]) => void
  display: (fn: (u: Form) => void) => void
  listen: (fn: () => void) => () => void
  redraw: () => void
  refresh: () => Promise<void>
}
declare global {
  interface Window {
    PracticeLink: { storagePrefix: string; create: <R extends Role>(role: R) => Connection<R> }
  }
}
export const label = (v: unknown, max = 100): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= max
export const option = (value: Option) => !!value && label(value.id) && label(value.name)
export const integer = (v: unknown, lo: number, hi: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi
export const work = (steps: Step[]) => steps.reduce((n, s) => (s.rest ? n : n + s.seconds), 0)
export const lengthOf = (steps: Step[]) => steps.reduce((n, s) => n + s.seconds, 0)
export function validSteps(value: unknown): value is Step[] {
  return (
    Array.isArray(value) &&
    value.length > 0 &&
    value.length <= 128 &&
    value.every(
      (s) => s && label(s.name, 120) && integer(s.seconds, 1, 86400) && typeof s.rest === 'boolean',
    ) &&
    work(value) > 0 &&
    lengthOf(value) <= 86400
  )
}
export const validPlan = (p: Plan) => option(p) && validSteps(p.steps)
export function validRanges(ranges: Range[], seconds: number) {
  return (
    Array.isArray(ranges) &&
    ranges.length <= 4096 &&
    ranges.every(
      (r, i) =>
        Array.isArray(r) &&
        r.length === 2 &&
        integer(r[0], 1, 7258118400000) &&
        integer(r[1], r[0] + 1, 7258118400000) &&
        (!i || r[0] >= ranges[i - 1][1]),
    ) &&
    ranges.reduce((n, [a, b]) => n + (b - a), 0) === Math.round(seconds * 1000)
  )
}
export function validResult(r: Receipt) {
  return (
    !!r &&
    label(r.id, 80) &&
    label(r.title, 120) &&
    integer(r.at, 1, 7258118400000) &&
    r.mode === 'timer' &&
    integer(r.seconds, 1, 86400) &&
    (!r.skill || label(r.skill)) &&
    (!r.task || label(r.task)) &&
    !!r.ranges &&
    validRanges(r.ranges, r.seconds) &&
    r.ranges[r.ranges.length - 1][1] === r.at
  )
}
// Project a single ordered set of stages onto wall-clock spans. Boundaries
// split by pauses remain distinct, and rest intervals are never exported.
export function workRanges(steps: Step[], spans: Range[]) {
  const result: Range[] = []
  let index = 0,
    offset = 0
  for (const [start, end] of spans) {
    let at = start
    while (at < end && index < steps.length) {
      const step = steps[index]
      const dt = Math.min(end - at, step.seconds * 1000 - offset)
      if (!step.rest && dt > 0) result.push([at, at + dt])
      at += dt
      offset += dt
      if (offset === step.seconds * 1000) {
        index++
        offset = 0
      }
    }
  }
  return result
}
