#define H(a) (*(volatile unsigned short *)(a))
#define W(a) (*(volatile unsigned *)(a))
#define SPI H(0x040001c0)
#define DATA H(0x040001c2)
static unsigned send(unsigned b){DATA=b;while(SPI&128){}return DATA;}
static unsigned adc(unsigned c){SPI=0x8a01;send(c);unsigned hi=send(0);SPI=0x8201;return(hi<<5)|(send(0)>>3);}
int main(void){
 H(0x04000304)=1;H(0x04000500)=0x807f;H(0x04000504)=0x200;unsigned rem=0;
 for(;;){while(H(0x04000006)>=192){}while(H(0x04000006)<192){}
  if(W(0x023b0004)){W(0x04000480)=0;H(0x04000488)=65536-2383;W(0x04000480)=0xe3400028;W(0x023b0004)=0;rem=10;}
  else if(rem){rem--;W(0x04000480)=rem?(0xe3400000|(rem<<2)):0;}
  W(0x023b0008)=H(0x04000136);
  /* micro */
  {unsigned m=adc(0xe4)>>5;static unsigned pk;unsigned d=m>64?m-64:64-m;pk=d>pk?d:pk-(pk>>3);W(0x023b000c)=pk;}
  unsigned xy=0;if(!(H(0x04000136)&64)){unsigned x=adc(0xd0)>>4,y=adc(0x90)>>4;xy=0x80000000|(y<<8)|x;}
  W(0x023b0000)=xy;}
}
