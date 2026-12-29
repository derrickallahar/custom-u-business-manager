import os, json, subprocess
from pathlib import Path
from uuid import uuid4
import flask, fitz, zxingcpp
from PIL import Image
from playwright.sync_api import sync_playwright,expect
import inventory_api
from inventory_rules import validate_inventory
db=subprocess.Popen(['node',str(Path(__file__).with_name('inventory_fixture.mjs'))],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
while True:
    ln=db.stdout.readline()
    assert ln
    if ln.startswith('READY'):break
class Provider:
    role='admin'
    def access(self,token):
        return dict(role='admin' if self.role=='admin' else 'office',user_id='synthetic-'+self.role,email='tester@example.invalid',permissions={'inventory.view':True,'inventory.receive':True,'inventory.issue':self.role=='full'})
    def call(self,path,token,body,limit=0):
        print(json.dumps(dict(path=path,payload=body['payload'],role=self.role)),file=db.stdin,flush=True)
        return db.stdout.readline().encode()
    def inventory(self):
        return validate_inventory(json.loads(self.call('snapshot',None,{'payload':{}})))
provider=Provider()
app=flask.Flask('local_inventory')
@app.get('/api/session')
def get_session():return flask.jsonify(me=provider.access(None))
class Failure(Exception):
    def __init__(self,code,status):self.code=code;self.status=status
@app.errorhandler(Failure)
def fail(exc):return flask.jsonify(error=exc.code),exc.status
inventory_api.install(app,provider,lambda:({'token':'test'},provider.access(None)),True,Path('production_history'),Failure)
client=app.test_client()
origin='https://inventory.example.invalid'
calls=[]; failures=[]; lost=False
def route(r):
    global lost
    req=r.request
    if not req.url.startswith(origin+'/'):return r.abort()
    path=req.url[len(origin):]
    resp=client.open(path,base_url=origin,method=req.method,data=req.post_data,content_type=req.headers.get('content-type'))
    if req.method=='POST':
        calls.append((path,req.post_data_json,resp.status_code))
        if lost and path=='/api/inventory/save':
            lost=False
            assert resp.status_code==200
            return r.abort()
    r.fulfill(status=resp.status_code,body=resp.data,content_type=resp.content_type)
with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'),headless=True)
    page=browser.new_page(viewport=dict(width=1280,height=900))
    page.on("pageerror",lambda exc:failures.append(str(exc)))
    page.route("**/*",route)
    page.set_default_timeout(4500)
    def el(n):return page.locator('#'+n)
    def step(new,view):
        el(new).click()
        expect(el(view)).to_be_visible()
    def fit():
        assert page.evaluate("document.documentElement.scrollWidth<=window.innerWidth")
    def form(q,n='Demo cotton shirt',variant='Black · Large'):
        el('name').fill(n)
        el('variant').fill(variant)
        el('location').fill('Rack 1')
        el('reorder_level').fill('6')
        el('opening-quantity').fill(q)
    page.goto(origin+'/inventory')
    expect(el('new-item')).to_have_text('Add New Item')
    step('new-item','item-form')
    expect(el('create-mode')).to_contain_text('TEST')
    form('1.5')
    el('save-item').click()
    expect(el('status')).to_contain_text('whole number')
    assert not calls
    form('24')
    el('active').uncheck()
    el('save-item').click()
    expect(el('status')).to_contain_text('must be active')
    assert not calls
    el('active').check()
    fit()
    lost=True
    el('save-item').click()
    expect(el('retry')).to_be_enabled()
    page.reload()
    step('retry','summary')
    expect(el('stock')).to_have_text('24 each')
    expect(el('history')).to_contain_text('Opening stock')
    assert len(calls)==2 and calls[0]==calls[1]
    assert len(provider.inventory()['movements'])==1
    barcode=el('item-barcode').inner_text().split()[-1]
    assert barcode.startswith('CU-T-')
    print('PASS desktop: whole count, active check, interrupted save, retry after reload, one receipt',barcode)
    for target,count in [('labels',1),('label-sheet',20)]:
        pdf=client.get(el(target).get_attribute('href'))
        assert pdf.status_code==200
        doc=fitz.open(stream=pdf.data,filetype='pdf')
        assert len(doc)==1
        pix=doc[0].get_pixmap(dpi=300)
        img=Image.frombytes('RGB',[pix.width,pix.height],pix.samples)
        if count==1:
            assert img.size==(900,300)
            scan=zxingcpp.read_barcode(img)
            assert scan and scan.text==barcode
        else:
            for n in range(count):
                x,y=150+1200*(n%2),150+300*(n//2)
                scan=zxingcpp.read_barcode(img.crop((x,y,x+900,y+300)))
                assert scan and scan.text==barcode
        print('PASS decoded all',count,'printed barcode images from',target)
    step('back','list-card')
    el('search').fill(scan.text)
    el('search').press('Enter')
    expect(el('scan-popup')).to_be_visible()
    expect(el('scan-balance')).to_contain_text('24 each')
    page.locator('[data-scan-action="issue"]').click()
    expect(el('movement-kind')).to_have_value('issue')
    expect(el('quantity')).to_be_focused()
    expect(el('summary')).to_be_visible()
    expect(el('stock')).to_have_text('24 each')
    assert len(calls)==2
    el('movement-kind').select_option('issue')
    el('quantity').fill('5')
    el('reason').fill('Fictional print job')
    el('save-movement').click()
    expect(el('stock')).to_have_text('19 each')
    step('edit-item','item-form')
    expect(el('opening-row')).to_be_hidden()
    el('location').fill('Rack 2')
    el('save-item').click()
    expect(el('item-location')).to_contain_text('Rack 2')
    expect(el('item-barcode')).to_contain_text(barcode)
    expect(el('stock')).to_have_text('19 each')
    assert len(provider.inventory()['movements'])==2
    print('PASS barcode lookup, stock issue, audit, edit keeps count and barcode')
    page.set_viewport_size(dict(width=390,height=844))
    step('add-another','item-form');form('12.375','Demo vinyl','54 inch')
    el('kind').select_option('material')
    el('unit').select_option('ft')
    fit()
    step('save-item','summary')
    expect(el('stock')).to_have_text('12.375 ft')
    fit()
    step('back','list-card')
    el('mode').select_option('live')
    expect(el('new-item')).to_have_attribute('href','/inventory/new?mode=live')
    step('new-item','item-form')
    expect(el('create-mode')).to_contain_text('LIVE')
    form('0','Demo empty box','White')
    step('save-item','summary')
    expect(el('stock')).to_have_text('0 each')
    expect(el('history-count')).to_contain_text('0 movements')
    expect(el('item-barcode')).to_contain_text('CU-S-')
    assert len(provider.inventory()['movements'])==3
    print('PASS phone widths, decimal material, mode selection, zero opening quantity')
    provider.role='office'
    page.goto(origin+'/inventory')
    expect(el('list-card')).to_be_visible()
    expect(el('new-item')).to_be_hidden()
    page.goto(origin+'/inventory/new')
    expect(el('status')).to_contain_text('all three inventory permissions')
    expect(el('item-form')).to_be_hidden()
    assert client.post('/api/inventory/save',json=calls[0][1]).status_code==403
    provider.role='full'
    page.goto(origin+'/inventory')
    step('new-item','item-form')
    expect(el('active')).to_be_hidden()
    form('24','Fictional cotton shirt','Blue · Large')
    lost=True
    el('save-item').click()
    expect(el('retry')).to_be_enabled()
    page.reload()
    step('retry','summary')
    expect(el('stock')).to_have_text('24 each')
    expect(el('history-count')).to_contain_text('1 movement · Page 1')
    expect(el('history')).to_contain_text('Opening stock')
    expect(el('edit-item')).to_be_hidden()
    expect(el('add-another')).to_be_visible()
    expect(el('movement-kind').locator('option')).to_have_count(2)
    expect(el('item-barcode')).to_contain_text('CU-T-')
    payload=calls[-1][1]
    assert payload['active'] is True
    assert client.post('/api/inventory/save',json={**payload,'id':str(uuid4()),'active':False,'opening_quantity':'0'}).status_code==403
    edit={'op':'save','id':payload['id'],'is_test':True,'active':True,'data':payload['data'],'version':2}
    assert client.post('/api/inventory/save',json=edit).status_code==403
    count={'op':'move','id':payload['id'],'version':2,'request_id':str(uuid4()),'kind':'count','quantity':'1','reason':'Test correction','reference':'','confirm':True}
    assert client.post('/api/inventory/move',json=count).status_code==403
    el('movement-kind').select_option('receive')
    el('quantity').fill('4')
    el('reason').fill('Fictional delivery')
    el('save-movement').click()
    expect(el('stock')).to_have_text('28 each')
    el('movement-kind').select_option('issue')
    el('quantity').fill('5')
    el('reason').fill('Fictional job')
    el('save-movement').click()
    expect(el('stock')).to_have_text('23 each')
    page.set_viewport_size(dict(width=1280,height=900))
    page.goto(origin+'/inventory?mode=live')
    step('new-item','item-form')
    expect(el('create-mode')).to_contain_text('LIVE')
    form('14.5','Fictional material','Black')
    el('unit').select_option('ft')
    step('save-item','summary')
    expect(el('stock')).to_have_text('14.5 ft')
    expect(el('item-barcode')).to_contain_text('CU-S-')
    step('add-another','item-form')
    expect(el('create-mode')).to_contain_text('LIVE')
    form('1','Fictional material','Red')
    # Changing access while a form is open must stop the save.
    provider.role='office'
    el('save-item').click()
    expect(el('workspace')).to_be_hidden()
    assert calls[-1][2]==403
    provider.role='admin'
    assert len(provider.inventory()['items'])==5
    print('PASS full stock access on phone and desktop, receive, issue, lost responses, edits blocked, role change')
    for q in ('-1','.050','2.5555','x','1e2',True,3):
        assert client.post('/api/inventory/save',json={**calls[0][1],'opening_quantity':q}).status_code==400
    assert not failures, failures
    print('PASS permissions and payload validation. No JS errors.')
    browser.close()
db.stdin.close()
assert db.wait()==0
