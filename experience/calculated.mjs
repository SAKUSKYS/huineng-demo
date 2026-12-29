// All formula results come from the gateway export. Align the stored column
// with the current replay frame and preserve the source's receipt status.
export function calculatedReadings(sample, frame, id, reply) {
  const archive = sample.calculated
  const generatedAt = frame.timestamp
  const { delivery } = frame
  if (!archive || frame.source !== 'simulation' || frame.site?.projectId !== sample.telemetry.site.projectId)
    return reply({ error: '虚拟测点回放不可用' }, 404)
  const index = (generatedAt - archive.start) / delivery.intervalMs
  const points = new Map(frame.points.map(p => [p.id, p]))
  const items = []
  for (const row of archive.rows) {
    if (id && row.id !== id) continue
    const link = delivery.channels?.find(channel => channel.gatewayId === row.gatewayId) ?? delivery
    if (link.gatewayId !== row.gatewayId || !row.keys.every(key => {
      const p = points.get(key)
      return p && (p.gatewayId ?? delivery.gatewayId) === row.gatewayId
    })) continue
    const inputs = row.keys.map(pointId => {
      const p = points.get(pointId)
      const stale = p.quality === 'stale' || !Number.isFinite(p.value) || p.time !== generatedAt || !link.connected
      return { pointId, unit: p.unit, value: p.value, sampleTime: p.time, stale }
    })
    const stale = !delivery.connected || link.sentAt !== generatedAt || !Number.isFinite(row.values[index]) ||
      inputs.some(p => p.stale)
    const item = { id: row.id, name: row.name, formula: row.formula, gatewayId: row.gatewayId,
      version: 1, source: frame.source, unit: row.unit, inputs, updatedBy: '仿真网关',
      updatedAt: sample.telemetry.timestamp, sampleTime: inputs[0].sampleTime,
      lastReceivedAt: link.lastReceivedAt, stale, reason: stale ? '来源已失效' : '',
      value: stale ? null : row.values[index] }
    if (id) {
      const samples = []
      const until = Math.min(generatedAt, link.lastReceivedAt ?? 0)
      for (let t = generatedAt - archive.window; t <= until; t += delivery.intervalMs) {
        const value = row.values[(t - archive.start) / delivery.intervalMs]
        if (!Number.isFinite(value) || (stale && t === generatedAt)) continue
        samples.push({ time: t, value, breakBefore: !!samples.length && t - samples.at(-1).time > delivery.intervalMs })
      }
      return reply({ generatedAt, item, samples })
    }
    items.push(item)
  }
  if (id) return reply({ error: '未找到本站虚拟测点' }, 404)
  return reply({ generatedAt, items, canManage: false, canHistory: true })
}
