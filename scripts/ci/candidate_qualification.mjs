import {execFileSync} from 'node:child_process'
import {readFileSync,lstatSync} from 'node:fs'
import {verify,createPublicKey,createHash} from 'node:crypto'
import {resolve,relative,isAbsolute} from 'node:path'
import {fileURLToPath} from 'node:url'
export const FROZEN='6a31457853d5c15db87e7af8d6a598d6de67b8cc'
export const FROZEN_TREE='2e0c33c95bbe0fcb681ea3cc0f6a9529627d8e92'
export const HISTORICAL='8bb23dd31a516c16bc3e6544a25ef0cf9bb7403b'
export const ALLOWED=['.github/workflows/astra010-candidate-qualification.yml','docs/ASTRA010_CANDIDATE_QUALIFICATION.md','scripts/ci/candidate_qualification.mjs','scripts/ci/candidate_qualification.test.mjs']
const fail=m=>{throw Error('ASTRA010_BLOCKED: '+m)}
const must=(yes,m)=>{if(!yes)fail(m)}
const hex=/^[a-f0-9]{40}$/
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
function git(...args){try{return execFileSync('git',['-c','protocol.allow=never',...args],{encoding:'utf8',env:{...process.env,GIT_NO_LAZY_FETCH:'1',GIT_TERMINAL_PROMPT:'0'}}).trim()}catch{fail('GIT_UNAVAILABLE')}}
function entries(ref,path){return git('ls-tree','-r',ref,'--',path).split('\n').filter(Boolean).map(line=>{const m=/^(100644|100755) blob ([a-f0-9]{40})\t(.+)$/.exec(line);must(m,'INVALID_GIT_TREE');return {path:m[3],mode:m[1],sha:m[2]}})}
export function ledger(raw){
 const matches=[...raw.matchAll(/^\| (ASTRA PR183|CLOUD PR184) \| .([^|]+). \| .(100644). \| .([a-f0-9]{40}). \|$/gm)]
 must(matches.length===20,'LEDGER_COUNT')
 const rows=matches.map(m=>({owner:m[1],path:m[2],mode:m[3],sha:m[4]}))
 must(new Set(rows.map(x=>x.path)).size===20&&rows.filter(x=>x.owner==='ASTRA PR183').length===10&&rows.filter(x=>x.owner==='CLOUD PR184').length===10,'LEDGER_STRUCTURE')
 return rows
}
export function validate(s){
 must(hex.test(s.sha)&&hex.test(s.tree)&&s.frozen===FROZEN&&s.frozenTree===FROZEN_TREE,'SOURCE_AUTHORITY')
 must(s.clean===true&&s.appSame===true&&s.flagsSame===true&&s.manifestSame===true&&s.guardSame===true,'SOURCE_DRIFT')
 must(s.ledgerSame===true,'LEDGER_DRIFT')
 must(same([...s.changed].sort(),[...ALLOWED].sort()),'UNAUTHORIZED_PATH')
 const rows=ledger(s.ledger)
 must(Array.isArray(s.files)&&s.files.length===20,'IMPORT_COUNT')
 const files=new Map(s.files.map(x=>[x.path,x]))
 must(files.size===20&&rows.every(x=>files.get(x.path)?.sha===x.sha&&files.get(x.path)?.mode===x.mode&&files.get(x.path)?.frozenSha===x.sha),'IMPORT_SUBSTITUTION')
 must(Array.isArray(s.migrations)&&s.migrations.length===23&&new Set(s.migrations.map(x=>x.path)).size===23,'MIGRATION_COUNT')
 must(s.migrations.every(x=>x.path.startsWith('supabase/migrations/')&&x.path.endsWith('.sql')&&x.mode==='100644'&&x.mode===x.frozenMode&&x.sha===x.frozenSha&&hex.test(x.sha)),'MIGRATION_DRIFT')
 return {sha:s.sha,tree:s.tree,imports:20,migrations:23,admission:false}
}
export function inspect(expectedSha,expectedTree){
 must(hex.test(expectedSha)&&hex.test(expectedTree),'EXPECTED_IDENTITY_MISSING')
 must(git('rev-parse','HEAD')===expectedSha,'CANDIDATE_SHA_MISMATCH')
 must(git('rev-parse','HEAD^{tree}')===expectedTree,'CANDIDATE_TREE_MISMATCH')
 must(git('rev-parse',FROZEN+'^{tree}')===FROZEN_TREE,'FROZEN_TREE_MISMATCH')
 must(git('merge-base',FROZEN,'HEAD')===FROZEN,'FROZEN_ANCESTRY_MISMATCH')
 const original=entries(FROZEN,'docs/ASTRA009_UNIFIED_IMPORT_LEDGER.md')[0]
 const current=entries('HEAD','docs/ASTRA009_UNIFIED_IMPORT_LEDGER.md')[0]
 const raw=readFileSync('docs/ASTRA009_UNIFIED_IMPORT_LEDGER.md','utf8')
 const rows=ledger(raw)
 const files=rows.map(x=>({path:x.path,...entries('HEAD',x.path)[0],frozenSha:entries(FROZEN,x.path)[0]?.sha}))
 const migrations=entries('HEAD','supabase/migrations').map(x=>({...x,frozenSha:entries(FROZEN,x.path)[0]?.sha,frozenMode:entries(FROZEN,x.path)[0]?.mode}))
 const changed=git('diff','--name-only',FROZEN,'HEAD').split('\n').filter(Boolean)
 const prior=git('diff','--name-only',FROZEN,'HEAD','--','web/src','web/index.html','web/package.json','web/package-lock.json','scripts/release','scripts/ci/final_identity','web/tests','supabase/migrations').trim()
 return validate({sha:expectedSha,tree:expectedTree,frozen:FROZEN,frozenTree:FROZEN_TREE,clean:git('status','--porcelain','--untracked-files=all')==='',changed,ledger:raw,files,migrations,appSame:prior==='',flagsSame:prior==='',manifestSame:prior==='',guardSame:prior==='',ledgerSame:original?.sha===current?.sha})
}
function exact(o,keys){must(o&&typeof o==='object'&&!Array.isArray(o)&&same(Object.keys(o).sort(),keys.slice().sort()),'SCHEMA')}
export function verifyReview(envelope,publicKey,scope,trustedKeyFingerprint,requireRuntime=false){
 exact(envelope,['payload','signature'])
 must(typeof envelope.payload==='string'&&typeof envelope.signature==='string'&&/^[a-f0-9]{128}$/.test(envelope.signature),'BAD_SIGNATURE_FORMAT')
 const key=publicKey?.type==='public'?publicKey:createPublicKey(publicKey)
 must(key.asymmetricKeyType==='ed25519'&&/^[a-f0-9]{64}$/.test(trustedKeyFingerprint||'')&&createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex')===trustedKeyFingerprint,'UNTRUSTED_REVIEWER_KEY')
 must(verify(null,Buffer.from(envelope.payload),key,Buffer.from(envelope.signature,'hex')),'INDEPENDENT_REVIEW_MISSING')
 let p;try{p=JSON.parse(envelope.payload)}catch{fail('BAD_REVIEW_JSON')}
 must(JSON.stringify(p)===envelope.payload,'NONCANONICAL_REVIEW')
 exact(p,['version','sha','tree','frozen','frozenTree','reviewer','issued','expires','current','historical','native','runtime','workflowMatrix'])
 must(p.version==='ASTRA010-v1'&&p.sha===scope.sha&&p.tree===scope.tree&&p.frozen===FROZEN&&p.frozenTree===FROZEN_TREE,'REVIEW_SOURCE_SUBSTITUTION')
 must(typeof p.reviewer==='string'&&p.reviewer.length>2&&Number.isSafeInteger(p.issued)&&p.issued<=Date.now()&&Number.isSafeInteger(p.expires)&&p.expires>Date.now()&&p.expires-p.issued<=86400000,'REVIEW_EXPIRED')
 exact(p.current,['count','status','run'])
 exact(p.historical,['count','status','sha','run'])
 exact(p.native,['python','node','cloud','guards','recovery','pg17'])
 must(p.current.count===342&&p.current.status==='success'&&Number.isSafeInteger(p.current.run)&&p.current.run>0,'CURRENT_TESTS_MISSING')
 must(p.historical.count===314&&p.historical.status==='success'&&p.historical.sha===HISTORICAL&&Number.isSafeInteger(p.historical.run)&&p.historical.run>0,'HISTORICAL_INAPPLICABLE')
 must(p.native.python===62&&p.native.node===14&&p.native.cloud===29&&p.native.guards===13&&p.native.recovery===8&&p.native.pg17===true,'NATIVE_RESULTS_MISSING')
 must(p.workflowMatrix==='ASTRA010-MATRIX-v1','WORKFLOW_MATRIX_MISSING')
 exact(p.runtime,['pg17','auth','postgrest','storage','tls','egressDenied','freshSession','cleanup','ownerAuthorization'])
 must(Object.values(p.runtime).every(x=>typeof x==='boolean'),'RUNTIME_SCHEMA')
 if(requireRuntime)must(Object.values(p.runtime).every(Boolean),'RUNTIME_PREREQUISITES_MISSING')
 return {sourceReviewed:true,runtimeProven:false,admission:false}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const mode=process.argv[2]
  must((mode==='source'&&process.argv.length===5)||(mode==='review'&&process.argv.length===7),'USAGE')
  const scope=inspect(process.argv[3],process.argv[4])
  if(mode==='source')console.log(JSON.stringify({...scope,independentApproval:'NOT_PRESENT'}))
  else{
   const approval=resolve(process.argv[5]),pub=resolve(process.argv[6])
   for(const p of [approval,pub]){
    const rel=relative(process.cwd(),p)
    must(isAbsolute(p)&&rel.startsWith('..')&&!lstatSync(p).isSymbolicLink(),'EXTERNAL_APPROVAL_PATH_REQUIRED')
   }
   const fingerprint=process.env.DAWNEY_TRUSTED_REVIEWER_SPKI_SHA256
   const proof=verifyReview(JSON.parse(readFileSync(approval,'utf8')),readFileSync(pub,'utf8'),scope,fingerprint)
   console.log(JSON.stringify({...scope,...proof,connectedAuthorized:false,operatorAdmission:false}))
  }
 }catch(e){console.error(e.message);process.exitCode=1}
}
