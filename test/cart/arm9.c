// Cartouche de test Duo Pocket : affiche touches, stylet, compteur sauvegarde (EEPROM 64 Kbit), etc.
typedef unsigned char u8; typedef unsigned short u16; typedef unsigned int u32;
#define H(a) (*(volatile u16*)(a))
#define W(a) (*(volatile u32*)(a))
#define B(a) (*(volatile u8*)(a))
#define RGB(r,g,b) (0x8000|(r)|((g)<<5)|((b)<<10))
#include "font.h"
static volatile u16*const top=(u16*)0x06000000; static volatile u16*const bot=(u16*)0x06200000;
static void display(u32 a){W(a)=0x10805;H(a+14)=0x4084;H(a+0x30)=H(a+0x36)=256;H(a+0x32)=H(a+0x34)=0;W(a+0x38)=W(a+0x3c)=0;}
static void rect(volatile u16*s,int x,int y,int w,int h,int c){for(int j=y;j<y+h;j++)for(int i=x;i<x+w;i++)if((unsigned)i<256&&(unsigned)j<192)s[j*256+i]=c;}
static void chr(volatile u16*s,int x,int y,int ch,int c,int bg,int z){for(int r=0;r<8;r++)for(int k=0;k<8;k++)rect(s,x+k*z,y+r*z,z,z,(font[ch-32][r]>>k)&1?c:bg);}
static void txt(volatile u16*s,int x,int y,const char*t,int c,int bg,int z){while(*t){chr(s,x,y,*t++,c,bg,z);x+=8*z;}}
static void num(volatile u16*s,int x,int y,u32 v,int n,int c,int bg,int z){static const u32 p[]={1,10,100,1000,10000,100000,1000000};for(int i=n-1;i>=0;i--){int d=0;while(v>=p[i]){v-=p[i];d++;}chr(s,x,y,48+d,c,bg,z);x+=8*z;}}
static u8 spi(u8 v){while(H(0x040001A0)&0x80){}H(0x040001A2)=v;while(H(0x040001A0)&0x80){}return H(0x040001A2);}
static void on(void){H(0x040001A0)=0xA040;}
/* le maintien de selection est leve avant le dernier octet, comme sur la console */
static u8 last(u8 v){while(H(0x040001A0)&0x80){}H(0x040001A0)=0xA000;v=spi(v);H(0x040001A0)=0;return v;}
static void rd(u32 a,u8*d,int n){on();spi(3);spi(a>>8);spi(a);while(--n)*d++=spi(0);*d=last(0);}
static void wr(u32 a,const u8*d,int n){last(6);on();spi(2);spi(a>>8);spi(a);while(--n)spi(*d++);last(*d);int g=2000;do{on();spi(5);}while((last(0)&1)&&--g);}
int main(void){
 H(0x04000304)=0x820f;B(0x04000240)=0x81;B(0x04000242)=0x84;display(0x04000000);display(0x04001000);
 int bg=RGB(2,3,5),mint=RGB(20,30,26),gr=RGB(9,10,12),w=RGB(31,31,31);
 rect(top,0,0,256,192,bg);rect(bot,0,0,256,192,RGB(4,5,7));
 txt(top,16,12,"DUO TEST",mint,bg,3);
 u8 sv[8]={0,0,0,0,0,0,0,0};rd(0,sv,8);u32 count=0;int ok=sv[0]=='D'&&sv[1]=='U'&&sv[2]=='O';if(ok)count=sv[3]|(sv[4]<<8);
 txt(top,16,52,"SAVE",w,bg,2);txt(top,96,52,ok?"LUE   ":"VIERGE",ok?mint:RGB(31,20,6),bg,2);
 txt(top,16,76,"COMPTEUR",w,bg,2);num(top,160,76,count,4,mint,bg,2);
 static const char*nm[]={"A","B","SEL","STA","DR","GA","HA","BA","R","L","X","Y"};
 u32 f=0,old=0;int cx=128,cy=96;
 for(;;){
  while(H(0x04000006)>=192){}while(H(0x04000006)<192){}
  u32 k=(~H(0x04000130))&0x3ff;u32 x=W(0x023b0008);k|=(~x&3)<<10;
  for(int i=0;i<12;i++){int c=(k>>i)&1?mint:gr;int px=8+(i%6)*41,py=108+(i/6)*30;rect(top,px,py,37,24,c);txt(top,px+4,py+8,nm[i],(k>>i)&1?RGB(1,2,2):w,c,1);}
  num(top,184,174,f++,6,gr,bg,1);
  if((k&~old)&1){count++;sv[0]='D';sv[1]='U';sv[2]='O';sv[3]=count;sv[4]=count>>8;wr(0,sv,8);num(top,160,76,count,4,mint,bg,2);txt(top,96,52,"ECRITE",mint,bg,2);W(0x023b0004)=1;}
  old=k;
  u32 t=W(0x023b0000);if(t>>31){rect(bot,cx-6,cy-6,13,13,RGB(12,20,17));cx=t&255;cy=(t>>8)&255;rect(bot,cx-6,cy-6,13,13,mint);}
  num(bot,8,8,cx,3,w,RGB(4,5,7),2);num(bot,72,8,cy,3,w,RGB(4,5,7),2);txt(bot,136,8,t>>31?"STYLET":"------",t>>31?mint:gr,RGB(4,5,7),2);
  num(bot,8,172,W(0x023b000c)&0xffff,5,gr,RGB(4,5,7),1);
 }
}
