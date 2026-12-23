// From independent/ with Node 24: npm install --no-save --ignore-scripts jsdom@26.1.0 && node integration.mjs
// Uses only an in-memory SQLite database and randomly generated local test credentials.
import {JSDOM} from 'jsdom'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import fs from 'node:fs'
import {deflateRawSync} from 'node:zlib'
const source=fs.readFileSync('worker.mjs','utf8').replace("import template from './template.html'",()=> "const template="+JSON.stringify(fs.readFileSync('template.html','utf8'))).replace("import client from './client.txt'",()=> "const client="+JSON.stringify(fs.readFileSync('client.txt','utf8')))
const {default:app}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
function docxFixture(){
 const path=Buffer.from('word/document.xml')
 const data=deflateRawSync(Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>1.试卷示例</w:t></w:r></w:p></w:body></w:document>'))
 const start=Buffer.alloc(30),central=Buffer.alloc(46),end=Buffer.alloc(22)
 start.writeUInt32LE(0x04034b50)
 central.writeUInt32LE(0x02014b50)
 central.writeUInt16LE(8,10)
 central.writeUInt32LE(data.length,20)
 central.writeUInt16LE(path.length,28)
 end.writeUInt32LE(0x06054b50)
 end.writeUInt16LE(1,10)
 end.writeUInt32LE(start.length+data.length,16)
 return Buffer.concat([start,data,central,path,end])
}
const db=new DatabaseSync(':memory:')
db.exec(fs.readFileSync('schema.sql','utf8'))
const code=crypto.randomUUID(), password=crypto.randomUUID(), origin='https://local.test'
db.prepare('INSERT INTO auth(id,setup,until) VALUES (1,?,?)').run(Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(code))).toString('hex'),Date.now())
const DB={prepare(sql){return {bind(...values){const stmt=db.prepare(sql);return {first:()=>stmt.get(...values),run:()=>({meta:stmt.run(...values)}),all:()=>({results:stmt.all(...values)})}}}},batch:items=>items.map(i=>i.run())}
let wxReady=false
let cookie=''
async function req(path,o={}){
 const result=await app.fetch(new Request(new URL(path,origin),{...o,headers:{...o.headers,Origin:origin,Cookie:cookie}}),{DB,WECHAT_APP_SECRET:wxReady?'mock':undefined,AI:{run:async()=>({choices:[{message:{content:'建议测试'}}]})}})
 if(result.headers.has('set-cookie'))cookie=result.headers.get('set-cookie').split(';')[0]
 return result
}
async function save(path,b,status=200){
 const r=await req(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)})
 assert.equal(r.status,status,await r.text())
}
await save('/login',{password,code})
const page=await(await req('/')).text()
const dom=new JSDOM(page,{url:origin,runScripts:'outside-only'})
const w=dom.window, d=w.document
w.fetch=req;w.scrollTo=()=>{};w.Blob=Blob;w.DecompressionStream=DecompressionStream;w.TextDecoder=TextDecoder
w.HTMLDialogElement.prototype.showModal=function(){this.open=true}
w.HTMLDialogElement.prototype.close=function(){this.open=false}
w.eval(d.querySelector('script').textContent+'\nwindow.test={edit,changePage,load,splitText,more,byId,preview,word}')
const wait=()=>new Promise(ok=>setTimeout(ok,15))
await wait()
const {edit,changePage,load,splitText,more,byId,preview,word}=w.test
assert.match(d.body.innerHTML,/今日教学/)
const click=(act,id)=>{const b=d.querySelector('[data-act="'+act+'"]'+(id?'[data-id="'+id+'"]':''));assert(b,act);b.click()}
async function fill(values){
 const f=d.querySelector('#edit')
 for(const [k,v] of Object.entries(values))f.elements[k].value=v
 f.requestSubmit();await wait()
 assert(!d.querySelector('dialog').open,d.querySelector('#err').textContent)
}
click('new','学生');await fill({title:'示例'})
click('lesson');await fill({title:'道法',start:'08:00',end:'09:00',fee:100})
click('done');await wait();assert.equal(byId(2).data.status,'已完成')
click('feedback');await fill({weak:'复习',work:'练习'})
assert.equal(byId(3).parent,1)
await save('/save',{kind:'课时',title:'冲突',parent:1,data:byId(2).data},409)
changePage('题库');click('add');await fill({title:'测试1',options:'A. 示例',answer:'A'})
d.querySelector('[type=checkbox]').click();click('build')
d.querySelector('#actionForm').requestSubmit();await wait()
await fill({title:'组卷'})
click('print');assert.match(d.querySelector('#sheet').textContent,/测试1/)
click('answers');assert.match(d.querySelector('#sheet').textContent,/答案：A/);click('back')
click('assign');await fill({parent:'1'});click('done');await wait()
assert.equal(byId(6).data.status,'已提交')
click('score');await fill({score:90})
changePage('统计');assert.match(d.querySelector('main').textContent,/90.0%/)
changePage('课表');assert.match(d.querySelector('main').textContent,/08:00/)
assert.equal(splitText('1.题干\nA.选项\n答案：A\n解析：说明\n2.第二题').length,2)
click('schedule')
let f=d.querySelector('#actionForm')
f.elements.raw.value='示例，2026-12-30，10:00，12:00，模拟课'
f.requestSubmit();await wait()
d.querySelector('#actionForm').requestSubmit();await wait()
assert.equal(byId(8).title,'模拟课')
changePage('题库');click('import');await wait()
f=d.querySelector('#actionForm');f.elements.raw.value='1.题干\nA.选项\n答案：A\n解析：说明\n2.第二题'
f.requestSubmit();await wait();d.querySelector('#actionForm').requestSubmit();await wait()
assert.equal(byId(9).data.answer,'A')
assert.equal(byId(10).title,'第二题')
for(const kind of ['首页','学生','课时','作业','反馈','成绩','课表','设置','统计','试卷','题库'])changePage(kind)
assert.match(await word(new Blob([docxFixture()])),/试卷示例/)
await save('/save',{kind:'题库',title:'测试1',data:{options:'A. 示例',points:2}},409)
await save('/archive',{id:4,rev:1,archived:1})
await save('/archive',{id:4,rev:2,archived:0})
changePage('备课');click('add');await fill({title:'准备',note:'要点'})
changePage('题库');await more('wrong','4',byId(4));await fill({parent:1})
assert.equal(byId(12).kind,'错题')
changePage('统计');assert.match(d.querySelector('main').textContent,/待复习错题 · 1/)
changePage('结算')
click('receive');await fill({parent:'1',amount:'90'})
assert.equal(byId(13).kind,'收款')
assert.match(d.querySelector('main').textContent,/10.00/)
click('receive');await fill({parent:'1',amount:'25',method:'退款'})
assert.match(d.querySelector('main').textContent,/35.00/)
click('receive');await fill({parent:'1',amount:'20',period:'2028-02'})
assert.match(d.querySelector('main').textContent,/20.00/)
await save('/save',{kind:'收款',title:'测试',parent:1,data:{date:'2026-12-16',period:'2026-12',amount:'-1',method:'收款'}},400)
changePage('作业')
click('mark')
f=d.querySelector('#actionForm')
f.elements.q0.value='A';f.requestSubmit();await wait()
assert.equal(byId(16).data.score,'2.00')
click('mark')
f=d.querySelector('#actionForm')
f.elements.q0.value='B';f.requestSubmit();await wait()
assert.equal(byId(16).data.score,'0.00')
assert.equal(byId(17),undefined)
changePage('学生');click('report')
assert.match(d.querySelector('#actionForm').elements.report.value,/主要内容/)
click('cancel')
changePage('试卷');click('batchAssign')
f=d.querySelector('#actionForm')
f.elements.pupil.checked=true;f.elements.date.value='2029-01-02';f.requestSubmit();await wait()
assert.equal(byId(17).kind,'作业')
changePage('试卷');click('batchAssign');f=d.querySelector('#actionForm')
f.elements.pupil.checked=true;f.elements.date.value='2029-01-02';f.requestSubmit();await wait()
assert.equal(byId(18),undefined)
changePage('成绩');click('mistakes');await wait()
assert.match(d.querySelector('#msg').textContent,/已收录/)
await save('/assist',{task:'mark',content:'例题',approved:true})
await save('/assist',{task:'mark',content:'例题',approved:false},400)
await save('/helpers',{login:'test01',password,mode:'entry'})
const owner=cookie
await save('/login',{login:'test01',password})
const guest=cookie
assert((await (await req('/list')).json()).every(x=>x.kind==='题库'))
await save('/save',{kind:'学生',title:'forbidden',data:{}},403)
await save('/save',{kind:'题库',title:'新试题',data:{points:'2'}})
await save('/archive',{id:1,archived:1,rev:1},403)
assert.equal((await req('/file?id=1')).status,403)
assert.equal((await req('/mini-admin')).status,403)
assert.equal((await req('/history?id=1')).status,403)
cookie=owner
await save('/helpers',{login:'test01',disable:true})
cookie=guest
assert.equal((await req('/list')).status,401)
cookie=owner
const batch=crypto.randomUUID(), file=Buffer.alloc(9*1024*1024,77),sha=Buffer.from(await crypto.subtle.digest('SHA-256',file)).toString('hex')
for(let i=0;i<12;i++)await save('/part',{batch,n:i,content:file.subarray(i*786432,(i+1)*786432).toString('base64')})
await save('/complete',{batch,count:12,title:'大试卷',data:{file:'sample.pdf',sha,size:file.length}})
assert.deepEqual(Buffer.from(await (await req('/file?id='+db.prepare("select id from records where title='大试卷'").get().id)).arrayBuffer()),file)
await save('/api/v2/mini/login',{code:'abcdef'},503)
assert.equal((await req('/api/v2/mini/me')).status,401)
const wxToken=crypto.randomUUID()
const hash=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(wxToken))).toString('hex')
db.prepare("insert into mini_members(uid,student,enabled) values('one',1,1)").run()
db.prepare("insert into mini_sessions values(?,'one',?)").run(hash,Date.now())
const mini=async(path)=>req('/api/v2/mini/'+path,{headers:{Authorization:'Bearer '+wxToken}})
assert.equal((await (await mini('assignments')).json()).assignments.length,0)
await save('/mini-admin',{record:6,rev:byId(6).rev,publish:true},400)
wxReady=true
await save('/mini-admin',{record:6,rev:byId(6).rev,publish:true})
assert.equal((await (await mini('assignments')).json()).assignments.length,1)
assert.equal((await mini('portal?studentId=999')).status,403)
await save('/mini-admin',{uid:'one'})
assert.equal((await mini('me')).status,401)
const device=crypto.randomUUID().replaceAll('-','').repeat(2)
db.prepare("INSERT INTO excel_device(id,credential) VALUES(1,?)").run(Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(device))).toString('hex'))
const day='2026-12-23'
const row={key:day+'-E',name:'学生甲',date:day,start:'10:00',end:'12:00',flag:'',source:'总课表!E1294'}
const keep={...row,name:'学生乙',key:day+'-F',start:'13:00',end:'15:00'}
const pending={...row,name:'预排',key:day+'-G',flag:'待确认'}
async function feed(items,status=200){
 const response=await req('/schedule-feed',{method:'POST',headers:{Authorization:'Bearer '+device},body:JSON.stringify({mode:'both',since:'2026-12-21',issues:[],items})})
 const result=await response.json()
 assert.equal(response.status,status,JSON.stringify(result));return result
}
assert.equal((await feed([row,keep,pending])).created,2)
assert.equal((await feed([row,keep,pending])).unchanged,true)
assert.equal((await feed([{...row,start:'10:15'},keep,pending])).changed,1)
assert.equal((await feed([keep])).archived,1)
assert.equal((await feed([row,keep])).changed,1)
await feed([],400)
db.prepare("UPDATE records SET rev=rev+1 WHERE fingerprint LIKE 'excel:%-E:%'").run()
assert.equal((await feed([keep])).conflicts,1)
await load();changePage('课表');assert.match(d.querySelector('main').textContent,/Excel 自动同步/)
assert.ok(db.prepare("SELECT count(*) n FROM record_history").get().n>0)
await save('/password',{current:password,next:crypto.randomUUID()})
assert.equal((await req('/list')).status,401)
console.log('PASS UI and API integration')