<script setup>
import { computed, onMounted, onUnmounted, shallowRef, watch } from 'vue'
import { exampleTickets } from '../experience/ops/example-tickets.js'

const props = defineProps({startNew:Boolean,readOnly:Boolean})
const desk = shallowRef(window.HNExperience.serviceDesk())
const states = {submitted:'待受理',processing:'处理中',resolved:'待客户确认',closed:'已关闭'}
const rows = computed(()=>desk.value?.tickets ?? exampleTickets(window.HNExperience.started)
  .filter(row=>row.customerId===desk.value?.customer))
const link = computed(()=>'/manage/tickets/?customer='+encodeURIComponent(desk.value?.customer || '')+
  (props.readOnly ? '&readonly=1' : ''))
const refresh = ()=>{ desk.value = window.HNExperience.serviceDesk() }
onMounted(()=>window.addEventListener('pageshow',refresh))
onUnmounted(()=>window.removeEventListener('pageshow',refresh))
watch(()=>props.startNew,start=>{
  if (start && !props.readOnly && desk.value) location.replace(link.value+'&new=1')
},{immediate:true})
</script>

<template>
  <section v-if="desk" class="business-surface demo-tickets" aria-label="汇能服务工单">
    <header>
      <h2>汇能服务工单</h2>
      <a class="ops-button" :href="link">查看全部工单</a>
    </header>
    <p>会话存储 · 无外发</p>
    <a v-for="ticket in rows" :key="ticket.id" class="demo-ticket"
      :href="link+'&ticket='+encodeURIComponent(ticket.id)">
      <span>{{ ticket.id }}</span><strong>{{ ticket.subject }}</strong>
      <span>{{ states[ticket.status] }}</span><span>查看详情</span>
    </a>
  </section>
</template>

<style scoped>
.demo-tickets {padding:16px}
header,.demo-ticket {display:flex;align-items:center;gap:16px;flex-wrap:wrap}
h2,.demo-ticket strong {flex:1;margin:0;font-size:15px}
p {color:var(--theme-text-muted)}
.demo-ticket {border-top:1px solid var(--business-rule);padding:16px 0;color:inherit;text-decoration:none}
.demo-ticket span:last-child {color:var(--theme-accent)}
</style>
