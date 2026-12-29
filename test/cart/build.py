import subprocess,struct,math
def cpu(src,mcpu,addr,out):
    open('l.ld','w').write('ENTRY(_start)\nSECTIONS{ . = %s; .text : { *(.start) *(.text .text.*) } .rodata : { *(.rodata .rodata.*) } .data : { *(.data .data.*) } .bss : { *(.bss .bss.* COMMON) } /DISCARD/ : { *(.ARM.exidx*) *(.ARM.extab*) *(.ARM.attributes) } }'%addr)
    open('s.s','w').write('.section .start,"ax"\n.arm\n.global _start\n_start:\n ldr sp,=%s\n bl main\n1: b 1b\n.ltorg\n'%('0x023a0000' if mcpu!='arm7tdmi' else '0x0380ff00'))
    f=['clang','--target=armv5te-none-eabi' if mcpu!='arm7tdmi' else '--target=armv4t-none-eabi','-mcpu='+mcpu,'-marm','-ffreestanding','-fno-pic','-O2','-fno-builtin']
    subprocess.check_call(f+['-c','s.s','-o','s.o']);subprocess.check_call(f+['-c',src,'-o','m.o'])
    subprocess.check_call(['ld.lld','-T','l.ld','s.o','m.o','-o','o.elf']);subprocess.check_call(['llvm-objcopy','-O','binary','o.elf',out]);return open(out,'rb').read()
a9=cpu('arm9.c','arm946e-s','0x02000000','a9.bin');a7=cpu('arm7.c','arm7tdmi','0x03800000','a7.bin')
def crc16(b):
    c=0xffff
    for x in b:
        c^=x
        for _ in range(8): c=(c>>1)^0xa001 if c&1 else c>>1
    return c
def rom(name,titles,color,code=b'####'):
    off9=0x4000+0x1000; off7=(off9+len(a9)+511)&~511; ban=(off7+len(a7)+511)&~511; used=ban+0x840
    size=max(131072,1<<math.ceil(math.log2(used)));r=bytearray(size)
    r[0:12]=b'DUOTEST\0\0\0\0\0';r[12:16]=code;r[16:18]=b'01';r[0x14]=int(math.log2(size))-17
    for p,o,a,b in((0x20,off9,0x02000000,a9),(0x30,off7,0x03800000,a7)):
        struct.pack_into('<4I',r,p,o,a,a,len(b));r[o:o+len(b)]=b
    struct.pack_into('<I',r,0x68,ban);struct.pack_into('<2I',r,0x80,used,0x4000)
    b=bytearray(0x840);b[0:2]=b'\1\0'
    pal=[0,color[0],color[1],0x7fff]
    for y in range(32):
        for x in range(32):
            dx,dy=x-15.5,y-15.5;d=(dx*dx+dy*dy)**.5
            v=1 if 2<x<29 and 2<y<29 else 0
            if v and d<9: v=2
            if v and d<4: v=3
            t=(y//8)*4+x//8;i=32+t*32+(y%8)*4+(x%8)//2;b[i]|=v<<((x&1)*4)
    for i,c in enumerate(pal): struct.pack_into('<H',b,0x220+i*2,c)
    for l in range(6):
        s=titles.encode('utf-16le');b[0x240+l*256:0x240+l*256+len(s)]=s
    struct.pack_into('<H',b,2,crc16(b[0x20:0x840]));r[ban:ban+0x840]=b
    struct.pack_into('<H',r,0x15c,crc16(r[0xc0:0x15c]));struct.pack_into('<H',r,0x15e,crc16(r[0:0x15e]))
    open(name,'wb').write(r);print(name,size,len(a9),len(a7))
rgb=lambda r,g,b:(r>>3)|((g>>3)<<5)|((b>>3)<<10)
rom('../DuoTest.nds','Cartouche de test\nSauvegarde et commandes\nDuo Pocket',(rgb(20,60,52),rgb(140,240,205)),b'DUOT')
G=[('Aurore Racer','Studio Boréal',(30,30,90),(250,180,60)),('Le Jardin des Énigmes','Atelier Lune',(20,80,40),(250,230,120)),('Kart Néon','Pixel Marin',(120,20,60),(80,230,250)),('Phare 27','Nord Est',(20,60,110),(250,250,250)),('Tétro Bloc','Maison Carrée',(80,40,130),(250,120,190)),('Mine d’Or','Galerie 9',(110,70,10),(250,210,60)),('Ping-Pong Club','Smash',(150,40,20),(250,250,230)),('Ville Miniature','Petit Plan',(40,90,110),(180,240,120)),('Zigzag','Studio Zeste',(130,90,0),(30,30,30)),('Bateau Ivre','Vague',(10,40,80),(230,80,60)),('Orchestre de Poche','Do Majeur',(60,20,70),(250,190,90))]
import os
os.makedirs('../roms',exist_ok=True)
for i,(t,p,a,c) in enumerate(G): rom('../roms/%02d.nds'%i,t+'\n'+p,(rgb(*a),rgb(*c)),b'T%03d'%i)
