// node play.cjs rom nbImages "touches" : ex "60:8,64:0,120:T128x96,124:0" (bits : 1 droite 2 gauche 4 bas 8 haut 16 select 32 start 64 B 128 A 256 Y 512 X 1024 L 2048 R)
const fs=require('fs'),path=require('path');const {execSync}=require('child_process');
const rom=fs.readFileSync(process.argv[2]),N=+process.argv[3],script=(process.argv[4]||'').split(',').filter(Boolean).map(s=>{const[a,b]=s.split(':');return[+a,b]});
const shots=(process.argv[5]||'').split(',').filter(Boolean).map(Number),dir=process.argv[6]||'../engine/build/st',hd=+(process.argv[7]||1),warm=+(process.argv[8]||0);
(async()=>{const F=require(path.resolve(dir,'dsengine.js'));const M=await F({romRead(p,d,l){M.HEAPU8.set(rom.subarray(p,p+l),d);return l},print:()=>{},printErr:()=>{}});
M._dp_init(48000);M._dp_opt(0,2);if(hd>1)M._dp_opt(1,hd);console.log('load',M._dp_load(rom.length));
let k=0,t=0,x=0,y=0,si=0;const times=[];let maxPoly=0;
for(let i=0;i<N;i++){while(si<script.length&&script[si][0]<=i){const v=script[si++][1];if(v[0]=='T'){const[a,b]=v.slice(1).split('x').map(Number);t=1;x=a;y=b}else{t=0;k=+v}}
const s=performance.now();M._dp_frame(1,k,t,x,y);const p=M._dp_video();times.push(performance.now()-s);maxPoly=Math.max(maxPoly,M._dp_polys());
if(shots.includes(i)){fs.writeFileSync('/tmp/shot'+i+'.raw',M.HEAPU8.slice(p,p+256*hd*384*hd*4));}}
const tt=times.slice(warm);tt.sort((a,b)=>a-b);const avg=tt.reduce((a,b)=>a+b)/tt.length;console.log('DeSmuME avg',avg.toFixed(2),'p50',tt[tt.length>>1].toFixed(2),'p99',tt[Math.floor(tt.length*.99)].toFixed(2),'max polys',maxPoly);
fs.writeFileSync('/tmp/shots.json',JSON.stringify({shots,hd}));
execSync(`python3 -c "
import json
from PIL import Image
d=json.load(open('/tmp/shots.json'));h=d['hd'];w=Image.new('RGB',(266*len(d['shots']),384))
for i,s in enumerate(d['shots']): w.paste(Image.frombytes('RGBA',(256*h,384*h),open('/tmp/shot%d.raw'%s,'rb').read()).convert('RGB').resize((256,384)),(i*266,0))
w.save('/tmp/play.png')"`);})();
