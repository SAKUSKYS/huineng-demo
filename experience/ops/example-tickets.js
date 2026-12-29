// Relative times keep the demo SLA queue meaningful whenever a session starts.
export function exampleTickets(now) {
  const cases = [
    ['HN-PV','PV-01','光伏值班人员','configuration',2,'submitted',0,
      '核对东西区逆变器的网关归属','请在网关与点表中核对两个分区的设备绑定。'],
    ['LOCAL-PARK','LOCAL-PARK-01','园区值班人员','data',1,'processing',60,
      '核对日用电统计范围','请核对日报包含的进线和支路。','已开始核对日报模板与计量回路。'],
    ['HN-ROOM','ROOM-01','配电值班人员','configuration',2,'resolved',240,
      '调整值班通知范围','请说明如何开启告警恢复提醒。','请在告警提醒中勾选恢复事件，再使用试弹检查。'],
    ['HN-ESS','ESS-01','储能值班人员','data',2,'closed',1440,
      '核对储能功率方向','请确认充放电功率符号。','请对照储能监控中的充放电状态与功率曲线。'],
    ['HN-2401','HN-2401-02','客户 · 沈工','fault',3,'submitted',27,
      '西区配电房通信复查','请协助核对采集网关最近一次联络时间。'],
    ['HN-2402','HN-2402-01','客户 · 程工','access',1,'submitted',600,
      '巡检记录查看权限','请说明巡检员查看巡检记录所需的权限。'],
  ]
  return cases.map(([customerId,siteId,actor,type,priority,status,age,subject,description,answer],i)=>{
    const id = 'SV-'+String(i+1).padStart(4,'0')
    const createdAt = now-age*60000
    const history = []
    const assignee = answer ? '服务专员 · 陈屿' : null
    function add(role,action,message,minutes) {
      history.push({id:id+'-'+history.length,role,actor:role==='customer' ? actor : assignee,
        action,message,time:createdAt+minutes*60000})
    }
    add('customer','submitted',description,0)
    if (answer) {
      add('provider','accepted','服务方已受理并开始处理。',5)
      add('provider',status==='processing' ? 'replied' : 'resolved',answer,20)
      if (status==='closed') add('customer','closed','客户已确认解决方案。',45)
    }
    return {id,customerId,siteId,type,subject,description,priority,status,createdAt,updatedAt:history.at(-1).time,assignee,history}
  })
}
