import { toast } from 'sonner'
import { convertToMilliseconds, generateId } from './lib/timer-utils'
import {
  label,
  option,
  validPlan,
  validResult,
  validSteps,
  workRanges,
  type Range,
  type Step,
  type Plan,
  type Receipt,
} from './protocol'
import type { AppState, Stage, Loop } from './types'

interface Target {
  title: string
  steps: Step[]
  skill?: string
  task?: string
}
interface Running extends Target {
  id: string
  spans: Range[]
  since: number | null
}
interface Cache {
  plans: Plan[]
  results: Receipt[]
  target?: Target
  run?: Running
}
type Current = {
  stages: Stage[]
  loop: Loop
  name?: string
  running: boolean
  load: (stages: Stage[], loop: Loop, state: AppState) => void
}
const port = window.PracticeLink?.create('cycle')
const storageKey = (window.PracticeLink?.storagePrefix ?? '') + 'cycle-order.practice-link.v1'
function read(): Cache {
  try {
    const v: Cache = JSON.parse(localStorage.getItem(storageKey) ?? 'null')
    if (
      v &&
      Array.isArray(v.plans) &&
      v.plans.every(validPlan) &&
      Array.isArray(v.results) &&
      v.results.every(validResult)
    )
      return v
  } catch {
    /* The old timer still works if local storage is unavailable. */
  }
  return { plans: [], results: [] }
}
let cache = read()
function commit(next: Cache) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(next))
    cache = next
    publish()
    return true
  } catch {
    toast.error('环序联动保存失败，请检查浏览器空间。')
    return false
  }
}
const publish = () => port?.publish({ plans: cache.plans, results: cache.results })
publish()
window.addEventListener('storage', (e) => {
  if (e.key === storageKey) {
    cache = read()
    publish()
    port?.redraw()
  }
})
port?.listen(() => {
  const chosen = port.get('daily').decided
  if (!Array.isArray(chosen)) return
  const result = cache.results.filter((r) => !r.task || !chosen.includes(r.id))
  if (result.length !== cache.results.length) commit({ ...cache, results: result })
})
function flatten(stages: Stage[], out: Step[] = [], depth = 0) {
  if (depth > 15 || !Array.isArray(stages)) throw Error('请检查阶段嵌套。')
  for (const s of stages) {
    if (out.length >= 128) throw Error('日课最多接收 128 个阶段。')
    if (s.embeddedStrategyStages?.length) flatten(s.embeddedStrategyStages, out, depth + 1)
    else
      out.push({
        name: s.name.trim(),
        seconds: convertToMilliseconds(s.duration, s.unit) / 1000,
        rest: /休息|间歇|暂停|^(rest|break)(\s|$)/i.test(s.name.trim()),
      })
  }
  return out
}
function sameShape(a: Step[], b: Step[]) {
  return a.length === b.length && a.every((s, i) => s.seconds === b[i].seconds && s.name === b[i].name)
}
function adapt(steps: Step[]): Stage[] {
  const defaults = { randomSound: false, enableVibration: false, wallpaperMode: 'random' as const }
  return steps.map((s) => ({
    id: generateId(),
    name: s.name,
    duration: s.seconds,
    unit: 'seconds',
    runningSettings: { ...defaults },
    endSettings: { ...defaults },
  }))
}
function oneRound(stages: Stage[]): Loop {
  return {
    id: generateId(),
    name: '联动一轮',
    stages,
    loopMode: 'fixed-count',
    loopCount: 1,
    currentIteration: 0,
    totalElapsed: 0,
  }
}
function open(editor: Current) {
  if (!port) return
  port.display((u) => {
    const { tasks } = port.get('daily')
    const options = Array.isArray(tasks)
      ? tasks.filter((t) => option(t) && validSteps(t.steps) && (!t.skill || label(t.skill)))
      : []
    if (cache.target) {
      u.heading((cache.target.task ? '日课 · ' : '技能 · ') + cache.target.title)
      u.note('当前已指定联动目标。按一次「开始」执行一轮。中途跳过阶段、重置或更改时长后不会提交。')
      if (!editor.running)
        u.button('取消本轮关联', () => commit({ ...cache, target: undefined, run: undefined }))
    }
    if (!editor.running) {
      u.heading('从日课载入')
      if (!options.length) u.note('请在日课选择一个计时任务，打开「应用联动」并保存关联。')
      else {
        const field = u.select('选择已关联任务', options, options[0].id)
        u.note('载入后会替换当前草稿并设为一轮，请先保存要保留的编排。完成后需在日课确认。')
        u.button(
          '载入所选日课',
          () => {
            const t = options.find((v) => v.id === field.value)
            if (!t) throw Error('请先选择任务。')
            // Matching existing stages keep their local audio and effects.
            const stages = sameShape(flatten(editor.stages), t.steps) ? editor.stages : adapt(t.steps)
            const target: Target = {
              title: t.name,
              steps: t.steps.map(({ name, seconds, rest }) => ({ name, seconds, rest })),
              skill: t.skill,
              task: t.id,
            }
            if (commit({ ...cache, target, run: undefined })) {
              editor.load(stages, oneRound(stages), { currentStrategyName: t.name })
              toast.success('已载入日课，点击开始执行一轮')
              u.close()
            }
          },
          'main',
        )
      }
      u.heading('共享当前编排')
      let steps: Step[] = []
      try {
        steps = flatten(editor.stages)
      } catch {
        /* Show the limits instead of exporting invalid steps. */
      }
      if (!steps.length) u.note('先在环序添加练习与休息阶段，再共享给日课。')
      else if (steps.some((s) => !Number.isInteger(s.seconds) || s.seconds < 1 || !label(s.name, 120)))
        u.note('共享时各阶段需要有名称且时长为整秒。原有精细计时功能可以继续独立使用。')
      else {
        const name = u.input('编排名', editor.name || steps[0].name, 60)
        u.note('勾选休息阶段。共享只包含阶段名称、秒数和用途，每次执行一轮。')
        const flags = steps.map((s) => u.check('休息段 · ' + s.name + '（' + s.seconds + ' 秒）', s.rest))
        function selection() {
          const result = steps.map((s, i) => ({ ...s, rest: flags[i].checked }))
          if (!validSteps(result) || !label(name.value.trim(), 60))
            throw Error('至少需要一个练习阶段，整轮不超过 24 小时，并填写编排名。')
          return result
        }
        u.button(
          '共享给日课',
          () => {
            const steps = selection(),
              title = name.value.trim()
            const prior = cache.plans.find((p) => p.name === title)
            const plan = { name: title, id: prior?.id ?? crypto.randomUUID(), steps }
            if (commit({ ...cache, plans: [...cache.plans.filter((p) => p.id !== plan.id), plan] })) {
              toast.success('已共享，可在日课的应用联动中选择')
              u.close()
            }
          },
          'main',
        )
        const { skills } = port.get('growth')
        if (Array.isArray(skills) && skills.some(option)) {
          u.heading('直接计入天道酬勤')
          const skill = u.select('独立练习技能', skills.filter(option))
          u.note('按上方勾选的阶段练习一轮，完成后直接同步给技能，不增加日课次数。')
          u.button('设为独立练习', () => {
            if (!skill.value) throw Error('请先选择一项技能。')
            const target = { title: name.value.trim(), skill: skill.value, steps: selection() }
            if (commit({ ...cache, target, run: undefined })) {
              editor.load(editor.stages, oneRound(editor.stages), { currentStrategyName: target.title })
              toast.success('已设为独立练习，点击开始')
              u.close()
            }
          })
        }
      }
    }
    if (cache.plans.length) {
      u.heading('已共享的编排')
      for (const p of cache.plans)
        u.button('停止共享 · ' + p.name, () =>
          commit({ ...cache, plans: cache.plans.filter((x) => x.id !== p.id) }),
        )
    }
    if (cache.results.length) {
      u.heading('联动记录')
      for (const r of cache.results.slice().reverse()) {
        u.note(
          (r.task ? '等待日课确认' : '独立练习') +
            ' · ' +
            r.title +
            ' · ' +
            new Date(r.at).toLocaleString() +
            ' · ' +
            r.seconds +
            ' 秒',
        )
        u.button(r.task ? '撤回待确认记录' : '撤销技能记录', () =>
          commit({ ...cache, results: cache.results.filter((x) => x.id !== r.id) }),
        )
      }
    }
  })
  port.open()
}
function start(stages: Stage[], loop: Loop, now: number) {
  if (!port?.active || !cache.target) return
  const target = cache.target
  let match = false
  try {
    match =
      loop.loopMode === 'fixed-count' && loop.loopCount === 1 && sameShape(flatten(stages), target.steps)
  } catch {
    /* Standalone fallback. */
  }
  if (!match) {
    commit({ ...cache, target: undefined, run: undefined })
    toast('编排已变化，本次独立计时')
    return
  }
  commit({ ...cache, run: { ...target, id: 'cycle-' + crypto.randomUUID(), since: now, spans: [] } })
}
function pause(paused: boolean, now: number) {
  const run = cache.run
  if (!run) return
  const spans = run.spans.slice()
  if (paused && run.since && now > run.since) spans.push([run.since, now])
  commit({ ...cache, run: { ...run, spans, since: paused ? null : now } })
}
function cancel() {
  if (cache.run) commit({ ...cache, run: undefined })
}
function finish(now: number, stages: Stage[]) {
  const run = cache.run
  if (!run || !run.since) return
  if (!port?.active || !sameShape(flatten(stages), run.steps)) {
    cancel()
    return
  }
  const ranges = workRanges(run.steps, [...run.spans, [run.since, now]])
  const receipt: Receipt = {
    id: run.id,
    title: run.title,
    task: run.task,
    skill: run.skill,
    mode: 'timer',
    at: ranges[ranges.length - 1]?.[1],
    ranges,
    seconds: run.steps.reduce((sum, s) => sum + (s.rest ? 0 : s.seconds), 0),
  }
  if (!validResult(receipt)) {
    cancel()
    toast('有效练习未完成，未发送联动记录')
    return
  }
  if (
    commit({ ...cache, run: undefined, results: [...cache.results.filter((r) => r.id !== run.id), receipt] })
  ) {
    toast.success(receipt.task ? '已发送，请在日课确认' : '已将独立练习同步到天道酬勤')
    port.redraw()
  }
}
export const links = { open, start, pause, cancel, finish, available: !!port }
