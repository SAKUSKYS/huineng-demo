import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'
import { pointHistory } from '../portal/replay.mjs'
import { exampleTickets } from '../ops/example-tickets.js'
import { activity } from './activity.mjs'
import { evidence } from '../evidence.mjs'

const root = fileURLToPath(new URL('../../',import.meta.url))
const samples = JSON.parse(execFileSync(
  process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
  ['-B','-X','utf8','-c',[
    'import json',
    'from experience.tools.replay import build_replay',
    'print(json.dumps({p: build_replay(p) for p in ["enterprise","power","solar","storage"]},separators=(",",":")))',
  ].join('\n')],
  {cwd:root, maxBuffer:4*1024*1024, encoding:'utf8'},
))
const vite = await createServer({
  root, configFile:false, appType:'custom',
  server:{middlewareMode:true, ws:false, watch:null},
  optimizeDeps:{noDiscovery:true, include:[]},
})
const moduleAt = path=>vite.ssrLoadModule('/src/'+path+'.ts')
const { analysis } = await vite.ssrLoadModule('/experience/analysis.mjs')
const { setupOperations, stationRules } = await vite.ssrLoadModule('/experience/operations-demo.mjs')
const { validateRule } = await moduleAt('automationModel')
const { decodeMappings,mappingIssues } = await moduleAt('commissioning')
const { readStationDraft,newStationDraft } = await moduleAt('stationInventory')
const { decodeEfficiency, compareProject, consumption } = await moduleAt('energyEfficiency')
const { prepareCircuits } = await moduleAt('energyFlow')
const { decodeBenchmarkBook } = await moduleAt('energyBenchmark')
const { decodeReportTemplates, historicRequest, customReportSpan } = await moduleAt('customReport')
const { parsePlan } = await moduleAt('loadPlanning')
const { validDiagnosis } = await moduleAt('circuitDiagnostics')
const { readCases, assessResponse } = await moduleAt('demandResponse')
const { siteDate, DAY } = await moduleAt('energyCalendar')
await vite.close()

test('gateway captures include the exact trigger and keep channels separate',async()=>{
  const cases=Object.fromEntries(Object.entries(samples).map(([site,sample])=>{
    const frame=sample.telemetry
    return [site,{frame,events:activity(site,frame).events.slice(0,43)}]
  }))
  const files=JSON.parse(execFileSync(
    process.env.PYTHON || (process.platform==='win32'?'python':'python3'),
    ['-B','-X','utf8','-c',[
      'import json, sys',
      'from experience.tools.evidence import alarm_windows, circuit_reports',
      'files={}',
      'for name, row in json.load(sys.stdin).items():',
      '    files[name+"-captures"]=alarm_windows(row["frame"],row["events"])',
      '    if name in ("enterprise","power"): files[name+"-circuits"]=circuit_reports(row["frame"])',
      'print(json.dumps(files,separators=(",",":")))',
    ].join('\n')],
    {cwd:root,input:JSON.stringify(cases),maxBuffer:4*1024*1024,encoding:'utf8'},
  ))
  for (const [site,{frame,events}] of Object.entries(cases)) {
    const get=(path,params)=>evidence(path,new URLSearchParams(params),site,events,frame,
      async key=>files[key],(body,status=200)=>({body,status}))
    const {body:first}=await get('alarm-captures',{days:30})
    assert.equal(first.items.length,20)
    const {body:second}=await get('alarm-captures',{days:30,before:first.nextBefore})
    assert.ok(second.items.length && second.items[0].start<first.items.at(-1).start)
    const {id,value,start,pointId}=first.items[0]
    const {body:capture}=await get('alarm-capture',{id})
    assert.equal(capture.samples.find(row=>row.time===start).value,value)
    assert.equal(capture.samples[0].time,start-120000)
    assert.equal(capture.samples.at(-1).time,start+300000)
    assert.equal(capture.samples.length,43)
    const {body:scene}=await get('alarm-scene',{id})
    const index=scene.points.findIndex(p=>p.id===pointId)
    assert.deepEqual(scene.frames.find(row=>row.time===start).readings[index],[start,value])
    assert.ok(scene.points.every(p=>(frame.points.find(q=>q.id===p.id).gatewayId ?? frame.delivery.gatewayId)===scene.gatewayId))
    assert.equal((await get('alarm-scene',{id:'missing'})).status,404)
    if (!['enterprise','power'].includes(site)) continue
    for (const days of [1,7]) {
      const {body:report}=await get('feeder-review',{days})
      assert.equal(report.end-report.start,days*DAY)
      assert.equal(report.devices.length,9)
      assert.equal(report.devices.find(row=>row.id==='in1').voltage,frame.points.find(p=>p.id==='in1.u').value)
      for (const {id:device} of report.devices) {
        const {body:result}=await get('circuit-diagnostics',{device,days})
        assert.ok(validDiagnosis(result,device,days))
      }
      assert.equal((await get('circuit-diagnostics',{days,device:'unknown'})).status,404)
    }
  }
})

function session(sample) {
  const storage = new Map()
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem:key=>storage.get(key)??null,
    setItem:(key,value)=>storage.set(key,value),
  }})
  return (kind,args={},write)=>analysis(kind,write ? {
    method:'POST',json:async()=>({...args,...write}),
  } : {method:'GET'},new URLSearchParams(args),(body,status=200)=>({status,...body}),undefined,sample)
}

