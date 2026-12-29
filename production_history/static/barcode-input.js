/* Keyboard-mode scanners only. Normal editing, dialogs and focused search
   fields are owned by the page. Discard a burst as soon as its context changes. */
(() => {
 'use strict';
 const internal=/^CU-[ST]-[0-9]{8,}$/i;
 const isPackage=code=>{
  if(!/^(?:[0-9]{8}|[0-9]{12,14})$/.test(code))return false;
  return [...code].reverse().reduce((sum,d,i)=>sum+Number(d)*(i%2?3:1),0)%10===0;
 };
 function listen({allowed,onScan}){
  let raw='',start=0,last=0,timer=0,target=null;
  const reset=()=>{clearTimeout(timer);raw='';target=null;};
  const available=()=>{
   const focus=document.activeElement;
   return !document.hidden&&(!focus||focus===document.body||focus===document.documentElement||
      focus.matches('button, a[href]'))&&!focus?.isContentEditable&&
      !document.querySelector('dialog[open],[aria-modal="true"]:not([hidden])')&&allowed();
  };
  function finish(){
   const value=raw;
   const valid=target===document.activeElement&&value.length>=4&&value.length<=120&&
    (last-start)/(value.length-1)<=48&&available();
   reset();
   if(!valid)return false;
   onScan(value);return true;
  }
  function capture(e){
   if(e.defaultPrevented||e.isComposing||e.repeat||e.altKey||e.metaKey||e.ctrlKey||!available()){reset();return;}
   const now=performance.now();
   if(raw&&(now-last>85||target!==document.activeElement))reset();
   if(e.key==='Shift')return;
   if(e.key==='Enter'||(e.key==='Tab'&&!e.shiftKey)){
    if(finish()){e.preventDefault();e.stopImmediatePropagation();}
    return;
   }
   if(!/^[!-~]$/.test(e.key)||raw.length>=120){reset();return;}
   if(!raw){start=now;target=document.activeElement;}
   raw+=e.key;last=now;
   clearTimeout(timer);
   // Scanners without a suffix can still deliver a complete internal label
   // or a GTIN with a valid check digit. Never guess at a partial code.
   timer=setTimeout(()=>{if(internal.test(raw)||isPackage(raw))finish();else reset();},160);
  }
  document.addEventListener('keydown',capture,true);
  document.addEventListener('focusin',reset,true);
  document.addEventListener('visibilitychange',reset);
  window.addEventListener('blur',reset);
  window.addEventListener('pagehide',reset);
  return ()=>{
   reset();document.removeEventListener('keydown',capture,true);document.removeEventListener('focusin',reset,true);
   document.removeEventListener('visibilitychange',reset);window.removeEventListener('blur',reset);window.removeEventListener('pagehide',reset);
  };
 }
 window.CustomUBarcodeInput={listen,isPackage};
})();
