/* SignBridge avatar engine: articulated 2D hands (forward kinematics), 2-bone arm IK, swappable original skins. */
let ctx=null;const ORG={x:0,y:0};const FONT="'DejaVu Sans','Segoe UI',Arial,sans-serif";
const ss=x=>x*x*(3-2*x);
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const lerp=(a,b,u)=>a+(b-a)*u;
function rr(x,y,w,h,r){ctx.beginPath();ctx.roundRect(x,y,w,h,r);}
function dot(x,y,r,fill){ctx.fillStyle=fill;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();}
function txt(s,x,y,size,col,weight,align){ctx.font=(weight||'400')+' '+size+'px '+FONT;ctx.fillStyle=col;ctx.textAlign=align||'left';ctx.textBaseline='alphabetic';ctx.fillText(s,x,y);}
/* ================= 3D helpers ================= */
const V={add:(a,b)=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]],sub:(a,b)=>[a[0]-b[0],a[1]-b[1],a[2]-b[2]],
 mul:(a,k)=>[a[0]*k,a[1]*k,a[2]*k],dot:(a,b)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2],
 cross:(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]],
 norm:a=>{const l=Math.hypot(a[0],a[1],a[2])||1;return[a[0]/l,a[1]/l,a[2]/l];},
 yaw:(a,th)=>[a[0]*Math.cos(th)+a[2]*Math.sin(th),a[1],-a[0]*Math.sin(th)+a[2]*Math.cos(th)],
 pitch:(a,ph)=>[a[0],a[1]*Math.cos(ph)-a[2]*Math.sin(ph),a[1]*Math.sin(ph)+a[2]*Math.cos(ph)]};

/* ================= hand template (cm). Right hand, palm normal = +z, fingers = +y, thumb at +x ================= */
const MCP={idx:[2.4,9.2,0],mid:[0.6,9.6,0],ring:[-1.3,9.0,0],pnk:[-3.0,8.0,0]};
const LEN={idx:[4.0,2.4,2.0],mid:[4.4,2.8,2.2],ring:[4.0,2.6,2.1],pnk:[3.2,2.0,1.9]};
const THUMB_CMC=[2.6,2.0,0],TLEN=[3.2,2.9,2.4];
const PALM=[[-3.0,0.2,0],[3.0,0.2,0],[3.7,3.6,0],[2.4,9.2,0],[0.6,9.6,0],[-1.3,9.0,0],[-3.0,8.0,0]];
const CH=[[1,2,3,4],[5,6,7,8],[9,10,11,12],[13,14,15,16],[17,18,19,20]];
const WCM=[2.4,1.95,2.05,1.9,1.7];
const PXCM=4.6;

/* finger = [flexMCP, flexPIP, flexDIP (deg, toward palm), sideways tilt (deg, + toward thumb side)]
   thumb = three bone directions (palm-local) */
