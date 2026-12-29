// Point de reprise dans une nouvelle instance, comme quand on relance l'app : states.cjs rom.nds [images avant] [images avant chargement]
const fs=require('fs'),path=require('path');const rom=fs.readFileSync(process.argv[2]),N=+(process.argv[3]||150),K=+(process.argv[4]||0);
const F=require(path.resolve('../engine/build/st/dsengine.js'));let M;
const mk=()=>F({romRead(p,d,l){l=Math.min(l,rom.length-p);if(l<=0)return 0;M.HEAPU8.set(rom.subarray(p,p+l),d);return l},print:()=>{},printErr:()=>{}});
const md=()=>{const p=M._dp_video();return require('crypto').createHash('md5').update(M.HEAPU8.slice(p,p+4*256*384)).digest('hex').slice(0,8)};
(async()=>{
 M=await mk();M._dp_init(48000);M._dp_load(rom.length);const run=(n,k=0)=>{for(let i=0;i<n;i++)M._dp_frame(1,k,0,0,0)};run(N);
 const sz=M._dp_state_save(0),st=Buffer.from(M.HEAPU8.slice(M._dp_state_ptr(),M._dp_state_ptr()+sz));M._dp_state_free();run(30);const a=md();
 console.log('etat',sz,'octets');
 M=await mk();M._dp_init(48000);M._dp_load(rom.length);run(K);const q=M._dp_alloc(st.length);M.HEAPU8.set(st,q);
 try{console.log('charge',M._dp_state_load(q,st.length));run(30);console.log('30 images plus tard, image identique :',md()===a);}catch(e){console.log('EXCEPTION',e&&e.stack?e.stack.slice(0,1800):e)}
})();
