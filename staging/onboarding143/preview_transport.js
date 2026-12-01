/* Staging-only transport. No production URL, service key, staff email or saved token. */
(()=>{'use strict';
const {url,publishable_key}=window.CustomUOnboardingStaging;
if(url!=='https://vgzvihrimfalvdfqpvuk.supabase.co')throw Error('Staging project required');
window.CustomUOnboardingWaitForLogin=true;
let session=null,generation=0;
const login=document.getElementById('preview-login');
const box=document.createElement('section');box.className='card';
const heading=document.createElement('h2');heading.textContent='Staging preview — fictional users only';
const note=document.createElement('p');note.textContent='Your changes stay in the test database. No production records, staff notifications or real employee assignments are connected. Use the separate preview access guide for the test password.';
const form=document.createElement('form'),roles=document.createElement('select');
for(const [name,label]of [['alex','Alex · Employee'],['manager','Morgan · Manager for Alex'],['reviewer','Riley · Reviewer for Alex'],['blair','Blair · Other employee'],['other-manager','Jordan · Manager for Blair'],['admin','Administrator']])roles.add(new Option(label,name));
const rl=document.createElement('label');rl.textContent='Fictional account';rl.append(roles);
const password=document.createElement('input');password.type='password';password.required=true;password.autocomplete='current-password';
const pl=document.createElement('label');pl.textContent='Test password';pl.append(password);
const signIn=document.createElement('button');signIn.textContent='Open staging';signIn.className='primary';signIn.type='submit';
form.append(rl,pl,signIn);box.append(heading,note,form);login.append(box);
const banner=document.createElement('p');banner.className='notice';banner.textContent='STAGING · Fictional accounts and sample plans only. Do not enter real employee information.';login.before(banner);
const back=document.querySelector('a[href="/hr"]');if(back)back.remove();
document.getElementById('logout').hidden=true;
async function request(path,body,token){
 const response=await fetch(url+path,{method:'POST',headers:{apikey:publishable_key,'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
 let data;try{data=await response.json();}catch{throw Error('The staging response could not be read. Check your connection and retry.');}
 if(!response.ok){const e=Error(response.status===400&&path.startsWith('/auth/')?'Check the test password in the access guide.':response.status===429?'Please wait a moment before signing in again.':'Staging sign-in or connection failed.');e.status=response.status;throw e;}return data;
}
window.CustomUOnboardingTransport=async payload=>{
 const epoch=generation;
 if(!session){const e=Error('Sign in with a fictional account.');e.status=401;throw e;}
 if(Date.now()>=session.expires_at*1000-30000){const refreshed=await request('/auth/v1/token?grant_type=refresh_token',{refresh_token:session.refresh_token});if(epoch!==generation)throw Error('Account changed. Please reopen the plan.');session=refreshed;}
 const data=await request('/rest/v1/rpc/custom_u_onboarding_143',{payload},session.access_token);
 if(epoch!==generation)throw Error('Account changed. Please reopen the plan.');
 if(data.error){const e=Error(data.error);e.status=data.error==='ACCESS_DENIED'?403:data.error==='NOT_FOUND'?404:409;throw e;}return data;
};
window.CustomUOnboardingLogout=async()=>{
 const old=session;session=null;generation++;window.CustomUOnboarding.clear();login.hidden=false;document.getElementById('logout').hidden=true;document.getElementById('status').textContent='Signed out of the staging preview.';
 if(old){try{await request('/auth/v1/logout',{},old.access_token);}catch{/* Local session is already cleared. */}}
};
form.onsubmit=async event=>{
 event.preventDefault();if(!form.reportValidity())return;signIn.disabled=true;const status=document.getElementById('status');status.textContent='Signing into staging…';status.dataset.error='false';
 try{session=await request('/auth/v1/token?grant_type=password',{email:roles.value+'@onboarding.example.invalid',password:password.value});generation++;password.value='';login.hidden=true;document.getElementById('logout').hidden=false;await window.CustomUOnboarding.start();}
 catch(error){session=null;status.textContent=error.message;status.dataset.error='true';login.hidden=false;}
 finally{signIn.disabled=false;}
};
document.getElementById('status').textContent='Choose a fictional account to preview onboarding.';
})();
