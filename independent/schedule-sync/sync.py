"""Single-workbook sync. Python 3.10+ on Windows, no dependencies."""
import argparse, ctypes as ct, datetime as dt, hashlib, io, json, os, pathlib, posixpath
import re, secrets, sys, time, urllib.request, urllib.error, zipfile, xml.etree.ElementTree as ET
from ctypes import wintypes as wt

BASE=pathlib.Path(__file__).resolve().parent
URL="https://www.daofazuoye.cn/schedule-feed"
def require(ok, reason):
    if not ok: raise ValueError(reason)
def atomic(path, data):
    t=path.with_suffix('.new')
    t.write_bytes(data)
    os.replace(t,path)
def protect(buf,unlock=False):
    class Blob(ct.Structure):
        _fields_=[('n',wt.DWORD),('p',ct.c_void_p)]
    raw=ct.create_string_buffer(buf)
    src=Blob(len(buf),ct.cast(raw,ct.c_void_p)); dst=Blob()
    fn=ct.windll.crypt32.CryptUnprotectData if unlock else ct.windll.crypt32.CryptProtectData
    if not fn(ct.byref(src),None,None,None,None,1,ct.byref(dst)): raise ct.WinError()
    try:return ct.string_at(dst.p,dst.n)
    finally:ct.windll.kernel32.LocalFree(ct.c_void_p(dst.p))
def secret(create=False):
    p=BASE/'device.bin'
    if create and not p.exists():atomic(p,protect(secrets.token_hex(32).encode()))
    return protect(p.read_bytes(),True)
def sheets(buf):
    with zipfile.ZipFile(io.BytesIO(buf)) as z:
        def xml(path):
            require(z.getinfo(path).file_size<20000000,'sheet too large')
            return ET.fromstring(z.read(path))
        def rich(x):return ''.join(t.text or '' for t in x.findall('.//{*}t')).strip()
        ss=[rich(x) for x in xml('xl/sharedStrings.xml')] if 'xl/sharedStrings.xml' in z.namelist() else []
        book=xml('xl/workbook.xml')
        props=book.find('{*}workbookPr')
        require(props is None or props.get('date1904') not in ['1','true'],'unsupported epoch')
        rel={x.get('Id'):posixpath.normpath(posixpath.join('xl',x.get('Target'))).lstrip('/') for x in xml('xl/_rels/workbook.xml.rels') if x.get('TargetMode')!='External'}
        result={}
        for ref in book.findall('.//{*}sheet'):
            name=ref.get('name').strip()
            if name not in ['总课表','本周课表','课程明细']:continue
            source=rel[next(v for k,v in ref.attrib.items() if k.endswith('}id'))]
            table={}
            for cell in xml(source).findall('.//{*}c'):
                key=cell.get('r')
                raw=cell.findtext('{*}v') or ''
                kind=cell.get('t')
                val=ss[int(raw)] if kind=='s' and raw else rich(cell) if kind=='inlineStr' else raw.strip()
                if kind=='e':val='#ERROR'
                if name=='本周课表' and cell.find('{*}f') is not None and not key.endswith('4'):continue
                if val:table[key]=val
            result[name]=table
        return result
def date(s):
    if re.fullmatch(r'\d{5}(?:\.0+)?',s):return (dt.date(1899,12,30)+dt.timedelta(days=int(float(s)))).isoformat()
    return dt.date.fromisoformat(re.sub('[年/月.]','-',s.replace('日',''))[:10]).isoformat()
def minutes(t):
    if ':' not in t:return round(float(t)*1440)
    a,b=map(int,t.split(':')[:2]);require(0<=a<24 and 0<=b<60,'bad time');return a*60+b
