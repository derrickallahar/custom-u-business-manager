'use strict';
(() => {
  const $=id=>document.getElementById(id), M=window.StudioModels;
  const hosted=document.body.dataset.mode==='hosted';
  const uid=()=>crypto.randomUUID(), byID=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const products={
    tumbler:['20 oz tumbler','Insulated stainless steel with a slide lid.','Silver engraving','Front',2600,2350,2200],
    journal:['A5 journal','Soft-touch cover with an elastic closure.','UV print','Cover centre',1550,1400,1250],
    cap:['Classic cap','Structured six-panel cap with curved peak.','Embroidery','Front panel',1850,1650,1500],
    shirt:['Crew neck tee','Short sleeve crew neck. Sizes confirmed separately.','DTF print','Centre chest',2000,1850,1600],
    tote:['Canvas tote','Cotton canvas with reinforced handles.','DTF print','Front',1400,1250,1100],
    photo:['Custom product','Sample item. Confirm size and finish.','UV print','Front',0,0,0]
  };
  const finishes=['UV print','Silver engraving','Dark engraving','Embroidery','DTF print','Gold foil','White ink'];
  const sliders={scale:['Logo size',5,145,'%'],x:['Horizontal',-50,50,'%'],y:['Vertical',-50,50,'%'],angle:['Angle',-180,180,'°'],curve:['Curvature',0,100,'%'],slant:['Tilt',-55,55,'%'],taper:['Perspective',-70,70,'%'],light:['Lighting',0,100,'%']};
  const make=(tag,txt='',cls='')=>{const n=document.createElement(tag);n.textContent=txt;n.className=cls;return n};
  const field=(label,value,type='text',max=120)=>{
    const n=make('label',label),control=make(type==='select'?'select':'input');
    if(type!=='select'){control.type=type;control.maxLength=max}
    control.value=value;n.append(control);$('fields').append(n);return control;
  };
  const button=(label,fn)=>{const b=make('button',label);b.type='button';b.onclick=fn;return b};
  const money=n=>'B$'+(n/100).toFixed(2);
  const tell=(msg,bad=false)=>{$('notice').textContent=msg;$('notice').className=bad?'error':''};
  const fail=msg=>{throw Error(msg)};
  const ensure=(ok,msg='Invalid or incomplete test project.')=>{if(!ok)fail(msg)};
  const safe=fn=>async(...args)=>{try{await fn(...args)}catch(e){tell(e.message,true)}};
  const settings=kind=>({scale:kind==='cap'?84:kind==='photo'?32:72,x:0,y:0,angle:0,turn:0,curve:kind==='tumbler'?100:kind==='cap'?80:0,slant:0,taper:0,light:72,inches:M.shapes[kind][4]});
  function item(kind,color='#203856'){
    const [name,desc,finish,placement,a,b,d]=products[kind];
    const id=uid();
    return {id,group:id,kind,name,desc,finish,placement,color,...settings(kind),backdrop:'Sunlight',vat:1000,
      rates:[[1,a],[50,b],[100,d]],include:true,logo:'',photo:'',removeWhite:false};
  }
  let project={version:2,revision:uid(),client:'Cove House · Nassau',title:'Guest welcome gifts',
    intro:'A collection of branded essentials for your guests. Choose your favourites and adjust the quantities.',
    rows:[item('tumbler'),item('journal','#177875'),item('cap'),item('shirt','#ad503d'),item('tote','#dbcba8')],assets:{}};
  project.rows[0].finish='UV print';project.rows[3].include=project.rows[4].include=false;
  const extra=item('tumbler','#177875');
  extra.group=project.rows[0].group;extra.rates=[[1,2900],[50,2650],[100,2500]];
  project.rows.splice(1,0,extra);
  let active=project.rows[0],showGuide=false,drag=null,raf=0,dirty=false,reader=null,snapshot=null,shareID='',CSRF='';
  const photos=new Map();
  const asset=(row,mode)=>mode==='logo'?photos.get(row.logo+(row.removeWhite?'-clear':'')):photos.get(row.photo);
  function invalidate(){
    if(snapshot||shareID)tell('Changes start a new revision. Previously shared previews stay unchanged until expiry.');
    dirty=true;project.revision=uid();snapshot=null;reader=null;$('sharing').hidden=true;$('sharing').replaceChildren();
  }
  const logo=()=>asset(active,'logo');
  const square=make('canvas');
  const model=(canvas,row,size,guide=false,front=false)=>M.render(canvas,front?{...row,turn:0}:row,asset(row,'logo'),asset(row,'photo'),size,guide);
  const current=()=>active;
  function render(){
    const screen=$('display');
    if(!screen.clientWidth||!screen.clientHeight)return;
    const w=Math.round(920*screen.clientWidth/screen.clientHeight);
    const side=Math.min(w,920);
    const g=model(square,active,side,showGuide);
    if(screen.width!==w||screen.height!==920){screen.width=w;screen.height=920}
    const dest=screen.getContext('2d'),left=Math.floor((w-side)/2),top=Math.floor((920-side)/2);
    dest.fillStyle='#fafaf9';dest.fillRect(0,0,w,920);
    if(active.kind!=='photo'){
      if(left>0){
        dest.drawImage(square,0,0,1,side,0,0,left+1,side);
        dest.drawImage(square,side-1,0,1,side,left+side-1,0,left+2,side);
      }
      if(top>0){
        dest.drawImage(square,0,0,side,1,0,0,side,top+1);
        dest.drawImage(square,0,side-1,side,1,0,top+side-1,side,top+2);
      }
    }
    dest.drawImage(square,left,top);
    $('print-inch').value=(g.width/g.w*active.inches).toFixed(2);
    $('size-hint').textContent=(g.width/g.w*active.inches).toFixed(2)+' × '+(g.height/g.w*active.inches).toFixed(2)+' in est.';
    $('warning').hidden=!g.warn;
    $('warning').textContent='Artwork extends past the reference area. Adjust size or position before exporting.';
  }
  const redraw=()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(render)};
  function artwork(){
    const cv=$('brand-art'),c=cv.getContext('2d'),img=logo();
    c.clearRect(0,0,cv.width,cv.height);
    if(img){
      const k=Math.min(166/img.width,104/img.height);
      c.drawImage(img,(190-img.width*k)/2,(126-img.height*k)/2,img.width*k,img.height*k);
    }else{
      c.textAlign='center';c.fillStyle='#ffce7d';c.font='38px Georgia';c.fillText('☀',95,45);c.fillStyle='#fff';
      c.font='38px Georgia';c.fillText('COVE',95,84);c.font='16px Arial';c.fillText('H O U S E',95,108)
    }
    $('art-name').textContent=img?'Preview artwork · '+img.width+' px wide':'PNG, JPEG or WebP';
    const logos=$('logos');
    logos.replaceChildren();
    for(const [key,record] of Object.entries(project.assets)){
      if(record.art!==true||!photos.has(key))continue;
      const use=button('',()=>{active.logo=key;active.removeWhite=false;changed()});
      use.setAttribute('aria-label','Use project logo '+(logos.children.length+1));
      use.setAttribute('aria-pressed',String(active.logo===key));
      const image=photos.get(key),tile=make('canvas');tile.width=110;tile.height=80;
      const scale=Math.min(110/image.width,80/image.height);
      tile.getContext('2d').drawImage(image,(110-image.width*scale)/2,(80-image.height*scale)/2,image.width*scale,image.height*scale);
      use.append(tile);logos.append(use);
    }
    $('library').hidden=logos.children.length===0;
    const spare=Object.keys(project.assets).filter(k=>project.assets[k].art&&!project.rows.some(r=>r.logo===k));
    if(spare.length){
      const remove=button('Remove unused logos',()=>{
        if(!confirm('Remove '+spare.length+' unused logo(s) from this project?'))return;
        for(const k of spare){photos.delete(k);photos.delete(k+'-clear');delete project.assets[k]}
        dirty=true;artwork();tell('Unused logos removed from this project.');
      });
      remove.className='slim';logos.append(remove);
    }
    $('bg-row').hidden=!img;$('knockout').checked=active.removeWhite;
  }
  function thumb(row){
    const img=$('thumb-'+row.id);if(!img)return;
    const t=make('canvas');model(t,row,158,false,true);img.src=t.toDataURL('image/jpeg',.9);
  }
  function count(){$('included').textContent=project.rows.filter(r=>r.include).length+' of '+project.rows.length}
  function drawProducts(){
    const list=$('products');list.replaceChildren();
    for(const r of project.rows){
      const box=make('div','','product'+(r===active?' chosen':'')),edit=button('',()=>{active=r;sync()});
      edit.setAttribute('aria-pressed',String(r===active));
      const img=make('img');img.id='thumb-'+r.id;img.alt='';
      const label=make('span',r.name);label.append(make('small',r.finish));edit.append(img,label);
      const include=make('input');include.type='checkbox';include.checked=r.include;include.setAttribute('aria-label','Include '+r.name+' in catalogue');
      include.onchange=()=>{r.include=include.checked;invalidate();count()};
      box.append(edit,include);list.append(box);thumb(r);
    }
    count();
    $('new-model').disabled=$('new-photo').disabled=$('duplicate').disabled=project.rows.length>=12;
    $('delete').disabled=project.rows.length===1;
  }
  function updateSliders(){
    for(const [key,[,,,unit]] of Object.entries(sliders)){
      $(key).value=active[key];$(key+'-label').textContent=active[key]+unit;
    }
    $('turn').value=active.turn;$('turn-label').textContent=active.turn+'°';
  }
  function sync(){
    $('client-kicker').textContent=project.client;$('project-title').textContent=project.title;
    $('item-title').textContent=active.name;$('finish').value=active.finish;
    $('print-inch').value=(M.geometry(active,logo()||{width:720,height:692}).width/M.shapes[active.kind][2]*active.inches).toFixed(2);
    $('turntable').hidden=active.kind!=='tumbler';$('curve').parentNode.hidden=active.kind==='tumbler';
    $('color-row').hidden=$('backdrop-label').hidden=active.kind==='photo';
    $('inches').value=active.inches;$('backdrop').value=active.backdrop;
    $('color-name').textContent=colour(active);
    for(const b of $('colors').children)b.setAttribute('aria-pressed',String(b.dataset.color===active.color));
    $('rate').textContent=active.rates[1][1]?money(active.rates[1][1])+' each':'Price required';
    updateSliders();artwork();render();drawProducts();
  }
  function colour(r){return r.kind==='photo'?'As pictured':Object.keys(M.swatches).find(k=>M.swatches[k]===r.color)||r.color}
  const changed=()=>{invalidate();sync()};
  for(const [label,col] of Object.entries(M.swatches)){
    const b=button('',()=>{active.color=col;changed()});
    b.title=label;b.setAttribute('aria-label',label);b.dataset.color=col;b.style.backgroundColor=col;$('colors').append(b)
  }
  for(const f of finishes)$('finish').add(new Option(f,f));
  for(const [key,[label,min,max,unit]] of Object.entries(sliders)){
    const row=make('div','','sliders'),l=make('label',label),field=make('input'),o=make('output');
    Object.assign(field,{type:'range',min,max,step:key==='scale'?0.01:1,id:key});l.htmlFor=key;o.id=key+'-label';
    field.oninput=()=>{active[key]=Number(field.value);o.textContent=field.value+unit;invalidate();redraw()};
    field.onchange=()=>thumb(active);row.append(l,field,o);$(['curve','slant','light','taper'].includes(key)?'surface':'placement').append(row)
  }
  $('turn').oninput=()=>{active.turn=Number($('turn').value);updateSliders();redraw()};
  $('front').onclick=()=>{active.turn=0;updateSliders();render()};
  $('finish').onchange=()=>{active.finish=$('finish').value;changed()};
  $('backdrop').onchange=()=>{active.backdrop=$('backdrop').value;changed()};
  $('inches').onchange=()=>{const v=$('inches');if(!v.value||!v.checkValidity()){v.value=active.inches;tell('Enter a reference width from 0.1 to 1,200 inches.',true);return}active.inches=Number(v.value);changed()};
  $('print-inch').onchange=safe(()=>{
    const g=M.geometry(active,logo()||{width:720,height:692}),v=Number($('print-inch').value);
    const n=+(v*g.w/active.inches/g.width*active.scale).toFixed(2);
    if(n<5||n>145||!Number.isFinite(n)){render();fail('Choose a print width that fits the reference area.')}
    active.scale=n;changed();
  });
  $('guide').onclick=()=>{showGuide=!showGuide;$('guide').setAttribute('aria-pressed',String(showGuide));$('guide').textContent=showGuide?'Hide print area':'Show print area';render()};
  $('reset').onclick=()=>{const old=active.inches;Object.assign(active,settings(active.kind));active.inches=old;changed()};
  $('display').onpointerdown=e=>{
    if(e.button!==0||drag)return;
    $('display').setPointerCapture(e.pointerId);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,left:active.x,top:active.y};
    if(active.turn){active.turn=0;updateSliders();redraw()}
  };
  $('display').onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    const rate=460/Math.min($('display').clientHeight,$('display').clientWidth),[,,w,h]=M.shapes[active.kind],limit=v=>Math.max(-50,Math.min(50,Math.round(v)));
    active.x=limit(drag.left+(e.clientX-drag.x)*rate*100/w);
    active.y=limit(drag.top+(e.clientY-drag.y)*rate*100/h);
    invalidate();updateSliders();redraw();
  };
  $('display').onlostpointercapture=()=>{drag=null;thumb(active)};
  function saveBytes(blob,name){
    const a=make('a'),url=URL.createObjectURL(blob);a.download=name;a.href=url;a.click();setTimeout(()=>URL.revokeObjectURL(url),8000);
  }
  function saveJSON(obj,name){saveBytes(new Blob([JSON.stringify(obj)],{type:'application/json'}),name)}
  function pick(accept,fn){
    const input=$('pick');input.value='';input.accept=accept;
    input.onchange=safe(async()=>{const file=input.files[0];if(file)await fn(file)});input.click();
  }
  const styles='image/png,image/jpeg,image/webp';
  async function trim(file,art){
    ensure(file.size>0&&file.size<=12000000&&styles.split(',').includes(file.type),'Use a PNG, JPEG or WebP under 12 MB.');
    const src=await createImageBitmap(file);
    const k=Math.min(1,1600/Math.max(src.width,src.height));
    ensure(src.width*src.height<=24000000,'Choose an image under 24 megapixels.');
    const cv=make('canvas');cv.width=Math.max(1,Math.round(src.width*k));cv.height=Math.max(1,Math.round(src.height*k));
    cv.getContext('2d').drawImage(src,0,0,cv.width,cv.height);src.close();
    return art?cutout(cv,false):cv;
  }
  function cutout(cv,white){
    const w=cv.width,h=cv.height,px=cv.getContext('2d').getImageData(0,0,w,h),d=px.data;
    let top=h,left=w,bottom=0,right=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
      const i=4*(y*w+x);
      if(white)d[i+3]*=Math.max(0,Math.min(1,(252-Math.min(d[i],d[i+1],d[i+2]))/22));
      if(d[i+3]>4){top=Math.min(top,y);left=Math.min(left,x);bottom=Math.max(bottom,y);right=Math.max(right,x)}
    }
    ensure(top<h,'The logo would be empty. Keep the background or choose different artwork.');
    const out=make('canvas');out.width=right-left+1;out.height=bottom-top+1;out.getContext('2d').putImageData(px,-left,-top);return out;
  }
  function storeImage(cv,art){
    const id=uid(),b64=cv.toDataURL(art?'image/png':'image/webp',.94).split(',')[1];
    ensure(b64.length<14000000,'Choose a smaller image.');
    for(const [key,a] of Object.entries(project.assets))if(a.art===art&&a.b64===b64)return key;
    const keys=Object.keys(project.assets);
    if(keys.length>=24){
      const unused=keys.find(k=>!project.assets[k].art&&!project.rows.some(r=>r.photo===k));
      ensure(unused,'Remove unused logos or options before adding more images.');
      photos.delete(unused);photos.delete(unused+'-clear');delete project.assets[unused];
    }
    project.assets[id]={art,b64};photos.set(id,cv);return id;
  }
  $('upload').onclick=()=>{const row=current();pick(styles,async file=>{
    const cv=await trim(file,true);row.logo=storeImage(cv,true);row.removeWhite=false;changed();tell('Logo loaded. The original file stays untouched.');
  })};
  $('knockout').onchange=safe(()=>{
    if($('knockout').checked){try{photos.set(active.logo+'-clear',cutout(photos.get(active.logo),true))}catch(err){$('knockout').checked=false;throw err}}
    active.removeWhite=$('knockout').checked;changed();
    tell('White removal also affects white details. Check the preview.');
  });
  $('sample').onclick=()=>{active.logo='';active.removeWhite=false;changed()};
  $('apply').onclick=()=>{
    for(const r of project.rows){r.logo=active.logo;r.removeWhite=active.removeWhite}
    changed();tell('Logo applied to '+project.rows.length+' previews. Review each placement.');
  };
  $('download').onclick=safe(()=>{
    const t=make('canvas');const g=model(t,active,2000);
    ensure(!g.warn,'Adjust the artwork to fit before exporting.');
    t.toBlob(blob=>saveBytes(blob,'TEST-'+active.kind+'-mockup.png'),'image/png');
    tell('2,000 px concept preview. Use original artwork for printing.');
  });
  function modal(title,build,caption='Save changes'){
    $('dialog-title').textContent=title;$('fields').replaceChildren();$('form-error').textContent='';$('ok').textContent=caption;
    const accept=build();
    $('dialog-body').onsubmit=e=>{e.preventDefault();try{accept();$('pop').close()}catch(err){$('form-error').textContent=err.message}};
    $('pop').showModal();
  }
  $('cancel').onclick=$('close').onclick=()=>$('pop').close();
  const help=text=>$('fields').append(make('p',text,'subtext'));
  const string=(input,limit=120)=>{
    const v=input.value.trim();ensure(v.length&&v.length<=limit,'Check the required fields.');return v;
  };
  function dollars(txt,positive=true){
    ensure(/^\d{1,5}(\.\d{1,2})?$/.test(txt),'Enter amounts with up to two decimal places.');
    const cents=Math.round(Number(txt)*100);
    ensure(positive?cents>=1:cents<=10000,positive?'Enter a positive unit price.':'VAT must be between 0 and 100%.');return cents
  }
  function price(){
    modal('Product & pricing',()=>{
      const name=field('Product',active.name),description=field('Short description',active.desc,'text',280),location=field('Placement',active.placement,'text',75);
      const vat=field('VAT (%)',(active.vat/100).toFixed(2),'number');vat.step='.01';vat.min='0';vat.max='100';
      help('Sample BSD unit prices before VAT. A rate applies from the quantity shown.');
      const prices=active.rates.map(([min,amount])=>{
        const f=field(min+'+ units',amount?(amount/100).toFixed(2):'','number');
        f.min='.01';f.max='99999.99';f.step='.01';f.required=true;return f;
      });
      if(hosted){
        const use=button('Use a staging product price',safe(async()=>{
          const records=await request('/api/products');
          const options=(records.data||[]).filter(r=>Number.isInteger(r.base_cents)&&r.base_cents>0&&r.base_cents<10000000);
          if(!options.length){use.textContent='No priced test products available';return}
          const choose=field('Test product · base rate for all three tiers','','select');
          choose.add(new Option('Keep manual prices',''));
          options.forEach((r,i)=>choose.add(new Option(r.name+' · '+money(r.base_cents),String(i))));
          choose.onchange=()=>{
            if(choose.value==='')return;
            const p=options[Number(choose.value)];
            name.value=String(p.name).slice(0,120);
            for(const input of prices)input.value=(p.base_cents/100).toFixed(2);
          };
          use.remove();
        }));
        $('fields').append(use);
      }
      return ()=>{
        const rates=prices.map((f,i)=>[active.rates[i][0],dollars(f.value)]);
        Object.assign(active,{name:string(name),placement:string(location,75),desc:description.value.trim(),vat:dollars(vat.value,false),rates});
        changed();tell('Pricing updated for this variation.');
      }
    })
  }
  $('edit-price').onclick=price;
  const presets={
    'Resort welcome gifts':['tumbler','journal','tote'],
    'Corporate & banking':['journal','tumbler','shirt'],
    'Events & entertainment':['cap','shirt','tote'],
    'Retail promotions':['tote','cap','tumbler']
  };
  $('details').onclick=()=>modal('Collection details',()=>{
    const client=field('Fictional client',project.client,'text',100),title=field('Catalogue title',project.title),intro=field('Introduction',project.intro,'text',340);
    const preset=field('Product selection','','select');
    preset.add(new Option('Keep my selection',''));
    for(const k of Object.keys(presets))preset.add(new Option(k,k));
    help('A collection selects matching models already in the project. It keeps your artwork and prices.');
    return ()=>{
      const values={client:string(client,100),title:string(title),intro:intro.value.trim()};
      if(preset.value){
        const chosen=project.rows.filter(r=>presets[preset.value].includes(r.kind));
        ensure(chosen.length,'Add a matching model for this collection first.');
        project.rows.forEach(r=>r.include=chosen.includes(r));
      }
      Object.assign(project,values);changed();
    }
  });
  function add(row){
    ensure(project.rows.length<12,'A catalogue can have up to 12 options.');
    row.logo=active.logo;row.removeWhite=active.removeWhite;
    project.rows.push(row);active=row;changed();
  }
  $('new-model').onclick=()=>modal('Add a model',()=>{
    const control=field('Select product','','select');
    for(const [k,p] of Object.entries(products))if(k!=='photo')control.add(new Option(p[0],k));
    return ()=>add(item(control.value));
  },'Add product');
  $('new-photo').onclick=()=>pick(styles,async file=>{
    const canvas=await trim(file,false);const p=item('photo');p.photo=storeImage(canvas,false);add(p);
    tell('Set the reference width, curvature and perspective for this photo.');price();
  });
  $('duplicate').onclick=()=>{
    const copy=structuredClone(active);copy.id=uid();copy.include=true;
    if(copy.kind==='photo')copy.finish=copy.finish==='UV print'?'White ink':'UV print';
    else copy.color=copy.color==='#203856'?'#177875':'#203856';
    add(copy);tell('Variation added. Edit its colour, finish or pricing. Customers can choose between these options.');
  };
  $('delete').onclick=()=>{
    if(project.rows.length===1||!confirm('Remove this option from the current project?'))return;
    project.rows=project.rows.filter(r=>r!==active);active=project.rows[0];changed()
  };
  function projectFile(){
    const keys=new Set(project.rows.flatMap(r=>[r.photo,r.logo]).filter(Boolean));
    for(const [key,asset] of Object.entries(project.assets))if(asset.art)keys.add(key);
    return {...project,assets:Object.fromEntries([...keys].map(key=>[key,project.assets[key]]))}
  }
  $('save').onclick=safe(()=>{
    const data=projectFile();ensure(JSON.stringify(data).length<48000000,'This project is too large. Use smaller product photos.');
    saveJSON(data,'TEST-Studio-'+project.revision.slice(0,8)+'.json');dirty=false;
    tell('Editable project downloaded. Keep it private. Use Export interactive file for the client copy.');
  });
  async function restore(file){
    ensure(file.size<48500000,'Choose a Studio project below 48 MB.');
    const d=JSON.parse(await file.text()),map=new Map(),ids=new Set();
    ensure(d.version===2&&byID.test(d.revision)&&Array.isArray(d.rows)&&d.rows.length&&d.rows.length<=12&&d.assets&&typeof d.assets==='object');
    const validText=(v,n,blank=false)=>typeof v==='string'&&v.length<=n&&(blank||v.trim().length);
    ensure(validText(d.title,120)&&validText(d.client,100)&&validText(d.intro,340,true));
    ensure(!Array.isArray(d.assets)&&Object.keys(d.assets).length<=24);
    for(const [key,a] of Object.entries(d.assets)){
      ensure(byID.test(key)&&typeof a?.art==='boolean'&&typeof a.b64==='string'&&a.b64.length<14000000);
      const raw=Uint8Array.from(atob(a.b64),c=>c.charCodeAt(0));
      map.set(key,await trim(new Blob([raw],{type:a.art?'image/png':'image/webp'}),a.art));
    }
    for(const r of d.rows){
      ensure(byID.test(r.id)&&!ids.has(r.id)&&byID.test(r.group)&&Object.hasOwn(products,r.kind)&&finishes.includes(r.finish)&&Object.values(M.swatches).includes(r.color));
      ids.add(r.id);
      ensure(validText(r.name,120)&&validText(r.placement,75)&&validText(r.desc,280,true));
      ensure(['White','Sunlight'].includes(r.backdrop)&&Number.isFinite(r.inches)&&r.inches>=.1&&r.inches<=1200&&Number.isInteger(r.vat)&&r.vat>=0&&r.vat<=10000);
      ensure(Array.isArray(r.rates)&&r.rates.length===3&&r.rates.every((p,i)=>p[0]===[1,50,100][i]&&Number.isInteger(p[1])&&p[1]>=0&&p[1]<10000000));
      for(const [k,[,min,max]] of Object.entries({...sliders,turn:['',-180,180]}))ensure((k==='scale'?Number.isFinite(r[k]):Number.isInteger(r[k]))&&r[k]>=min&&r[k]<=max);
      ensure(typeof r.include==='boolean'&&typeof r.removeWhite==='boolean'&&typeof r.logo==='string'&&typeof r.photo==='string'&&!!r.photo===(r.kind==='photo'));
      if(r.photo)ensure(map.has(r.photo)&&d.assets[r.photo]?.art===false);
      if(r.logo)ensure(map.has(r.logo)&&d.assets[r.logo]?.art===true);
      if(r.removeWhite&&!map.has(r.logo+'-clear')){ensure(r.logo);map.set(r.logo+'-clear',cutout(map.get(r.logo),true))}
    }
    if(dirty&&!confirm('Replace the unsaved project?'))return;
    photos.clear();for(const [k,v] of map)photos.set(k,v);
    project=d;active=d.rows[0];snapshot=null;reader=null;dirty=false;
    edit();sync();tell('Test project restored.');
  }
  $('open').onclick=()=>pick('.json',restore);
  function present(){
    const rows=project.rows.filter(r=>r.include);
    ensure(rows.length,'Tick at least one product.');
    const out={revision:project.revision,client:project.client,title:project.title,intro:project.intro,items:[]};
    const seen=new Set();
    for(const r of rows){
      if(r.rates.some(p=>!p[1])){active=r;sync();fail('Enter all prices for '+r.name+' before previewing.')}
      const record=JSON.stringify([r.group,colour(r),r.finish,r.placement]);
      ensure(!seen.has(record),'Two variations for '+r.name+' have identical labels. Change the colour, finish or placement.');
      seen.add(record);
      const t=make('canvas'),g=model(t,r,780,false,true);
      if(g.warn){active=r;sync();fail('Adjust artwork on '+r.name+' to fit inside the reference area.')}
      out.items.push({id:r.id,group:r.group,name:r.name,desc:r.desc,placement:r.placement,finish:r.finish,
        colour:colour(r),rates:r.rates,vat:r.vat,photo:t.toDataURL('image/jpeg',.87)});
    }
    return out;
  }
  function tab(view){
    $('edit-tab').setAttribute('aria-pressed',String(!view));$('catalogue-tab').setAttribute('aria-pressed',String(view));
    $('presentation').hidden=!view;$('editor').hidden=view;window.scrollTo({top:0});
  }
  function edit(){tab(false);tell('Design mode · Changes are local until saved.')}
  function show(){
    if(!snapshot){
      snapshot=present();
      reader=clientCatalogue($('catalogue'),snapshot,hosted?{label:'Save test draft',submit:async selection=>{
        const result=await request('/studio/draft',{doc:snapshot,selection});
        return result.number+' saved for two hours in Business Manager → Quotes. Test draft only.';
      }}:{});
    }
    tab(true);tell('Test catalogue · Only selected previews and sample selling prices are shown.');
  }
  $('catalogue-tab').onclick=$('preview').onclick=safe(show);
  $('edit-tab').onclick=$('back').onclick=edit;
  $('print').onclick=()=>window.print();
  $('import-choice').onclick=()=>pick('.json',async f=>{
    ensure(f.size<12000,'Choose a selection file.');reader.load(JSON.parse(await f.text()));
    tell('Selection loaded. Prices have been recalculated from your project.');
  });
  $('export-client').onclick=safe(async()=>{
    const css=hosted?await (await fetch('/studio/studio.css')).text():$('style-bundle').textContent;
    ensure(css.includes('.reader-foot'),'The catalogue styles could not be loaded.');
    const data=JSON.stringify(snapshot).replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
    const file='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
      '<title>Custom U · Test catalogue</title><style>'+css+'</style></head><body><template id="cu-brand">'+$('cu-brand').innerHTML+
      '</template><main class="site"><div id="collection"></div></main><script>('+clientCatalogue.toString()+')(document.getElementById("collection"),'+data+');<\/script></body></html>';
    saveBytes(new Blob([file],{type:'text/html'}),'TEST-Catalogue-'+snapshot.revision.slice(0,8)+'.html');
    tell('Offline catalogue downloaded. The client can save a selection and return it to you.');
  });
  async function request(path,body){
    const opts={credentials:'same-origin',cache:'no-store'};
    if(body)Object.assign(opts,{method:'POST',headers:{'Content-Type':'application/json','X-CustomU-CSRF':CSRF},body:JSON.stringify(body)});
    const r=await fetch(path,opts);
    const data=await r.json();
    if([401,403].includes(r.status)){
      $('sharing').replaceChildren();$('catalogue').replaceChildren();document.querySelector('main').hidden=true;
      document.body.textContent='Your test session ended. Return to Business Manager to sign in.';fail('Session ended.');
    }
    ensure(r.ok,({NOT_FOUND:'Test link expired or was removed.',STUDIO_FULL:'Test memory is full. Revoke an older link or use an offline copy.',INVALID_REQUEST_SIZE:'This catalogue is too large to share by link. Use Export interactive file.'})[data.error]||'Could not complete the test action. Check the link and try again.');
    return data;
  }
  const shares=new Map();
  async function links(){
    const panel=$('sharing'),data=await request('/studio/status');
    panel.hidden=false;panel.replaceChildren();
    const heading=make('div','','split wrap');
    const create=button('Create 2-hour link',safe(async()=>{
      create.disabled=true;
      try{
        const next=await request('/studio/share',{doc:snapshot});
        shares.set(next.id,location.origin+'/studio/review#'+next.secret);shareID=next.id;
        await links();tell('Private test link created. No email sent.');
      }finally{create.disabled=false}
    }));
    heading.append(make('h2','Test review links'),create);panel.append(heading);
    panel.append(make('p','Only use fictional content. Anyone with a link can view the selected previews and return choices. Links expire in two hours or when staging restarts. Save a project copy before leaving.','subtext'));
    panel.append(button('Refresh responses',safe(links)));
    for(const entry of data.links){
      const row=make('div','','split wrap');
      row.append(make('b',entry.title+' · '+entry.revision.slice(0,8)),make('span',entry.views+' views · '+entry.responses+' selections · '+entry.minutes+' min left','subtext'));
      if(shares.has(entry.id)){
        const link=make('input');link.value=shares.get(entry.id);link.readOnly=true;link.setAttribute('aria-label','Private review URL');
        const copy=button('Copy link',safe(async()=>{link.select();await navigator.clipboard.writeText(link.value);tell('Test link copied.')}));
        row.append(copy,link);
      }
      if(entry.latest){
        row.append(button('Review latest selection',safe(()=>{
          ensure(entry.revision===snapshot.revision,'Open the project with this revision to see the returned selection.');
          reader.load(entry.latest);
        })));
      }
      row.append(button('Revoke',safe(async()=>{await request('/studio/revoke',{id:entry.id});shares.delete(entry.id);await links()})));
      panel.append(row,make('hr'));
    }
  }
  $('share').onclick=safe(links);
  if(hosted){
    $('share').hidden=false;$('home').hidden=false;
    request('/api/session').then(r=>{CSRF=r.csrf}).catch(()=>tell('Review links require a staging sign-in.',true));
    window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()});
  }
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=''}});
  document.querySelector('.brand .mark').append($('cu-brand').content.cloneNode(true));
  new ResizeObserver(redraw).observe($('display'));
  sync();tell(hosted?'Test session · No live records':'Offline test · No files uploaded');
})();
