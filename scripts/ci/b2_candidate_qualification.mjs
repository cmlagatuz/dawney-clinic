// ASTRA-012 B2: source-only exact import/candidate gate; never authorizes runtime.
import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

export const FROZEN_B1='c0282096ef1fd687a7344b562eba4ab7375cfbf3'
export const FROZEN_B1_TREE='407769afe048f5621d47bb72142e7d15e22ab016'
export const CLOUD_PR187='b12d20ad9bdf22b974ee66a3d73ebc8bb3ae4c4c'
export const CLOUD_PR187_TREE='53d64450f6681c4016fe34c5e78929e2c717f2b2'
export const CLOUD_BLOBS=Object.freeze([
 Object.freeze({path:'web/tests/connected/README.md',mode:'100644',blob:'fb7c6fbfe099e7e212ffa26c81c45bb483d9e291'}),
 Object.freeze({path:'web/tests/connected/held-cleanup.mjs',mode:'100644',blob:'b034ce26e987363ff4613eb07d3f06422229bdc8'}),
 Object.freeze({path:'web/tests/connected/held-cleanup.test.mjs',mode:'100644',blob:'9472c9f72520c0d8a735225b7c05a8ebec4b739e'}),
 Object.freeze({path:'web/tests/connected/run.mjs',mode:'100644',blob:'6c0ab57484c654eb738b26559727f1d8cc02bf7d'})
])
export const B2_CHANGED=Object.freeze([
 '.github/workflows/astra012-b2-combined-offline.yml',
 'docs/AI_HANDOFF.md',
 'docs/ASTRA012_B2_COMBINED_HANDOFF.md',
 'docs/ASTRA012_B2_IMPORT_BLOBS.tsv',
 'scripts/ci/admission_security.mjs',
 'scripts/ci/admission_security.test.mjs',
 'scripts/ci/b2_candidate_qualification.mjs',
 'scripts/ci/b2_candidate_qualification.test.mjs',
 'scripts/ci/connected_admission.mjs',
 'scripts/ci/connected_admission.test.mjs',
 'scripts/ci/qualification_collector.py',
 'scripts/ci/qualification_collector_test.py',
 ...CLOUD_BLOBS.map(x=>x.path)
].sort())
const hex40=/^[a-f0-9]{40}$/
const fail=s=>{throw Error('ASTRA012_B2_BLOCKED: '+s)}
const must=(v,s)=>{if(!v)fail(s)}
const sorted=a=>a.slice().sort().join('\n')
const same=(a,b)=>sorted(a)===sorted(b)
function git(root,...args){
 try{return execFileSync('git',['-c','protocol.allow=never','-c','core.hooksPath=/dev/null',...args],
  {cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}}).trim()}
 catch{fail('LOCAL_GIT_IDENTITY_UNAVAILABLE')}
}
function parseTreeRows(text){
 return text.split('\n').filter(Boolean).map(x=>{
  const m=/^(100644|100755) blob ([0-9a-f]{40})\t(.+)$/.exec(x)
  must(m,'INVALID_TREE_ENTRY')
  return {mode:m[1],blob:m[2],path:m[3]}
 })
}
export function parseImportLedger(raw){
 must(typeof raw==='string'&&raw.length<3000,'LEDGER_MALFORMED')
 const lines=raw.trimEnd().split('\n')
 must(lines.shift()==='path\tmode\tblob\tapproved_commit','LEDGER_HEADER')
 must(lines.length===4,'LEDGER_COUNT')
 const rows=lines.map(line=>{
  const x=line.split('\t')
  must(x.length===4,'LEDGER_FIELDS')
  return {path:x[0],mode:x[1],blob:x[2],approved_commit:x[3]}
 })
 must(new Set(rows.map(x=>x.path)).size===4,'LEDGER_DUPLICATE')
 for(let i=0;i<4;i++){
  const x=rows[i],f=CLOUD_BLOBS[i]
  must(x.path===f.path&&x.blob===f.blob&&x.mode===f.mode&&x.approved_commit===CLOUD_PR187,'CLOUD_BLOB_OR_MODE_SUBSTITUTION')
 }
 return rows
}
export function validateCandidate(s){
 must(hex40.test(s.head)&&hex40.test(s.tree)&&s.frozenB1===FROZEN_B1&&
  s.frozenB1Tree===FROZEN_B1_TREE&&s.cloud187===CLOUD_PR187&&
  s.cloud187Tree===CLOUD_PR187_TREE,'SOURCE_IDENTITY')
 must(s.clean===true&&s.ancestor===true&&s.migrationsIdentical===true&&
  s.clinicalIdentical===true&&s.originalGuardsIdentical===true,'SOURCE_OR_HISTORY_DRIFT')
 must(s.migrationCount===23&&same(s.changed,B2_CHANGED),'CANDIDATE_PATH_DRIFT')
 must(Array.isArray(s.imports)&&s.imports.length===4,'CLOUD_IMPORT_COUNT')
 const rows=parseImportLedger(s.ledger)
 for(const row of rows){
  const x=s.imports.find(x=>x.path===row.path)
  must(x&&x.mode===row.mode&&x.blob===row.blob,'CLOUD_IMPORT_MISMATCH')
 }
 must(new Set(s.imports.map(x=>x.path)).size===4,'CLOUD_IMPORT_DUPLICATION')
 return {sha:s.head,tree:s.tree,imports:4,migrations:23,clinicalUntouched:true,admission:false,connectedExecuted:false}
}
export function inspect(root,head,tree){
 must(hex40.test(head)&&hex40.test(tree),'EXPECTED_SHA_TREE_REQUIRED')
 must(git(root,'rev-parse','HEAD')===head&&git(root,'rev-parse','HEAD^{tree}')===tree,'EXACT_HEAD_MISMATCH')
 must(git(root,'rev-parse',FROZEN_B1+'^{tree}')===FROZEN_B1_TREE&&
  git(root,'merge-base',FROZEN_B1,'HEAD')===FROZEN_B1,'FROZEN_PARENT_INVALID')
 const changed=git(root,'diff','--name-only','--no-renames',FROZEN_B1,'HEAD').split('\n').filter(Boolean)
 const migrationsHead=git(root,'ls-tree','-r','HEAD','--','supabase/migrations')
 const migrationsFrozen=git(root,'ls-tree','-r',FROZEN_B1,'--','supabase/migrations')
 const migrationRows=parseTreeRows(migrationsHead)
 const protectedAreas=['supabase/migrations','web/src','web/index.html','web/package.json','web/package-lock.json',
  'scripts/release','scripts/recovery','scripts/ci/connected_fault','scripts/ci/final_identity',
  'web/tests/connected/runtime-guard.mjs','web/tests/connected/runtime-guard.test.mjs',
  'web/tests/connected/case-diagnostics.mjs','web/tests/connected/public-diagnostics.mjs']
 const clinicalIdentical=protectedAreas.every(path=>
   git(root,'ls-tree','-r',FROZEN_B1,'--',path)===git(root,'ls-tree','-r','HEAD','--',path))
 const imports=CLOUD_BLOBS.map(f=>{
  const line=git(root,'ls-tree','HEAD','--',f.path)
  must(line!==''&&line.endsWith('\t'+f.path),'CLOUD_IMPORT_MISSING')
  return parseTreeRows(line)[0]
 })
 const result=validateCandidate({
  head,tree,frozenB1:FROZEN_B1,frozenB1Tree:FROZEN_B1_TREE,
  cloud187:CLOUD_PR187,cloud187Tree:CLOUD_PR187_TREE,
  clean:git(root,'status','--porcelain=v1','--untracked-files=all')==='',
  ancestor:true,changed,imports,ledger:readFileSync(resolve(root,'docs/ASTRA012_B2_IMPORT_BLOBS.tsv'),'utf8'),
  migrationsIdentical:migrationsHead===migrationsFrozen,
  migrationCount:migrationRows.length&&migrationRows.filter(x=>x.mode==='100644'&&x.path.endsWith('.sql')).length,
  clinicalIdentical,originalGuardsIdentical:clinicalIdentical
 })
 return {...result,sourceOnly:true,cloud187:CLOUD_PR187,cloud187Tree:CLOUD_PR187_TREE,webTree:git(root,'rev-parse','HEAD:web')}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  must(process.argv[2]==='source'&&process.argv.length===5,'USAGE')
  console.log(JSON.stringify(inspect(process.cwd(),process.argv[3],process.argv[4])))
 }catch(e){console.error(e.message);process.exitCode=1}
}
