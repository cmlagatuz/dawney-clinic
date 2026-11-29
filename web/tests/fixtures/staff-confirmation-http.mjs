// Isolated fixture overlay for the real staff-access React route.
// No actual backend; all Auth and staff responses are synthetic. No network egress.
export function staffConfirmationFixture(){
 const remote='https://issue51-fixtures.supabase.co'
 const uuid=n=>'40000000-0000-4000-8000-'+String(n).padStart(12,'0')
 const A=uuid(5),B=uuid(7),branch=uuid(1)
 const original=window.fetch.bind(window)
 const initial=JSON.parse(localStorage.getItem('dawney.auth.v1'))
 const users={[A]:initial.user,[B]:{...initial.user,id:B,email:'fixture-other@example.test'}}
 const states={[A]:'none',[B]:'none'}
 const calls=[],mutations=[]
 let ackMode='ok',readMode='ok',hold=null
 const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}})
 const failure=()=>reply({code:'22023',message:'Synthetic rejection'},400)
 const denied=()=>reply({code:'42501',message:'Synthetic denial'},403)
 const actorOf=req=>{
  try{const token=req.headers.get('authorization').split(' ')[1];return JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/'))).sub}catch{return null}
 }
 const status=(actor,mode)=>{
  if(mode==='failed')return reply({code:'PGRST202',message:'Synthetic read unavailable'},404)
  if(mode==='denied')return denied()
  if(mode==='malformed')return reply({kind:'my_staff_access',state:'pending',role:null,branches:'invalid'})
  if(mode==='role')return reply({kind:'my_staff_access',state:'pending',role:'accountant',branches:[]})
  if(mode==='branches')return reply({kind:'my_staff_access',state:'pending',role:null,branches:[branch]})
  return reply({kind:'my_staff_access',state:states[actor],role:null,branches:[]})
 }
 window.__staffConfirm={
  calls,mutations,states,
  ack(mode){ackMode=mode},read(mode){readMode=mode},
  holdNextRead(){let release;const promise=new Promise(r=>{release=r});hold={promise,release,started:false,done:false};return true},
  held(){return !!hold?.started},
  delivered(){return !!hold?.done},
  release(){hold?.release()},
  tokenForOther(){
   const payload=JSON.parse(atob(initial.access_token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')))
   const encoded=btoa(JSON.stringify({...payload,sub:B})).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_')
   return {access_token:initial.access_token.split('.')[0]+'.'+encoded+'.'+initial.access_token.split('.')[2],refresh_token:'synthetic-other'}
  }
 }
 window.fetch=async(input,init)=>{
  const req=new Request(input,init),url=new URL(req.url)
  if(url.origin!==remote)return original(input,init)
  const actor=actorOf(req)
  if(url.pathname==='/auth/v1/user')return users[actor]?reply(users[actor]):denied()
  if(!['/rest/v1/rpc/request_staff_access','/rest/v1/rpc/get_my_staff_access'].includes(url.pathname))return original(input,init)
  if(req.method!=='POST'||!users[actor])return denied()
  const args=await req.json(),kind=url.pathname.split('/').at(-1)
  calls.push({kind,actor,args})
  if(kind==='get_my_staff_access'){
   const mode=readMode;readMode='ok'
   const result=status(actor,mode)
   const gate=hold
   if(gate&&!gate.started){
    gate.started=true;await gate.promise;gate.done=true
   }
   return result
  }
  if(actor!==A||args.p_branch!==branch)return denied()
  const mode=ackMode;ackMode='ok'
  if(mode==='denied')return denied()
  if(mode==='failed')return failure()
  if(states[actor]!=='pending'){states[actor]='pending';mutations.push({actor,args})}
  if(mode==='lost')throw TypeError('Synthetic lost acknowledgement')
  if(mode==='malformed')return reply({kind:'staff_request',state:'pending',branchId:uuid(99),revision:1})
  return reply({kind:'staff_request',state:'pending',branchId:branch,revision:1})
 }
}
