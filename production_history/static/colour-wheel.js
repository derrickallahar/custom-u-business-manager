// A shade is an optional sRGB swatch, independent of the stock item's name.
(() => {
 'use strict';
 const clamp=n=>Math.max(0,Math.min(1,n));
 const normalise=s=>/^#?[0-9a-f]{6}$/i.test(s.trim())?'#'+s.trim().slice(-6).toUpperCase():null;
 function toHSV(hex){
  const [r,g,b]=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255);
  const v=Math.max(r,g,b),delta=v-Math.min(r,g,b);
  const h=!delta?0:v===r?(g-b)/delta:v===g?2+(b-r)/delta:4+(r-g)/delta;
  return {h:(h*60+360)%360,s:v?delta/v:0,v};
 }
 function toHex({h,s,v}){
  const channel=n=>{
   const k=(n+h/60)%6;
   const x=v*(1-s*clamp(Math.min(k,4-k)));
   return Math.round(x*255).toString(16).padStart(2,'0');
  };
  return ('#'+channel(5)+channel(3)+channel(1)).toUpperCase();
 }

 function mount(){
  const dialog=document.createElement('dialog'),style=document.createElement('style');
  dialog.id='shade-dialog';
  dialog.setAttribute('aria-labelledby','shade-title shade-name');
  style.textContent=`
#shade-dialog{width:min(540px,calc(100% - 20px));max-width:none;max-height:94vh;max-height:94dvh;padding:0;border:0;border-radius:14px;background:white;color:#22262e;box-shadow:0 18px 70px #16223644;overflow:auto;overscroll-behavior:contain;overflow-wrap:anywhere}
#shade-dialog::backdrop{background:#18223280}
#shade-dialog header,#shade-dialog footer{padding:16px 22px}
#shade-dialog header{border-bottom:1px solid #dde1e7}
#shade-dialog h2{font-size:21px;line-height:1.3;margin:0}
#shade-name{color:#606772;font-size:15px}
#shade-dialog fieldset{display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:28px;background:#f7f8fa;padding:20px 22px}
#shade-wheel{position:relative;width:100%;max-width:220px;aspect-ratio:1;margin:auto;border-radius:50%;cursor:crosshair;touch-action:none;user-select:none;-webkit-user-select:none}
#shade-wheel::before{content:'';position:absolute;inset:0;border-radius:inherit;background:radial-gradient(circle closest-side,#fff,transparent),conic-gradient(from 90deg,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
#shade-wheel>span{position:absolute;transform:translate(-50%,-50%);width:18px;height:18px;border-radius:50%;border:3px solid #fff;box-shadow:0 0 0 1.5px #141619cc,0 1px 5px #0006,inset 0 0 0 1px #0003;pointer-events:none}
#shade-dialog label{font-size:14px;font-weight:600;margin:0}
#shade-dialog .shade-tools{min-width:0}
#shade-dialog .shade-level,#shade-dialog .shade-code{display:flex;align-items:center;gap:10px;justify-content:space-between}
#shade-dialog .shade-level{font-size:14px;margin-top:16px}
#shade-preview{width:62px;flex:none;height:46px;border-radius:7px;box-shadow:inset 0 0 0 1px #0003}
#shade-hex{font:600 17px ui-monospace,monospace;color:#22262e;background:white;flex:1;min-width:0;width:100%;height:46px;letter-spacing:.04em}
#shade-hex[aria-invalid=true]{border-color:#a61d2d}
#shade-dialog .shade-code{margin-top:5px}
#shade-brightness{display:block;width:100%;height:40px;margin:0;cursor:pointer;appearance:none;-webkit-appearance:none;background:linear-gradient(90deg,#000,var(--bright)) center/100% 14px no-repeat;padding:0;border:none;border-radius:5px}
#shade-brightness::-webkit-slider-thumb{appearance:none;-webkit-appearance:none;width:22px;height:22px;border-radius:50%;background:white;border:2px solid #303440;box-shadow:0 1px 3px #0003}
#shade-brightness::-moz-range-thumb{width:18px;height:18px;border-radius:50%;background:white;border:2px solid #303440;box-shadow:0 1px 3px #0003}
#shade-dialog p{margin:6px 0 0;font-size:14px;color:#555d69}
#shade-dialog footer{border-top:1px solid #dde1e7}
#shade-dialog #shade-note{margin:0 0 12px}
#shade-dialog #shade-error{margin:0 0 12px;color:#a61d2d;font-weight:600}
#shade-dialog #shade-error:empty{display:none}
#shade-dialog .shade-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
#shade-dialog button{min-height:44px}
#shade-clear{margin-right:auto;border:0;color:#9c1728;padding-inline:0}
@media(max-width:540px){
 #shade-dialog header,#shade-dialog footer{padding:12px 14px}
 #shade-dialog fieldset{grid-template-columns:minmax(0,1fr);gap:16px;padding:16px 18px 12px}
 #shade-wheel{max-width:min(196px,35vh)}
 #shade-dialog .shade-level{margin-top:10px}
 #shade-dialog button{font-size:14px}
 #shade-dialog .shade-actions button{padding-inline:7px}
 #shade-dialog .shade-actions #shade-clear{padding-inline:0}
}
@media(max-width:355px){#shade-dialog .shade-actions{gap:6px}#shade-dialog .shade-actions button{padding-inline:5px;font-size:13px}}
@media(max-width:540px) and (max-height:660px){
 #shade-dialog header,#shade-dialog footer{padding-block:8px}
 #shade-dialog fieldset{gap:12px;padding-block:12px 6px}
 #shade-wheel{max-width:28vh}
 #shade-dialog #shade-note,#shade-dialog #shade-help{font-size:13px}
 #shade-dialog #shade-note{margin-bottom:7px}
 #shade-dialog #shade-help{margin-top:0}
}
@media print{#shade-dialog{display:none}}
`;
  dialog.innerHTML=`
   <form novalidate>
    <header><h2 id="shade-title">Choose a shade</h2><div id="shade-name"></div></header>
    <fieldset>
     <div id="shade-wheel" role="group" tabindex="0" autofocus aria-label="Colour wheel" aria-describedby="shade-help shade-position">
      <span aria-hidden="true"></span>
     </div>
     <div class="shade-tools">
      <label for="shade-hex">Hex colour</label>
      <div class="shade-code">
       <span id="shade-preview" aria-hidden="true"></span>
       <input id="shade-hex" type="text" autocapitalize="characters" autocomplete="off" spellcheck="false" placeholder="#RRGGBB" aria-describedby="shade-error">
      </div>
      <div class="shade-level"><label for="shade-brightness">Brightness</label><span id="shade-level"></span></div>
      <input id="shade-brightness" type="range" min="0" max="100" step="1">
      <p id="shade-help">Drag on the wheel or use left and right for hue, up and down for saturation.</p>
      <output id="shade-position" style="position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden"></output>
     </div>
    </fieldset>
    <footer>
     <p id="shade-error" role="alert"></p>
     <p id="shade-note">Screens can show colours differently, especially metallic finishes.</p>
     <div class="shade-actions">
      <button type="button" id="shade-clear">Clear shade</button>
      <button type="button" id="shade-cancel">Cancel</button>
      <button type="submit" id="shade-apply" class="primary">Use shade</button>
     </div>
    </footer>
   </form>`;
  document.head.append(style);document.body.append(dialog);
  const get=id=>dialog.querySelector('#shade-'+id);
  const wheel=get('wheel'),marker=wheel.querySelector('span'),level=get('brightness'),code=get('hex');
  const preview=get('preview'),error=get('error'),apply=get('apply'),cancel=get('cancel'),remove=get('clear');
  const fields=dialog.querySelector('fieldset');
  let hsv,drag=null,busy=false,save,revision=0;

  function render(typed=false){
   const hex=toHex(hsv),angle=hsv.h*Math.PI/180;
   if(!typed)code.value=hex;
   preview.style.backgroundColor=hex;
   // Keep the whole spectrum visible even for black and near-black items.
   marker.style.backgroundColor=hex;
   marker.style.left=50*(1+hsv.s*Math.cos(angle))+'%';
   marker.style.top=50*(1+hsv.s*Math.sin(angle))+'%';
   level.style.setProperty('--bright',toHex({...hsv,v:1}));
   level.value=Math.round(100*hsv.v);
   get('level').textContent=level.value+'%';
   get('position').textContent='Hue '+Math.round(hsv.h)%360+'°, saturation '+Math.round(hsv.s*100)+'%, '+hex;
   code.removeAttribute('aria-invalid');error.textContent='';
  }
  function point(e){
   const box=wheel.getBoundingClientRect();
   const x=2*(e.clientX-box.left)/box.width-1,y=2*(e.clientY-box.top)/box.height-1;
   // Allow a one-pixel target for exact white/grey and full saturation on touchscreens.
   const distance=Math.hypot(x,y),epsilon=2/box.width;
   hsv.s=distance<=epsilon?0:distance>=1-epsilon?1:distance;
   if(hsv.v===0)hsv.v=1;
   if(hsv.s)hsv.h=(Math.atan2(y,x)*180/Math.PI+360)%360;
   render();
  }
  wheel.onpointerdown=e=>{
   if(busy||e.button!==0||drag!==null)return;
   wheel.setPointerCapture(e.pointerId);drag=e.pointerId;point(e);
  };
  wheel.onpointermove=e=>{if(!busy&&drag===e.pointerId)point(e);};
  wheel.onlostpointercapture=wheel.onpointercancel=wheel.onpointerup=e=>{if(drag===e.pointerId)drag=null;};
  wheel.onkeydown=e=>{
   if(busy||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key))return;
   e.preventDefault();
   const step=e.shiftKey?10:1;
   if(hsv.v===0)hsv.v=1;
   if(e.key==='ArrowLeft'||e.key==='ArrowRight')hsv.h=(360+hsv.h+(e.key==='ArrowLeft'?-step:step))%360;
   else hsv.s=clamp(hsv.s+(e.key==='ArrowDown'?-step:step)/100);
   render();
  };
  level.oninput=()=>{hsv.v=Number(level.value)/100;render();};
  code.oninput=()=>{
   const hex=normalise(code.value);
   if(hex){hsv=toHSV(hex);render(true);}
   else{code.setAttribute('aria-invalid','true');error.textContent='';}
  };
  code.onblur=()=>{const hex=normalise(code.value);if(hex)code.value=hex;};

  function setBusy(value){
   busy=fields.disabled=cancel.disabled=remove.disabled=apply.disabled=value;
   apply.textContent=value?'Saving…':'Use shade';
  }
  function close(){
   revision++;save=null;drag=null;
   if(dialog.open)dialog.close();
   setBusy(false);get('name').textContent=error.textContent=code.value='';
  }
  async function submit(clear){
   if(busy||!dialog.open)return;
   const hex=clear?null:normalise(code.value);
   if(!clear&&!hex){
    code.setAttribute('aria-invalid','true');error.textContent='Enter six hex digits, for example #3478BD.';
    code.focus();return;
   }
   const current=revision;
   setBusy(true);error.textContent='';
   try{
    await save(hex);
    if(revision===current)close();
   }catch(e){
    if(revision!==current)return;
    setBusy(false);error.textContent=e?.message||'Could not save this shade. Try again.';
   }
  }
  dialog.querySelector('form').onsubmit=e=>{e.preventDefault();submit(false);};
  remove.onclick=()=>submit(true);
  cancel.onclick=()=>{if(!busy)close();};
  dialog.oncancel=e=>{e.preventDefault();if(!busy)close();};
  function open({name,hex,suggested,onApply}){
   if(dialog.open)return;
   save=onApply;get('name').textContent=name||'';
   hsv=toHSV(normalise(hex||'')||normalise(suggested||'')||'#FFFFFF');
   render();dialog.showModal();
  }
  return {open,close,isOpen:()=>dialog.open};
 }
 window.ColourWheel={mount};
})();
