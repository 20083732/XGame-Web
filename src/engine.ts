// XGame Web. All numeric addresses are expanded-file byte offsets.
const boundaries: Record<string,number> = {
  opinit:0x1e58, opening:0x967c, game:0x1f6c, evt01:0x4614, evt02:0x6710,
  evt03:0x7e64, evt04:0x6098, evt05:0x4ffc, evt06:0x4cb8, endg0:0x66b0, clesit:0x974
};
const clean = (name:string)=>name.replace(/\\/g,'/').toLowerCase();
const hex = (n:number)=>n.toString(16).toUpperCase().padStart(4,'0');
const cp932 = new TextDecoder('shift-jis');
const viewOf = (b:Uint8Array)=>new DataView(b.buffer,b.byteOffset,b.byteLength);
async function resource(name:string) {
  const response = await fetch('/res/'+clean(name));
  if (!response.ok) throw Error('找不到资源 '+name);
  return new Uint8Array(await response.arrayBuffer());
}

function expand(src:Uint8Array):Uint8Array {
  const v = viewOf(src);
  const size = v.getUint32(4,true);
  if(v.getUint32(0,true)!==0x4848534d || !size || size>10000000) throw Error('无效的 MSHH 文件头');
  const data = new Uint8Array(size), ring = new Uint8Array(4096);
  let p=8, out=0, w=0xfee;
  while(out<size && p<src.length) {
    const flags=src[p++];
    for(let bit=1; bit<256 && out<size; bit*=2) {
      const a=src[p++];
      if(flags&bit) {
        data[out++]=ring[w++ & 4095]=a;
      } else {
        const b=src[p++], pos=a|((b&240)<<4), len=(b&15)+3;
        for(let i=0;i<len;i++) {
          const value=ring[(pos+i)&4095];
          data[out++]=ring[w++ & 4095]=value;
        }
      }
    }
  }
  if(out!==size || p!==src.length) throw Error('MSHH 长度错误 @'+hex(p));
  return data;
}

interface Cmd {at:number; op:number; a:number[]; next:number}
class Scenario {
  readonly start:number;
  readonly records = new Map<number,Cmd>();
  constructor(readonly name:string,readonly data:Uint8Array) {
    const v = viewOf(data);
    let p = this.start = 4+4*v.getUint32(0,true);
    while(p<boundaries[name]) {
      const op=v.getUint16(p,true), len=v.getUint16(p+2,true), a:number[]=[];
      if(len%4 || len>36) throw Error(name+' @'+hex(p));
      for(let j=0;j<len;j+=4) a.push(v.getUint32(p+8+j,true));
      const next=p+8+len;
      this.records.set(p,{op,at:p,a,next});
      p=next;
    }
    if(p!==boundaries[name]) throw Error('剧本边界错误 '+name);
  }
  get(pc:number):Cmd {
    const r=this.records.get(pc);
    if(!r) throw Error(this.name+' 没有指令 @'+hex(pc));
    return r;
  }
  text(p:number) {
    const end=this.data.indexOf(0,p);
    if(p<boundaries[this.name] || end<0) throw Error(this.name+' 文本指针错误 @'+hex(p));
    return cp932.decode(this.data.subarray(p,end));
  }
}
type Library = Map<string,Scenario>;
async function scripts():Promise<Library> {
  const list:Library = new Map();
  await Promise.all(Object.keys(boundaries).map(async name=>{
    list.set(name,new Scenario(name,expand(await resource(name+'.evx'))));
  }));
  return list;
}

