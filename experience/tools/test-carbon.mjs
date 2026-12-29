import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { carbonBasis, carbonPlan, carbonSeed } from '../carbon-seed.mjs'

// Exercise the source accounting functions and the isolated build hooks
// together, without creating a deployment or contacting any station.
const vite = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)),
  configFile: false, appType: 'custom', plugins: [carbonSeed(), vue()],
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
})
const { inventory, assessProjects, projectError } = await vite.ssrLoadModule('/src/carbonAccounting.ts')
const { carbonTotal, carbonMonthly, loadDemoCarbonPlan, storeDemoCarbonPlan } = await vite.ssrLoadModule('/src/carbonAnalysis.ts')
const { boardData, carbonFlows, decodeBasis, intensity } = await vite.ssrLoadModule('/src/energyCarbonBoard.ts')
const { carbonPdf } = await vite.ssrLoadModule('/src/carbonReport.ts')
for (const page of ['CarbonAnalysisPage', 'CarbonPlanEditor', 'CarbonReviewPanel', 'EnergyCarbonBoard']) {
  const result = await vite.transformRequest('/src/' + page + '.vue')
  assert.ok(result.code && !result.code.includes('_ctx.globalThis'))
}
await vite.close()

const month = '2026-06'
const seed = () => carbonPlan(month, inventory)

test('three complete years and replay year reconcile across inventory, board, budget, projects and report', () => {
  const plan = JSON.parse(JSON.stringify(seed()))
  const book = decodeBasis(JSON.stringify(carbonBasis(month)))
  assert.equal(new Set(plan.activities.map(row => row.id)).size, plan.activities.length)
  assert.ok(plan.activities.every(row => row.month < month && row.method === 'sample'))
  assert.ok(plan.sources.every(row => plan.factors.some(f => f.id === row.factorId && f.year === 2026)))
  assert.equal(plan.activities.length, 53 * plan.sources.length)
  for (const year of [2023, 2024, 2025, 2026]) {
    const ledger = inventory(plan, year, month)
    const result = assessProjects(plan, ledger)
    const board = boardData(plan, ledger)
    const totals = carbonMonthly(board.rows, year)
    const expected = year === 2026 ? 5 : 12
    assert.equal(ledger.elapsed.length, expected)
    assert.equal(board.rows.length, expected * plan.sources.length)
    assert.equal(totals.filter(row => row.kg > 0).length, expected)
    assert.ok(ledger.sources.every(row => row.gaps.length === 0))
    assert.ok(plan.budgets[year] > 0)
    assert.ok(board.carbon.rate < 0)
    assert.ok(board.resources.every(row => row.prior > 0 && row.current > 0))
    assert.equal(carbonFlows(board.rows).categories.length, 3)
    assert.ok(Math.abs(carbonTotal(board.rows) / 1000 - board.carbon.current) < 1e-8)
    assert.ok(Math.abs(carbonFlows(board.rows).total - board.carbon.current) < 1e-8)
    for (const row of board.carbon.series.filter(r => r.complete)) {
      for (const key of ['output', 'added', 'people', 'area']) {
        assert.ok(intensity(row.value, book[row.period][key], row.complete).value > 0)
      }
    }
    assert.ok(result.projects.every(p => projectError(plan, p.project) === '' && p.baseline > p.actual))
    assert.equal(result.weight, 100)
    assert.ok(result.score > 0 && result.score <= 100)
    assert.equal(result.final, year < 2026)
    assert.ok(carbonPdf('园区配电站', true, plan, ledger, result))
  }
})

test('month boundaries and reviews use closed periods and historical factor snapshots', () => {
  const january = carbonPlan('2026-01', inventory)
  assert.ok(january.activities.every(row => row.month < '2026-01'))
  assert.equal(january.reviews.filter(row => row.year === 2026).length, 0)
  const plan = seed()
  const first = () => inventory(plan, 2026, month).sources[0]
  assert.equal(first().state, '已通过')
  plan.factors[0].kgPerUnit = 0
  assert.equal(first().state, '已通过')
  first().rows[0].quantity++
  assert.equal(first().state, '待复核')
  assert.equal(inventory(seed(), 2026, month).sources[0].state, '已通过')
})

test('station-specific edits survive refresh, including deletions, until the demo session resets', t => {
  const storage = new Map()
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value),
  } })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old)
    else delete globalThis.localStorage
  })
  const saved = loadDemoCarbonPlan('A', seed)
  saved.budgets[2026] = 71
  delete saved.budgets[2025]
  storeDemoCarbonPlan('A', saved)
  assert.equal(loadDemoCarbonPlan('A', seed).budgets[2026], 71)
  assert.equal(loadDemoCarbonPlan('A', seed).budgets[2025], undefined)
  assert.notEqual(loadDemoCarbonPlan('B', seed).budgets[2026], 71)
  storage.clear()
  assert.deepEqual(loadDemoCarbonPlan('A', seed), seed())
})
