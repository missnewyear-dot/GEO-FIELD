'use strict';
/* GEO FIELD 0.10.2: local camera zoom. No storage or network changes. */
const cameraZoomUI = (() => {
  const wrap=$('zoomWrap'), frame=$('viewfinder'), video=$('video');
  const bar=document.createElement('div'), label=document.createElement('span'), dial=document.createElement('div');
  bar.className='gf-zoom-presets'; label.className='gf-zoom-label'; label.setAttribute('aria-live','polite');
  dial.className='gf-zoom-dial'; dial.hidden=true;
  dial.innerHTML='<div class="gf-zoom-dial-title">Точное приближение</div><div class="gf-zoom-ring" tabindex="0" role="slider" aria-label="Точное приближение"><span></span></div><div class="gf-zoom-dial-actions"><button type="button" aria-label="Уменьшить">−</button><button type="button">Готово</button><button type="button" aria-label="Увеличить">+</button></div>';
  wrap.replaceChildren(bar,label,dial); const ring=dial.querySelector('.gf-zoom-ring'), readout=ring.querySelector('span');
  const [minus,done,plus]=dial.querySelectorAll('button');
  let track=null, mode='digital', min=1,max=5,step=.1, actual=1,target=1, job=null, serial=0, owner='', preferred=new Map(), hold=0, held=false;
  const touches=new Map();let pinch=null, dialPointer=null;
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  const snap=n=>Math.round(clamp(min+Math.round((n-min)/step)*step,min,max)*1000)/1000;
  const format=n=>Number(n.toFixed(2)).toLocaleString('ru-RU')+'×';
  const digital=()=>track&&mode==='digital'?actual:1;
  function update(){
    const n=actual; label.textContent=format(n)+(mode==='digital'?' · цифровой':'');
    for(const b of bar.children){const selected=Math.abs(Number(b.dataset.zoom)-n)<Math.max(.03,step/2);b.setAttribute('aria-pressed',String(selected));}
    readout.textContent=format(n);ring.style.setProperty('--arc',((n-min)/(max-min||1)*270)+'deg');
    ring.setAttribute('aria-valuemin',min);ring.setAttribute('aria-valuemax',max);ring.setAttribute('aria-valuenow',n);ring.setAttribute('aria-valuetext',format(n));
    video.style.setProperty('--gf-digital-zoom',digital());
  }
  function stopHold(){clearTimeout(hold);hold=0;}
  function showDial(){if(track&&!saving){dial.hidden=false;update();}}
  function hideDial(){dial.hidden=true;dialPointer=null;}
  function presets(){
    bar.replaceChildren();let options=[min,1,2,3,5,max].filter(n=>n>=min&&n<=max).map(snap);options=[...new Set(options)].sort((a,b)=>a-b);
    if(options.length>6)options=options.slice(0,5).concat(options.at(-1));
    for(const n of options){const b=document.createElement('button');b.type='button';b.dataset.zoom=n;b.textContent=format(n);b.setAttribute('aria-label','Зум '+format(n));
      b.addEventListener('pointerdown',e=>{if(e.button!==0)return;held=false;stopHold();hold=setTimeout(()=>{held=true;showDial();},450)});
      for(const event of ['pointerup','pointercancel','pointerleave'])b.addEventListener(event,stopHold);
      b.addEventListener('contextmenu',e=>{e.preventDefault();stopHold();held=true;showDial();});
      b.onclick=()=>{if(held){held=false;return;}hideDial();set(n);};bar.append(b);
    }
  }
  function set(n){
    if(!track||saving||!Number.isFinite(n))return;
    target=snap(n);
    if(mode==='digital'){actual=target;preferred.set(owner,actual);update();return;}
    if(!job){const t=track, token=serial; job=apply(t,token);}
  }
  async function apply(t,token){
    try{
      while(token===serial&&t===track&&Math.abs(target-actual)>.0005){
        const want=target;
        await GF.wait(t.applyConstraints({advanced:[{zoom:want}]}),5000,'camera-zoom');
        if(token!==serial||t!==track)return;
        const got=t.getSettings?.().zoom;
        if(!Number.isFinite(got))throw Error('Камера не сообщила значение зума.');
        actual=got;preferred.set(owner,actual);update();
        if(target===want){target=actual;break;}
      }
    }catch(e){if(token===serial&&t===track){const got=t.getSettings?.().zoom;if(Number.isFinite(got))actual=got;target=actual;update();message('Камера не применила запрошенное приближение.');}}
    finally{if(token===serial){job=null;}}
  }
  function attach(t,settings){
    detach();track=t;owner=settings.deviceId||settings.facingMode||'camera';
    let caps;try{caps=t.getCapabilities?.().zoom}catch{}
    const native=Number.isFinite(caps?.min)&&Number.isFinite(caps?.max)&&caps.max>caps.min&&Number.isFinite(settings.zoom)&&typeof t.applyConstraints==='function';
    mode=native?'native':'digital';min=native?caps.min:1;max=native?caps.max:5;step=native&&Number.isFinite(caps.step)&&caps.step>0?caps.step:.1;
    actual=native?settings.zoom:1;target=actual;wrap.hidden=false;presets();update();
    if(preferred.has(owner))set(preferred.get(owner));
  }
  function detach(){serial++;track=null;job=null;stopHold();hideDial();touches.clear();pinch=null;actual=target=1;wrap.hidden=true;video.style.setProperty('--gf-digital-zoom','1');}
  function capture(v,canvas){const w=v.videoWidth,h=v.videoHeight,z=digital();const sw=w/z,sh=h/z;canvas.getContext('2d').drawImage(v,(w-sw)/2,(h-sh)/2,sw,sh,0,0,w,h);}
  const distance=()=>{const [a,b]=[...touches.values()];return a&&b?Math.hypot(a.x-b.x,a.y-b.y):0;};
  frame.addEventListener('pointerdown',e=>{if(e.pointerType!=='touch'||!track||saving)return;touches.set(e.pointerId,{x:e.clientX,y:e.clientY});try{frame.setPointerCapture(e.pointerId)}catch{}if(touches.size===2)pinch={d:distance(),z:target};});
  frame.addEventListener('pointermove',e=>{if(!touches.has(e.pointerId))return;touches.set(e.pointerId,{x:e.clientX,y:e.clientY});if(pinch&&touches.size===2&&pinch.d>0){e.preventDefault();set(pinch.z*distance()/pinch.d);}});
  function end(e){touches.delete(e.pointerId);if(touches.size!==2)pinch=null;}
  for(const event of ['pointerup','pointercancel','lostpointercapture'])frame.addEventListener(event,end);
  function dialAt(e){const r=ring.getBoundingClientRect(),a=Math.atan2(e.clientX-r.left-r.width/2,-(e.clientY-r.top-r.height/2))*180/Math.PI;const t=clamp((a+135)/270,0,1);set(min+(max-min)*t);}
  ring.addEventListener('pointerdown',e=>{if(e.button!==0)return;dialPointer=e.pointerId;ring.setPointerCapture(e.pointerId);dialAt(e);});
  ring.addEventListener('pointermove',e=>{if(dialPointer===e.pointerId)dialAt(e)});
  for(const event of ['pointerup','pointercancel','lostpointercapture'])ring.addEventListener(event,()=>{dialPointer=null;});
  ring.addEventListener('keydown',e=>{if(['ArrowRight','ArrowUp','ArrowLeft','ArrowDown','Home','End'].includes(e.key)){e.preventDefault();set(e.key==='Home'?min:e.key==='End'?max:target+(['ArrowRight','ArrowUp'].includes(e.key)?step:-step));}});
  minus.onclick=()=>set(target-step);plus.onclick=()=>set(target+step);done.onclick=hideDial;
  return {attach,detach,capture,hideDial,get adjusting(){return !!job;}};
})();