test('local draft, mappings and disabled rule examples follow the replay point directory',()=>{
  for (const sample of Object.values(samples)) {
    const values = new Map()
    Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
      getItem:key=>values.get(key)??null,
      setItem:(key,value)=>values.set(key,value),
    }})
    const {telemetry:frame} = sample
    const user = {mode:'authenticated',user:{id:'demo'}}
    setupOperations(frame,user)
    const entry = prefix=>[...values.keys()].find(k=>k.startsWith(prefix))
    const key = entry('huineng.mqtt.')
    const mappings = decodeMappings(JSON.parse(values.get(key)))
    assert.ok(mappings.length>0)
    for (const row of mappings) assert.deepEqual(mappingIssues(row,mappings,frame.points,frame.delivery.gatewayId),[])
    const draft = JSON.parse(values.get(entry('huineng.station.')))
    const ids = frame.points.map(p=>p.id)
    const template = newStationDraft(draft.station,[...new Set(ids.map(id=>id.split('.')[0]))],ids)
    assert.deepEqual(readStationDraft(draft,template),draft)
    const local = JSON.parse(values.get(entry('huineng.automation.')))
    assert.equal(local.rules.length,2)
    for (const rule of local.rules) {
      validateRule(rule)
      assert.equal(rule.enabled,false)
    }
    const snapshot = stationRules(frame,frame.timestamp)
    assert.equal(snapshot.rules.length,2)
    assert.equal(snapshot.canManage,false)
    for (const rule of snapshot.rules) {
      assert.equal(rule.value,frame.points.find(p=>p.id===rule.pointId).value)
      assert.ok(snapshot.events.some(e=>e.ruleId===rule.id))
    }
    values.set(key,'[]')
    setupOperations(frame,user)
    assert.equal(values.get(key),'[]')
  }
})

test('service ticket examples cover all four stations and workflow states',()=>{
  const now = Date.now()
  const tickets = exampleTickets(now)
  assert.equal(new Set(tickets.map(t=>t.id)).size,tickets.length)
  for (const id of ['LOCAL-PARK','HN-ROOM','HN-PV','HN-ESS']) {
    assert.ok(tickets.some(row=>row.customerId===id))
  }
  assert.deepEqual(new Set(tickets.map(row=>row.status)),new Set(['submitted','processing','resolved','closed']))
  for (const row of tickets) {
    assert.equal(row.createdAt,row.history[0].time)
    assert.equal(row.updatedAt,row.history.at(-1).time)
    assert.ok(row.updatedAt<=now)
  }
})

test('energy budgets and both project comparisons use available gateway history',async()=>{
  for (const sample of [samples.enterprise,samples.power]) {
    const get = session(sample)
    for (const point of ['in1.p','out1.p','out2.p','out3.p','out4.p']) {
      const {value} = await get('efficiency',{point})
      const book = decodeEfficiency(value)
      assert.ok(book.daily>0 && book.weekly>0 && book.projects.length>=2)
      const feed = pointHistory(sample,0,point,168)
      const trace = consumption(prepareCircuits([{id:point}],new Map([[point,feed]]))[0])
      for (const project of book.projects) {
        const comparison = compareProject(trace,sample.telemetry.timestamp,project)
        assert.equal(comparison.coverage,1)
        assert.ok(Number.isFinite(comparison.saving))
      }
    }
  }
})

test('production, plans, response cases and report templates pass the station decoders',async()=>{
  const sample = samples.enterprise
  const get = session(sample)
  const point = 'in1.p', now = sample.telemetry.timestamp
  const book = decodeBenchmarkBook((await get('benchmark')).value)
  assert.equal(book.products.length,2)
  assert.equal(book.production.length,12)
  assert.ok(book.production.every(row=>row.source==='manual' && row.day<siteDate(now)))
  const templates = decodeReportTemplates((await get('report-templates')).value)
  assert.equal(templates.length,2)
  for (const {config} of templates) assert.ok(historicRequest(customReportSpan(config),now))
  for (const date of [siteDate(now-DAY),siteDate(now),siteDate(now+DAY)]) {
    const plan = parsePlan(JSON.stringify((await get('plan',{point,date})).value))
    assert.ok(plan.values.every(Number.isFinite))
  }
  const cases = readCases(JSON.stringify((await get('responses',{point})).value))
  assert.equal(cases.length,2)
  for (const row of cases) assert.ok(assessResponse(row,row.readings).qualified)
  const solar = session(samples.solar)
  assert.equal((await solar('efficiency',{point})).value,null)
  assert.equal((await solar('benchmark')).value,null)
})

test('empty edits persist within a session and stale revisions are rejected',async()=>{
  const request = session(samples.power)
  const args = {point:'in1.p'}
  const original = await request('efficiency',args)
  const value = {daily:null,weekly:null,projects:[]}
  const saved = await request('efficiency',args,{...original,value})
  assert.equal(saved.revision,original.revision+1)
  assert.equal((await request('efficiency',args,original)).status,409)
  assert.deepEqual((await request('efficiency',args)).value,value)
  const templates = await request('report-templates')
  await request('report-templates',{},{...templates,value:[]})
  assert.deepEqual((await request('report-templates')).value,[])
  assert.deepEqual((await session(samples.power)('efficiency',args)).value,original.value)
})
