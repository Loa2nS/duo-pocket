const fs=require('fs'),path=require('path');const rom=fs.readFileSync(process.argv[2]||'DuoTest.nds');
const F=require(path.resolve('../engine/build/st/dsengine.js'));
const mk=()=>F({romRead(p,d,l){this;M.HEAPU8.set(rom.subarray(p,p+l),d);return l},print:()=>{},printErr:()=>{}});let M;
const crcTop=()=>{const p=M._dp_video();return require('crypto').createHash('md5').update(M.HEAPU8.slice(p+4*256*70,p+4*256*100)).digest('hex').slice(0,8)};
(async()=>{
 M=await mk();M._dp_init(48000);console.log('load',M._dp_load(rom.length));const run=(n,k=0)=>{for(let i=0;i<n;i++)M._dp_frame(1,k,0,0,0)};
 run(40);console.log('avant : taille',M._dp_save_size(),'change',M._dp_save_changed());run(3,128);run(10);run(3,128);run(20);
 const n=M._dp_save_size(),p=M._dp_save_ptr();const sav=Buffer.from(M.HEAPU8.slice(p,p+n));console.log('apres 2 ecritures : taille',n,'change',M._dp_save_changed(),sav.subarray(0,6),'fin',sav.subarray(-16).toString('latin1'));
 const c1=crcTop();const sz=M._dp_state_save(0);const t0=performance.now();for(let i=0;i<10;i++)M._dp_state_save(0);console.log('etat brut',sz,((performance.now()-t0)/10).toFixed(1)+'ms');
 const st=Buffer.from(M.HEAPU8.slice(M._dp_state_ptr(),M._dp_state_ptr()+M._dp_state_save(0)));const st2=Buffer.from(M.HEAPU8.slice(M._dp_state_ptr(),M._dp_state_ptr()+sz));
 console.log('gzip etat',require('zlib').gzipSync(st2,{level:6}).length);
 run(3,128);run(20);console.log('compteur modifie',crcTop()!==c1);
 let q=M._dp_alloc(st2.length);M.HEAPU8.set(st2,q);console.log('charge etat',M._dp_state_load(q,st2.length));run(2);console.log('retour au compteur',crcTop()===c1,'change',M._dp_save_changed());
 const n2=M._dp_save_size(),p2=M._dp_save_ptr();console.log('sram apres etat',Buffer.from(M.HEAPU8.slice(p2,p2+6)));
 // nouvelle session avec la sauvegarde
 M=await mk();M._dp_init(48000);const r=M._dp_save_prepare(sav.length);M.HEAPU8.set(sav,r);console.log('reload',M._dp_load(rom.length));run(40);console.log('compteur relu',crcTop(),c1);
 const raw=sav.subarray(0,8192);M=await mk();M._dp_init(48000);const r2=M._dp_save_prepare(raw.length);M.HEAPU8.set(raw,r2);M._dp_load(rom.length);run(40);const p3=M._dp_save_ptr();console.log('avec .sav brute 8 Ko',Buffer.from(M.HEAPU8.slice(p3,p3+6)),'taille',M._dp_save_size());
 // etat dans une nouvelle instance
 M=await mk();M._dp_init(48000);M._dp_load(rom.length);run(5);q=M._dp_alloc(st2.length);M.HEAPU8.set(st2,q);console.log('etat, autre instance',M._dp_state_load(q,st2.length));run(3);console.log(crcTop()===c1);
})();
