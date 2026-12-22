const enc=new TextEncoder()
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('')
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',typeof s==='string'?enc.encode(s):s))
const random=()=>hex(crypto.getRandomValues(new Uint8Array(32)))
async function derive(password,salt){
  const key=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveBits'])
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',salt:enc.encode(salt),iterations:100000,hash:'SHA-256'},key,256))
}
const headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'}
const json=(x,status=200,h={})=>Response.json(x,{status,headers:{...headers,...h}})
function check(test,error='请核对输入内容',status=400){if(!test)throw json({error},status)}
const kinds=['试卷','题库','学生','课时','作业','反馈','成绩','错题','备课','反思','收款']
export default {async fetch(req,{DB}){
 try{
  const url=new URL(req.url), path=url.pathname
  if(url.protocol!=='https:')return Response.redirect('https://'+url.host+path,301)
  const q=(sql,...args)=>DB.prepare(sql).bind(...args)
  const post=req.method==='POST'
  if(post)check(req.headers.get('Origin')===url.origin&&req.headers.get('Content-Type')==='application/json','请求来源无效',403)
  else check(req.method==='GET','方法不可用',405)
  if(!post&&['/','/teacher-login','/v2','/v2/modules/papers','/questions','/papers','/v2/modules/students','/v2/modules/assignments','/v2/modules/learning','/v2/settings','/v2/account','/lessons','/assessments','/workspace','/calendar','/resources','/v2/modules/finance','/v2/schedule-imports'].includes(path)){
    const nonce=random()
    return new Response(page.replaceAll('__NONCE__',nonce),{headers:{...headers,'Content-Type':'text/html;charset=utf-8','Content-Security-Policy':"default-src 'none'; connect-src 'self'; img-src 'self' blob:; frame-src blob:; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"}})
  }
  const now=Math.floor(Date.now()/1000)
  const token=await digest((req.headers.get('Cookie')||'').match(/(?:^|; *)__Host-zhishi=([a-f0-9]{64})/)?.[1]||'')
  const session=await q('SELECT 1 FROM sessions WHERE token=? AND expires>?',token,now).first()
  const cookie=(v,age)=>({'Set-Cookie':'__Host-zhishi='+v+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+age})
  const body=async()=>{
    check(Number(req.headers.get('Content-Length')||0)<12000000,'文件过大')
    const b=await req.json().catch(()=>null)
    check(b&&typeof b==='object')
    return b
  }
  if(path==='/state')return json({version:'2.1',signed:!!session,setup:!(await q('SELECT hash FROM auth WHERE id=1').first()).hash})
  if(post&&path==='/login'){
    const {password,code}=await body()
    check(typeof password==='string'&&password.length>=12&&password.length<=128,'密码长度应为 12–128 位')
    const ip=await digest(req.headers.get('CF-Connecting-IP')||'local')
    const attempt=await q('INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(ip) DO UPDATE SET hits=CASE WHEN until<=? THEN 1 ELSE hits+1 END,until=CASE WHEN until<=? THEN excluded.until ELSE until END RETURNING hits',ip,now+600,now,now).first()
    check(attempt.hits<=10,'尝试次数过多，请稍后再试',429)
    const a=await q('SELECT * FROM auth WHERE id=1').first()
    if(!a.hash){
      check(a.until>now&&typeof code==='string'&&await digest(code.trim())===a.setup,'初始化码无效或已过期',403)
      const salt=random()
      check((await q('UPDATE auth SET salt=?,hash=?,setup=NULL,until=NULL WHERE id=1 AND hash IS NULL',salt,await derive(password,salt)).run()).meta.changes===1,'已完成初始化')
    }else check(await derive(password,a.salt)===a.hash,'密码不正确',403)
    const key=random()
    await DB.batch([q('DELETE FROM attempts WHERE ip=? OR until<?',ip,now),q('DELETE FROM sessions WHERE expires<=?',now),q('INSERT INTO sessions VALUES(?,?)',await digest(key),now+43200)])
    return json({},200,cookie(key,43200))
  }
  check(session,'请重新登录',401)
  if(post&&path==='/password'){
    const recent=await q('INSERT INTO attempts VALUES(?,1,?) ON CONFLICT(ip) DO UPDATE SET hits=CASE WHEN until<=? THEN 1 ELSE hits+1 END,until=CASE WHEN until<=? THEN excluded.until ELSE until END RETURNING hits','change:'+token,now+600,now,now).first()
    check(recent.hits<=6,'操作频繁，请稍后重试',429)
    const {current,next}=await body()
    check(typeof current==='string'&&typeof next==='string'&&next.length>=12&&next.length<=128&&current!==next,'新密码需与原密码不同，长度 12–128 位')
    const a=await q('SELECT salt,hash FROM auth WHERE id=1').first()
    check(await derive(current,a.salt)===a.hash,'原密码错误',403)
    const salt=random(), hash=await derive(next,salt)
    const result=await DB.batch([q('UPDATE auth SET salt=?,hash=? WHERE id=1 AND hash=?',salt,hash,a.hash),q('DELETE FROM sessions')])
    check(result[0].meta.changes,'请重新登录',401)
    return json({},200,cookie('',0))
  }
  if(post&&path==='/logout'){await q('DELETE FROM sessions WHERE token=?',token).run();return json({},200,cookie('',0))}
  if(path==='/list'&&!post){
    const after=Number(url.searchParams.get('after')||0)
    return json((await q('SELECT id,kind,title,data,parent,archived,rev FROM records WHERE id>? ORDER BY id LIMIT 40',after).all()).results.map(r=>({...r,data:JSON.parse(r.data)})))
  }
  if(path==='/file'&&!post){
    const id=Number(url.searchParams.get('id'))
    const row=await q('SELECT data FROM records WHERE id=?',id).first()
    check(row&&JSON.parse(row.data).file,'没有附件',404)
    const d=JSON.parse(row.data), bytes=new Uint8Array(d.size)
    let n=0
    for(const r of (await q('SELECT body FROM chunks WHERE record=? ORDER BY n',id).all()).results){
      const s=atob(r.body)
      for(let i=0;i<s.length;i++) bytes[n++]=s.charCodeAt(i)
    }
    check(n===d.size&&await digest(bytes)===d.sha,'文件校验失败')
    return new Response(bytes,{headers:{...headers,'Content-Type':'application/octet-stream','Content-Disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(d.file)}})
  }
  if(post&&path==='/archive'){
    const {id,rev,archived}=await body()
    check([0,1].includes(archived))
    check((await q('UPDATE records SET archived=?,rev=rev+1 WHERE id=? AND rev=?',archived,id,rev).run()).meta.changes,'记录已更新，请刷新',409)
    return json({})
  }
  if(post&&path==='/save'){
    const {kind,title,parent,data,id,rev,upload}=await body()
    check(kinds.includes(kind)&&typeof title==='string'&&title.trim()&&title.length<=5000&&data&&Object.getPrototypeOf(data)===Object.prototype&&JSON.stringify(data).length<16000)
    const old=id?await q('SELECT * FROM records WHERE id=? AND kind=?',id,kind).first():null
    check(!id||old,'记录不存在')
    if(kinds.indexOf(kind)>2&&!['备课','反思'].includes(kind))check(parent&&await q("SELECT id FROM records WHERE id=? AND kind='学生'",parent).first(),'请先选择学生')
    else check(!parent)
    if(data.fee)check(/^\d{1,8}(\.\d{1,2})?$/.test(data.fee),'请填写最多两位小数的课费')
    if(kind==='收款')check(/^\d{4}-(0[1-9]|1[0-2])$/.test(data.period)&&/^\d{1,8}(\.\d{1,2})?$/.test(data.amount)&&+data.amount>0&&['收款','退款'].includes(data.method)&&data.date,'请核对登记日期、结算月份和金额')
    if(kind==='成绩'&&data.assignment){
      check(await q("SELECT id FROM records WHERE kind='作业' AND id=? AND parent=? AND json_extract(data,'$.paper')=?",data.assignment,parent,String(data.paper)).first(),'关联作业、学生或试卷不一致')
      check(!await q("SELECT id FROM records WHERE kind='成绩' AND archived=0 AND id<>? AND json_extract(data,'$.assignment')=?",id||0,data.assignment).first(),'此作业已有批改成绩，请刷新后再操作',409)
    }
    if(kind==='作业'&&old&&(old.parent!==parent||String(JSON.parse(old.data).paper||'')!==String(data.paper||'')))check(!await q("SELECT id FROM records WHERE kind='成绩' AND json_extract(data,'$.assignment')=?",id).first(),'本次批改已关联成绩，请新建作业',409)
    if(kind==='错题'&&data.question)check(await q("SELECT id FROM records WHERE id=? AND kind='题库'",data.question).first(),'题目不存在')
    if(data.paper)check(await q("SELECT id FROM records WHERE id=? AND kind='试卷'",data.paper).first(),'关联试卷不存在')
    if(kind==='题库')check(Number(data.points)>=0&&Number.isFinite(+data.points),'题目分值无效')
    if(kind==='成绩')check(Number(data.total)>0&&data.score!==''&&Number(data.score)>=0&&Number(data.score)<=Number(data.total),'请核对成绩和满分')
    if(kind==='课时'){
      check(data.date&&data.start&&data.end>data.start,'结束时间需晚于开始时间')
      if(data.status!=='已取消')check(!await q("SELECT id FROM records WHERE id<>? AND kind='课时' AND parent=? AND archived=0 AND json_extract(data,'$.date')=? AND COALESCE(json_extract(data,'$.status'),'')<>'已取消' AND json_extract(data,'$.start')<? AND json_extract(data,'$.end')>?",id||0,parent,data.date,data.end,data.start).first(),'该学生此时段已有课时',409)
    }
    if(data.items){
      check(kind==='试卷'&&Array.isArray(data.items)&&data.items.length<=150&&data.items.every(Number.isSafeInteger))
      if(data.items.length)check((await q("SELECT COUNT(*) n FROM records WHERE kind='题库' AND id IN (SELECT value FROM json_each(?))",JSON.stringify(data.items)).first()).n===data.items.length,'题目缺失或重复')
    }
    const prior=old?JSON.parse(old.data):{}
    let fp=old?.fingerprint||null
    if(kind==='题库')fp='q:'+await digest((title+'|'+(data.options||'')).normalize('NFKC').replace(/\s/g,''))
    if(upload){
      check(!id&&kind==='试卷'&&typeof data.file==='string'&&/\.(pdf|docx?|png|jpe?g)$/i.test(data.file)&&upload.length<=11184812,'请上传不超过 8 MB 的试卷')
      const bytes=Uint8Array.from(atob(upload),c=>c.charCodeAt(0))
      check(bytes.length>0&&bytes.length<=8388608,'文件大小不符合要求')
      data.sha=await digest(bytes);data.size=bytes.length;fp='f:'+data.sha
    }else{for(const k of ['file','sha','size'])data[k]=prior[k]}
    if(fp)check(!await q('SELECT id FROM records WHERE fingerprint=? AND id<>?',fp,id||0).first(),'已有相同内容，请检查已有记录和归档',409)
    if(id){
      check((await q('UPDATE records SET title=?,parent=?,data=?,fingerprint=?,rev=rev+1 WHERE id=? AND rev=?',title.trim(),parent||null,JSON.stringify(data),fp,id,rev).run()).meta.changes,'记录已更新，请刷新',409)
    }else{
      const batch=[q('INSERT INTO records(kind,title,parent,data,fingerprint) VALUES(?,?,?,?,?)',kind,title.trim(),parent||null,JSON.stringify(data),fp)]
      if(upload)for(let i=0;i<upload.length;i+=800000)batch.push(q('INSERT INTO chunks VALUES((SELECT id FROM records WHERE fingerprint=?),?,?)',fp,i/800000,upload.slice(i,i+800000)))
      await DB.batch(batch)
    }
    return json({})
  }
  return json({error:'页面不存在'},404)
 }catch(e){return e instanceof Response?e:json({error:'操作失败，请刷新后再试'},500)}
}}

import template from './template.html'
import client from './client.txt'
const page=template+client+'</script></html>'
