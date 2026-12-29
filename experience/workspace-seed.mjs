// Public project references only. Widget and device IDs refer to existing
// gateway measurements. No values or timestamps are synthesized here.
const circuits = [
  ['hv-in', '高压进线柜'], ['hv-pt', '电压互感器柜'], ['hv-t1', '主变馈线柜'], ['hv-spare', '高压备用柜'],
  ['out1', '动力出线柜'], ['out2', '照明出线柜'], ['out3', '空调出线柜'], ['out4', '低压备用柜'],
]

export function starterGroups(profile) {
  const groups = []
  const add = (id, name, members, kind = 'area') => groups.push({ id, name, members, kind })
  if (profile === 'solar') {
    add('east', '东区屋顶', ['pv1'])
    add('west', '西区屋顶', ['pv2'])
    add('inverters', '并网逆变器', ['pv1', 'pv2'], 'purpose')
  } else if (profile === 'storage') {
    add('storage', '储能设备区', ['ess1'])
    add('dispatch', '充放电调度', ['ess1'], 'purpose')
  } else {
    add('high', '高压配电区', ['hv-in', 'hv-pt', 'hv-t1', 'hv-spare'])
    add('low', '低压配电区', ['in1', 'out1', 'out2', 'out3', 'out4'])
    add('loads', '用电支路', ['out1', 'out2', 'out3'], 'purpose')
    if (profile !== 'distribution') add('renewables', '光伏与储能', ['pv1', 'ess1'])
  }
  return { revision: 1, groups }
}

export function assetExamples(directory, profile, siteId) {
  const { assets } = directory
  const local = assets.filter(item => item.siteId === siteId)
  const add = (key, name, category, areaId, owner) => {
    assets.push({ id: 'demo-device-' + key, code: 'DEMO-' + key.toUpperCase(), name, category,
      siteId, areaId, owner, deviceId: key, status: key.endsWith('spare') || key === 'out4' ? 'spare' : 'active',
      revision: 1, updatedAt: local[0].updatedAt })
  }
  if (profile === 'solar') {
    add('pv1', '东区 1 号逆变器', '光伏逆变器', '@local-energy', '场站运维组')
    add('pv2', '西区 2 号逆变器', '光伏逆变器', '@local-energy', '场站运维组')
  } else if (profile !== 'storage') {
    for (const [key, name] of circuits) {
      add(key, name, '配电柜', key.startsWith('hv-') ? '@local-high' : '@local-low', '设备维护组')
    }
    if (profile !== 'distribution') add('pv1', '屋顶光伏逆变器', '光伏逆变器', '@local-energy', '园区能源组')
  }
  for (const item of assets) {
    item.commissionedOn ??= '2024-06-18'
    item.warrantyUntil ??= item.deviceId === 'out1' ? '2026-07-02' : '2028-06-17'
    if (!item.notes) item.notes = '演示资产 · ' + item.name
    if (item.siteId !== siteId) continue
    if (item.deviceId === 'in1') item.areaId = '@local-low'
    if (item.category === '变压器') item.areaId = '@local-high'
    if (item.category === '光伏组件') {
      item.areaId = '@local-energy'
      item.notes = '组件出力由关联逆变器计量。'
    }
    if (item.category === '储能电池') {
      Object.assign(item, { areaId: '@local-energy', deviceId: 'ess1', status: 'active', notes: '蓄电池组与变流器共用采集单元。' })
    }
  }
  return directory
}

export function assetDraft(site, assets) {
  const devices = site?.devices ?? []
  const linked = devices.find(item => ['in1', 'pv1', 'ess1'].includes(item.id))
  let i = 1
  while (assets.some(row => row.code.toUpperCase() === 'DEMO-METER-' + i)) i++
  return { code: 'DEMO-METER-' + i, name: '回路测控仪表 ' + i, category: '测控仪表',
    siteId: site?.id ?? '', areaId: linked?.areaId ?? null, deviceId: linked?.id ?? null,
    owner: '设备维护组', commissionedOn: '2025-03-10', warrantyUntil: '2028-03-09',
    status: 'active', notes: '演示资产 · 定期核对仪表读数' }
}

export function extraBoard(profile, widget) {
  const [name, points] = profile === 'solar'
    ? ['逆变器对比', ['pv1.p', 'pv2.p', 'pv1.eff', 'pv2.eff']]
    : profile === 'storage'
      ? ['电池安全监测', ['ess1.tmax', 'ess1.tmin', 'ess1.vmax', 'ess1.vmin']]
      : ['支路负荷', ['out1.p', 'out2.p', 'out3.p', 'out4.p']]
  return { id: 'demo-analysis', name, widgets: points.map(point => widget('chart-' + point, [point],
    { kind: 'history', width: 'wide', hours: 24 })) }
}

