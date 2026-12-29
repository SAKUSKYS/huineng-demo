// Only expand the selected archived window. Never recalculate a reading in
// the browser or mix points from different gateway channels in a scene.
const day = 86400000
const missing = {error:'未找到对应的仿真记录'}

export function evidence(path,query,site,events,frame,read,reply) {
  if (path==='feeder-review' || path==='circuit-diagnostics') {
    const days=query.get('days')
    if (!['1','7'].includes(days)) return reply({error:'请选择 1 天或 7 天'},400)
    if (!['enterprise','power'].includes(site)) return reply(missing,404)
    return read(site+'-circuits').then(data=>{
      const {report,diagnostics}=data[days]
      if (path==='feeder-review') return reply(report)
      const device=query.get('device')
      return Object.hasOwn(diagnostics,device) ? reply(diagnostics[device]) : reply(missing,404)
    })
  }
  if (!['alarm-captures','alarm-capture','alarm-scene'].includes(path)) return
  return read(site+'-captures').then(windows=>{
    const now=frame.timestamp
    const points=new Map(frame.points.map(p=>[p.id,p]))
    if (path==='alarm-captures') {
      const days=Number(query.get('days')), point=query.get('point'), before=query.get('before')
      if (![1,7,30].includes(days)) return reply({error:'留档时段无效'},400)
      const matches=events.filter(row=>row.start>=now-days*day && row.start<=now &&
        (!point || point===row.pointId) && windows[row.id])
      const offset=before ? matches.findIndex(row=>row.id===before)+1 : 0
      if (before && offset===0) return reply({error:'留档页码无效'},400)
      const items=matches.slice(offset,offset+20).map(({id,pointId,start,level,device,message})=>{
        const {gatewayId,ids,readings}=windows[id]
        const value=readings.find(([at])=>at===start)[1][ids.indexOf(pointId)]
        return {id,pointId,start,level,device,message,gatewayId,value,unit:points.get(pointId).unit}
      })
      return reply({generatedAt:now,days,items,nextBefore:offset+items.length<matches.length ? items.at(-1).id : null})
    }
    const alarmId=query.get('id')
    const alarm=events.find(row=>row.id===alarmId)
    if (!alarm || !windows[alarmId]) return reply(missing,404)
    const {point,gatewayId,ids,readings}=windows[alarmId]
    const triggerAt=alarm.start, start=triggerAt-120000, end=triggerAt+300000
    const link=frame.delivery.channels?.find(c=>c.gatewayId===gatewayId) ?? frame.delivery
    const common={alarmId,point,triggerAt,start,end,gatewayId,source:'simulation',generatedAt:now,
      truncated:false,state:'closed',lastReceivedAt:link.lastReceivedAt,
      stale:!link.connected || points.get(point)?.quality==='stale'}
    if (path==='alarm-capture') {
      const index=ids.indexOf(point)
      return reply({...common,unit:points.get(point).unit,pointTableVersion:1,
        samples:readings.map(([time,values])=>({time,value:values[index],breakBefore:false}))})
    }
    return reply({...common,triggerFrame:triggerAt,template:ids.includes('in1.s'),
      points:ids.map(id=>{
        const {name,device,unit}=points.get(id)
        return {id,name,device,unit}
      }),
      frames:readings.map(([time,values])=>({time,readings:values.map(value=>[time,value]),breakBefore:false})),
      events:events.filter(e=>ids.includes(e.pointId) && e.start<=end && (e.end===null || e.end>=start))
        .map(e=>({point:e.pointId,start:e.start,end:e.end,level:e.level}))})
  })
}
