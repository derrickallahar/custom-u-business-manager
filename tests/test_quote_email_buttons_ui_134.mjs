import {JSDOM,VirtualConsole} from 'jsdom';import fs from 'node:fs';import assert from 'node:assert/strict';
const token='00000000-0000-4000-8000-000000000000.'+'a'.repeat(64),wait=()=>new Promise(r=>setTimeout(r,25));
const response=data=>({ok:true,status:200,json:async()=>structuredClone(data)});
for(const intent of ['approved','changes_requested','declined','__proto__','invalid',''])for(const closed of [false,true]){
 const errors=[],vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));const dom=new JSDOM(fs.readFileSync('production_history/static/quote-review.html','utf8'),{url:'https://example.invalid/quote-review?response='+intent+'#'+token,runScripts:'outside-only',virtualConsole:vc}),w=dom.window,e=id=>w.document.getElementById(id),calls=[];
 w.URL.createObjectURL=()=> 'blob:fixture';w.URL.revokeObjectURL=()=>{};
 w.fetch=async(url,opt)=>{calls.push({url,body:JSON.parse(opt.body)});return response({data:{number:'1868',quote_version:2,is_test:false,can_respond:!closed,reason:closed?'QUOTE_REVISED':null,response:null,pdf_base64:btoa('%PDF-fixture'),pdf_filename:'CustomU_quote.pdf'}});};
 w.eval(fs.readFileSync('production_history/static/email-signature.js','utf8'));w.eval(fs.readFileSync('production_history/static/quote-review.js','utf8'));await wait();assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/quote-review/view');assert.equal(calls[0].body.token,token);assert.equal(e('confirm').checked,false);
 const expected=!closed&&['approved','changes_requested','declined'].includes(intent)?intent:'';assert.equal(e('decision').value,expected);assert.equal(e('response').hidden,closed);assert.equal(e('comments').required,expected==='changes_requested');
 if(expected==='changes_requested'){assert.equal(w.document.activeElement.id,'comments');assert.match(e('comments-label').textContent,/required/);assert.equal(e('submit').textContent,'Send change request');}
 if(expected&&!closed){e('response').dispatchEvent(new w.Event('submit',{cancelable:true}));await wait();assert.equal(calls.length,1,'Prefilled action must still require explicit name/confirmation');e('confirm').checked=true;e('decision').value='declined';e('decision').dispatchEvent(new w.Event('change'));assert.equal(e('confirm').checked,false);assert.equal(e('comments').required,false);}
 assert.deepEqual(errors,[]);dom.window.close();
}
{
 const dom=new JSDOM(fs.readFileSync('production_history/static/email.html','utf8'),{url:'https://example.invalid/email?kind=quote&id=00000000-0000-4000-8000-000000000000',runScripts:'outside-only'}),w=dom.window,e=id=>w.document.getElementById(id),calls=[];w.URL.createObjectURL=()=> 'blob:pdf';w.URL.revokeObjectURL=()=>{};
 const context={send_allowed:true,configured:true,ready:true,number:'1868',version:2,recipient:'customer@example.invalid',subject:'Quote',message:'Please review',sender:'Custom U',reply_to:'office@example.invalid',test_delivery:false};
 w.fetch=async(url,opt={})=>{calls.push(url);if(url==='/api/session')return response({me:{email:'sender@example.invalid'}});if(url.startsWith('/api/email/context'))return response(context);if(url.startsWith('/api/email/history'))return response({data:[]});if(url==='/api/email/preview')return response({data:{...context,pdf_filename:'CustomU_quote.pdf'},review_token:'fake',pdf_base64:btoa('%PDF-fake'),email_preview:{message:'Please review',actions:['Approve quote','Request changes','Decline quote'].map(label=>({label,background:'#b72030',color:'#ffffff'}))}});throw Error(url);};
 w.eval(fs.readFileSync('production_history/static/email-signature.js','utf8'));w.eval(fs.readFileSync('production_history/static/email.js','utf8'));await wait();e('compose').dispatchEvent(new w.Event('submit',{cancelable:true}));await wait();assert.equal(e('review-response-actions').hidden,false);const buttons=[...e('review-response-actions').querySelectorAll('button')];assert.equal(buttons.length,3);assert.ok(buttons.every(b=>b.disabled));assert.equal(e('review-message').textContent,'Please review');buttons[0].click();assert.ok(!calls.includes('/api/email/send'));e('message').dispatchEvent(new w.Event('input'));assert.equal(e('review-response-actions').hidden,true);assert.equal(e('review-response-actions').childElementCount,0);dom.window.close();
}
console.log('PASS: all email action choices, notes focus/requirement, explicit confirmation, no scanner-triggered response, closed/invalid links, safe pre-send button preview and invalidation.');

{
 const dom=new JSDOM(fs.readFileSync('production_history/static/email.html','utf8'),{url:'https://example.invalid/email?kind=invoice&id=00000000-0000-4000-8000-000000000000',runScripts:'outside-only'}),w=dom.window,e=id=>w.document.getElementById(id),calls=[];
 w.URL.createObjectURL=()=> 'blob:pdf';w.URL.revokeObjectURL=()=>{};
 const revision={document_version:2,ledger_version:1},body='I’ve attached the invoice for your project.';
 const context={send_allowed:true,configured:true,ready:true,number:'1442',version:2,recipient:'john@example.invalid',subject:'Custom U Invoice #1442 for Your Project',message:'Good day John,\n\n'+body,greeting:'Good day John,',invoice_source_revision:revision,sender:'Custom U',reply_to:'office@example.invalid',test_delivery:false};
 w.fetch=async(url,opt={})=>{if(url==='/api/session')return response({me:{email:'sender@example.invalid'}});if(url.startsWith('/api/email/context'))return response(context);if(url.startsWith('/api/email/history'))return response({data:[]});if(url==='/api/email/preview'){const data=JSON.parse(opt.body);calls.push(data);return response({data:{...context,...data,pdf_filename:'CustomU_invoice.pdf'},review_token:'fake',pdf_base64:btoa('%PDF-fake')});}throw Error(url);};
 w.eval(fs.readFileSync('production_history/static/email-signature.js','utf8'));w.eval(fs.readFileSync('production_history/static/email.js','utf8'));await wait();
 const recipient=value=>{e('recipient').value=value;e('recipient').dispatchEvent(new w.Event('input'));};
 assert.equal(e('message').value,context.message);recipient('billing@example.invalid');assert.equal(e('message').value,'Good day,\n\n'+body);
 recipient('JOHN@example.invalid');assert.equal(e('message').value,context.message);
 recipient('john@example.invalid, other@example.invalid');assert.equal(e('message').value,'Good day,\n\n'+body);
 e('message').value='Hello team,\n\n'+body;recipient('john@example.invalid');assert.match(e('message').value,/^Hello team,/);
 e('compose').dispatchEvent(new w.Event('submit',{cancelable:true}));await wait();assert.equal(calls.length,1);assert.deepEqual(calls[0].invoice_source_revision,revision);
 assert.equal(e('review-message').textContent,e('message').value);dom.window.close();
}
console.log('PASS: editable invoice wording, recipient-aware default greeting, and invoice revision passed to preview.');