const FLAT=(sp)=>({idx:[0,0,0,sp[0]],mid:[0,0,0,sp[1]],ring:[0,0,0,sp[2]],pnk:[0,0,0,sp[3]]});
const HS={
 relaxed:{f:{idx:[12,18,10,3],mid:[14,20,10,0],ring:[16,22,10,-2],pnk:[18,24,12,-5]},th:[[0.4,0.85,0.35],[0.3,0.9,0.3],[0.3,0.9,0.3]]},
 flatThumbOut:{f:FLAT([1.5,0,-1,-2.5]),th:[[0.75,0.6,0.2],[0.85,0.5,0.15],[0.9,0.42,0.1]]},
 flatThumbSide:{f:FLAT([0.5,0,-0.5,-1.5]),th:[[0.45,0.88,0.15],[0.3,0.94,0.12],[0.25,0.96,0.1]]},
 aThumbUp:{f:{idx:[80,100,55,1],mid:[84,100,55,0],ring:[88,100,55,-1],pnk:[90,98,55,-2]},th:[[0.35,0.88,0.3],[0.2,0.97,0.1],[0.12,0.99,0.05]]}
};
function lerpHS(A,B,u){
  if(A===B)return A;const o={f:{},th:[]};
  for(const n of ['idx','mid','ring','pnk'])o.f[n]=A.f[n].map((v,i)=>lerp(v,B.f[n][i],u));
  o.th=A.th.map((v,i)=>v.map((c,j)=>lerp(c,B.th[i][j],u)));return o;
}
function buildHand(h,mirror){
  const P=new Array(21);P[0]=[0,0,0];P[1]=THUMB_CMC.slice();
  let cur=THUMB_CMC.slice();
  for(let i=0;i<3;i++){cur=V.add(cur,V.mul(V.norm(h.th[i]),TLEN[i]));P[2+i]=cur;}
  ['idx','mid','ring','pnk'].forEach((n,k)=>{
    const [a,b,c,t]=h.f[n];let pos=MCP[n].slice();P[5+4*k]=pos;let phi=0;const tl=t*Math.PI/180;
    [a,b,c].forEach((ang,j)=>{phi+=ang*Math.PI/180;
      pos=V.add(pos,V.mul([Math.cos(phi)*Math.sin(tl),Math.cos(phi)*Math.cos(tl),Math.sin(phi)],LEN[n][j]));P[6+4*k+j]=pos;});
  });
  const poly=PALM.map(p=>p.slice());
  if(mirror){for(const p of P)p[0]=-p[0];for(const p of poly)p[0]=-p[0];}
  return {P,poly};
}
/* place a hand: origin = wrist (screen px), dirV/palmV in view space (x right, y up, z toward viewer) */
function placeHand(local,origin,dirV,palmV,scale){
  const y=V.norm(dirV);let z=V.sub(palmV,V.mul(y,V.dot(palmV,y)));z=V.norm(z);const x=V.cross(y,z);
  const tf=p=>{const w=V.add(V.add(V.mul(x,p[0]),V.mul(y,p[1])),V.mul(z,p[2]));
    return{x:origin.x+w[0]*scale,y:origin.y-w[1]*scale,z:(origin.z||0)+w[2]*scale};};
  return{pts:local.P.map(tf),poly:local.poly.map(tf),normal:z,tf};
}

