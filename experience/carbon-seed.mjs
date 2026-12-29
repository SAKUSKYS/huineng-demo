// Standalone accounting examples. These quantities and factors never enter
// telemetry, billing or a production build. Amounts are in each source's unit.
const profiles = [
  {
    id: 'grid', name: '园区外购电', kind: 'electricity', unit: 'kWh', factor: '购电试算系数', rate: .52,
    amounts: [56850, 43650, 52480, 51630, 54880, 55620, 60780, 61420, 55320, 50640, 51930, 57310],
    saving: .038, project: '照明与空调节电', owner: '动力班组', weight: 65, target: 13,
  },
  {
    id: 'gas', name: '食堂天然气', kind: 'fuel', unit: 'm³', factor: '天然气试算系数', rate: 2.05,
    amounts: [1780, 1320, 1670, 1570, 1530, 1390, 1380, 1400, 1520, 1610, 1720, 1810],
    saving: .046, project: '食堂燃气节约', owner: '后勤组', weight: 15, target: 2,
  },
  {
    id: 'diesel', name: '应急机组柴油', kind: 'fuel', unit: 'L', factor: '柴油试算系数', rate: 2.62,
    amounts: [83, 68, 130, 88, 92, 124, 93, 101, 125, 81, 95, 132],
    saving: .021, project: '机组试运行优化', owner: '设备组', weight: 5, target: .08,
  },
  {
    id: 'steam', name: '车间外购蒸汽', kind: 'other', unit: 't', factor: '蒸汽试算系数', rate: 106,
    amounts: [41, 28, 35, 31, 29, 25, 23, 22, 25, 33, 38, 43],
    saving: .057, project: '蒸汽管道保温', owner: '生产组', weight: 15, target: 2.1,
  },
]

// Three complete years, the elapsed part of the replay year, and one
// comparison year so the earliest annual assessment has a valid baseline.
function periods(currentMonth) {
  const year = Number(currentMonth.slice(0, 4))
  const months = []
  for (let y = year - 4; y <= year; y++) {
    for (let i = 0; i < 12; i++) {
      const month = y + '-' + String(i + 1).padStart(2, '0')
      if (month < currentMonth) months.push({ year: y, age: year - y, month, i })
    }
  }
  return months
}

export function carbonBasis(currentMonth) {
  const book = {}
  for (const { month, age, i } of periods(currentMonth)) {
    const output = [506, 375, 522, 518, 546, 554, 562, 575, 559, 507, 546, 558][i] - age * 9
    book[month] = { output, added: Math.round(output * .37), people: 185 + i % 3 - age * 2, area: 14200 }
  }
  return book
}

export function carbonPlan(currentMonth, inventory) {
  const current = Number(currentMonth.slice(0, 4))
  const months = periods(currentMonth)
  const plan = { sources: [], factors: [], activities: [], budgets: {}, projects: [], reviews: [] }
  for (const p of profiles) {
    plan.sources.push({ id: p.id, name: p.name, kind: p.kind, factorId: p.id + '-' + current })
    for (let year = current; year >= current - 4; year--) {
      const age = current - year
      const factor = { id: p.id + '-' + year, name: p.factor, unit: p.unit, year,
        kgPerUnit: Number((p.rate * (1 + age * .008)).toFixed(5)), reference: '演示假设，非官方因子' }
      plan.factors.push(factor)
      // Budget the full year, but only include closed months in the ledger.
      const amounts = p.amounts.map(value => Math.round(value * (1 + age * p.saving)))
      const annual = amounts.reduce((sum, value) => sum + value, 0) * factor.kgPerUnit / 1000
      plan.budgets[year] = (plan.budgets[year] ?? 0) + annual
      for (const { month, i } of months.filter(item => item.year === year)) {
        plan.activities.push({ id: p.id + '-' + month, sourceId: p.id, sourceName: p.name, kind: p.kind,
          factor: { ...factor }, month, quantity: amounts[i], method: 'sample',
          reference: '演示台账 ' + p.id.toUpperCase() + '-' + month })
      }
      if (age < 4) plan.projects.push({ id: 'project-' + p.id + '-' + year, year, sourceId: p.id,
        name: p.project, owner: p.owner, weight: p.weight, target: p.target })
    }
  }
  for (const key of Object.keys(plan.budgets)) {
    const year = Number(key)
    plan.budgets[year] = Math.ceil(plan.budgets[year] * (year === current - 2 ? .985 : 1.035))
    // Use the application's own snapshot logic so a correction triggers a
    // re-review and a library edit preserves previously recorded factors.
    const ledger = inventory(plan, year, currentMonth)
    for (const row of ledger.sources) {
      if (!row.through || (year === current && row.source.id === 'steam')) continue
      const [y, month] = row.through.split('-').map(Number)
      plan.reviews.push({ year, sourceId: row.source.id, through: row.through, snapshot: row.snapshot,
        tonnes: row.closedTonnes, approved: true, time: Date.UTC(y, month, 1),
        reviewer: '演示核查组', evidence: '演示台账 ' + row.source.id.toUpperCase() + ' · ' + row.through,
        note: '演示核查：已核对各月活动量和适用因子。' })
    }
  }
  return plan
}

