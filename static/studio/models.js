/* Dimensionless display surfaces. Production art and measurements stay separate. */
'use strict';
window.StudioModels = (() => {
  const shapes = {
    tumbler: [230,221,134,189,2.75,72,0],
    journal: [223,212,171,246,4,0,-.055],
    cap: [213,209,167,88,4,133,-.06],
    shirt: [230,196,167,177,10.5,0,0],
    tote: [230,264,177,153,9,0,0],
    photo: [230,230,400,400,5,0,0]
  };
  const swatches = {'Midnight':'#203856','Lagoon':'#177875','Coral':'#ad503d','Oat':'#dbcba8','Onyx':'#25282d','Berry':'#87283d','White':'#ecebea'};
  const surfaces = new Map();
  const board = (w,h=w)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
  let c,state,rgb;
    const pi = Math.PI;
    function mix(amount) {
      const a = rgb.map(x => Math.min(255, Math.max(0, Math.round(amount >= 0 ? x+(255-x)*amount : x*(1+amount)))));
      return 'rgb('+a.join(',')+')';
    }
    function gradient(x,y,x2,y2,points) {
      const g=c.createLinearGradient(x,y,x2,y2);
      for(const [stop,value] of points) g.addColorStop(stop,typeof value==='number'?mix(value):value);
      return g;
    }
    function oval(x,y,w,h,colour) {
      c.beginPath();c.ellipse(x,y,w,h,0,0,2*pi);c.fillStyle=colour;c.fill();
    }
    function rect(x,y,w,h,r,colour) {
      c.beginPath();c.roundRect(x,y,w,h,r);c.fillStyle=colour;c.fill();
    }
    function shape(d,colour,stroke=0) {
      let path = new Path2D(d);
      if(stroke){c.lineWidth=stroke;c.strokeStyle=colour;c.stroke(path)}
      else {c.fillStyle=colour;c.fill(path)}
    }
    function shadow(x,y,w,h,opacity,tilt=0) {
      c.save();c.translate(x,y);c.rotate(tilt);c.scale(w,h);
      const g=c.createRadialGradient(0,0,0,0,0,1);
      g.addColorStop(0,'rgba(27,20,16,'+opacity+')');
      g.addColorStop(.53,'rgba(31,23,20,'+opacity*.47+')');
      g.addColorStop(1,'rgba(32,25,20,0)');
      oval(0,0,1,1,g);c.restore();
    }
    function metal(x,w) {
      return gradient(x,0,x+w,0,[[0,'#62625a'],[.06,'#e9e7db'],[.16,'#b6b2a5'],[.24,'#f4f2ea'],[.32,'#fffcf6'],[.51,'#c1bfb5'],[.63,'#898986'],[.75,'#696d71'],[.88,'#c4c3bc'],[.93,'#f7f8f3'],[1,'#989287']]);
    }
    function sampleLogo() {
      const art=document.createElement('canvas');
      art.width=720;art.height=692;
      const ink=art.getContext('2d');ink.scale(4,4);ink.translate(90,0);
      let main=state.color==='#dbcba8'?'#102e43':'#fff9ec',sun=state.color==='#dbcba8'?'#b44428':'#ffc066';
      ink.lineCap='round';ink.lineWidth=2.3;ink.strokeStyle=sun;
      for(let i=0;i<19;i++){
        const angle=pi+(i+.5)*pi/19;
        const radius=i%2===0?51:40;
        ink.beginPath();ink.moveTo(26*Math.cos(angle),56+26*Math.sin(angle));
        ink.lineTo(radius*Math.cos(angle),56+radius*Math.sin(angle));ink.stroke();
      }
      ink.beginPath();ink.arc(0,56,19,pi,2*pi);ink.fillStyle=sun;ink.fill();
      ink.strokeStyle=main;ink.lineWidth=2.5;
      for(let i=0;i<3;i++) {
        const y=64+i*8, w=[53,43,27][i];
        ink.beginPath();
        for(let j=-w;j<=w;j++) ink.lineTo(j,y+2.4*Math.sin(j/9));
        ink.stroke();
      }
      ink.fillStyle=main;ink.textAlign='center';ink.font='52px Georgia,"Times New Roman",serif';
      ink.fillText('COVE',0,132,168);
      ink.font='500 17px Arial,sans-serif';
      Array.from('HOUSE').forEach((letter,i)=>ink.fillText(letter,(i-2)*23,157));
      return art;
    }
    function journal() {
      c.save();c.transform(1,-.055,.005,1,0,0);
      rect(-7,5,230,319,11,mix(-.57));
      rect(-5,4,226,318,9,'#947f5f');
      rect(-4,3,225,317,8,gradient(0,302,0,320,[[0,'#6d6047'],[.67,'#b5a48b'],[1,'#f6efdb']]));
      rect(-1,1,225,317,10,mix(-.36));
      rect(0,0,224,315,10,gradient(0,0,224,300,[[0,.13],[.31,.045],[.73,-.05],[1,-.24]]));
      c.save();c.clip();
      rect(0,0,25,315,0,gradient(0,0,25,0,[[0,'#0d1227ab'],[.15,'#00091626'],[.31,'#ffffff21'],[.49,'#ffffff08'],[.62,'#080e143b'],[.74,'#ffffff0b'],[1,'#ffffff00']]));
      const texture=c.createLinearGradient(0,0,0,315);
      texture.addColorStop(0,'#ffffff55');texture.addColorStop(.01,'#ffffff00');texture.addColorStop(.96,'#00000000');texture.addColorStop(1,'#00051332');
      c.fillStyle=texture;c.fillRect(0,0,224,315);c.restore();
      c.beginPath();c.roundRect(6.8,6.8,210,301,7);c.lineWidth=1;c.strokeStyle='rgba(244,235,210,.31)';c.setLineDash([2.2,2.5]);c.stroke();c.setLineDash([]);
      c.save();c.shadowColor='#01050b70';c.shadowOffsetX=3;c.shadowOffsetY=0;c.shadowBlur=5;
      rect(189,-1,13,319,2,gradient(189,0,202,0,[[0,-.48],[.07,.1],[.18,-.06],[.84,-.18],[.94,-.24],[1,-.53]]));c.restore();
      for(let y=2;y<316;y+=1.4) rect(190,y,11,.42,.1,'#f8f4e822');
      for(let x=191;x<202;x+=1.6) rect(x,1,.3,314,.1,'#0109102b');
      shape('M 63 322 L 75 322 L 64 340 L 60 335 L 52 337 Z',mix(-.28));
      c.restore();
    }
    function drink() {
      c.save();
      const steel=metal(-73,146);
      shape('M-61 274 Q-61 283 -56 285 C-29 293 27 293 56 285 Q61 283 61 274 L61 263 L-61 263Z',metal(-61,122));
      shape('M-61 278 C-50 289 54 289 61 278','#ffffff8c',.9);
      shape('M-73 13 L-71 91 Q-70 112 -66 131 Q-63 146 -62.7 164 L-61 274 Q-61 279 -55 280 C-25 287 25 287 55 280 Q61 279 61 274 L62.7 164 Q63 146 66 131 Q70 112 71 91 L73 13Z',gradient(-72,10,72,5,[[0,-.34],[.026,-.18],[.06,.015],[.10,.07],[.21,.13],[.32,.096],[.46,.024],[.59,-.03],[.76,-.29],[.87,-.38],[.95,-.22],[.99,.012],[1,-.13]]));
      c.save();
      c.clip(new Path2D('M-73 16 L-71 91 Q-70 112 -66 131 Q-63 146 -62.7 164 L-61 274 Q-61 279 -55 280 C-25 287 25 287 55 280 Q61 279 61 274 L62.7 164 Q63 146 66 131 Q70 112 71 91 L73 16Z'));
      c.fillStyle=gradient(0,12,0,285,[[0,'#00071568'],[.05,'#050a1300'],[.27,'#ffffff04'],[.41,'#0001081b'],[.52,'#ffffff05'],[.95,'#090d1921'],[1,'#01010661']]);
      c.fillRect(-75,14,150,275);
      c.restore();
      shape('M-73 7 L-73 17 C-67 31 67 31 73 17 L73 7Z',steel);
      shape('M-73 17 C-67 31 67 31 73 17','#090f1677',.7);
      oval(0,8,73,10,'#272a2a');
      shape('M-73 -1 L-73 9 C-61 21 61 21 73 9 L73 -1Z',gradient(-73,0,73,0,[[0,'#535352'],[.06,'#d4d3c7'],[.16,'#777771'],[.3,'#e6e7e4'],[.56,'#838887'],[.8,'#3d4144'],[.95,'#c0bbb0'],[1,'#545250']]));
      oval(0,0,73,10.5,'#f9f9ee');oval(0,.4,72,10.1,steel);
      oval(0,0,69,8.6,'#2a3239');oval(0,.5,67.3,7.9,'#888e90');
      oval(0,.6,63.5,6.8,'#515554');oval(0,1,62,6,'#bfc1bb');
      c.save();c.scale(1,.127);c.rotate(state.turn*pi/180);c.scale(1,1/.127);
      oval(-41.5,1,15,2.8,'#1b2326');
      rect(-15,-6,46,9,4,'#262d2f');rect(-16,-8,45,8,3,'#474d50');rect(-14,-8,38,1,1,'#8f9698');
      for(let x=-9;x<21;x+=4) rect(x,-7,1.2,4,.6,'#202729');
      c.restore();
      shape('M-72 5 C-54 17 54 17 72 5','#fbffff81',.9);
      shape('M-71 9 C-53 20 53 20 71 9','#171a1b82',1.7);
      shape('M-71 12 C-52 22 52 22 71 12','#f8f9fa91',.8);
      c.restore();
    }
    function studio(w,h,scale) {
      const night=false;
      c.fillStyle=night?gradient(-190,-200,280,135,[[0,'#8f8a82'],[.55,'#5f605e'],[1,'#383c3f']]):gradient(-180,-200,250,145,[[0,'#fbf7ed'],[.44,'#efe8dc'],[1,'#d6c8b5']]);
      c.fillRect(-w,-h,2*w,2*h);
      c.save();c.translate(-225,-247);c.rotate(-.14);
      c.filter='blur('+Math.max(3,scale*5)+'px)';
      c.globalAlpha=night ? .21 : .105;
      const tint=night?'#101923':'#5c583f';
      shape('M-32 0 Q128 68 251 310 Q125 81 -36 14Z',tint);
      for(let j=0;j<10;j++) {
        const x=j*20,y=22+j*10+j*j*1.3;
        c.save();c.translate(x,y);c.rotate(.36+j*.082);
        shape('M 0 0 Q 72 -79 191 -79 Q 121 -32 0 0Z',tint);
        shape('M 0 0 Q 31 77 17 167 Q -7 112 0 0Z',tint);
        c.restore();
      }
      c.restore();
      c.fillStyle=night?gradient(0,101,0,h,[[0,'#686865'],[1,'#92897e']]):gradient(0,101,0,h,[[0,'#ded1bc'],[.15,'#ece2d1'],[1,'#fffaf0']]);
      c.fillRect(-w,101,w*2,h+20);
      c.save();c.filter='blur('+scale*5+'px)';c.globalAlpha=.084;
      shape('M -500 105 L-260 103 L 120 322 L -88 330 Z','#29201b');
      shape('M 160 101 L 395 101 L 640 294 L 513 311 Z','#29201b');c.restore();
    }
  function seam(path,width=1) {
    c.save();shape(path,'#04081355',width*2.6);c.translate(1,1);c.setLineDash([2.1,2.5]);
    shape(path,'#fff6e85c',width);c.restore();
  }
  function weave(path) {
    c.save();c.clip(new Path2D(path));
    for(let k=-460;k<460;k+=2.2){
      shape('M'+k+' 0 l460 460','#fffaf012',.6);
      shape('M'+(k+.8)+' 0 l460 460','#080f1824',.65);
    }
    c.restore();
  }
  function cap(){
    shadow(227,332,203,46,.46,-.02);
    shadow(219,320,151,27,.6);
    const crown='M84 294 C84 185 130 115 253 113 C340 113 398 175 401 277 Q402 302 382 313 Q336 336 275 320 L85 310Z';
    shape(crown,gradient(92,160,401,266,[[0,-.18],[.12,.12],[.3,.16],[.6,-.03],[.66,-.2],[.76,-.29],[.94,-.51],[1,-.28]]));
    c.save();c.clip(new Path2D(crown));c.fillStyle=gradient(0,116,0,320,[[0,'#fcf6db30'],[.3,'#fdfffc00'],[.7,'#00000000'],[.94,'#090f1d50'],[1,'#111927aa']]);c.fillRect(70,90,350,260);c.restore();
    weave(crown);
    for(const path of ['M252 115 Q171 117 163 292','M252 115 Q309 129 320 297','M259 114 Q364 136 386 292','M246 115 Q117 112 96 292']){
      seam(path,1.1);c.save();c.translate(-4,0);c.setLineDash([2,2]);shape(path,'#ffffff42',1);c.restore();
    }
    for(const [x,y] of [[196,145],[273,143],[335,163],[136,174]]){
      oval(x,y,4,3.9,mix(-.42));oval(x,y+1,3.8,3.3,mix(.14));oval(x,y,2.35,2.4,mix(-.72));
    }
    oval(249,114,14,6,mix(-.41));oval(248,112,13,5,gradient(235,111,260,114,[[0,0],[.3,.22],[1,-.44]]));
    seam('M87 286 Q210 249 318 283 Q366 286 399 269');
    const bill='M90 288 Q188 255 312 290 Q352 305 368 305 Q301 301 240 329 Q94 393 29 344 Q18 329 90 288Z';
    c.save();c.translate(0,6);shape(bill,mix(-.6));c.restore();
    shape(bill,gradient(136,269,157,353,[[0,-.42],[.08,-.23],[.29,.016],[.65,.16],[1,-.1]]));weave(bill);
    for(let i=0;i<6;i++) {
      c.save();c.translate(i*7,-i*4);c.setLineDash([2.2,2.5]);
      shape('M32 334 Q45 353 103 352 Q157 349 224 321 Q258 307 298 302','#faf0df61',.95);
      c.restore();
    }
  }
  function tee(){
    shadow(245,399,165,19,.26);
    const top='M169 69 Q226 91 292 69 L367 100 Q382 110 418 194 L350 227 L332 193 L337 393 Q247 409 123 393 L128 195 L110 227 L42 194 Q66 125 93 100Z';
    c.save();c.shadowBlur=28;c.shadowOffsetY=10;c.shadowOffsetX=10;c.shadowColor='#251a1644';
    shape(top,gradient(65,0,388,6,[[0,-.24],[.11,.11],[.17,-.28],[.22,-.15],[.3,.04],[.44,.09],[.7,-.03],[.78,-.18],[.84,-.34],[.89,.01],[1,-.23]]));c.restore();
    c.save();c.clip(new Path2D(top));
    for(const path of ['M91 100 Q135 159 129 196','M367 100 Q322 160 332 193','M169 72 L95 105','M291 72 L365 105','M39 184 L115 219','M343 219 L418 183','M121 385 Q220 399 340 385'])seam(path,.8);
    for(const [x,y,z] of [[125,191,1],[341,168,-1],[305,401,-1],[123,328,1],[345,345,-1],[103,122,-1],[363,104,1]]){
      c.save();c.translate(x,y);c.scale(z,1);
      c.filter='blur(8px)';shape('M0 0 Q16 -28 32 -77 L17 49Z','#0a0e2140');
      shape('M12 41 Q17 -25 48 -82 L30 -6Z','#fff4dc22');c.restore();
    }
    c.restore();
    shape('M169 69 Q230 84 292 69 C285 126 177 126 169 69',mix(-.3));
    shape('M181 72 Q231 87 280 72 C270 111 190 111 181 72',mix(-.59));
    seam('M166 70 C177 131 283 131 295 70',.8);
    rect(218,79,24,13,1,'#ece3d6');rect(221,82,18,1,0,'#80807a');rect(226,85,8,1,0,'#80807a');
  }
  function tote(){
    shadow(234,397,189,25,.4);
    for(const [x,y] of [[8,4],[0,0]]){
      c.save();c.translate(x,y);const loop='M157 171 C157 1 304 1 304 171';
      shape(loop,mix(-.46),26);shape(loop,gradient(157,44,302,127,[[0,.19],[.3,.02],[.65,-.18],[1,.1]]),23);
      seam('M149 171 C149 -10 312 -10 312 171',.7);c.restore();
    }
    const panel='M80 144 Q209 153 380 144 L365 379 Q363 398 344 399 L116 399 Q96 398 95 379Z';
    shape(panel,gradient(83,144,375,153,[[0,-.34],[.05,.12],[.12,-.1],[.28,.06],[.6,.015],[.79,-.04],[.88,-.19],[.95,-.04],[1,-.35]]));
    weave(panel);
    seam('M81 163 Q201 170 376 163');seam('M120 399 L95 371');seam('M339 399 L366 370');
    for(const x of [145,291]){rect(x,146,25,33,1,mix(-.13));seam('M'+x+' 149 l23 27 v-27 l-23 27 v-27',.7)}
  }
  function base(size,photo){
    const key=[size,state.kind,state.color,state.backdrop,state.turn].join('|');
    if(!photo && surfaces.has(key)) return surfaces.get(key);
    const base=board(size);c=base.getContext('2d',{willReadFrequently:true});const k=size/460;
    c.setTransform(k,0,0,k,0,0);
    c.fillStyle='#fafaf9';c.fillRect(0,0,460,460);
    if(!photo && state.backdrop==='Sunlight'){
      c.save();c.translate(230,230);studio(460,460,k);c.restore();
    }
    if(photo){
      const scale=Math.min(460/photo.width,460/photo.height),w=photo.width*scale,h=photo.height*scale;
      c.drawImage(photo,(460-w)/2,(460-h)/2,w,h);
      return base;
    }
    if(state.kind==='journal'){
      c.translate(106,60);c.scale(1.1,1.1);shadow(162,316,181,29,.49,-.016);
      shadow(107,319,144,11,.73,-.055);shadow(109,317,130,5,.8,-.055);journal();
    }else if(state.kind==='tumbler'){
      c.translate(230,68);c.scale(1.14,1.14);shadow(65,279,148,22,.43,-.035);
      shadow(10,286,96,18,.47);shadow(0,285,75,11,.85);drink();
    }else if(state.kind==='cap')cap();
    else if(state.kind==='shirt')tee();
    else if(state.kind==='tote')tote();
    if(surfaces.size>=10)surfaces.delete(surfaces.keys().next().value);
    surfaces.set(key,base);return base;
  }
  function geometry(s,art){
    const [x,y,w,h,,r,skew]=shapes[s.kind];
    const tilt=s.angle*pi/180, k=s.scale/100, width=Math.min(w,h*art.width/art.height)*k, height=width*art.height/art.width;
    const cos=Math.abs(Math.cos(tilt)),sin=Math.abs(Math.sin(tilt)),bw=width*cos+height*sin,bh=width*sin+height*cos;
    const dx=w*s.x/100,dy=h*s.y/100;
    return {x,y,w,h,dx,dy,bw,bh,width,height,tilt,skew:skew+s.slant/100,
      radius:s.curve? (r||Math.max(bw*.62,92))*100/s.curve:0,
      warn:Math.abs(dx)+bw/2>w/2+.05||Math.abs(dy)+bh/2>h/2+.05||
        Math.abs(dy)+bh*(1+Math.abs(s.taper/100)*.85)/2+Math.abs(s.slant/100)*(bw/2+Math.abs(dx))>h/2+.05};
  }
  function render(canvas,s,logo,photo,size=920,guide=false){
    state=s;rgb=s.color.match(/[0-9a-f]{2}/gi).map(v=>parseInt(v,16));
    const layer=base(size,photo),art=logo||sampleLogo(),g=geometry(s,art);
    if(canvas.width!==size || canvas.height!==size)canvas.width=canvas.height=size;
    c=canvas.getContext('2d',{willReadFrequently:true});c.resetTransform();c.drawImage(layer,0,0);
    const {x,y,w,h,dx,dy,bw,bh,width,height,tilt,skew,radius}=g;
    const k=size/460;
    const sheet=board(Math.ceil(k*bw)+4,Math.ceil(k*bh)+4);
    const ctx=sheet.getContext('2d',{willReadFrequently:true});
    ctx.translate(sheet.width/2,sheet.height/2);ctx.scale(k,k);ctx.rotate(tilt);
    ctx.imageSmoothingQuality='high';ctx.drawImage(art,-width/2,-height/2,width,height);
    const fx=s.finish;
    if(fx!=='UV print'&&fx!=='Embroidery'&&fx!=='DTF print'){
      ctx.globalCompositeOperation='source-in';
      let ink=fx==='White ink'?'#fffffa':'#493121';
      if(fx==='Gold foil'||fx==='Silver engraving'){
        ink=ctx.createLinearGradient(-width/2,0,width/2,height*.2);
        const hues=fx==='Gold foil'?['#b68442','#f5d37b','#ffefbd','#d0a054','#ffe8a2']:['#a19f99','#fffefa','#c3c6c6','#f7f9fa','#979d9f'];
        hues.forEach((v,i)=>ink.addColorStop(i/4,v));
      }
      ctx.fillStyle=ink;ctx.fillRect(-width,-height,width*2,height*2);
    }
    const pixels=ctx.getImageData(0,0,sheet.width,sheet.height).data;
    const frame=c.getImageData(0,0,size,size),data=frame.data;
    const wrap=s.kind==='tumbler', spin=wrap?s.turn*pi/180:0, offset=dx/(radius||1)+spin;
    const rise=s.taper/100, lighting=s.light/100, thread=fx==='Embroidery';
    let seed=1937;
    for(let u=0;u<size;u++){
      const pos=(u+.5)/k-x;
      if(Math.abs(pos)>w/2+2)continue;
      let ax=pos-dx, bend=0,shade=1;
      if(radius){
        if(Math.abs(pos)>=radius)continue;
        const angle=Math.asin(pos/radius);
        const d=angle-offset;
        ax=radius*(wrap?Math.atan2(Math.sin(d),Math.cos(d)):d);
        bend=(Math.cos(angle)-1)*(wrap?11:19);
        shade=1-lighting*(.23*Math.abs(Math.sin(angle))+.13*Math.sin(angle));
      }
      const stretch=1+rise*(pos/w)*1.7;
      if(Math.abs(ax)>bw/2+1)continue;
      const mid=y+dy+bend+skew*pos;
      const top=Math.max(0,Math.floor((mid-bh*stretch/2-1)*k)),bot=Math.min(size,Math.ceil((mid+bh*stretch/2+1)*k));
      for(let v=top;v<bot;v++){
        const a=Math.floor(ax*k+sheet.width/2),b=Math.floor(((v+.5)-mid*k)/stretch+sheet.height/2);
        if(a<0||b<0||a>=sheet.width||b>=sheet.height)continue;
        const source=4*(b*sheet.width+a),alpha=pixels[source+3]/255;
        if(!alpha)continue;
        const target=4*(v*size+u);
        const lum=(data[target]+2*data[target+1]+data[target+2])/1020;
        const bright=(shade+lighting*(lum-.48)*.21)*(thread ? .95+.21*Math.sin((u+.52*v)*6/k):1);
        for(let i=0;i<3;i++)data[target+i]=data[target+i]*(1-alpha)+alpha*(pixels[source+i]*bright+lighting*lum*9);
      }
    }
    if(!photo){
      for(let j=0;j<data.length;j+=4){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const n=((seed>>>24)/255-.5)*(data[j]<190?14:7);
        data[j]+=n;data[j+1]+=n;data[j+2]+=n;
      }
    }
    c.putImageData(frame,0,0);
    if(guide){c.save();c.scale(k,k);c.strokeStyle='#fcfeff';c.lineWidth=1.6;c.strokeRect(x-w/2,y-h/2,w,h);
      c.strokeStyle=g.warn?'#e63329':'#0c7377';c.setLineDash([5,4]);c.strokeRect(x-w/2,y-h/2,w,h);c.restore()}
    return g;
  }
  return {render,geometry,shapes,swatches};
})();
