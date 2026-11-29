import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {generateSlots} from '../src/public-site/slots.mjs'
import {createClinicTimeConverter,clinicSlotToUtc,utcToClinicSlot} from '../src/booking-contract.mjs'
import {generateSlots as frozenSlots,clinicSlotToUtc as frozenToUtc,utcToClinicSlot as frozenFromUtc} from './fixtures/booking-frozen-reference.mjs'

const days=['sun','mon','tue','wed','thu','fri','sat']
const hours=(open,close)=>Object.fromEntries(days.map(day=>[day,[{open,close}]]))
const policy=(overrides={})=>({timezone:'Asia/Manila',weekly_hours:hours('08:00','10:00'),holidays:[],lead_minutes:0,max_advance_days:1,slot_step_minutes:15,...overrides})
const full=policy({weekly_hours:hours('00:00','23:59'),max_advance_days:90,slot_step_minutes:5})
const now=Date.parse('2026-11-28T20:40:05Z')
test('full 90-day 5-minute Manila policy equals the actual frozen Chromium complete slot-set digest',()=>{
 const result=generateSlots(full,30,now)
 assert.equal(result.length,91)
 assert.equal(result.reduce((n,d)=>n+d.slots.length,0),25380)
 assert.equal(createHash('sha256').update(JSON.stringify(result)).digest('hex'),'2eae0b8263b3deb5f6b1a0b33fbd8f39004af0d4e12cd5d37caf42a986f1a7d0')
})
test('complete slot-set equivalence against frozen reference across boundaries and DST',()=>{
 const cases=[
  [policy({weekly_hours:hours('09:05','10:00'),lead_minutes:15}),30,'2026-11-18T01:00:00Z'],
  [policy({weekly_hours:hours('09:05','10:00'),lead_minutes:15}),30,'2026-11-18T01:00:00.001Z'],
  [policy({weekly_hours:hours('09:05','10:00')}),30,'2026-11-18T00:59:59.999Z'],
  [policy({holidays:['2026-11-18'],weekly_hours:{...hours('08:00','10:00'),thu:[]}}),30,'2026-11-18T01:00:00Z'],
  [policy({weekly_hours:hours('23:00','23:59')}),60,'2026-11-18T14:00:00Z'],
  [policy({weekly_hours:hours('23:00','23:59')}),45,'2026-11-18T14:00:00Z'],
  [policy({timezone:'Asia/Kathmandu',weekly_hours:hours('09:00','10:00')}),30,'2026-11-18T03:00:00Z'],
  [policy({timezone:'America/New_York',weekly_hours:hours('00:00','04:00'),slot_step_minutes:30}),60,'2027-03-14T04:00:00Z'],
  [policy({timezone:'America/New_York',weekly_hours:hours('00:00','04:00'),slot_step_minutes:30}),30,'2026-11-01T03:00:00Z'],
  [policy({timezone:'Australia/Lord_Howe',weekly_hours:hours('00:00','04:00'),slot_step_minutes:15}),30,'2026-10-03T13:00:00Z'],
  [policy({timezone:'Australia/Lord_Howe',weekly_hours:hours('00:00','04:00'),slot_step_minutes:15}),30,'2027-04-03T13:00:00Z'],
  [policy({timezone:'Invalid/Zone'}),30,'2026-11-18T01:00:00Z'],
  [policy({weekly_hours:hours('09:05XX','10:00')}),15,'2026-11-18T01:00:00Z']
 ]
 for(const [p,d,at] of cases)assert.deepEqual(generateSlots(p,d,Date.parse(at)),frozenSlots(p,d,Date.parse(at)),p.timezone+' '+at)
})
test('one converter handles gaps/folds and exact UTC readback without cross-zone contamination',()=>{
 for(const [zone,date,time] of [
  ['America/New_York','2026-11-01','01:30'],['America/New_York','2026-03-08','02:30'],
  ['Australia/Lord_Howe','2026-10-04','02:15'],['Australia/Lord_Howe','2027-04-04','01:45']
 ]){
  const c=createClinicTimeConverter(zone)
  assert.throws(()=>frozenToUtc(date,time,zone),/Ambiguous/)
  assert.throws(()=>c.toUtc(date,time),/Ambiguous/)
  assert.throws(()=>clinicSlotToUtc(date,time,zone),/Ambiguous/)
 }
 for(const zone of ['Asia/Manila','Asia/Kathmandu','America/New_York','Australia/Lord_Howe']){
  const c=createClinicTimeConverter(zone)
  const date='2026-11-18',time='09:15'
  const utc=c.toUtc(date,time)
  assert.equal(utc,frozenToUtc(date,time,zone))
  assert.deepEqual(c.fromUtc(utc),frozenFromUtc(utc,zone))
  assert.deepEqual(utcToClinicSlot(utc,zone),frozenFromUtc(utc,zone))
 }
 assert.throws(()=>createClinicTimeConverter('Invalid/Zone').toUtc('2026-11-18','09:15'))
 assert.throws(()=>clinicSlotToUtc('2026-02-30','09:00','Asia/Manila'),/Invalid date/)
})
test('bounded per-generation cache keeps the complete offset scan and no global formatter state',()=>{
 const Native=Intl.DateTimeFormat
 let constructed=0,formatted=0
 // Isolated Node test worker. Instrument only constructor/format calls;
 // all actual ICU formatting remains native, no fake timezone outputs.
 Intl.DateTimeFormat=function(...args){
  constructed++
  const actual=new Native(...args)
  const native=actual.formatToParts.bind(actual)
  actual.formatToParts=date=>{formatted++;return native(date)}
  return actual
 }
 try{
  const c=createClinicTimeConverter('Asia/Manila')
  const dates=Array.from({length:20},(_,n)=>new Date(Date.UTC(2026,10,1+2*n)).toISOString().slice(0,10))
  for(const date of dates)assert.equal(c.toUtc(date,'09:00'),date+'T01:00:00.000Z')
  assert.equal(constructed,1)
  assert.equal(formatted,2260) // 20 non-overlapping 48-hour windows, all 113 probes
  const before=formatted
  const last=dates.at(-1)
  assert.equal(c.toUtc(last,'09:00'),last+'T01:00:00.000Z')
  assert.equal(formatted,before)
  // The first window was evicted by the fixed 2048-entry cap.
  assert.equal(c.toUtc(dates[0],'09:00'),dates[0]+'T01:00:00.000Z')
  assert.equal(formatted,before+113)
  // Other scope creates its own formatter; no cross-policy reuse.
  assert.equal(createClinicTimeConverter('Asia/Manila').toUtc(last,'09:00'),last+'T01:00:00.000Z')
  assert.equal(constructed,2)
 }finally{Intl.DateTimeFormat=Native}
})