// Only applied by the experience build. The normal authenticated app never
// receives these defaults. guard.js scopes its storage to the current tab/site.
export function carbonSeed() {
  return {
    name: 'experience-carbon', enforce: 'pre',
    transform(code, id) {
      if (!/\/src\/(?:CarbonAnalysisPage\.vue|CarbonPlanEditor\.vue|CarbonReviewPanel\.vue|EnergyCarbonBoard\.vue|carbonAnalysis\.ts)$/.test(id)) return
      const replace = (from, to) => {
        if (!code.includes(from)) throw Error('请核对能碳体验入口 ' + id + ' ' + from)
        code = code.replace(from, to)
      }
      if (id.endsWith('/CarbonAnalysisPage.vue')) {
        replace("import { currentStation, parkSite } from './siteInventory'",
          "import { currentStation, stationName } from './projectProfile'\nimport { carbonPlan } from '../experience/carbon-seed.mjs'")
        replace("session.value?.mode === 'demo'", 'true')
        replace('demo.value ? parkSite : currentStation', 'currentStation')
        replace("demo.value ? '园区配电站' : '当前采集站'", 'stationName')
        replace('loadDemoCarbonPlan(siteId.value, currentYear)',
          'loadDemoCarbonPlan(siteId.value, () => carbonPlan(siteDate(globalThis.hnReplayNow()).slice(0, 7), inventory))')
        replace('预设用量与参考因子 · 仅存本浏览器', '演示用量与参考因子 · 仅本次体验有效')
      } else if (id.endsWith('/carbonAnalysis.ts')) {
        replace('loadDemoCarbonPlan(siteId: string, year: number)', 'loadDemoCarbonPlan(siteId: string, initial: () => CarbonPlan)')
        replace('return sampleCarbonPlan(year)', 'return initial()')
      } else if (id.endsWith('/CarbonPlanEditor.vue')) {
        // The date picker also references the clock from its Vue template.
        replace('<script setup lang="ts">', '<script setup lang="ts">\nconst replayNow = globalThis.hnReplayNow')
        code = code.replaceAll('Date.now()', 'replayNow()')
      } else if (id.endsWith('/EnergyCarbonBoard.vue')) {
        replace('<script setup lang="ts">', '<script setup lang="ts">\nimport { carbonBasis } from "../experience/carbon-seed.mjs"')
        replace('basisBook.value = decodeBasis(localStorage.getItem(storageKey.value))',
          'const saved = localStorage.getItem(storageKey.value)\n      basisBook.value = saved === null ? carbonBasis(props.ledger.currentMonth) : decodeBasis(saved)')
        replace('本站台账保存在此浏览器。', '本站台账仅本次体验有效。')
      }
      return { code: code.replaceAll('Date.now()', 'globalThis.hnReplayNow()'), map: null }
    },
  }
}