interface Bank { B:number[]; I:number[]; S:string[] }
function blank():Bank {return {B:Array(1024).fill(0), I:Array(64).fill(0), S:Array(16).fill('')}}
function copy(bank:Bank):Bank {return {B:bank.B.slice(),I:bank.I.slice(),S:bank.S.slice()}}
function compare(x:number|string,k:number,y:number|string) {
  return Number([x===y,x<y,x>y,x!==y,x<=y,x>=y][k]);
}
interface Spot {id:number; name:string; box:number[]}
class Machine {
  code!:Scenario;
  pc=0; C=0; result=0; label=0; pending='';
  arm=0; target=0; enabled=false;
  stack:number[]=[];
  bank=blank();
  checkpoint?:Bank;
  spots:Spot[]=[];
  menu:{s:string;value:number}[]=[];
  layout=[16,414,74,3,8];
  font='ＭＳ 明朝';
  canSave=false;
  constructor(readonly lib:Library, public history:number[]=blank().B) {}
  enter(name:string, at?:number) {
    const mod=this.lib.get(name);
    if(!mod) throw Error('光盘中没有此剧本 '+name);
    this.code=mod; this.pc=at??mod.start;
    this.pending=''; this.enabled=false; this.arm=0;
    this.stack=[]; this.spots=[]; this.menu=[];
  }
  restore(snapshot:Bank) {
    this.bank=copy(snapshot); this.checkpoint=copy(snapshot);
    this.enter('game');
  }
  jump(mask:number) {
    if(!this.enabled || !(this.arm&mask)) return false;
    this.pc=this.target;
    this.enabled=false; this.spots=[]; this.menu=[];
    return true;
  }
  merge() {
    this.bank.B.forEach((b,i)=>{if(!this.history[i]) this.history[i]=b});
  }
  phrase(raw:string) {
    return raw.replace(/\\([0-9n])/g,(_,s:string)=>s==='n'?'\n':this.bank.S[Number(s)]);
  }
  choices(a:number[]) {
    const lines=this.phrase(this.code.text(a[1])).split('\n');
    // evt04/3954 declares three rows. Its final empty row targets the selector-error block.
    const result=lines.slice(0,a[0]);
    while(result.length && !result[result.length-1].trim())result.pop();
    return result;
  }
  step():Cmd {
    const r=this.code.get(this.pc), {a,op}=r, [x,y,z]=a;
    const {B,I,S}=this.bank;
    this.pc=r.next;
    switch(op) {
      case 0: this.C=B[x]; break;
      case 4: this.C=compare(I[x],y,z|0); break;
      case 7: this.C=this.history[x]; break;
      case 8: this.C=compare(S[x],y,this.code.text(z)); break;
      case 9: this.menu=[]; break;
      case 10: this.menu.push({s:this.phrase(this.code.text(x)),value:y}); break;
      case 0x20: if(this.C===1)this.pc=x; break;
      case 0x21: if(this.C!==1)this.pc=x; break;
      case 0x22: this.pc=x; break;
      case 0x24: this.pc=a[this.result]??r.next; break;
      case 0x25:
        if(this.stack.length>=36) throw Error('返回栈溢出');
        this.stack.push(r.next); this.pc=x; break;
      case 0x26:
        if(!this.stack.length) throw Error('返回栈为空');
        this.pc=this.stack.pop()!; break;
      case 0x27: if(this.result===x)this.pc=y; break;
      case 0x2b: if(this.label===x)this.pc=y; break;
      case 0x30: B[x]=1; break;
      case 0x32: I[x]=y|0; break;
      case 0x34:
        switch(y) {
          case 0:I[x]=(I[x]+z)|0;break;
          case 2:I[x]=Math.imul(I[x],z);break;
          case 3:if(z)I[x]=(I[x]/z)|0;break;
          case 5:I[x]=z|0;break;
          default:throw Error('整数操作 '+y);
        } break;
      case 0x35: S[x]=this.code.text(y); break;
      case 0x36: S[x]=y===5?S[z]:S[x]+S[z]; break;
      case 0x37: if(x)this.result=Math.floor(Math.random()*x); break;
      case 0x39: S[x]=String(I[y]); break;
      case 0x40: this.pending=clean(this.code.text(x)).replace(/\.evx$/,''); break;
      case 0x41: this.arm=x; this.target=y; break;
      case 0x42: this.enabled=!!x; break;
      case 0x44: this.layout=a.slice(0,5); this.font=this.code.text(a[5]); break;
      case 0x47: this.canSave=!!x;break;
      case 0x48: this.checkpoint=copy(this.bank); break;
      case 0x125: this.spots.push({id:x,name:this.code.text(y),box:a.slice(2)}); break;
      case 0x127: if(x===0x9103)this.spots=[]; break;
      case 0x1001:
        if([1024,0,64,16].some((v,i)=>v!==a[i]))throw Error('未知的变量布局');
        this.bank=blank(); this.checkpoint=undefined; break;
      case 0x1002: this.stack=[];break;
    }
    return r;
  }
}

// Mode changes release all held input. A choice stops acceleration without changing mode.
class SkipControl {
  buttonMode=false; running=false; held=false;
  get fast(){return this.running||this.held}
  setButtonOnly(value:boolean){this.stop();this.buttonMode=value}
  press(){if(!this.buttonMode)this.held=true}
  release(){this.held=false}
  toggle(){this.held=false;this.buttonMode=true;this.running=!this.running}
  stop(){this.running=false;this.held=false}
}
