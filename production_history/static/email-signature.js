'use strict';
window.CustomUEmailSignature={render(target,sender){
 target.replaceChildren();if(!sender)return;
 target.style.cssText='margin-top:24px;padding-top:20px;border-top:1px solid #e0e3e9;line-height:1.6';
 const line=(tag,value)=>{const n=document.createElement(tag);n.textContent=value;target.append(n);return n;};
 line('strong',sender.name);if(sender.title){target.append(document.createElement('br'));line('span',sender.title);}
 target.append(document.createElement('br'));line('span',sender.email);target.append(document.createElement('br'));line('span','Office: 242-676-2328');
 const p=document.createElement('p'),a=document.createElement('a'),img=document.createElement('img');a.href='https://www.custom-u.com';a.target='_blank';a.rel='noopener noreferrer';img.src='/workspace-assets/brand/custom-u-logo.png';img.width=176;img.style.cssText='display:block;max-width:100%;height:auto';img.alt='Custom U — visit our website';a.append(img);p.append(a);target.append(p);line('p','Create Your Vision');
}};
