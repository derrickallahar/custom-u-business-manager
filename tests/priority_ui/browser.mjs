// Run with Node and playwright. Every URL, including session and queue, is mocked.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const { chromium } = createRequire(import.meta.url)('playwright');
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH || undefined});
try {
  const page = await browser.newPage({viewport:{width:1180,height:950},timezoneId:'Asia/Tokyo'});
  page.setDefaultTimeout(3500);
  const errors = [], writes = [];
  page.on('pageerror',e=>errors.push(e.message));
  const staff = [{id:'prod',label:'Operator',role:'production'},{id:'checker',label:'Office',role:'assistant'},{id:'mgr',label:'Supervisor',role:'manager'}];
  let actor = 'mgr', deny=false, conflict=false;
  const item = {id:'test-job',title:'Example <img src=x onerror=alert(1)>',number:'DEMO-1',phase:'design',status:'planning',
    version:0,job_version:8,state:'unassigned',job_due_date:'2027-01-19',job_instructions:'Check print size and finish.'};
  const select = (id,value)=>page.selectOption('#'+id,value);
  const click = id=>page.click('#'+id);
  const open = () => page.click('#rows button');
  const enter = (id,value)=>page.fill('#'+id,value);
  const visible = id=>page.isVisible('#'+id);
  const isOpen = () => page.waitForSelector('#editor[open]');
  const refreshed = () => page.waitForSelector('#rows button');
  const refresh = async()=>{await click('refresh'); await refreshed();};
  const submit = async()=>{
    await enter('note','Checked the special finish');
    await click('save');
    await page.waitForSelector('#editor[open]',{state:'hidden'});
    await refreshed();
  };
  await page.route('**/*', async route=>{
    const request=route.request();
    const url=new URL(request.url());
    assert.equal(url.origin,'https://queue.invalid');
    if (url.pathname==='/api/priority') {
      assert.equal(request.method(),'POST');
      const body=request.postDataJSON();
      if (deny) return route.fulfill({status:403,json:{error:'ACCESS_DENIED'}});
      if (body.op==='list') return route.fulfill({json:{data:[item],total:1,user_id:actor,
        can_progress:actor!=='checker',admin:actor==='mgr',staff:actor==='mgr'?staff:[]}});
      if (body.op==='history') return route.fulfill({json:{data:[{at:'2027-01-15T10:30Z',actor:'mgr',op:'plan',note:'Initial note'}]}});
      writes.push(body);
      if(conflict) return route.fulfill({status:409,json:{error:'VERSION_CONFLICT'}});
      item.version++;
      if(body.op==='plan') Object.assign(item,{state:'ready',next:true,owner_id:body.owner_id,assistant_id:body.assistant_id,
        priority:body.priority,due_at:body.due_at,instructions:body.instructions});
      if(body.op==='start') Object.assign(item,{state:'active',next:false});
      await new Promise(r=>setTimeout(r,125));
      return route.fulfill({json:{ok:true}});
    }
    const files = {'/priority':'html','/priority.js':'js','/priority.css':'css'};
    const kind=files[url.pathname];
    if(!kind)return route.abort();
    return route.fulfill({body:await readFile(new URL('../../production_history/static/priority.'+kind,import.meta.url)),
      contentType:kind==='js'?'text/javascript':'text/'+kind+'; charset=utf-8'});
  });
  await page.goto('https://queue.invalid/priority');
  await refreshed();
  assert.equal(await page.locator('#mode').inputValue(),'test');
  assert.equal(await page.getAttribute('#performance-link','href'),'/hr/reports?mode=test');
  assert.equal(await page.locator('img').count(),0);
  await open();
  await isOpen();
  assert.ok(await visible('plan-fields'));
  await select('owner','prod');
  await select('assistant','checker');
  await enter('rank','40');
  await enter('due','2027-07-12T14:00');
  await page.check('#confirm');
  await submit();
  assert.deepEqual(writes[0],{op:'plan',is_test:true,id:'test-job',version:0,job_version:8,
    note:'Checked the special finish',priority:40,due_at:'2027-07-12T18:00:00.000Z',owner_id:'prod',assistant_id:'checker',
    cover_id:null,complexity:'none',instructions:'Check print size and finish.'});
  await open();
  await page.click('#trail summary');
  await page.getByText(/Initial note/).waitFor();
  await select('action','rank');
  await enter('rank','2');
  await enter('note','Production change');
  conflict=true;
  await click('save');
  await page.getByText(/Another person updated/).waitFor();
  assert.equal(await page.inputValue('#note'),'Production change');
  assert.equal(writes[1].version,1);
  assert.equal(writes[1].priority,2);
  assert.equal(writes[1].owner_id,undefined);
  conflict=false;
  page.once('dialog',d=>d.accept());
  await click('reload');
  actor='prod';
  await refresh();
  await open();
  assert.equal(await page.inputValue('#action'),'start');
  assert.ok(!(await visible('rank-fields')));
  assert.equal(await page.locator('#action option[value="rank"]').count(),0);
  await select('documented','yes');
  await enter('note','Production instructions checked');
  await page.evaluate(()=>{document.getElementById('save').click();document.getElementById('save').click();});
  await page.waitForSelector('#editor[open]',{state:'hidden'});
  await refreshed();
  assert.equal(writes.length,3);
  assert.equal(writes[2].documented,true);
  actor='checker';
  Object.assign(item,{phase:'qc',state:'checking',can_sign:'assistant',can_reject:true,checks:{production:{actor:'prod',at:'2027-01-18T15:00:00Z'}}});
  await page.setViewportSize({width:375,height:810});
  await select('mode','live');
  await refreshed();
  assert.equal(await page.getAttribute('#performance-link','href'),'/hr/reports?mode=live');
  await open();
  assert.equal(await page.inputValue('#action'),'sign');
  await enter('note','Count and finish verified');
  await click('save');
  assert.equal(writes.length,3);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth && document.getElementById('editor').scrollWidth <= document.getElementById('editor').clientWidth),true);
  await page.check('#confirm');
  await submit();
  assert.equal(writes.at(-1).op,'sign');
  assert.equal(writes.at(-1).is_test,false);
  assert.equal(writes.at(-1).confirm,true);
  await open();
  await select('action','reject');
  assert.ok(!(await visible('missed')));
  await click('close');
  actor='mgr';
  await refresh();
  await open();
  await select('action','reject');
  assert.equal(await page.inputValue('#missed'),'');
  await select('missed','production');
  await page.check('#confirm');
  await submit();
  assert.equal(writes.at(-1).missed_check,'production');
  Object.assign(item,{phase:'qc',state:'ready',complexity:'none',first_handoff_at:'2027-01-18T14:59:00Z',
    handoff_at:null,proof_at:null,can_sign:null,can_reject:false});
  await refresh();
  await open();
  await select('action','plan');
  assert.equal(await page.isDisabled('#owner'),true);
  assert.equal(await page.isDisabled('#complexity'),true);
  await click('close');
  Object.assign(item,{phase:'design',state:'blocked',complexity:'simple',first_handoff_at:null});
  await refresh();
  await open();
  await select('action','resume');
  assert.equal(await page.isChecked('#pause'),false);
  await page.check('#pause');
  await submit();
  assert.equal(writes.at(-1).approve_pause,true);
  assert.equal(writes.at(-1).missed_check,undefined);
  deny=true;
  await click('refresh');
  await page.getByText(/Access unavailable/).waitFor();
  assert.equal(await page.locator('#rows > *').count(),0);
  assert.equal(await visible('workspace'),false);
  assert.deepEqual(errors,[]);
  console.log('PASS queue UI, Nassau deadlines, role controls, sign-off, version conflicts, double submit, mode, mobile, XSS and revoked access.');
} finally {
  await browser.close();
}
