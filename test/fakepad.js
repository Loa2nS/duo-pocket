window.__pad={id:'DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)',index:0,connected:true,mapping:'standard',timestamp:1,axes:[0,0,0,0],buttons:Array.from({length:18},()=>({pressed:false,touched:false,value:0}))};
navigator.getGamepads=()=>[window.__pad,null,null,null];
window.padp=(i,ms=90)=>new Promise(r=>{__pad.timestamp++;__pad.buttons[i]={pressed:true,touched:true,value:1};setTimeout(()=>{__pad.buttons[i]={pressed:false,touched:false,value:0};setTimeout(r,90)},ms)});
