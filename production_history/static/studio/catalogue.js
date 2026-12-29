/* This renderer is also embedded in offline catalogues. It gets customer-facing
   fields and flattened previews only. Prices are recalculated on return. */
'use strict';
function clientCatalogue(root,doc,actions={}){
  const el=(tag,cls='',txt='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=txt;return n};
  const div=(cls,txt)=>el('div',cls,txt);
  const button=(label,fn,cls='')=>{const b=el('button',cls,label);b.type='button';b.onclick=fn;return b};
  const qty=q=>Number.isInteger(q)&&q>=1&&q<=10000;
  const money=n=>'B$'+(n/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
  const groups=new Map();
  const data=doc.items;
  for(const row of data){
    if(!groups.has(row.group))groups.set(row.group,{variants:[],item:row,count:50,select:true});
    groups.get(row.group).variants.push(row);
  }
  const all=[...groups.values()];
  const unit=(r,q)=>r.rates.filter(([min])=>q>=min).at(-1)[1];
  function showPhoto(img,r){
    // No data: source exception on the hosted application. The offline file has no network access.
    if (!document.body.dataset.mode) { img.src=r.photo;return; }
    const bytes=Uint8Array.from(atob(r.photo.split(',')[1]),c=>c.charCodeAt(0));
    const url=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}));
    const release=()=>URL.revokeObjectURL(url);
    img.addEventListener('load',release,{once:true});img.addEventListener('error',release,{once:true});
    img.src=url;
  }
  const preview=r=>{const img=el('img');img.alt=r.name+' · '+r.colour+' · '+r.finish;showPhoto(img,r);return img};
  const calc=g=>{
    const r=g.item,q=g.count,price=unit(r,q),net=q*price,tax=Math.floor((net*r.vat+5000)/10000);
    return {r,q,price,net,tax};
  };
  const selected=()=>all.filter(g=>g.select).map(calc);
  const selection=()=>({version:1,revision:doc.revision,lines:selected().map(l=>({id:l.r.id,quantity:l.q}))});
  const sums=()=>selected().reduce((s,l)=>({net:s.net+l.net,tax:s.tax+l.tax}),{net:0,tax:0});
  const download=()=>{
    const u=URL.createObjectURL(new Blob([JSON.stringify(selection())],{type:'application/json'}));
    const a=el('a');a.href=u;a.download='Custom-U-Selection-'+doc.revision.slice(0,8)+'.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(u),6000);
  };
  const top=(quote)=>{
    root.className='reader';root.replaceChildren();
    const header=div('cover'),intro=div(''),brand=div('mark');
    const mark=document.querySelector('#cu-brand');
    if(mark)brand.append(mark.content.cloneNode(true));
    intro.append(div('eyebrow',doc.client+' · '+(quote?'Draft quote':'Product catalogue')),el('h1','',doc.title));
    if(doc.intro&&!quote)intro.append(el('p','',doc.intro));
    header.append(intro,brand);root.append(header);
  };
  function quote(){
    const lines=selected();
    if(!lines.length||!lines.every(l=>qty(l.q)))throw Error('Choose at least one product and enter whole quantities from 1 to 10,000.');
    top(true);
    const body=div('quote-main');
    for(const {r,q,price,net} of lines){
      const row=div('quote-row'),label=div(''),amount=div('');
      label.append(el('h3','',r.name),div('',r.colour+' · '+r.finish+' · '+r.placement),div('subtext','VAT '+(r.vat/100).toFixed(2)+'%'));
      amount.append(el('span','',q+' × '+money(price)),el('strong','',money(net)));
      row.append(preview(r),label,amount);body.append(row);
    }
    const sum=div('sum'),{net,tax}=sums();
    for(const [label,value] of [['Subtotal',net],['VAT',tax],['Total in BSD',net+tax]]){
      const row=div('split');row.append(el('span','',label),el('strong','',money(value)));sum.append(row);
    }
    const note=div('subtext','Staff review and final artwork approval pending. No order has been placed.');
    note.setAttribute('role','status');
    body.append(sum,note);root.append(body);
    const footer=div('split reader-foot'),buttons=div('actions wrap');
    const save=button('Save selection',download);
    buttons.append(button('Print / PDF',()=>window.print()),save);
    if(actions.submit){
      const submit=button(actions.label,async()=>{
        submit.disabled=true;
        try{
          const result=await actions.submit(selection());
          if(result?.url){
            const link=el('a','', 'Open unsaved quote →');
            link.href=result.url;link.target='_blank';link.rel='noopener';submit.replaceWith(link);
            note.textContent='Review the selection in Quotes. Choose the customer and save there.';
          }else{note.textContent=result;submit.textContent='Selection recorded';}
        }
        catch(e){note.textContent=e.message;submit.disabled=false}
      },'primary');buttons.append(submit);
    }else save.className='primary';
    if(!actions.locked)footer.append(button('← Edit choices',browse));footer.append(buttons);root.append(footer);
    root.scrollIntoView({block:'start'});
  }
  function browse(){
    top(false);
    const controls=div('split catalogue-tools'),quick=div('line'),grid=div('catalogue-grid');
    quick.append(el('b','','Quantity for all'));
    const shortcuts=[];
    for(const n of [25,50,100]){
      const b=button(String(n),()=>{all.forEach(g=>{g.count=n;g.input.value=n});refresh()});quick.append(b);shortcuts.push([b,n]);
    }
    const toggle=button('Clear selection',()=>{const next=!all.every(g=>g.select);all.forEach(g=>g.box.checked=g.select=next);refresh()});
    controls.append(quick,toggle);root.append(controls);
    const footer=div('reader-foot split'),totals=div(''),next=button('Review draft quote →',quote,'primary');
    totals.setAttribute('aria-live','polite');
    const buttons=div('actions wrap');buttons.append(button('Print / PDF',()=>window.print()),next);
    footer.append(totals,buttons);
    function refresh(){
      for(const g of all){
        const r=g.item;
        g.card.classList.toggle('selected',g.select);
        g.valid=qty(g.count);
        g.input.setCustomValidity(g.valid?'':'Enter a whole quantity from 1 to 10,000.');
        g.input.setAttribute('aria-invalid',String(!g.valid));
        const cost=g.valid?unit(r,g.count):0;
        g.cost.textContent=g.valid?money(cost)+' each':'Check quantity';
        g.detail.textContent=r.colour+' · '+r.finish+' · '+r.placement;
        g.tiers.textContent=r.rates.map(([m,n])=>m+'+  '+money(n)).join('   /   ');
        g.box.parentElement.dataset.qty=g.select?'Qty '+g.count:'Option';
        g.total.textContent=g.valid?money(cost*g.count)+' before VAT':'Use 1–10,000 whole items';
        g.desc.textContent=r.desc;
      }
      const group=all.filter(g=>g.select);
      for(const [b,q] of shortcuts)b.setAttribute('aria-pressed',String(all.every(g=>g.count===q)));
      toggle.textContent=group.length===all.length?'Clear selection':'Select all';
      const good=group.length&&group.every(g=>g.valid);
      next.disabled=!good;
      totals.replaceChildren();
      if(good){
        const {net,tax}=sums();
        totals.append(div('subtext',group.length+' selected · '+money(net)+' + '+money(tax)+' VAT'),el('strong','',money(net+tax)+' incl. VAT'));
      }else totals.textContent=group.length?'Check quantities for the selected products.':'Choose a product to see the total.';
    }
    for(const g of all){
      const r=g.item,card=el('article','offer'),body=div('offer-body'),header=el('label','check'),box=el('input');
      box.type='checkbox';box.checked=g.select;box.onchange=()=>{g.select=box.checked;refresh()};
      const name=el('h2','',r.name);header.append(box,name);
      const photo=preview(r);card.append(photo);
      const detail=div('subtext'),desc=el('p','');body.append(header,detail);
      if(g.variants.length>1){
        const choose=el('select','hideprint');choose.setAttribute('aria-label','Option for '+r.name);
        for(const v of g.variants)choose.add(new Option(v.colour+' · '+v.finish+' · '+v.placement,v.id));
        choose.value=r.id;
        function pickVariant(v){
          choose.value=v.id;g.item=v;name.textContent=v.name;
          showPhoto(photo,v);photo.alt=v.name+' · '+v.colour+' · '+v.finish;
          refresh();
        }
        choose.onchange=()=>pickVariant(g.variants.find(i=>i.id===choose.value));
        const compare=button('Compare options',()=>{
          if(!qty(g.count)){g.input.reportValidity();return}
          const dialog=el('dialog','compare'),title=div('split'),variants=div('variants');
          dialog.setAttribute('aria-label','Compare options for '+g.item.name);
          title.append(el('h2','','Compare options'),button('Close',()=>dialog.close(),'slim'));
          dialog.append(title,div('subtext',g.count+' units · Unit prices before VAT'),variants);
          for(const v of g.variants){
            const {price,net,tax}=calc({item:v,count:g.count});
            const selected=v===g.item&&g.select;
            const option=div('variant');
            const pick=button(selected?'Selected':'Choose this option',()=>{
              g.select=g.box.checked=true;pickVariant(v);dialog.close();
            },selected?'primary':'');
            pick.setAttribute('aria-pressed',String(selected));
            option.append(preview(v),el('b','',v.name),div('subtext',v.colour+' · '+v.finish+' · '+v.placement),
              el('strong','',money(price)+' each'),div('subtext',money(net+tax)+' incl. VAT'),pick);
            variants.append(option);
          }
          dialog.onclose=()=>dialog.remove();
          root.append(dialog);dialog.showModal();
        },'slim');
        body.append(choose,compare);
      }
      const row=div('split'),cost=el('strong'),input=el('input'),label=el('label','line','Qty');
      Object.assign(input,{type:'number',min:'1',max:'10000',step:'1',value:g.count});input.setAttribute('aria-label','Quantity for '+r.name);
      input.oninput=()=>{g.count=input.valueAsNumber;refresh()};
      label.append(input);row.append(cost,label);
      const tiers=div('subtext'),total=div('subtext');
      body.append(desc,row,tiers,total);card.append(body);grid.append(card);
      Object.assign(g,{card,box,input,detail,desc,cost,tiers,total});
    }
    root.append(grid,footer,div('reader-note','BSD prices per unit before VAT. Confirm colour, availability, sizing and artwork before production. · '+doc.revision.slice(0,8)));
    refresh();
  }
  function load(selection){
    const invalid=()=>{throw Error('This selection is invalid or belongs to a different revision. Use the matching saved project.')};
    if(selection?.revision!==doc.revision||selection?.version!==1||!Array.isArray(selection.lines)||!selection.lines.length||selection.lines.length>all.length)invalid();
    const picks=new Map();
    for(const v of selection.lines){
      const r=data.find(row=>row.id===v?.id);
      if(!r||picks.has(r.group)||!qty(v.quantity))invalid();
      picks.set(r.group,{item:r,count:v.quantity});
    }
    for(const g of all){
      const p=picks.get(g.item.group);g.select=!!p;if(p)Object.assign(g,p);
    }
    quote();
  }
  if(actions.locked)load(actions.locked);else browse();
  return {load,selection,sums};
}
if(document.body.dataset.mode==='review'){
  (async()=>{
    const host=document.getElementById('catalogue'),secret=location.hash.slice(1);
    if(!/^[a-zA-Z0-9_-]{40,55}$/.test(secret)){host.textContent='This review link is incomplete.';return}
    const call=async(op,extra={})=>{
      const res=await fetch('/studio/review/'+op,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret,...extra}),cache:'no-store',credentials:'omit'});
      if(!res.ok)throw Error('This link is unavailable or expired. Ask for a new review link.');
      return res.json()
    };
    try{
      const doc=await call('open');
      clientCatalogue(host,doc,{label:'Return selection',submit:async selection=>{
        await call('choose',{selection});return 'Your selection was recorded for staff review. No order or email was created.';
      }});
    }catch(e){host.textContent=e.message}
  })();
}
