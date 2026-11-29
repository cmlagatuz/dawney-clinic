// Candidate-specific mandatory exact-name TAP gate. Historical 314/318 gates untouched.
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {assertCompleteTap,runRelease} from '../release/mandatory-test-gate.mjs'
const root=fileURLToPath(new URL('../../',import.meta.url))
const manifest=JSON.parse(readFileSync(resolve(root,'docs/RC2_SIXTH_FRONTEND_NAMES.json'),'utf8'))
function requireThat(ok,reason){if(!ok)throw Error(reason)}
function checkNames(output){
 assertCompleteTap(output,325,'sixth candidate frontend')
 const rows=[...output.matchAll(/^ok ([0-9]+) - ([^\r\n]+)\r?$/gm)]
 requireThat(rows.length===325&&rows.every((r,i)=>Number(r[1])===i+1),'invalid top-level test sequence')
 const counts=new Map()
 for(const [,_,name] of rows)counts.set(name,(counts.get(name)||0)+1)
 requireThat(manifest.version===1&&manifest.tests.length===325&&new Set(manifest.tests.map(t=>t.name)).size===325,'invalid exact manifest')
 for(const [source,n] of [['rc2',314],['booking',4],['staff',7]])requireThat(manifest.tests.filter(t=>t.source===source&&t.multiplicity===1).length===n,'invalid manifest source count')
 requireThat(counts.size===325&&manifest.tests.every(t=>counts.get(t.name)===t.multiplicity),'exact frontend name/multiplicity mismatch')
}
function run(){
 const env={...process.env,FORCE_COLOR:'0'};delete env.NODE_TEST_CONTEXT
 const result=spawnSync('npm',['test'],{cwd:resolve(root,'web'),env,encoding:'utf8',maxBuffer:32*1024*1024,timeout:8*60*1000,shell:false})
 process.stdout.write(result.stdout||'');process.stderr.write(result.stderr||'')
 requireThat(!result.error&&!result.signal&&result.status===0,'frontend process failed')
 checkNames(result.stdout)
 console.log('PASS: exact 325 named frontend tests (314+4+7), zero skip/fail/cancel/todo')
}
try{
 const mode=process.argv[2]
 requireThat(process.argv.length===3&&['frontend','all','self-test'].includes(mode),'invalid operation')
 if(mode==='self-test'){
  const names=manifest.tests.map((t,i)=>'ok '+(i+1)+' - '+t.name).join('\n')
  const summary='\n# tests 325\n# pass 325\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n'
  checkNames(names+summary)
  for(const output of [names.replace(/ok 1 - [^\n]+/,'ok 1 - changed')+summary,names.replace(/ok 2 - [^\n]+/,'ok 2 - '+manifest.tests[0].name)+summary,names+summary.replace('# skipped 0','# skipped 1'),names.replace('ok 1 -','ok 2 -')+summary]){
   let rejected=false;try{checkNames(output)}catch{rejected=true}requireThat(rejected,'negative accepted')
  }
  console.log('PASS: exact-name gate self-test including renamed, duplicate, skip and wrong-sequence negatives')
 }else{run();if(mode==='all')runRelease(root,9)}
}catch(e){console.error('SIXTH_FRONTEND_GATE_BLOCKED: '+e.message);process.exitCode=1}