/* ================= hand styles + drawing ================= */
const HSTYLE={
 base:{fill:'#e2e8f0',back:'#cbd5e1',out:'#0b1220',crease:'#64748b',nail:'#f8fafc',joint:'#94a3b8'},
 robo:{fill:'#99f6e4',back:'#5eead4',out:'#0f766e',crease:'#0f766e',nail:'#ccfbf1',joint:'#14b8a6'},
 fox:{fill:'#fff7ed',back:'#fdba74',out:'#9a3412',crease:'#c2410c',nail:'#7c2d12',joint:'#fb923c'}
};
function handItems(Hd,st,sc){
  const front=Hd.normal[2]>0;const items=[];
  const pz=Hd.poly.reduce((s,p)=>s+p.z,0)/Hd.poly.length;
  items.push({z:pz,draw(){
    ctx.lineJoin='round';ctx.beginPath();Hd.poly.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();
    ctx.fillStyle=front?st.fill:st.back;ctx.fill();ctx.strokeStyle=st.out;ctx.lineWidth=3;ctx.stroke();
    if(front){ctx.strokeStyle=st.crease;ctx.lineWidth=2;ctx.lineCap='round';
      for(const [a,b] of [[[-2.4,4.4,0],[2.0,5.0,0]],[[-2.2,6.4,0],[1.6,6.8,0]]]){const p=Hd.tf(a),q=Hd.tf(b);ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(q.x,q.y);ctx.stroke();}}
    else{for(const i of [5,9,13,17])dot(Hd.pts[i].x,Hd.pts[i].y,2.6*sc/PXCM,st.joint);}
  }});
  CH.forEach((ch,ci)=>{
    const pts=ch.map(i=>Hd.pts[i]);const w=WCM[ci]*sc;
    const z=(pts[0].z+pts[1].z+pts[2].z+pts[3].z)/4+0.6;
    items.push({z,draw(){
      ctx.lineCap='round';ctx.lineJoin='round';
      for(let pass=0;pass<2;pass++)for(let i=0;i<3;i++){const a=pts[i],b=pts[i+1];
        ctx.strokeStyle=pass===0?st.out:(front?st.fill:st.back);ctx.lineWidth=w*(1-0.09*i)+(pass===0?3.4:0);
        ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();}
      if(!front){const a=pts[2],b=pts[3];ctx.strokeStyle=st.nail;ctx.lineWidth=w*0.5;
        ctx.beginPath();ctx.moveTo(lerp(a.x,b.x,0.35),lerp(a.y,b.y,0.35));ctx.lineTo(lerp(a.x,b.x,0.9),lerp(a.y,b.y,0.9));ctx.stroke();}
      else{ctx.strokeStyle=st.crease;ctx.lineWidth=1.6;
        for(const i of [1,2]){const a=pts[i-1],b=pts[i+1];const dx=b.x-a.x,dy=b.y-a.y,l=Math.hypot(dx,dy)||1;const nx=-dy/l*w*0.32,ny=dx/l*w*0.32;
          ctx.beginPath();ctx.moveTo(pts[i].x-nx,pts[i].y-ny);ctx.lineTo(pts[i].x+nx,pts[i].y+ny);ctx.stroke();}}
    }});
  });
  return items;
}
function flush(items){items.sort((a,b)=>a.z-b.z);items.forEach(i=>i.draw());}
/* ================= arm IK + skins (original characters) ================= */
function limb(a,b,w,col){ctx.strokeStyle=col;ctx.lineWidth=w;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();}
function ik(S,T,L1,L2,sgn){
  const dx=T.x-S.x,dy=T.y-S.y;const d=Math.hypot(dx,dy)||1;
  const dd=clamp(d,Math.abs(L1-L2)+1,L1+L2-1);const a=Math.atan2(dy,dx);
  const A=Math.acos(clamp((L1*L1+dd*dd-L2*L2)/(2*L1*dd),-1,1));
  const cands=[a+A,a-A].map(th=>({x:S.x+L1*Math.cos(th),y:S.y+L1*Math.sin(th)}));
  let best=cands[0],bs=-1e9;for(const e of cands){const sc=e.y+0.6*(e.x-S.x)*sgn;if(sc>bs){bs=sc;best=e;}}
  return{E:best,H:{x:S.x+dx/d*dd,y:S.y+dy/d*dd}};
}
const SK={
 base:{label:'Base',armW:14,arm:'#cbd5e1',joint:'#fbbf24',hand:'base',
  torso(){ctx.strokeStyle='#cbd5e1';ctx.lineWidth=5;ctx.fillStyle='#1b2740';rr(-75,-50,150,200,30);ctx.fill();ctx.stroke();},
  head(){ctx.strokeStyle='#cbd5e1';ctx.lineWidth=5;ctx.fillStyle='#1b2740';ctx.beginPath();ctx.arc(0,0,58,0,Math.PI*2);ctx.fill();ctx.stroke();
    dot(-20,-8,6,'#cbd5e1');dot(20,-8,6,'#cbd5e1');ctx.beginPath();ctx.arc(0,12,16,0.2,Math.PI-0.2);ctx.stroke();}},
 robo:{label:'Robo',armW:22,arm:'#5eead4',joint:'#0f766e',hand:'robo',
  torso(){ctx.fillStyle='#14b8a6';ctx.strokeStyle='#0f766e';ctx.lineWidth=5;rr(-75,-50,150,200,30);ctx.fill();ctx.stroke();
    ctx.fillStyle='#0b1220';rr(-40,-8,80,64,12);ctx.fill();dot(-20,30,7,'#5eead4');dot(0,30,7,'#fbbf24');dot(20,30,7,'#f43f5e');},
  head(){ctx.strokeStyle='#0f766e';ctx.lineWidth=5;ctx.beginPath();ctx.moveTo(0,-48);ctx.lineTo(0,-74);ctx.stroke();dot(0,-80,8,'#fbbf24');
    ctx.fillStyle='#14b8a6';rr(-60,-48,120,96,26);ctx.fill();ctx.stroke();ctx.fillStyle='#0b1220';rr(-46,-30,92,56,14);ctx.fill();
    dot(-21,-6,9,'#5eead4');dot(21,-6,9,'#5eead4');ctx.strokeStyle='#5eead4';ctx.lineWidth=4;ctx.lineCap='round';ctx.beginPath();ctx.arc(0,8,13,0.25,Math.PI-0.25);ctx.stroke();}},
 fox:{label:'Fox',armW:22,arm:'#fb923c',joint:'#c2410c',cuff:'#7c2d12',hand:'fox',
  back(){ctx.fillStyle='#f97316';ctx.beginPath();ctx.moveTo(40,120);ctx.quadraticCurveTo(190,140,160,10);ctx.quadraticCurveTo(110,90,40,60);ctx.closePath();ctx.fill();
    ctx.fillStyle='#fff7ed';ctx.beginPath();ctx.moveTo(160,10);ctx.quadraticCurveTo(168,50,150,62);ctx.quadraticCurveTo(134,40,160,10);ctx.fill();},
  torso(){ctx.fillStyle='#f97316';ctx.strokeStyle='#c2410c';ctx.lineWidth=5;rr(-75,-50,150,200,40);ctx.fill();ctx.stroke();
    ctx.fillStyle='#fff7ed';ctx.beginPath();ctx.ellipse(0,32,38,62,0,0,Math.PI*2);ctx.fill();},
  head(){ctx.fillStyle='#f97316';ctx.strokeStyle='#c2410c';ctx.lineWidth=5;
    for(const sx of [-1,1]){ctx.beginPath();ctx.moveTo(sx*54,-18);ctx.lineTo(sx*50,-84);ctx.lineTo(sx*10,-50);ctx.closePath();ctx.fill();ctx.stroke();
      ctx.fillStyle='#7c2d12';ctx.beginPath();ctx.moveTo(sx*44,-30);ctx.lineTo(sx*42,-68);ctx.lineTo(sx*20,-48);ctx.closePath();ctx.fill();ctx.fillStyle='#f97316';}
    ctx.beginPath();ctx.arc(0,0,58,0,Math.PI*2);ctx.fill();ctx.stroke();ctx.fillStyle='#fff7ed';ctx.beginPath();ctx.ellipse(0,20,36,27,0,0,Math.PI*2);ctx.fill();
    dot(0,6,8,'#1f2937');dot(-23,-10,7,'#1f2937');dot(23,-10,7,'#1f2937');
    ctx.strokeStyle='#1f2937';ctx.lineWidth=3;ctx.lineCap='round';ctx.beginPath();ctx.arc(0,16,11,0.3,Math.PI-0.3);ctx.stroke();}}
};
const KEYS=['base','robo','fox'];
const IRp={x:-92,y:165},ILp={x:92,y:165};
const K=(t,x,y,s,h,dir,palm)=>({t,x,y,s:s||1,h:h||'relaxed',dir:dir||[0,1,0],palm:palm||[0,0,1]});
const idleR=t=>K(t,IRp.x,IRp.y,1,'relaxed',[0.05,-1,0.1],[1,0,0.1]);
const idleL=t=>K(t,ILp.x,ILp.y,1,'relaxed',[-0.05,-1,0.1],[-1,0,0.1]);
function sample(kf,t){
  const mk=(a,b,u)=>({x:lerp(a.x,b.x,u),y:lerp(a.y,b.y,u),s:lerp(a.s,b.s,u),
    hs:lerpHS(HS[a.h],HS[b.h],u),dir:a.dir.map((v,i)=>lerp(v,b.dir[i],u)),palm:a.palm.map((v,i)=>lerp(v,b.palm[i],u))});
  if(t<=kf[0].t)return mk(kf[0],kf[0],0);
  for(let i=0;i<kf.length-1;i++){const a=kf[i],b=kf[i+1];if(t>=a.t&&t<=b.t)return mk(a,b,ss((t-a.t)/(b.t-a.t||1)));}
  const l=kf[kf.length-1];return mk(l,l,0);
}
/* hands only, enlarged, optional turned view (used for the close-up and the check sheet) */
/* opts: {zoom} fixed zoom, or {fit:[w,h]} to fill a box. The view is turned by yaw and tilted down by pitch. */
function handsView(list,cx,cy,yaw,pitch,st,opts){
  const mx=list.reduce((a,p)=>a+p.x,0)/list.length,my=list.reduce((a,p)=>a+p.y,0)/list.length;
  const items=[];let x0=1e9,x1=-1e9,y0=1e9,y1=-1e9;
  const rot=v=>V.pitch(V.yaw(v,yaw),pitch);
  for(const p of list){
    const off=rot([p.x-mx,-(p.y-my),0]);
    const o={x:off[0],y:-off[1],z:off[2]};
    const sc=PXCM*p.s;
    const Hd=placeHand(buildHand(p.hs,p.mirror),o,rot(p.dir),rot(p.palm),sc);
    for(const q of Hd.pts.concat(Hd.poly)){x0=Math.min(x0,q.x);x1=Math.max(x1,q.x);y0=Math.min(y0,q.y);y1=Math.max(y1,q.y);}
    items.push(...handItems(Hd,st,sc));
  }
  const bw=x1-x0+16,bh=y1-y0+16;
  const s=opts.zoom||Math.min(opts.fit[0]/bw,opts.fit[1]/bh,4);
  ctx.save();ctx.translate(cx,cy);ctx.scale(s,s);ctx.translate(-(x0+x1)/2,-(y0+y1)/2);
  flush(items);ctx.restore();
}
function figure(key,p,face){
  const sk=SK[key],st=HSTYLE[sk.hand];ctx.save();ctx.translate(ORG.x,ORG.y);
  if(sk.back)sk.back();sk.torso();ctx.save();ctx.translate(0,-110);if(face&&face!=='neutral')ctx.rotate(0.05);sk.head();brows(key,face);ctx.restore();
  const items=[];
  for(const [S,pp,sgn] of [[{x:-62,y:-30},p.R,-1],[{x:62,y:-30},p.L,1]]){
    const r=ik(S,pp,105,100,sgn);limb(S,r.E,sk.armW,sk.arm);limb(r.E,r.H,sk.armW,sk.arm);
    if(sk.cuff){const f={x:r.E.x+(r.H.x-r.E.x)*0.78,y:r.E.y+(r.H.y-r.E.y)*0.78};limb(f,r.H,sk.armW+3,sk.cuff);}
    dot(S.x,S.y,sk.armW*0.62,sk.joint);dot(r.E.x,r.E.y,sk.armW*0.62,sk.joint);
    const sc=PXCM*pp.s;const Hd=placeHand(buildHand(pp.hs,pp.mirror),{x:r.H.x,y:r.H.y,z:0},pp.dir,pp.palm,sc);
    items.push(...handItems(Hd,st,sc));
  }
  flush(items);ctx.restore();
}

/* eyebrows are grammar in ASL: furrowed = wh-question (what/where/how), raised = yes/no question */
const EYE={base:{x:20,y:-8,col:'#e6edf7'},robo:{x:21,y:-6,col:'#5eead4'},fox:{x:23,y:-10,col:'#7c2d12'}};
function brows(key,face){const e=EYE[key];ctx.strokeStyle=e.col;ctx.lineWidth=4;ctx.lineCap='round';
  for(const sx of [-1,1]){const xo=sx*(e.x+10),xi=sx*(e.x-10);ctx.beginPath();
    if(face==='wh'){ctx.moveTo(xo,e.y-24);ctx.lineTo(xi,e.y-14);}
    else if(face==='yn'){ctx.moveTo(xo,e.y-24);ctx.quadraticCurveTo((xo+xi)/2,e.y-36,xi,e.y-26);}
    else{ctx.moveTo(xo,e.y-21);ctx.quadraticCurveTo((xo+xi)/2,e.y-25,xi,e.y-21);}
    ctx.stroke();}}

