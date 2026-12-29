'use strict';
/* Company branding is device-local and shared across projects, not a server sync.
   Never persist generated watermark derivatives or rewrite archived photos. */
const Branding=(()=>{
  const defaults=()=>({logo:null,enabled:true,opacity:.14});
  const clampOpacity=v=>Number.isFinite(Number(v))?Math.max(.06,Math.min(.25,Number(v))):.14;
  const normalize=r=>({logo:r?.logo instanceof Blob?r.logo:null,enabled:r?.enabled!==false,opacity:clampOpacity(r?.opacity??.14)});
  let connection;
  function db(){if(!connection){connection=new Promise((ok,no)=>{const req=indexedDB.open('geo-field-branding',1);let abandoned=false;GF.watchOpen(req,no,()=>{abandoned=true},'branding-db');req.onupgradeneeded=()=>{if(abandoned){req.transaction.abort();return;}if(!req.result.objectStoreNames.contains('settings'))req.result.createObjectStore('settings');};req.onsuccess=()=>{if(abandoned){req.result.close();return;}const d=req.result;d.onversionchange=()=>{d.close();connection=null};ok(d)};req.onerror=()=>no(req.error||Error('Не удалось открыть настройки логотипа'));req.onblocked=()=>{abandoned=true;no(Error('Закройте другие окна приложения для обновления настроек.'))};}).catch(e=>{connection=null;throw e;});}return connection;}
  async function getSettings(){const d=await db();return new Promise((ok,no)=>{const tx=GF.watchTx(d.transaction('settings','readonly'),'branding-read');const req=tx.objectStore('settings').get('company');req.onsuccess=()=>ok(normalize(req.result));req.onerror=()=>no(req.error||Error('Не удалось прочитать логотип'));tx.onabort=()=>no(tx.error||Error('Чтение настроек отменено'));});}
  async function saveSettings(config){const value=normalize(config),d=await db();return new Promise((ok,no)=>{const tx=GF.watchTx(d.transaction('settings','readwrite'),'branding-write');tx.oncomplete=()=>ok(value);tx.onabort=()=>no(tx.error||Error('Не удалось сохранить логотип'));tx.objectStore('settings').put(value,'company');});}
  async function normalizeLogo(file){
    if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Выберите PNG, JPEG или WebP.');
    if(file.size<=0||file.size>10*1024*1024)throw Error('Размер файла логотипа должен быть до 10 МБ.');
    const im=await decode(file),w=im.naturalWidth,h=im.naturalHeight;if(!w||!h||w*h>32e6)throw Error('Некорректный или слишком большой логотип.');
    const scale=Math.min(1,768/Math.max(w,h)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*scale));c.height=Math.max(1,Math.round(h*scale));
    try{c.getContext('2d').drawImage(im,0,0,c.width,c.height);const blob=await canvasBlob(c,'image/png');if(blob.size>4*1024*1024)throw Error('Логотип слишком большой. Попробуйте меньший файл.');return blob;}finally{c.width=c.height=1;}
  }
  async function logoFor(config){if(config.logo)return decode(config.logo);const logo=await getDefaultLogo();if(!logo)throw Error('Не удалось загрузить логотип компании.');return logo;}
  async function getLogo(){return logoFor(await getSettings());}
  // The built-in white-on-black logo is a readable corner stamp. For its
  // full-frame watermark keep the light glyphs, not the rectangular background.
  async function watermarkLogoFor(config){
    const logo=await logoFor(config);
    if(config.logo)return logo;
    const c=document.createElement('canvas');c.width=logo.naturalWidth;c.height=logo.naturalHeight;
    const ctx=c.getContext('2d',{willReadFrequently:true});ctx.drawImage(logo,0,0);
    const image=ctx.getImageData(0,0,c.width,c.height),p=image.data;
    for(let i=0;i<p.length;i+=4){const brightness=.2126*p[i]+.7152*p[i+1]+.0722*p[i+2];p[i+3]=Math.round(p[i+3]*Math.max(0,Math.min(1,(brightness-18)/220)));p[i]=p[i+1]=p[i+2]=255;}
    ctx.putImageData(image,0,0);return c;
  }
  async function exportCopy(marked,config){
    if(!config.enabled)return marked;
    if(!marked||marked.type!=='image/jpeg')throw Error('Не удалось получить оформленную фотографию.');
    const [im,logo]=await Promise.all([decode(marked),watermarkLogoFor(config)]),w=im.naturalWidth,h=im.naturalHeight;
    if(!w||!h||w*h>12e6)throw Error('Не удалось подготовить водяной знак: размер изображения слишком большой.');
    const c=document.createElement('canvas');c.width=w;c.height=h;
    try{const ctx=c.getContext('2d');ctx.drawImage(im,0,0,w,h);const unit=Math.min(w,h),tileW=unit*.28,tileH=Math.min(unit*.23,tileW*(logo.naturalHeight||logo.height)/(logo.naturalWidth||logo.width)),drawW=tileH*(logo.naturalWidth||logo.width)/(logo.naturalHeight||logo.height),stepX=Math.max(unit*.43,drawW*1.65),stepY=Math.max(unit*.28,tileH*2.15),diag=Math.hypot(w,h);ctx.save();ctx.translate(w/2,h/2);ctx.rotate(-Math.PI/7);ctx.globalAlpha=clampOpacity(config.opacity);let row=0;for(let y=-diag;y<diag;y+=stepY){for(let x=-diag+(row%2)*stepX/2;x<diag;x+=stepX)ctx.drawImage(logo,x,y,drawW,tileH);row++;}ctx.restore();return await canvasBlob(c,'image/jpeg',.94);}finally{c.width=c.height=1;}
  }
  const dialog=$('brandSettingsDialog'),file=$('brandLogoInput'),preview=$('brandLogoPreview'),slider=$('brandOpacity'),toggle=$('brandWatermarkDefault'),status=$('brandSettingsStatus');let draft=null,seq=0,url='',busy=false;
  document.body.append(dialog);
  function display(){if(url)URL.revokeObjectURL(url);url='';if(!draft)return;if(draft.logo){url=URL.createObjectURL(draft.logo);preview.src=url;}else preview.src=brandImage.trim();toggle.checked=draft.enabled;slider.value=String(Math.round(draft.opacity*100));$('brandOpacityValue').value=slider.value+'%';}
  function setBusy(v){busy=v;for(const k of ['brandLogoInput','brandLogoReset','brandSettingsSave','brandOpacity','brandWatermarkDefault'])$(k).disabled=v;}
  $('brandSettingsOpen').onclick=async()=>{if(dialog.open)return;const token=++seq;status.textContent='Загрузка настроек…';draft=null;file.value='';setBusy(true);dialog.showModal();try{const config=await getSettings();if(token!==seq||!dialog.open)return;draft=config;display();status.textContent='Настройки относятся ко всем проектам на этом устройстве.';setBusy(false);}catch(e){if(token===seq){status.textContent=e.message;}}};
  file.onchange=async()=>{const f=file.files?.[0];if(!f||!draft||busy)return;const token=seq;setBusy(true);status.textContent='Проверяю изображение…';try{const logo=await normalizeLogo(f);if(token!==seq||!dialog.open)return;draft.logo=logo;display();status.textContent='Логотип готов. Нажмите «Сохранить настройки».';}catch(e){if(token===seq)status.textContent=e.message;}finally{file.value='';if(token===seq)setBusy(false);}};
  $('brandLogoReset').onclick=()=>{if(!draft||busy)return;draft.logo=null;display();status.textContent='Будет возвращён стандартный логотип после сохранения.';};
  toggle.onchange=()=>{if(draft)draft.enabled=toggle.checked};slider.oninput=()=>{if(draft)draft.opacity=clampOpacity(Number(slider.value)/100);$('brandOpacityValue').value=slider.value+'%';};
  $('brandSettingsSave').onclick=async()=>{if(!draft||busy)return;const token=seq;setBusy(true);status.textContent='Сохранение…';try{await saveSettings(draft);if(token===seq&&dialog.open){status.textContent='Сохранено для всех проектов на этом устройстве.';setBusy(false);dialog.close();}}catch(e){if(token===seq){status.textContent=e.message;setBusy(false);}}};
  $('brandSettingsClose').onclick=()=>{if(!busy||!draft)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy&&draft)e.preventDefault()});dialog.addEventListener('close',()=>{seq++;draft=null;file.value='';preview.removeAttribute('src');if(url)URL.revokeObjectURL(url);url='';setBusy(false);});
  return {getSettings,saveSettings,normalizeLogo,getLogo,exportCopy};
})();
