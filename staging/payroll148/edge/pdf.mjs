/* Pure renderer: receives only the immutable, employee-safe statement allowlist. */
import regularBytes from './font-regular.mjs';
import boldBytes from './font-bold.mjs';
export async function renderPayslip(s, lib, logoBytes, fontkit) {
 const {PDFDocument,rgb}=lib;
 const doc=await PDFDocument.create();
 doc.registerFontkit(fontkit);
 const decode=b=>Uint8Array.from(atob(b),c=>c.charCodeAt(0));
 // Custom glyph encoding needs one character per glyph for searchable, correctly spaced text.
 const options={features:{liga:false,clig:false,dlig:false,hlig:false}};
 const font=await doc.embedFont(decode(regularBytes),options),bold=await doc.embedFont(decode(boldBytes),options);
 const chars=new Set(font.getCharacterSet());
 for(const text of [s.employee_name,s.staff_id,...s.earnings.map(x=>x.name),...s.deductions.map(x=>x.name),...s.reimbursements.map(x=>x.name)])if([...text].some(c=>!chars.has(c.codePointAt(0))))throw Error('UNSUPPORTED_PDF_CHARACTER_USE_PRIVATE_PRINT');
 const logo=await doc.embedPng(logoBytes),ink=rgb(.10,.12,.16),muted=rgb(.36,.39,.43),red=rgb(.73,.09,.17),pale=rgb(.96,.97,.98);
 const pages=[]; let page,y;
 const money=n=>'B$ '+Number(n).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
 const date=v=>new Date(v+'T12:00:00Z').toLocaleDateString('en-GB',{day:'2-digit',month:'short',year:'numeric',timeZone:'UTC'});
 const txt=(t,x,yy,size=10,f=font,color=ink)=>page.drawText(String(t),{x,y:yy,size,font:f,color});
 const right=(t,yy,size=10,f=font)=>txt(t,568-f.widthOfTextAtSize(String(t),size),yy,size,f);
 const wrap=(value,width,size=10,f=font)=>{
  const out=[];let line='';
  for(const word of String(value).replace(/[\r\n\t]+/g,' ').split(' ')){
   if(f.widthOfTextAtSize(word,size)>width){if(line){out.push(line);line='';}let part='';for(const c of word){if(f.widthOfTextAtSize(part+c,size)>width){out.push(part);part='';}part+=c;}line=part;}
   else if(f.widthOfTextAtSize(line?line+' '+word:word,size)>width){out.push(line);line=word;}else line+=(line?' ':'')+word;
  }
  if(line)out.push(line);return out;
 };
 const newPage=()=>{
  page=doc.addPage([612,792]);pages.push(page);
  page.drawRectangle({x:0,y:768,width:612,height:24,color:red});txt('STAGING PREVIEW  /  FICTIONAL PAYROLL',44,776,8,bold,rgb(1,1,1));
  if(pages.length>1){const scale=Math.min(100/logo.width,35/logo.height);page.drawImage(logo,{x:44,y:720,width:logo.width*scale,height:logo.height*scale});right('PAYSLIP - CONTINUED',739,13,bold);right(s.payslip_number,720,9);page.drawLine({start:{x:44,y:704},end:{x:568,y:704},thickness:1,color:red});y=684;return;}
  const scale=Math.min(138/logo.width,48/logo.height);page.drawImage(logo,{x:44,y:704,width:logo.width*scale,height:logo.height*scale});
  txt('Custom U',44,692,10,bold);txt('Create Your Vision',44,676,9,font,muted);
  right(s.voided?'VOID PAYSLIP':'PAYSLIP',726,23,bold);right(s.payslip_number,705,10);right(s.voided?'Voided original - not a current payment':'Private employee statement',688,9);
  page.drawLine({start:{x:44,y:660},end:{x:568,y:660},thickness:1,color:red});y=640;
 };
 const room=h=>{if(y-h<65)newPage();};
 const section=t=>{room(44);y-=6;page.drawRectangle({x:44,y:y-7,width:524,height:21,color:pale});txt(t.toUpperCase(),52,y,9,bold);y-=23;};
 const row=(label,amount,strong=false)=>{const lines=wrap(label,390,10,strong?bold:font);room(lines.length*14+8);for(const [i,l] of lines.entries())txt(l,52,y-i*14,10,strong?bold:font);right(money(amount),y,10,strong?bold:font);y-=lines.length*14+4;};
 newPage();
 const names=wrap(s.employee_name,510,14,bold);for(const l of names){txt(l,44,y,14,bold);y-=18;}
 txt('Staff ID: '+s.staff_id,44,y,10);y-=20;
 txt('Pay period',44,y,9,font,muted);txt('Actual payment date',350,y,9,font,muted);y-=16;
 txt(date(s.period_start)+' - '+date(s.period_end),44,y,11,bold);txt(date(s.payment_date),350,y,11,bold);y-=20;
 section('Hours and wage rates');
 txt('Base hours paid',52,y);txt(String(s.paid_hours)+' hours',222,y);right(money(s.base_rate)+(s.pay_basis==='salary'?' / pay period':' / hour'),y);y-=19;
 if(Number(s.overtime_hours)>0){txt('Overtime hours paid',52,y);txt(String(s.overtime_hours)+' hours',222,y);right(money(s.overtime_rate)+' / hour',y);y-=19;}
 section('Earnings');for(const l of s.earnings)row(l.name,l.amount);row('Gross earnings',s.gross,true);
 section('Employee deductions');for(const l of s.deductions)row(l.name,l.amount);row('Total employee deductions',s.total_deductions,true);row('Net wages',s.net,true);
 if(s.reimbursements.length){section('Reimbursements (separate from wages)');for(const l of s.reimbursements)row(l.name,l.amount);row('Total reimbursement',s.reimbursement,true);}
 room(166);y-=8;page.drawRectangle({x:44,y:y-29,width:524,height:48,color:red});txt('ACTUAL TOTAL PAID',56,y-10,11,bold,rgb(1,1,1));const paid=money(s.actual_paid);txt(paid,554-bold.widthOfTextAtSize(paid,19),y-13,19,bold,rgb(1,1,1));y-=52;
 txt('Net wages + reimbursement = actual total paid',52,y,9,font,muted);y-=20;
 txt('Employer contribution: NIB '+money(s.employer_nib),52,y,10);y-=15;txt('Paid by the employer; not deducted from employee wages.',52,y,9,font,muted);y-=20;
 section('Year to date - verified payroll records');
 const labels=['Gross earnings','Employee NIB','Net wages'],keys=['gross','employee_nib','net'];
 for(let i=0;i<3;i++){txt(labels[i],52+i*174,y,9,font,muted);txt(money(s.ytd[keys[i]]),52+i*174,y-18,12,bold);}y-=40;
 for(const [i,p] of pages.entries()){
  p.drawLine({start:{x:44,y:43},end:{x:568,y:43},thickness:.5,color:muted});
  p.drawText('Confidential - fictional staging statement. No payment was made.',{x:44,y:29,size:8,font,color:muted});
  p.drawText(`${i+1} / ${pages.length}`,{x:540,y:29,size:8,font,color:muted});
 }
 doc.setTitle('Custom U Payslip '+s.payslip_number);doc.setAuthor('Custom U');doc.setSubject('Fictional staging payslip');
 return doc.save();
}
