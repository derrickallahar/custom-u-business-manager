'use strict';
fetch('/api/hr/mileage/live',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"op":"available"}',credentials:'same-origin'})
.then(async response=>{if(response.ok&&(await response.json()).available===true){const link=document.getElementById('mileage-nav');if(link)link.hidden=false;}})
.catch(()=>{});
