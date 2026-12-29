import { prepareBills } from './bills.mjs'
import { pointHistory } from './portal/replay.mjs'
import { DAY, siteDate, siteDayStart } from '../src/energyCalendar.ts'
import { seedBenchmarkBook } from '../src/energyBenchmark.ts'
import { completeDays } from '../src/energyEfficiency.ts'
import { defaultCustomConfig } from '../src/customReport.ts'
import { forecastLoad } from '../src/loadPlanning.ts'
import { responseReadings } from '../src/demandResponse.ts'

const scopes = {
  'solar-options':['source'], 'storage-options':['source'], tariffs:[], benchmark:[],
  efficiency:['point'], dashboards:[], 'report-templates':[], responses:['point'],
  plan:['point','date'], 'electricity-bill':['point','date'], 'electricity-year':['point','year'],
}
const siteId = '@current-station'
const key = (kind, args) => 'analysis.' + JSON.stringify([kind,...scopes[kind].map(k=>args[k])])
const read = (kind, args) => JSON.parse(sessionStorage.getItem(key(kind,args)) || 'null')

// Example budgets, projects and prices are planning inputs. Actual consumption
// and demand response always come from the recorded station samples.
const targets = {
  'in1.p': [1850, '园区错峰用电'], 'out1.p': [760, '动力设备分时运行'],
  'out2.p': [460, '照明分区控制'], 'out3.p': [620, '空调温控优化'],
  'out4.p': [50, '备用回路待机管理'],
}

function initialValue(kind, { point, date }, sample) {
  if (!sample || sample.telemetry.source !== 'simulation') return
  const now = sample.telemetry.timestamp
  const has = id => sample.telemetry.points.some(p => p.id === id && p.unit === 'kW')
  if (kind === 'solar-options' && sample.telemetry.points.some(p => p.id.startsWith('pv'))) {
    return { installed:'', hours:4.2, pr:83, price:0.78 }
  }
  if (kind === 'benchmark' && has('out1.p') && has('out2.p')) {
    // The authenticated editor accepts only entries in its manual input format.
    const book = seedBenchmarkBook('LOCAL-PARK-01', now)
    for (const row of book.production) row.source = 'manual'
    for (const product of book.products) product.name += '（示例）'
    return book
  }
  if (kind === 'report-templates' && has('in1.p')) {
    const end = siteDayStart(siteDate(now))
    const circuits = Object.keys(targets).filter(has)
    return [
      { id:'demo-hourly', name:'进线逐时负荷', enabled:true,
        config:{...defaultCustomConfig('in1.p',end,24), granularity:'hour'} },
      { id:'demo-daily', name:'回路用电日报', enabled:true,
        config:{...defaultCustomConfig('in1.p',end,120), circuits, granularity:'day'} },
    ]
  }
  if (!Object.hasOwn(targets,point) || !has(point)) return
  const [daily,name] = targets[point]
  if (kind === 'efficiency') {
    const days = completeDays(now)
    return {daily,weekly:daily*7,projects:[
      {id:'demo-schedule', name, before:days[1], after:days[4], price:0.785},
      {id:'demo-night', name:'夜间负荷优化', before:days[2], after:days[5], price:0.785},
    ]}
  }
  if (kind !== 'responses' && kind !== 'plan') return
  const { samples } = pointHistory(sample,0,point,168)
  if (kind === 'responses') {
    return [1,2].map(offset=>{
      const day = siteDate(now - offset*DAY)
      return {name:offset === 1 ? '午间削峰试算' : '晚高峰需求响应', date:day,
        from:offset === 1 ? 22 : 36, to:offset === 1 ? 26 : 40,
        target:Math.max(1,Math.round(daily/480)), price:1.2, basis:'prior', compare:siteDate(now-(offset+1)*DAY),
        savedAt:now, capturedAt:now, readings:responseReadings(samples,now,day,'prior','')}
    })
  }
  if (![siteDate(now-DAY),siteDate(now),siteDate(now+DAY)].includes(date)) return
  const baseline = forecastLoad(samples,date,now).map(slot=>slot.forecast)
  if (baseline.every(value=>value===null)) return
  const values = baseline.map((kw,i)=>kw===null ? null : Number((kw*(i>=34 && i<42 ? 0.95 : 1)).toFixed(2)))
  return {createdAt:now, updatedAt:now, threshold:5, baseline, values}
}

// Session-only copy of the project's optimistic revision contract. No generic write proxy.
export async function analysis(kind, request, query, reply, history, sample) {
  if (!Object.hasOwn(scopes,kind)) return reply({error:'未知分析类型'},404)
  const write = request.method === 'POST'
  if ((write && kind === 'electricity-year') || (!write && request.method !== 'GET')) {
    return reply({error:'不支持此操作'},405)
  }
  const args = write ? await request.json().catch(()=>null) : Object.fromEntries(query)
  if (!args || (write && (args.siteId !== siteId || !Object.hasOwn(args,'value'))) ||
      scopes[kind].some(k=>typeof args[k]!=='string' || !args[k] || args[k].length>160)) {
    return reply({error:'请核对分析参数'},400)
  }
  const bills = kind.startsWith('electricity-')
    ? prepareBills(args.point,globalThis.hnReplayNow(),await history())
    : []
  const monthRecord = date => {
    const saved = read('electricity-bill',{point:args.point,date})
    if (saved) return saved
    const entry = bills.find(row=>row.date===date)
    if (entry) return {siteId,revision:entry.revision,value:entry.value}
  }
  if (kind === 'electricity-year') {
    const value=[]
    for (let month=1; month<=12; month++) {
      const date = args.year+'-'+String(month).padStart(2,'0')
      const bill = monthRecord(date)
      if (bill?.value) value.push({date,revision:bill.revision,value:bill.value})
    }
    return reply({siteId, revision:0, value})
  }
  let record = kind==='electricity-bill' ? monthRecord(args.date) : read(kind,args)
  if (!record) {
    const initial = initialValue(kind,args,sample)
    record = {siteId, revision:initial===undefined ? 0 : 1,
      value:initial ?? (['responses','report-templates'].includes(kind) ? [] : null)}
  }
  if (!write) return reply(record)
  if (args.revision !== record.revision) return reply({error:'记录已变更，请重新读取'},409)
  const value = kind==='responses' ? [args.value,...record.value] : args.value
  const next = {siteId, revision:record.revision+1, value}
  try {
    sessionStorage.setItem(key(kind,args),JSON.stringify(next))
  } catch {
    return reply({error:'本次体验存储空间不足，请返回体验中心重置。'},507)
  }
  return reply(next)
}
