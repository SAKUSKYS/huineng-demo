import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { createHash } from 'node:crypto'
import { cp, readFile, writeFile, mkdir, rename, rm, mkdtemp, readdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { exportActivity } from './tools/activity.mjs'
import { browserEntry } from './browser-entry.mjs'
import { carbonSeed } from './carbon-seed.mjs'
import { workspaceSeed } from './workspace-seed.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const workspace = dirname(root)
const sites = { enterprise:'enterprise-demo', power:'power-room', solar:'solar-station', storage:'storage-station' }
const read = path => readFile(join(workspace,path), 'utf8')
const ticketPanel = await read('experience/ops/ServiceTickets.vue')
const projects = {}
for (const [key, folder] of Object.entries(sites)) {
  const {projectId, initialRelease, home, modules, profile, inventory} = JSON.parse(await read('projects/'+folder+'/project.json'))
  if (!modules.includes(home) || new Set(modules).size !== modules.length) throw Error('模块清单无效 '+folder)
  projects[key] = {projectId, release:initialRelease, home, modules, profile, name:inventory?.name}
}

// Only the isolated build knows the public paths. Fail loudly when upstream URLs change.
function routes() {
  return {
    name: 'experience-routes', enforce:'pre',
    transform(code,id) {
      if (id.includes('?')) return
      function replace(pattern,replacement) {
        const result = code.replace(pattern,replacement)
        if (result === code) throw Error('请核对体验版站点跳转 '+id)
        code = result
      }
      if (id.endsWith('/src/OperationsHandoverPage.vue') || id.endsWith('/src/DeviceJournal.vue') ||
          id.endsWith('/src/MeteringPage.vue') || id.endsWith('/src/AssetManagementPage.vue') ||
          id.endsWith('/src/useRenewableAssets.ts')) {
        replace("session.value?.mode === 'demo'",'true')
        code = code.replaceAll('Date.now()', 'globalThis.hnReplayNow()')
      } else if (/\/src\/(CalendarReportPanel|DataQueryPage|EnergyBenchmarkPanel|CustomReportPanel|SolarAnalysisPage|SolarDiagnosis|HistoryStatistics|HistoryQuality|HistoryPage|OperationsWorkload|InspectionsPage|AlarmReviewPane|CarbonAnalysisPage|ElectricityYear|ElectricityBill)\.vue$/.test(id)
        || /\/src\/(useMonitoringFeed|operationsHandover)\.ts$/.test(id)) {
        // Date pickers use the same clock as the sampled data. Leave network timeouts and login untouched.
        if (id.endsWith('/HistoryStatistics.vue')) {
          replace('无记录 {{ missing }} /', '有记录 {{ data.buckets.length - missing }} /')
        }
        if (id.endsWith('/ElectricityYear.vue')) {
          replace('已录 ', '示例台账 · 已录 ')
        }
        if (id.endsWith('/ElectricityBill.vue')) {
          replace('按账单录入，单一价与分时价选其一', '示例电价与账单，仅用于本次试算')
        }
        if (id.endsWith('/OperationsWorkload.vue')) {
          replace('<script setup lang="ts">','<script setup lang="ts">\nconst experienceClock = globalThis.hnReplayNow')
          replace(/Date\.now\(\)/g,'experienceClock()')
        } else {
          code = code.replaceAll('Date.now()', 'globalThis.hnReplayNow()')
        }
      } else if (id.endsWith('/src/ServiceTicketsPanel.vue')) {
        // The demo has no iframe bridge. Open only the same-origin ticket desk.
        code = ticketPanel
      } else if (id.endsWith('/src/AlarmCapture.vue')) {
        replace(/现场留档/g,'仿真留档')
        replace('触发前 2 分钟 · 后 5 分钟','演示事件 · 前 2 分钟及后 5 分钟 · 每 10 秒采样')
      } else if (id.endsWith('/src/FeederReview.vue')) {
        replace('截至 {{ date(data.end) }}','网关仿真 · 每 5 分钟采样 · 截至 {{ date(data.end) }}')
      } else if (id.endsWith('/src/SettingsOperationSecurity.vue')) {
        replace('>操作验证</h2>', '>操作验证</h2><span class="muted">体验设置仅在本次会话生效，请勿输入真实密码</span>')
        replace('操作密码已保存。','已演示操作密码设置，未保存密码。')
      } else if (id.endsWith('/src/SettingsDelivery.vue')) {
        replace('暂不发送站外消息','仅保存订阅选项，不保存联系方式或发送消息')
      } else if (id.endsWith('/src/SettingsEdge.vue')) {
        replace('现场端状态暂不可用','回放记录仅含网关采样，不含现场队列')
      } else if (id.endsWith('/src/stationReports.ts')) {
        replace('generation = { scheduled:', "generation = { replay:'回放自动生成', scheduled:")
        replace("entry.trigger === 'preview' ?", "entry.trigger === 'replay' ? '回放日报' : entry.trigger === 'preview' ?")
        replace('归档编号 ', '日报编号 ')
      } else if (id.endsWith('/src/StationReports.vue')) {
        replace('定时归档未启用','按日回放')
      } else if (id.endsWith('/src/enterpriseOperations.ts')) {
        replace(/return \['127\.0\.0\.1', 'localhost'\][^\n]*\n[^\n]*/, 'return window.HNExperience.site(site.profile) + path')
      } else if (id.endsWith('/src/ProjectHub.vue')) {
        replace(/const sameHost = [^\n]*\nconst url = [^\n]*/, 'const url = (site: Site) => window.HNExperience.site(site.profile)')
      } else if (id.endsWith('/src/Workbench.vue')) {
        replace('<div class="site-context">','<div class="site-context"><a class="experience-back" href="/" title="返回体验中心">体验中心</a>')
      } else if (id.endsWith('/src/StationElectricalPanel.vue')) {
        replace("const temporaryKva = ref<number | ''>('')", "const temporaryKva = ref<number | ''>(250)")
      } else if (id.endsWith('/src/ContractDemand.vue')) {
        replace("current: '', price: '', allowance: '', multiplier: '', proposed: '', growth: '0'",
          "current: '100', price: '38', allowance: '5', multiplier: '2', proposed: '95', growth: '3'")
      } else if (id.endsWith('/src/StoragePayback.vue')) {
        replace("investment: '', annualCost: '', days: '', decline: '', years: ''",
          'investment: 186000, annualCost: 3200, days: 330, decline: 2, years: 12')
      } else if (id.endsWith('/src/TariffExchange.vue')) {
        replace("const raw = ref('')", "const raw = ref('0.38')")
        replace("raw.value = ''", "raw.value = '0.38'")
      } else if (id.endsWith('/src/SolarDiagnosis.vue')) {
        replace('siteDate(Date.now())', 'siteDate(globalThis.hnReplayNow())')
        replace("current.value = target.value = last.value = interval.value = cost.value = extra.value = unitPrice.value = message.value = ''",
          `current.value = 'A01 8.14\\nA02 8.22\\nA03 7.95\\nA04 7.02\\nA05 8.16\\nA06 8.1'
          target.value = String(props.performance || 83)
          last.value = siteDate(globalThis.hnReplayNow() - 22 * 86400000)
          interval.value = '35'
          cost.value = '260'
          extra.value = '12'
          unitPrice.value = ''
          message.value = ''`)
        replace('现场同期电流 · A', '组串电流试算 · A')
        replace('v-model="current" rows="6"', 'v-model="current" rows="6" aria-label="组串电流试算样例"')
      } else if (id.endsWith('/src/localProviderBridge.ts') || id.endsWith('/src/useInventoryBridge.ts')) {
        replace("'http://127.0.0.1:18732'",'location.origin + "/manage"')
      } else return
      return {code, map:null}
    },
  }
}

// The prefilled password is public. Never publish a fallback from a local configuration file.
const password = process.env.HN_EXPERIENCE_PASSWORD
delete process.env.HN_EXPERIENCE_PASSWORD
if (!password || password.length < 8 || /[\r\n]/.test(password))
  throw Error('请用 HN_EXPERIENCE_PASSWORD 提供可公开的体验专用口令（至少 8 位，不能含换行）')
const digest = createHash('sha256').update(password).digest('hex')
const login = await read('experience/portal/index.html')
const marker = 'value="{{DEMO_PASSWORD}}"'
if (!login.includes(marker)) throw Error('登录页缺少体验口令占位符')
const escaped = password.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;')
// Only build the shared Vue application once. The small HTML entries select the site profile.
const out = await mkdtemp(join(root,'.build-'))
const dist = join(root,'dist')
try {
  await build({
    root, envFile:false, configFile:false, publicDir:join(workspace,'public'), base:'/',
    plugins:[routes(), carbonSeed(), workspaceSeed(), vue()], logLevel:'warn',
    build:{ outDir:out, copyPublicDir:false, emptyOutDir:false, rollupOptions:{input:join(root,'station.html')}, chunkSizeWarningLimit:3000 },
  })
  const html = await readFile(join(out,'station.html'),'utf8')
  if (!html.includes('<!--project-->')) throw Error('缺少站点标识')
  for (const [key,project] of Object.entries(projects)) {
    await mkdir(join(out,key))
    const insert = '<script id="project-modules" type="application/json">'+JSON.stringify(project).replaceAll('<','\\u003c')+'</script>'
    await writeFile(join(out,key,'index.html'),html.replace('<!--project-->',insert+'<script src="/guard.js"></script>'))
  }
  await rm(join(out,'station.html'))
  for (const name of ['appearance-bootstrap-v5.js','brand.svg','grid-valley.webp','access-campus.webp','glass-v2-wind.jpg','gongan.png','twin-preview','twin-tiles','patrol','screen-flow','noto-sans-sc-license.html']) {
    await cp(join(workspace,'public',name),join(out,name),{recursive:true})
  }
  const portal = join(root,'portal')
  // Only the optional Node API loads replay.mjs from disk.
  for (const name of ['center.css','guard.js','replay.mjs']) {
    await cp(join(portal,name),join(out,name))
  }
  await writeFile(join(out,'index.html'),login.replace(marker,()=>`value="${escaped}"`))
  await writeFile(join(out,'center.js'),await browserEntry('./portal/center.mjs'))
  await cp(join(workspace,'../huineng-website/public/assets/img/mark-180.png'),join(out,'mark.png'))
  await mkdir(join(out,'data'))
  await writeFile(join(out,'data','access.json'),JSON.stringify({user:'演示账号',digest}))
  await writeFile(join(out,'data','sites.json'),JSON.stringify(projects))
  await cp(join(workspace,'seed.json'),join(out,'data','drawing.json'))
  function generate(script) {
    execFileSync(process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
      ['-B','-X','utf8',join(root,'tools',script),join(out,'data')], {cwd:workspace,stdio:'inherit'})
  }
  generate('replay.py')
  generate('monitoring.py')
  const incidents={}
  for (const key of Object.keys(projects)) {
    const {open,counts}=await exportActivity(join(out,'data'),key)
    incidents[key]=open
    if (key==='enterprise') {
      const {items}=JSON.parse(await readFile(join(out,'data','enterprise-reports.json'),'utf8'))
      await writeFile(join(out,'data','counts.json'),JSON.stringify({...counts,reports:items.length}))
    }
  }
  await writeFile(join(out,'data','incidents.json'),JSON.stringify(incidents))
  generate('evidence.py')
  const {buildOps} = await import('./ops/build.mjs')
  await buildOps(out)
  // Capture only the language preference before guard.js isolates site data.
  const scripts = ['portal.js', 'station.js', 'operations.js', 'business.js', 'runtime.js']
  for (const file of ['language.css', ...scripts]) {
    await cp(join(workspace, 'public/i18n', file), join(out, 'i18n', file))
  }
  const guard = '<script src="/guard.js"></script>'
  const language = ['<link rel="stylesheet" href="/i18n/language.css">',
    ...scripts.map(file => '<script src="/i18n/' + file + '"></script>'), guard].join('\n  ')
  // Nginx caches plain CSS and JS names across incremental uploads. Keep
  // public page URLs unchanged and invalidate only resources whose bytes changed.
  const versions = new Map()
  for (const file of ['center.css', 'appearance-bootstrap-v5.js', 'i18n/language.css', ...scripts.map(name => 'i18n/' + name)]) {
    const hash = createHash('sha256').update(await readFile(join(out, file))).digest('hex').slice(0, 12)
    versions.set('/' + file, hash)
  }
  for (const file of await readdir(out, { recursive: true })) {
    if (!/(^|[\\/])index\.html$/.test(file)) continue
    const page = join(out, file)
    const source = await readFile(page, 'utf8')
    if (!source.includes(guard)) throw Error('缺少体验隔离脚本 ' + file)
    const html = source.replace(guard, language).replace(/(src|href)="(\/[^"]+)"/g,
      (attr, key, path) => versions.has(path) ? key + '="' + path + '?v=' + versions.get(path) + '"' : attr)
    await writeFile(page, html)
  }
  // Publish only after all components and samples were assembled.
  await rm(dist,{recursive:true,force:true})
  await rename(out,dist)
  console.log('体验站已构建',Object.keys(projects).join(' / '))
} finally {
  await rm(out,{recursive:true,force:true})
}
