import { evaluateRule } from '../src/automationModel.ts'
import { newMapping } from '../src/commissioning.ts'
import { projectName, isEnergyProject, project, demoStation } from '../src/projectProfile.ts'
import { newStationDraft } from '../src/stationInventory.ts'

// The demo guard scopes both stores to the current site and browser tab.
// Never overwrite edits or restore items that the visitor has removed.
function initialize(key,value) {
  if (sessionStorage.getItem(key)===null) sessionStorage.setItem(key,JSON.stringify(value))
}

const primary = points => points.find(p=>p.id==='in1.p') || points.find(p=>p.unit==='kW' && p.id.endsWith('.p'))

export function setupOperations(frame,session) {
  const {points,site,delivery,timestamp} = frame
  const owner = [session.mode,session.user.id]
  const mappingKey = ['huineng.mqtt.v1',projectName,...owner].map(encodeURIComponent).join('/')
  const mapped = points.filter(p=>!p.gatewayId || p.gatewayId===delivery.gatewayId)
    .filter(p=>/\.(p|u|i|soc|irr|temp|tmax|vmax)$/.test(p.id)).slice(0,12)
  initialize(mappingKey,mapped.map((p,i)=>({...newMapping(p,delivery.gatewayId),id:'demo-'+(i+1)})))

  const identity = JSON.stringify([site.projectId || projectName,site.instanceId,site.id || demoStation,delivery.gatewayId])
  const codes = [...new Set(points.map(p=>p.id.split('.')[0]))]
  const draft = newStationDraft(identity,codes,points.map(p=>p.id))
  // These are suggested values for the offline draft only, not meter readings.
  const plan = {seconds:300,days:90}
  draft.site = {...plan,power:site.projectId==='solar-station' ? 220 : site.projectId==='storage-station' ? 100 : 160}
  for (const code of codes) {
    const high = code.startsWith('hv-')
    draft.devices[code] = {voltage:high ? 10000 : 400, current:high ? 100 : code.startsWith('out') ? 125 : 250, threshold:85}
  }
  for (const item of points) draft.variables[item.id] = plan
  initialize('huineng.station.v1/'+JSON.stringify([...owner,identity]),draft)

  const point = primary(points)
  if (!point) return
  const rules = [
    {id:'demo-power',name:'有功功率上限提醒',level:2,conditions:[{pointId:point.id,operator:'gt',threshold:draft.site.power}]},
    {id:'demo-offline',name:'采集连接中断提醒',level:3,conditions:[{pointId:'@connection',operator:'offline',threshold:null}]},
  ].map(rule=>({...rule,version:1,enabled:false,logic:'all',hours:null,notice:true,workDraft:false}))
  const snapshot = {points,time:timestamp,timestamp,telemetryError:false}
  const executions = rules.map(rule=>({id:'check-'+rule.id,ruleId:rule.id,ruleName:rule.name,
    mode:'manual',level:rule.level,time:timestamp,result:evaluateRule(rule,snapshot),notice:false,draft:null}))
  const profile = isEnergyProject ? project.profile : 'park'
  initialize('huineng.automation.demo.v1:'+profile+':'+session.user.id,{rules,executions,latches:{}})
}

// Example configurations stay disabled. Readings are taken directly from
// the replay, without producing alarms, notifications or control requests.
export function stationRules(frame,created) {
  const power = primary(frame.points)
  const secondary = frame.points.find(p=>['in1.i','ess1.tmax','pv1.temp'].includes(p.id))
  const rules = [power,secondary].filter(Boolean).map((p,i)=>{
    const threshold = p.unit==='kW' ? 150 : p.unit==='A' ? 200 : 60
    return {id:'watch-'+i,name:p.name+'上限监视',pointId:p.id,operator:'gt',threshold,recovery:threshold-5,
      holdSeconds:30,level:2,version:1,enabled:false,state:'disabled',since:null,sampleTime:p.time,
      value:p.quality==='stale' ? null : p.value,alarmId:null,updatedAt:created,updatedBy:'示例管理员'}
  })
  const events = rules.map(rule=>({id:'created-'+rule.id,ruleId:rule.id,ruleName:rule.name,kind:'created',
    version:rule.version,pointId:rule.pointId,operator:rule.operator,threshold:rule.threshold,recovery:rule.recovery,
    level:rule.level,holdSeconds:rule.holdSeconds,time:created,actor:rule.updatedBy,value:null,alarmId:null}))
  return {rules,events,canManage:false}
}
