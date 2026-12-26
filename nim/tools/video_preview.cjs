const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const dir = process.argv[2];
const port=18765, host='127.0.0.1:'+port;
let busy=false;
const html = String.raw`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Guia do Exilado · Teste de vídeo</title>
<style>
body{margin:0;background:#090807;color:#ffd69e;font:14px Segoe UI,sans-serif}
header{padding:8px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
button{font:inherit;color:inherit;background:#2b2119;border:1px solid #946e48;border-radius:6px;padding:5px 10px;cursor:pointer}
main{position:relative;aspect-ratio:16/9;width:min(100vw,calc((100vh - 62px)*16/9));margin:auto}
iframe{border:0;display:block}#player{width:100%;height:100%}
#kit{position:absolute;top:4%;left:1%;width:clamp(340px,35%,640px);height:min(72%,660px)}
#kit[hidden]{display:none}
@media(max-width:960px){#kit{position:static;width:100%;height:540px}}
</style>
<header><b>Guia do Exilado</b><button id="toggle">Ocultar kit</button><button id="swap">Trocar vídeo</button><button id="read">Ler esta aba</button>
<label>Imagem ou vídeo <input type="file" id="file" accept="video/*,image/*"></label></header>
<div style="padding:6px 12px;background:#261f18" id="result" role="status">Leitura local · selecione esta aba, abra um arquivo ou cole uma imagem</div>
<main><iframe id="player" title="PoE 2" referrerpolicy="strict-origin-when-cross-origin" src="https://www.youtube.com/embed/uOxXQ1GvD80?start=14&mute=1"></iframe>
<iframe id="kit" title="Kit Tático" src="/kit"></iframe></main>
<script>
const panel=document.getElementById('kit'), player=document.getElementById('player');
let first=true;
document.getElementById('swap').onclick=()=>{first=!first;player.src='https://www.youtube.com/embed/'+(first?'uOxXQ1GvD80':'H5MSJ19LJ_U')+'?start=240&mute=1'};
document.getElementById('toggle').onclick=function(){panel.hidden=!panel.hidden;this.textContent=panel.hidden?'Mostrar kit':'Ocultar kit'};
panel.onload=()=>{const doc=panel.contentDocument;doc.querySelector('[data-tab=bosses]').click();doc.querySelector('#btnClose').onclick=()=>document.getElementById('toggle').click()};
function showPanel(visible){panel.hidden=!visible;document.querySelector('#toggle').textContent=visible?'Ocultar kit':'Mostrar kit'}
const screenVideo=document.createElement('video'), result=document.querySelector('#result');
screenVideo.muted=true;screenVideo.playsInline=true;
let running=false, serial=0;
function stop(){
  serial++;running=false;screenVideo.pause();
  screenVideo.srcObject?.getTracks().forEach(t=>t.stop());screenVideo.srcObject=null;
  if(screenVideo.src){URL.revokeObjectURL(screenVideo.src);screenVideo.removeAttribute('src')}
  screenVideo.remove();player.style.display='';document.querySelector('#read').textContent='Ler esta aba';
}
async function scan(source,id){
  const w=source.videoWidth||source.naturalWidth,h=source.videoHeight||source.naturalHeight;
  if(!w||!h||id!==serial)return;
  const canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;
  const sw=Math.min(w,h*16/9),sh=sw*9/16;
  canvas.getContext('2d').drawImage(source,(w-sw)/2,(h-sh)/2,sw,sh,0,0,1280,720);
  const data=await new Promise(cb=>canvas.toBlob(cb,'image/png'));
  if(id!==serial)return;
  const r=await fetch('/scan',{method:'POST',body:data});
  if(!r.ok)throw Error('Falha no leitor local ('+r.status+')');
  const d=await r.json();if(id!==serial)return;
  if(d.error)throw Error(d.error);
  const out=[];
  if(d.quest)out.push('Missão · '+d.quest);
  if(d.boss){
    out.push('Chefe · '+d.boss);
    const doc=panel.contentDocument, q=doc.getElementById('bossFilter');
    if(q&&doc.querySelector('.tab.active')?.dataset.tab==='bosses'&&doc.activeElement!==q){
      q.value=d.area;q.dispatchEvent(new Event('input'));
    }
  }
  if(d.inventory)out.push('Inventário aberto');
  for(const c of d.coins)out.push(c);
  for(const c of d.cells||[])out.push(c.id+' · linha '+c.row+', coluna '+c.col);
  result.textContent=out.join('  |  ')||(d.lines.length?'Nenhuma correspondência segura':'Sem texto legível ou OCR indisponível');
  document.querySelector('#raw').textContent=d.lines.map(l=>l.text).join(' · ');
}
function fail(e){stop();result.textContent=e.message}
async function loop(id){
  if(id!==serial)return;
  try{await scan(screenVideo,id)}catch(e){if(id===serial)fail(e);return}
  if(id===serial)setTimeout(()=>loop(id),2300);
}
async function begin(){
  running=true;document.querySelector('#read').textContent='Parar leitura';
  result.textContent='Analisando o quadro localmente…';await screenVideo.play();loop(serial);
}
document.querySelector('#read').onclick=async()=>{
  if(running){stop();result.textContent='Leitura encerrada';return}
  if(!window.CropTarget||!navigator.mediaDevices?.getDisplayMedia){result.textContent='Navegador sem captura de aba. Cole uma imagem ou selecione um arquivo.';return}
  try{
    const region=await CropTarget.fromElement(player);
    const stream=await navigator.mediaDevices.getDisplayMedia({video:{displaySurface:'browser'},audio:false,preferCurrentTab:true,monitorTypeSurfaces:'exclude'});
    screenVideo.srcObject=stream;
    const track=stream.getVideoTracks()[0];
    if(track.getSettings().displaySurface!=='browser'||!track.cropTo)throw Error('Selecione somente a aba desta prévia.');
    await track.cropTo(region);
    track.onended=()=>{stop();result.textContent='Leitura encerrada'};
    await begin();
  }catch(e){fail(e)}
};
async function still(src){
  stop();const id=serial;result.textContent='Analisando imagem…';
  const img=new Image();img.src=src;
  try{await img.decode();await scan(img,id)}catch(e){fail(e)}
  finally{if(src.startsWith('blob:'))URL.revokeObjectURL(src)}
}
document.addEventListener('paste',e=>{const f=e.clipboardData.files[0];if(f?.type.startsWith('image/'))still(URL.createObjectURL(f))});
document.querySelector('#file').onchange=async e=>{
  const f=e.target.files[0];if(!f)return;
  if(f.type.startsWith('image/'))return still(URL.createObjectURL(f));
  stop();screenVideo.src=URL.createObjectURL(f);screenVideo.controls=true;
  screenVideo.style='width:100%;height:100%';player.style.display='none';player.after(screenVideo);
  try{await begin()}catch(e){fail(e)}
};
document.querySelector('#swap').addEventListener('click',()=>{stop();result.textContent='Vídeo trocado'});
window.addEventListener('pagehide',stop);
</script>
<details><summary>Diagnóstico do OCR</summary><output id="raw"></output>
<input aria-label="Imagem em formato de dados" type="text" onchange="if(/^data:image\/(jpeg|png);base64,/.test(this.value)){still(this.value);this.value=''}"></details></html>`;
http.createServer((req,res)=>{
 if(req.headers.host!==host){res.writeHead(403);return res.end()}
 if(req.url==='/scan'&&req.method==='POST'&&req.headers.origin==='http://'+host&&req.headers['content-type']==='image/png'){
   if(busy){res.writeHead(429);return res.end()}
   let len=0;const parts=[];
   req.on('data',b=>{len+=b.length;if(len<=5000000)parts.push(b)});
   req.on('end',()=>{
     const img=Buffer.concat(parts);
     if(len>5000000||len<33||img.readUInt32BE(16)!==1280||img.readUInt32BE(20)!==720){res.writeHead(400);return res.end()}
     if(busy){res.writeHead(429);return res.end()}
     busy=true;
     const child=require('node:child_process').execFile(path.join(dir,'video_scan.exe'),[],{cwd:path.resolve(__dirname,'../..'),windowsHide:true,timeout:30000},(err,out,stderr)=>{
       if(err)console.error(err.code,stderr.slice(-550));
       busy=false;res.writeHead(err?500:200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(err?'{}':out);
     });
     child.stdin.on('error',()=>{});child.stdin.end(img);
   });return
 }
 if(req.method!=='GET'){res.writeHead(403);return res.end()}
 const p=req.url.split('?')[0];
 const val=p==='/'?html:p==='/kit'?fs.readFileSync(path.join(dir,'kit.html')):p==='/api/poe2/state'?fs.readFileSync(path.join(dir,'state.json')):'{}';
 res.setHeader('Content-Type',p==='/'||p==='/kit'?'text/html; charset=utf-8':'application/json');res.end(val)
}).listen(port,'127.0.0.1',()=>console.log('http://'+host+'/'));