export function workspaceSeed() {
  return {
    name: 'experience-workspace', enforce: 'pre',
    transform(code, id) {
      if (id.includes('?') || !id.includes('/src/')) return
      const file = id.split('/').at(-1)
      function replace(from, to) {
        if (!code.includes(from)) throw Error('请核对体验页面 ' + file + ' ' + from)
        code = code.replace(from, () => to)
      }
      function helper(name) {
        const statement = 'import { ' + name + ' } from "../experience/workspace-seed.mjs"\n'
        if (file.endsWith('.vue')) replace('<script setup lang="ts">', '<script setup lang="ts">\n' + statement)
        else code = statement + code
      }
      // The simulation archive has five-minute intervals for both windows.
      // Longer gaps, nulls and outage flags still break integration.
      if (file === 'energy.ts') {
        replace('24: 4 * 60_000, 168: 24 * 60_000', '24: 300_000, 168: 300_000')
      } else if (['TariffsPage.vue', 'TariffExchange.vue', 'tariffComparison.ts'].includes(file)) {
        replace('hours === 24 ? 4 : 24', '5')
      } else if (['CompareChart.vue', 'dataQuery.ts'].includes(file)) {
        replace('1: 10_000, 6: 60_000, 24: 240_000, 168: 1_440_000', '1: 300_000, 6: 300_000, 24: 300_000, 168: 300_000')
      } else if (['useEnergyHistory.ts', 'EnergyShiftPanel.vue', 'LoadPlanEditor.vue', 'AssetSiteWeather.vue', 'SiteSolarForecast.vue'].includes(file)) {
        code = code.replaceAll('Date.now()', 'globalThis.hnReplayNow()')
      } else if (file === 'assetManagement.ts') {
        helper('assetExamples')
        replace('return samples()', 'return assetExamples(samples(), project.profile, demoStation)')
        replace('now = Date.now()', 'now = globalThis.hnReplayNow()')
        code = code.replaceAll('new Date().toISOString()', 'new Date(globalThis.hnReplayNow()).toISOString()')
      } else if (file === 'AssetManagementPage.vue') {
        helper('assetDraft')
        replace("{ ...blank(), siteId: sites.value.find(site => site.id === selectedSite.value)?.id ?? sites.value[0]?.id ?? '' }",
          'assetDraft(sites.value.find(site => site.id === selectedSite.value) ?? sites.value[0], assets.value)')
        replace('当前浏览器保存', '本次体验保存')
      } else if (file === 'SitesPage.vue') {
        // Resolve the same site and device references used by the asset ledger.
        replace("session.value?.mode === 'demo'", 'true')
        replace("const requestedSite = computed(() => query.value.get('site'))",
          "const requestedSite = computed(() => query.value.get('site') === currentStation ? parkSite : query.value.get('site'))")
      } else if (file === 'useDeviceGroups.ts') {
        helper('starterGroups')
        replace('currentStation, isSpecialist', 'currentStation, isSpecialist, project')
        replace('if (!saved || !Array.isArray(saved.groups)', 'if (!saved) return starterGroups(project.profile)\n    if (!Array.isArray(saved.groups)')
      } else if (file === 'DeviceGroupsPage.vue') {
        replace("activeGroup.value?.name ?? '' : ''", "activeGroup.value?.name ?? '' : '巡检分组 ' + (groups.value.length + 1)")
      } else if (file === 'dashboardWidgets.ts') {
        helper('extraBoard')
        replace('widget(`common-${point}`, [point])) }]', 'widget(`common-${point}`, [point])) }, extraBoard(profile, widget)]')
      } else if (file === 'MyDashboardPage.vue') {
        replace("active.value.name : ''", "active.value.name : '运行看板 ' + (preferences.value.boards.length + 1)")
        replace('{ id, name: description, widgets: [] }', 'availableTemplate(dutyBoard(id, description, project.profile))')
        replace("widget(newId(), selectedPoint.value ? [selectedPoint.value] : [])",
          "widget(newId(), [selectedPoint.value || choices.value[0]?.id || groupPoints.value[0]?.id].filter(Boolean))")
      } else return
      return { code, map: null }
    },
  }
}
