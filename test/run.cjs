// Banc d'essai : node run.cjs rom.nds [images] [dossier moteur] [echelle]
const fs=require('fs'),path=require('path'),zlib=require('zlib');
const romFile=process.argv[2],N=+(process.argv[3]||600),dir=process.argv[4]||'../engine/build/st',hd=+(process.argv[5]||1);
const rom=fs.readFileSync(romFile);
function png(file,rgba,w,h){
  const raw=Buffer.alloc((w*4+1)*h);for(let y=0;y<h;y++)Buffer.from(rgba.buffer,rgba.byteOffset+y*w*4,w*4).copy(raw,y*(w*4+1)+1);
  const crcT=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcT[n]=c>>>0}
  const crc=b=>{let c=~0;for(const x of b)c=crcT[(c^x)&255]^(c>>>8);return(~c)>>>0};
  const chunk=(t,d)=>{const b=Buffer.concat([Buffer.from(t),d]);const o=Buffer.alloc(8);o.writeUInt32BE(d.length,0);const e=Buffer.alloc(4);e.writeUInt32BE(crc(b));return Buffer.concat([o.subarray(0,4),b,e])};
  const ih=Buffer.alloc(13);ih.writeUInt32BE(w,0);ih.writeUInt32BE(h,4);ih[8]=8;ih[9]=6;
  fs.writeFileSync(file,Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ih),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]));
}
(async()=>{
  const F=require(path.resolve(dir,'dsengine.js'));let reads=0;
  const M=await F({romRead(pos,ptr,len){reads++;M.HEAPU8.set(rom.subarray(pos,pos+len),ptr);return len},print:()=>{},printErr:()=>{}});
  M._dp_init(48000);M._dp_opt(0,2);if(hd>1)M._dp_opt(1,hd);
  const t0=performance.now();const ok=M._dp_load(rom.length);const tl=performance.now()-t0;
  let samples=0,peak=0;const slow=[];
  for(let i=0;i<60;i++)M._dp_frame(1,0,0,0,0);
  const a=performance.now();
  for(let i=0;i<N;i++){const s=performance.now();const n=M._dp_frame(1,0,0,0,0);samples+=n;M._dp_video();slow.push(performance.now()-s);
    const au=M.HEAP16.subarray(M._dp_audio()>>1,(M._dp_audio()>>1)+n*2);for(const v of au)if(Math.abs(v)>peak)peak=Math.abs(v)}
  const ms=(performance.now()-a)/N;slow.sort((x,y)=>x-y);
  const p=M._dp_video();const w=256*hd,h=384*hd;
  png(path.basename(romFile)+'.png',M.HEAPU8.subarray(p,p+w*h*4),w,h);
  const st=performance.now();const sz=M._dp_state_save(1);const tst=performance.now()-st;
  console.log(path.basename(romFile),'load',ok,tl.toFixed(0)+'ms','frame',ms.toFixed(2)+'ms','p99',slow[Math.floor(N*.99)].toFixed(2),'=> '+(1000/ms).toFixed(0)+' fps','samples/frame',(samples/N).toFixed(1),'peak',peak,'state',sz,tst.toFixed(0)+'ms','romReads',reads,'polys',M._dp_polys());
})();
