// XGame.exe 409A10 / 409C6F. Little-endian counts and CP932 byte lengths.
// The numeric and string banks have the same layout for checkpoints and system saves.
const savLimit=1024*1024;
const savCounts=[1024,0,64,16];
interface SaveNames {slots:string[]; system:string}
type SaveTarget=number|'system';
function nativeFilename(names:SaveNames, target:SaveTarget):string {
  const name=target==='system'?names?.system:names?.slots?.[target];
  if(!name||!/^[A-Za-z0-9_]+\.sav$/i.test(name)||isSystemSave(name)!==(target==='system'))
    throw Error('无法取得原版存档文件名。请重启本机服务并刷新页面。');
  return name;
}
const strict932=new TextDecoder('shift-jis',{fatal:true});
let encoding932:Map<string,number>|undefined;
function sjisMap(){
  if(encoding932)return encoding932;
  const codes=new Map<string,number>();
  const add=(n:number)=>{
    try{
      const ch=strict932.decode(n<256?Uint8Array.of(n):Uint8Array.of(n>>8,n&255));
      if(ch.length===1&&!codes.has(ch))codes.set(ch,n);
    }catch{/* invalid lead/trail combination */}
  };
  for(let i=0;i<256;i++)if(i<128||i>=161&&i<=223)add(i);
  for(let i=129;i<=252;i++)if(i<=159||i>=224)
    for(let j=64;j<=252;j++)if(j!==127)add((i<<8)|j);
  encoding932=codes;return codes;
}
function encode932(text:string){
  if(!text)return new Uint8Array();
  const table=sjisMap(),bytes:number[]=[];
  for(const ch of text){
    const n=table.get(ch);
    if(n===undefined||!n)throw Error('原版 CP932 无法表示字符「'+ch+'」。请换用日文或英文姓名。');
    if(n>=256)bytes.push(n>>8);
    bytes.push(n&255);
  }
  return Uint8Array.from(bytes);
}
function unpackSave(data:Uint8Array):Bank {
  if(data.length<1360||data.length>savLimit)throw Error('存档大小异常或文件被截断');
  const v=viewOf(data);
  if(savCounts.some((n,i)=>n!==v.getUint32(i*4,true)))throw Error('存档的变量区与本版 XGame 不符');
  const b=blank();b.B=Array.from(data.subarray(16,1040));
  for(let i=0;i<64;i++)b.I[i]=v.getInt32(1040+i*4,true);
  let p=1296;
  for(let i=0;i<16;i++){
    if(p+4>data.length)throw Error('存档缺少字符串长度');
    const len=v.getUint32(p,true); p+=4;
    if(len>65535||p+len>data.length)throw Error('存档字符串越界，槽位 '+i);
    const raw=data.subarray(p,p+len);
    try{b.S[i]=strict932.decode(raw)}catch{throw Error('无效的 CP932 字符串，槽位 '+i)}
    if(b.S[i].includes('\0'))throw Error('存档包含无效的字符串终止符');
    p+=len;
  }
  if(p!==data.length)throw Error('无法识别存档末尾的附加数据');
  return b;
}
function packSave(b:Bank):Uint8Array {
  if(b.B.length!==1024||b.I.length!==64||b.S.length!==16)throw Error('存档变量区不完整');
  const strings=b.S.map(encode932);
  const len=strings.reduce((n,s)=>n+s.length,1360);
  // The native reader uses a 1 KiB text buffer including the trailing NUL.
  if(len>savLimit||strings.some(s=>s.length>=1024))throw Error('字符串过长，无法导出为原版存档。');
  const out=new Uint8Array(len),v=viewOf(out);
  savCounts.forEach((n,i)=>v.setUint32(4*i,n,true));
  out.set(b.B,16);b.I.forEach((n,i)=>v.setInt32(1040+4*i,n,true));
  let p=1296;
  for(const s of strings){v.setUint32(p,s.length,true);p+=4;out.set(s,p);p+=s.length}
  return out;
}
function checkProgress(bank:Bank){
  const day=bank.I[0],part=bank.I[6],counts=[0,4,5,7,3,4,4];
  if(day<1||day>=counts.length)throw Error('此文件没有可恢复的剧情日期。系统档请保留原名。');
  if(part<1||part>counts[day])throw Error('第 '+day+' 天没有编号为 '+part+' 的存档检查点');
}
function systemMerge(dst:Bank,src:Bank){
  // 409FF0 fills empty numeric entries. CString assignment at 40A0C1 is unconditional.
  for(let i=0;i<1024;i++)if(!dst.B[i])dst.B[i]=src.B[i];
  for(let i=0;i<64;i++)if(!dst.I[i])dst.I[i]=src.I[i];
  dst.S=src.S.slice();
}
const isSystemSave=(name:string)=>/sys\.sav$/i.test(name);
const endingCount=(bank:Bank)=>bank.B.slice(513,525).filter(b=>b===1).length;
function toBinaryString(b:Bank){
  const bytes=packSave(b);let s='';
  for(let p=0;p<bytes.length;p+=8192)s+=String.fromCharCode(...bytes.subarray(p,p+8192));
  return btoa(s);
}
function fromBinaryString(str:string){return unpackSave(Uint8Array.from(atob(str),c=>c.charCodeAt(0)))}