def clock(n):return '%02d:%02d'%divmod(n,60)
def parse(buf,cfg):
    all_sheets=sheets(buf)
    grid=all_sheets['总课表']; detail=all_sheets.get('课程明细',{})
    floor=cfg['since'];mode=cfg['mode']
    require(grid.get('B2')=='日期' and '总课表' in grid.get('A1',''),'unexpected template')
    result=[];issues=[];dur={};ids=set()
    def add(day,slot,name,start,end,flag,source):
        require(0<=start<end<1440 and name and len(name)<=80 and '#' not in name,'invalid lesson')
        require(not re.search(r'\d{7,}|https?://|微信|电话|收款',name),'private field')
        key=day+'-'+slot
        require(key not in ids,'duplicate slot')
        ids.add(key)
        result.append(dict(key=key,date=day,start=clock(start),end=clock(end),name=name,flag=flag,source=source))
    if detail.get('C1')=='日期' and detail.get('J1')=='学生':
        for key in sorted(detail):
            if not re.fullmatch('C[0-9]+',key) or key=='C1':continue
            i=key[1:]
            try:
                day=date(detail[key]);name=detail['J'+i].strip()
                start=minutes(detail['G'+i]);end=minutes(detail['H'+i])
                if 15<=end-start<=360:dur[day,name,start]=end-start
                if mode=='detail' and day>=floor and detail.get('V'+i)!='0':
                    status=detail.get('N'+i,'')
                    add(day,'R'+i,name,start,end,'请假' if status in ['请假','取消','停课'] else '','课程明细!J'+i)
            except (ValueError,KeyError):
                if mode=='detail':issues.append('课程明细!C'+i)
    if mode!='detail':
        cols='DEFGHI';defaults={}
        for col in cols:
            a,b=re.findall(r'\d{1,2}:\d\d',grid[col+'3'].replace('：',':'))
            defaults[col]=(minutes(a),minutes(b)-minutes(a))
        use={}
        for key,v in grid.items():
            if re.fullmatch('B[0-9]+',key) and int(key[1:])>=4:
                day=date(v)
                if day<floor:continue
                require(day not in use,'duplicate date')
                use[day]={c:(grid.get(c+key[1:],''),'总课表!'+c+key[1:]) for c in cols}
        if mode=='both':
            week=all_sheets['本周课表']
            for letter in 'BCDEFGH':
                for n,col in enumerate(cols,5):
                    key=letter+str(n)
                    if key not in week:continue
                    day=date(week[letter+'4'])
                    if day in use:use[day][col]=(week[key],'本周课表!'+key)
        for day,values in use.items():
            for col,(v,source) in values.items():
                s=re.sub(r'\s+',' ',v).strip().replace('：',':').replace('—','-').replace('–','-')
                if s in ('','-','休息','无','空','停课','取消','放假','/'):continue
                try:
                    start,duration=defaults[col]
                    span=re.match(r'^(\d{1,2}:\d{2})(?:\s*[-~至到]\s*(\d{1,2}:\d{2}))?',s)
                    if span:start=minutes(span[1]);s=s[span.end():].strip()
                    hours=re.search(r'(\d+(?:\.\d+)?)\s*(?:h|小时|分钟|min)$',s,re.I)
                    if hours:s=s[:hours.start()].strip()
                    flag='请假' if re.search('请假|取消|停课',s) else '待确认' if re.search('[?？]|预排|待定|暂定',s) else '试听' if '试听' in s else '补课' if '补课' in s else ''
                    name=re.sub(r'[?？]|预排|请假|试听|取消|停课|待定|暂定|补课','',s).strip(' ()（）-')
                    if not name and flag=='请假':continue
                    name=re.sub(r'\s+',' ',name)
                    require(not re.search(r'\d:\d',name),'multiple times')
                    duration=dur.get((day,name,start),duration)
                    if hours:duration=round(float(hours[1])*(1 if hours[0].lower().endswith(('min','分钟')) else 60))
                    end=minutes(span[2]) if span and span[2] else start+duration
                    add(day,col,name,start,end,flag,source)
                except (KeyError,ValueError):issues.append(source)
    require(result,'empty result')
    require(not issues,'unreadable cells: '+','.join(issues[:10]))
    result.sort(key=lambda x:x['key'])
    return dict(items=result,since=floor,mode=mode,issues=issues[:80])
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args):return None
def push(payload):
    req=urllib.request.Request(URL,data=json.dumps(payload,ensure_ascii=False,separators=(',',':')).encode(),headers={'User-Agent':'Zhishi-Sync/1.0','Authorization':'Bearer '+secret().decode(),'Content-Type':'application/json'})
    with urllib.request.build_opener(NoRedirect).open(req,timeout=55) as res:
        data=json.load(res)
        require(data.get('ok') is True,'unexpected response')
        return data
def stat(p):
    st=p.stat()
    return st.st_size,st.st_mtime_ns
def main():
    args=argparse.ArgumentParser()
    args.add_argument('action',choices=['init','inspect','once','watch'])
    action=args.parse_args().action
    if action=='init':print(hashlib.sha256(secret(True)).hexdigest());return
    cfg=json.loads((BASE/'config.json').read_text(encoding='utf-8-sig'))
    p=pathlib.Path(cfg['path'])
    if action=='inspect':
        x=parse(p.read_bytes(),cfg)
        print(len(x['items']),len(set(i['name'] for i in x['items'])),x['issues'][:10],x['items'][0]['date'],x['items'][-1]['date'])
        return
    if action=='watch':
        lock=ct.windll.kernel32.CreateMutexW(None,False,'Local\\ZhishiScheduleSyncV1')
        if not lock or ct.windll.kernel32.GetLastError()==183:return
    done=None;last=0;retry=10
    while True:
        try:
            stamp=stat(p)
            if action=='once' or stamp!=done or time.time()-last>=1800:
                time.sleep(3)
                source=p.read_bytes()
                require(stat(p)==stamp,'save in progress')
                snapshot=parse(source,cfg)
                require(stat(p)==stamp,'file changed')
                outcome=push(snapshot)
                done=stamp;last=time.time();retry=10
                atomic(BASE/'status.json',json.dumps(dict(time=dt.datetime.now().isoformat(),**outcome)).encode())
                if action=='once':print(outcome);return
            time.sleep(8)
        except Exception as e:
            status=dict(time=dt.datetime.now().isoformat(),error=type(e).__name__,hint=str(e)[:240] if isinstance(e,ValueError) else '',code=getattr(e,'code',None))
            if isinstance(e,urllib.error.HTTPError):
                try:status['reason']=str(json.loads(e.read()).get('error',''))[:90]
                except Exception:pass
            atomic(BASE/'status.json',json.dumps(status).encode())
            if action=='once':print(status);sys.exit(1)
            time.sleep(retry);retry=min(retry*2,180)
if __name__=='__main__':main()
