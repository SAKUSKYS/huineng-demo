import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import vue from '@vitejs/plugin-vue'
import { assetDraft, assetExamples, starterGroups, workspaceSeed } from '../workspace-seed.mjs'
import { calculatedReadings } from '../calculated.mjs'

const vite = await createServer({
  root: fileURLToPath(new URL('../../', import.meta.url)),
  configFile: false, appType: 'custom', plugins: [workspaceSeed(), vue()],
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
})
const { asDetail, asCatalog } = await vite.ssrLoadModule('/src/calculatedPoints.ts')
const { startingBoards, parseDashboards } = await vite.ssrLoadModule('/src/dashboardWidgets.ts')
const { calculateEnergy, powerIntervals } = await vite.ssrLoadModule('/src/energy.ts')
const { defaultPlan, tariffSlices, sumTariffSlices } = await vite.ssrLoadModule('/src/energyCalendar.ts')
const { analyzeLoad } = await vite.ssrLoadModule('/src/loadAnalysis.ts')
for (const page of ['AssetManagementPage', 'SitesPage', 'DeviceGroupsPage', 'MyDashboardPage', 'TariffsPage',
  'TariffExchange', 'EnergyShiftPanel', 'SiteSolarForecast', 'AssetSiteWeather', 'CompareChart', 'LoadPlanEditor']) {
  assert.ok((await vite.transformRequest('/src/' + page + '.vue')).code)
}
await vite.close()

test('5 min archive integrates in energy, load and time-of-use views without bridging gaps', () => {
  const start = Date.parse('2026-06-15T00:00:00+08:00')
  const span = { start, end: start + 86_400_000 }
  const samples = Array.from({ length: 289 }, (_, i) => ({ time: start + i * 300_000, value: 12 }))
  for (const hours of [24, 168]) {
    const totals = calculateEnergy(powerIntervals(samples, hours), span)
    assert.equal(totals.energy, 288)
    assert.equal(totals.coverage, 1)
    const bill = sumTariffSlices(tariffSlices(samples, hours, span, defaultPlan))
    assert.equal(bill.energy, 288)
    assert.equal(bill.coverage, 1)
    assert.equal(analyzeLoad(samples, hours, '2026-06-15', span).currentReading.energy, 288)
    const gap = structuredClone(samples)
    gap[56].value = null
    gap[82].breakBefore = true
    gap.splice(11, 1)
    assert.equal(calculateEnergy(powerIntervals(gap, hours), span).energy, 283)
  }
})

test('dashboard, groups and equipment use only devices from the selected public project', () => {
  for (const profile of ['distribution', 'solar', 'storage', undefined]) {
    const devices = new Set(starterGroups(profile).groups.flatMap(group => group.members))
    const boards = startingBoards(profile)
    assert.deepEqual(parseDashboards(boards), boards)
    assert.equal(boards.boards.length, 3)
    for (const b of boards.boards) {
      assert.ok(b.widgets.length > 0)
      assert.ok(b.widgets.every(w => w.points.every(id => devices.has(id.split('.')[0]))))
    }
    const site = { id: 'local', devices: [...devices].map(id => ({ id, areaId: 'area' })) }
    const records = [{ siteId: site.id, name: '示例设备', category: '测控仪表', code: 'DEMO-METER-1' }]
    const { assets } = assetExamples({ assets: records }, profile, site.id)
    assert.ok(assets.every(a => !a.deviceId || devices.has(a.deviceId)))
    const draft = assetDraft(site, assets)
    assert.equal(draft.code, 'DEMO-METER-2')
    assert.ok(devices.has(draft.deviceId))
  }
})

test('virtual point response preserves source, clock, gap markers and offline state', () => {
  const time = 1781578800000
  const id = 'calc-' + '1'.repeat(32)
  const gatewayId = 'replay-test'
  const frame = { timestamp: time, source: 'simulation', site: { projectId: 'test' },
    points: [{ id: 'in1.p', time, value: 3, quality: 'good', unit: 'kW' }],
    delivery: { sentAt: time, lastReceivedAt: time, connected: true, intervalMs: 2000, gatewayId } }
  const sample = { telemetry: structuredClone(frame), calculated: { start: time - 6000, window: 6000,
    rows: [{ id, keys: ['in1.p'], gatewayId, formula: '[in1.p]', unit: 'kW', name: '示例', values: [2, null, 4, 3] }] } }
  const read = key => calculatedReadings(sample, frame, key, (body, status) => status ?? body)
  assert.equal(asCatalog(read()).items[0].value, 3)
  assert.equal(asDetail(read(id), id).samples[1].breakBefore, true)
  assert.equal(read('other'), 404)
  frame.delivery.connected = false
  const detail = asDetail(read(id), id)
  assert.equal(detail.item.lastReceivedAt, time)
  assert.equal(detail.item.gatewayId, gatewayId)
  assert.equal(detail.item.stale, true)
  assert.equal(detail.item.value, null)
  assert.ok(detail.samples.at(-1).time < time)
})
