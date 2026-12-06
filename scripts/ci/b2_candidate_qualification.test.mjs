import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {dirname,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseImportLedger,validateCandidate,inspect,B2_CHANGED,CLOUD_BLOBS,FROZEN_B1,FROZEN_B1_TREE,CLOUD_PR187,CLOUD_PR187_TREE} from './b2_candidate_qualification.mjs'
const header='path\tmode\tblob\tapproved_commit\n'
const ledger=()=>header+CLOUD_BLOBS.map(x=>[x.path,x.mode,x.blob,CLOUD_PR187].join('\t')).join('\n')+'\n'
const fixture=()=>({
 head:'a'.repeat(40),tree:'b'.repeat(40),
 frozenB1:FROZEN_B1,frozenB1Tree:FROZEN_B1_TREE,
 cloud187:CLOUD_PR187,cloud187Tree:CLOUD_PR187_TREE,
 clean:true,ancestor:true,migrationsIdentical:true,clinicalIdentical:true,originalGuardsIdentical:true,
 migrationCount:23,changed:[...B2_CHANGED],imports:CLOUD_BLOBS.map(x=>({...x})),ledger:ledger()
})
const negative=(label,change,reason)=>test(label,()=>{
 const s=fixture();change(s);assert.throws(()=>validateCandidate(s),new RegExp(reason))
})
test('four imported hashes and modes, full exact 16-path delta and original 23 migrations qualify source only',()=>{
 assert.equal(CLOUD_BLOBS.length,4)
 assert.equal(B2_CHANGED.length,16)
 assert.equal(parseImportLedger(ledger()).length,4)
 const status=validateCandidate(fixture())
 assert.equal(status.imports,4)
 assert.equal(status.migrations,23)
 assert.equal(status.admission,false)
 assert.equal(status.connectedExecuted,false)
})
negative('unrecognized application write rejected',s=>s.changed.push('web/src/clinical.ts'),'CANDIDATE_PATH_DRIFT')
negative('missing CLOUD file rejected',s=>s.imports.pop(),'CLOUD_IMPORT_COUNT')
negative('altered cleanup helper blob rejected',s=>s.imports[1].blob='f'.repeat(40),'CLOUD_IMPORT_MISMATCH')
negative('mode substitution rejected',s=>s.imports[2].mode='100755','CLOUD_IMPORT_MISMATCH')
negative('runner blob substitution rejected',s=>s.imports[3].blob='a'.repeat(40),'CLOUD_IMPORT_MISMATCH')
negative('wrong approved CLOUD immutable head rejected',s=>s.cloud187='f'.repeat(40),'SOURCE_IDENTITY')
negative('missing historical migration rejected',s=>s.migrationCount=22,'CANDIDATE_PATH_DRIFT')
negative('changed original clinical application rejected',s=>s.clinicalIdentical=false,'SOURCE_OR_HISTORY_DRIFT')
negative('historical runtime guard drift rejected',s=>s.originalGuardsIdentical=false,'SOURCE_OR_HISTORY_DRIFT')
negative('untrusted source parent rejected',s=>s.frozenB1='f'.repeat(40),'SOURCE_IDENTITY')
negative('dirty checkout rejected',s=>s.clean=false,'SOURCE_OR_HISTORY_DRIFT')
negative('uncommitted cloud path rejected',s=>s.changed=s.changed.filter(x=>!x.endsWith('held-cleanup.mjs')),'CANDIDATE_PATH_DRIFT')
negative('ledger missing exact import row rejected',s=>s.ledger=s.ledger.split('\n').slice(0,-2).join('\n')+'\n','LEDGER_COUNT')
negative('ledger copied from wrong source rejected',s=>s.ledger=s.ledger.replace(CLOUD_PR187,'f'.repeat(40)),'CLOUD_BLOB_OR_MODE_SUBSTITUTION')
negative('ledger duplicate path rejected',s=>s.ledger=s.ledger.replace('web/tests/connected/run.mjs','web/tests/connected/held-cleanup.mjs'),'LEDGER_DUPLICATE')
test('actual exact checkout SHA/tree verifies strict imported Git modes, preserved 23 and unchanged original guards',()=>{
 const root=resolve(dirname(fileURLToPath(import.meta.url)),'../..')
 const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim()
 const status=inspect(root,git('rev-parse','HEAD'),git('rev-parse','HEAD^{tree}'))
 assert.equal(status.sourceOnly,true)
 assert.equal(status.admission,false)
 assert.equal(status.cloud187,CLOUD_PR187)
 assert.match(status.webTree,/^[a-f0-9]{40}$/)
})
