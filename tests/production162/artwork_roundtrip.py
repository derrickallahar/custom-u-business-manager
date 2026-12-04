"""Exercise the actual artwork export and codecs with fictional bytes only."""
import copy
import hashlib
import importlib
import io
import json
from pathlib import Path
import sys
from types import SimpleNamespace
import zipfile

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE.parents[1] / 'production_history'))
class Response:
    def __init__(self, data): self.data, self.headers = data, {}
class FakeApp:
    def __init__(self): self.routes = {}
    def bind(self,method,path):
        def decorator(handler): self.routes[method,path]=handler;return handler
        return decorator
    def get(self,path): return self.bind('GET',path)
    def post(self,path): return self.bind('POST',path)
class Failure(Exception):
    def __init__(self,code,status=503): self.code,self.status=code,status

PASSWORD='Local Fictional Archive Fixture 162 Only'
sys.modules['flask']=SimpleNamespace(request=SimpleNamespace(get_json=lambda:{'passphrase':PASSWORD}),jsonify=Response,make_response=Response)
from artwork_api import install
from artwork_codec import decrypt as artwork_decrypt
from workspace_codec import decrypt, encrypt, parse

JOB='16200000-0000-4000-8000-000000000020'
F1='16200000-0000-4000-8000-000000000021'
F2='16200000-0000-4000-8000-000000000022'
def fixture_state():
    assets={F1:b'%PDF-1.4\nFictional unapproved v1\n%%EOF',F2:b'%PDF-1.4\nFictional approved v2\n%%EOF'}
    files=[]
    for v,(fid,data) in enumerate(assets.items(),1):
        files.append(dict(id=fid,job_id=JOB,status='stored',filename='proof.pdf',
                          version=v,object_path=f'{JOB}/{fid}',size_bytes=len(data),sha256=hashlib.sha256(data).hexdigest()))
    head={'job_id':JOB,'approved_id':F2,'revision':2}
    source={'title':'Fictional proof route','workflow_162':{'phase':'release','proof':{'id':F2,'revision':2}}}
    job={'id':JOB,'is_test':True,'quote_id':None,'status':'planning','version':4,'source':source}
    events=[{'job_id':JOB,'operation':'transition','after_record':job}]
    audits=[{'job_id':JOB,'id':F2,'operation':'approve','revision':2}]
    return assets,files,head,job,events,audits

original,files,head,job,events,audits=fixture_state()
class Provider:
    def __init__(self): self.role='admin';self.store={f'{JOB}/{k}':v for k,v in original.items()}; self.reads=0; self.changing=False; self.list_calls=0
    def access(self,token): return {'role':self.role,'permissions':{}}
    def call(self,path,token,params,limit):
        p=params['payload']; assert p['job_id']==JOB
        if p['op']=='list':
            self.list_calls+=1
            h={**head,'revision':head['revision']+1} if self.changing and self.list_calls==2 else head
            return json.dumps({'job':job,'head':h,'files':files,'audit':audits})
        if p['op']=='get':return json.dumps({'data':next(f for f in files if f['id']==p['id'])})
        raise AssertionError(p)
    def artwork_blob(self,path,token): self.reads+=1;return self.store[path]

def prepare(provider):
    app=FakeApp()
    def session():
        if not provider.role: raise Failure('LOGIN_REQUIRED',401)
        return {'token':'fixture-token'},provider.access('fixture-token')
    install(app,provider,session,True,BASE,Failure)
    return app.routes

def must_raise(fn,code):
    try:fn()
    except (Failure,ValueError) as e: assert getattr(e,'code',str(e))==code,(e,code)
    else: raise AssertionError(code)

p=Provider()
routes=prepare(p)
out=routes['POST','/api/artwork/<job>/backup'](JOB)
assert 'attachment' in out.headers['Content-Disposition'] and '.cuart' in out.headers['Content-Disposition']
assert p.reads==2 and original[F2] not in out.data
must_raise(lambda:artwork_decrypt(out.data,'Wrong Fictional Password'), 'WRONG_PASSPHRASE_OR_DAMAGED_BACKUP')
broken=out.data[:-1]+bytes([out.data[-1]^1])
must_raise(lambda:artwork_decrypt(broken,PASSWORD),'WRONG_PASSPHRASE_OR_DAMAGED_BACKUP')
# Separate empty in-memory restore destination reproduces both archived versions and metadata.
restored={}
with zipfile.ZipFile(io.BytesIO(artwork_decrypt(out.data,PASSWORD))) as z:
    archive=json.loads(z.read('manifest.json'))
    assert archive['format']=='custom-u-artwork-bundle-104'
    for f in archive['files']:
        raw=z.read('files/'+f['id']+'.'+f['filename'].split('.')[-1])
        assert len(raw)==f['size_bytes'] and hashlib.sha256(raw).hexdigest()==f['sha256']
        restored[f['object_path']]=raw
    assert restored==p.store
workspace={'jobs':[job],'job_audit':events,'artwork_files':files,'artwork_heads':[head],'artwork_audit':audits}
rebuilt=parse(decrypt(encrypt(json.dumps(workspace).encode(),PASSWORD),PASSWORD))
assert rebuilt['jobs'][0]['quote_id'] is None and rebuilt['jobs'][0]['is_test']
assert rebuilt['jobs'][0]['source']['workflow_162']['proof']=={'id':archive['head']['approved_id'],'revision':archive['head']['revision']}
assert restored[f'{JOB}/{archive["head"]["approved_id"]}']==original[F2]
assert rebuilt['job_audit'][0]['operation']=='transition' and archive['audit'][0]['operation']=='approve'
restored_provider=Provider();restored_provider.store=copy.deepcopy(restored)
restored_routes=prepare(restored_provider)
assert restored_routes['GET','/api/artwork/<job>/<ident>/download'](JOB,F2).data==original[F2]
for role,code in [('office','ACCESS_DENIED'),(None,'LOGIN_REQUIRED')]:
    denied=Provider();denied.role=role
    must_raise(lambda:prepare(denied)['POST','/api/artwork/<job>/backup'](JOB),code)
    assert denied.reads==0
changed=Provider();changed.changing=True
must_raise(lambda:prepare(changed)['POST','/api/artwork/<job>/backup'](JOB),'BACKUP_CHANGED_RETRY')
corrupt=Provider();corrupt.store[f'{JOB}/{F2}']=b'wrong payload'
must_raise(lambda:prepare(corrupt)['POST','/api/artwork/<job>/backup'](JOB),'FILE_INTEGRITY_FAILED')
print('Passed existing encrypted artwork export, paired job metadata, isolated exact-byte restore, current approval, corruption checks and administrator access.')
