type Surface=CanvasRenderingContext2D;
function surface(width=640,height=480):Surface {
  const c=document.createElement('canvas');
  c.width=width; c.height=height;
  const g=c.getContext('2d',{willReadFrequently:true})!;
  g.imageSmoothingEnabled=false;
  return g;
}

function bitmap(raw:Uint8Array) {
  const v=viewOf(raw), w=v.getUint32(18,true), h=v.getUint32(22,true);
  const off=v.getUint32(10,true), pitch=(w*3+3)&~3;
  if(v.getUint16(0,true)!==0x4d42 || v.getUint16(28,true)!==24 ||
     v.getUint32(30,true)!==0 || off+h*pitch>raw.length || !w || !h)throw Error('BMP 文件头错误');
  const out=surface(w,h), image=out.createImageData(w,h), dst=image.data;
  for(let y=0,d=0;y<h;y++){
    let p=off+(h-1-y)*pitch;
    for(let x=0;x<w;x++,p+=3) {
      dst[d++]=raw[p+2]; dst[d++]=raw[p+1]; dst[d++]=raw[p]; dst[d++]=255;
    }
  }
  out.putImageData(image,0,0);
  return out;
}
class Art {
  readonly cache=new Map<string,Promise<Surface>>();
  load(name:string, key=false):Promise<Surface> {
    const id=clean(name)+(key?'#key':'');
    let hit=this.cache.get(id);
    if(!hit) {
      hit=key?this.load(name).then(src=>{
        const {width:w,height:h}=src.canvas;
        const img=src.getImageData(0,0,w,h), d=img.data;
        for(let p=0;p<d.length;p+=4)if(d[p]===255&&d[p+1]===255&&d[p+2]===255)d[p+3]=0;
        const out=surface(w,h); out.putImageData(img,0,0);return out;
      }):resource(name).then(raw=>bitmap(expand(raw)));
      hit.catch(()=>this.cache.delete(id));
    }
    this.cache.delete(id); this.cache.set(id,hit);
    if(this.cache.size>36)this.cache.delete(this.cache.keys().next().value!);
    return hit;
  }
}
const art=new Art();
function channel(dst:number,src:number,sub:number,negative:boolean) {
  const amount=src>>(3-sub);
  return negative?Math.max(0,dst-amount):Math.min(255,dst+amount);
}
function blit(dst:Surface,src:Surface,box:number[],mode=0,arg=0) {
  let [dx,dy,sx,sy,w,h]=box.map(n=>n|0);
  const l=Math.max(0,-sx,-dx), t=Math.max(0,-sy,-dy);
  w=Math.min(w,src.canvas.width-sx,dst.canvas.width-dx)-l;
  h=Math.min(h,src.canvas.height-sy,dst.canvas.height-dy)-t;
  if(w<=0||h<=0)return;
  dx+=l;dy+=t;sx+=l;sy+=t;
  const sub=arg&65535;
  if(mode<=5 && sub>=1 && sub<=3){
    const img=dst.getImageData(dx,dy,w,h), d=img.data, s=src.getImageData(sx,sy,w,h).data;
    for(let p=0;p<d.length;p+=4) {
      if(!s[p+3])continue;
      for(let j=p;j<p+3;j++)d[j]=channel(d[j],s[j],sub,!!(arg&65536));
    }
    dst.putImageData(img,dx,dy);
  }else dst.drawImage(src.canvas,sx,sy,w,h,dx,dy,w,h);
}

// XGame 44037C lists offsets from the bottom row of a Windows DIB.
const blockSide=[0,2,3,4,8,4];
const spiral=[0,1,2,3,7,11,15,14,13,12,8,4,5,6,10,9];
function effectSteps(mode:number,arg:number) {
  return mode>=6?arg&65535:(blockSide[mode]||0)**2;
}
function phaseOffset(mode:number,i:number) {
  const n=blockSide[mode];
  if(mode===5)return spiral[i];
  return mode===1?i:i%n*n+Math.floor(i/n);
}
function ramp(k:number,n:number) {
  const table=new Uint8Array(256);
  for(let c=0;c<256;c++)table[c]=Math.floor((c<<17)/n)*k/131072;
  return table;
}
// Can advance several steps in one paint when the display misses a refresh.
function effectRenderer(mode:number,n:number,w:number,h:number,from:Uint8ClampedArray,to:Uint8ClampedArray){
  const old=mode>=6?from.slice():from;
  const dst=new Uint32Array(from.buffer,from.byteOffset,from.length/4);
  const src=new Uint32Array(to.buffer,to.byteOffset,to.length/4);
  let i=0;
  return (k:number)=>{
    if(k<=i)return false;
    if(k>=n){dst.set(src);i=n;return true}
    if(mode<=5){
      const side=blockSide[mode];
      while(i<k){
        const offset=phaseOffset(mode,i++);
        const x=offset%side, y=h-1-Math.floor(offset/side);
        for(let j=y;j>=0;j-=side)
          for(let p=j*w+x,end=(j+1)*w;p<end;p+=side)dst[p]=src[p];
      }
    }else{
      const a=ramp(mode===8?0:n-k,n),b=ramp(mode===7?0:k,n);
      for(let p=0;p<from.length;p+=4){
        from[p]=a[old[p]]+b[to[p]];
        from[p+1]=a[old[p+1]]+b[to[p+1]];
        from[p+2]=a[old[p+2]]+b[to[p+2]];
      }
      i=k;
    }
    return true;
  };
}
function scrollPlan(a:number[],width:number,height:number) {
  const [,x,y,ms,pixels,dir]=a;
  const ex=dir&1?0:dir&2?width-640:x,ey=dir&4?0:dir&8?height-480:y;
  const steps=Math.ceil(Math.max(Math.abs(x-ex),Math.abs(y-ey))/pixels);
  return {ms:steps*ms,at:(t:number)=>{
    const travel=Math.floor(steps*t+1e-8)*pixels;
    const pos=(s:number,e:number)=>s+Math.sign(e-s)*Math.min(travel,Math.abs(s-e));
    return [pos(x,ex),pos(y,ey)];
  }};
}
function frameAt(times:number[],elapsed:number,loop:boolean) {
  const length=times[times.length-1];
  if(!length||!loop&&elapsed>=length)return times.length-1;
  return times.findIndex(end=>end>Math.max(0,elapsed)%length);
}
function crawlPos(x:number,end:number,elapsed:number,ms:number) {
  const delta=Math.floor(Math.abs(end-x)*65536/Math.max(1,Math.floor(ms/10)));
  return x+Math.sign(end-x)*Math.floor(delta*Math.floor(elapsed/10)/65536);
}
function colorRef(c:number){
  return '#'+[c&255,(c>>8)&255,(c>>16)&255].map(i=>i.toString(16).padStart(2,'0')).join('');
}
function fontFace(face:string){
  return face.includes('明朝')?'"ＭＳ 明朝","MS Mincho","Hiragino Mincho ProN","Yu Mincho",serif':
    '"ＭＳ ゴシック","MS Gothic","Hiragino Kaku Gothic ProN","Hiragino Sans","Yu Gothic",sans-serif';
}
function units(c:string){
  const n=c.charCodeAt(0);
  return n<128||n>=0xff61&&n<=0xff9f?1:2;
}
function textPages(text:string,layout:number[]) {
  const [x,y,cols,rows,cell]=layout;
  const columns=Math.min(cols,Math.max(2,Math.floor((640-x)/cell)));
  const height=Math.min(rows,Math.max(1,Math.floor((480-y)/(cell*2+2))));
  const pages:string[]=[];
  let page='',width=0,row=1;
  for(const c of text){
    if(c==='\n'||width+units(c)>columns){
      if(++row>height){pages.push(page);page='';row=1}
      else page+='\n';
      width=0;
    }
    if(c!=='\n'){page+=c;width+=units(c)}
  }
  if(page||!pages.length)pages.push(page);
  return pages;
}

interface Frame {image:Surface; box:number[]}
interface Film {frames:Frame[]; times:number[]; length:number; start?:number; loop:boolean}
interface Crawl {text:string; style:number[]; path:number[]; start:number; face:string}
type Tween=(ms:number,paint:(t:number)=>void,essential?:boolean)=>Promise<void>;
class Stage {
  scene=surface(); portrait=surface(); scratch=surface();
  front=surface(); last=surface();
  frame?:Surface; cursor?:Surface;
  tiles:Frame[]=[]; ens=false; hover?:Frame;
  films=new Map<number,Film>();
  credits:Crawl[]=[]; style:number[]=[];
  text=''; visible=0; layout=[16,414,74,3,8]; font='明朝'; dialogue=false;
  windowOn=false; windowX=0; windowY=400;
  useEns=true;
  private transition=false;
  private cursorAt=0;
  private cursorFrame=-1;
  constructor(private ctx:Surface, private tween:Tween, private active:()=>boolean,private now=()=>performance.now()){
    this.scene.fillStyle='black';this.scene.fillRect(0,0,640,480);
  }
  merge(dst:Surface) {
    dst.drawImage(this.scene.canvas,0,0);
    dst.drawImage(this.portrait.canvas,0,0);
  }
  cancelEffects(){
    this.transition=false;this.credits=[];this.films.clear();this.hover=undefined;this.text='';
  }
  async change(fx:number,arg:number,update:()=>void,box=[0,0,0,0,640,480],source?:Surface) {
    const mode=fx&65535,steps=effectSteps(mode,arg);
    if(steps)this.merge(this.last);
    // Mode 7 reads the supplied bitmap again. This matters for consecutive flashes.
    if(mode===7&&source)blit(this.last,source,box);
    update();
    if(!steps)return;
    const [dx,dy,,,width,height]=box;
    const x=Math.max(0,dx),y=Math.max(0,dy);
    const w=Math.min(640,dx+width)-x,h=Math.min(480,dy+height)-y;
    if(w<=0||h<=0)return;
    this.merge(this.front);
    const old=this.last.getImageData(x,y,w,h),next=this.front.getImageData(x,y,w,h);
    const render=effectRenderer(mode,steps,w,h,old.data,next.data);
    this.transition=true;
    try{
      await this.tween(steps*prefs.step,t=>{
        if(render(Math.min(steps,1+Math.floor(steps*t))))this.last.putImageData(old,x,y);
      });
    }finally{this.transition=false}
  }
  async image(name:string, box:number[],fx:number,arg:number,layer=0) {
    const role=layer===1||/^(ar|mr|sy)[\\/]/i.test(name);
    const src=await art.load(name,role||!!(fx&65536));
    if(!this.active())return;
    if(!box.length)box=[role?160:0,0,0,0,src.canvas.width,src.canvas.height];
    if(box[4]>src.canvas.width)console.warn('裁剪越界矩形',name,box);
    const mode=fx&65535;
    await this.change(fx,arg,()=>{
      if(layer===2 || layer===1)this.portrait.clearRect(0,0,640,480);
      const [dx,dy,,,w,h]=box;
      const dst=role?this.portrait:this.scene;
      if(role&&layer===0)dst.clearRect(dx,dy,w,h);
      if(!role&&mode<=5&&(arg&65535)>0&&(arg&65535)<=3){
        dst.drawImage(this.portrait.canvas,dx,dy,w,h,dx,dy,w,h);
        this.portrait.clearRect(dx,dy,w,h);
      }
      if(mode===7){
        dst.fillStyle='black'; dst.fillRect(dx,dy,w,h);
      }else blit(dst,src,box,mode,arg);
    },box,src);
  }
  async draw(code:Scenario,r:Cmd) {
    const {a,op}=r,[x,y,z]=a;
    switch(op){
      case 0x1003:
        this.windowX=x;this.windowY=y;this.frame=await art.load(code.text(z),true);break;
      case 0x100: this.windowOn=!!x;break;
      case 0x104: case 0x106:
        await this.image(code.text(x),[],a[3],a[4],op===0x106?1:2);break;
      case 0x105: case 0x107:
        await this.change(x,y,()=>{
          if(op===0x105){this.scene.fillStyle='black'; this.scene.fillRect(0,0,640,480)}
          this.portrait.clearRect(0,0,640,480);
        });break;
      case 0x200: await this.image(code.text(x),a.slice(1,7),a[7],a[8]);break;
      case 0x201:
        this.merge(this.front);
        this.scratch=surface(z,a[3]); blit(this.scratch,this.front,[0,0,x,y,z,a[3]]);break;
      case 0x202:
        await this.change(z,a[3],()=>this.scene.drawImage(this.scratch.canvas,x,y),
          [x,y,0,0,this.scratch.canvas.width,this.scratch.canvas.height]);break;
      case 0x203:{
        const src=await art.load(code.text(x));
        const plan=scrollPlan(a,src.canvas.width,src.canvas.height);
        const draw=(t:number)=>{
          const [sx,sy]=plan.at(t);
          this.scene.drawImage(src.canvas,sx,sy,640,480,0,0,640,480);
        };
        await this.change(a[6],a[7],()=>draw(0));
        await this.tween(plan.ms,draw,true);break;
      }
      case 0x204:this.scratch=await art.load(code.text(x));break;
      case 0x205:await this.change(a[6],a[7],()=>blit(this.scene,this.scratch,a,a[6]&65535,a[7]),a);break;
      case 0x123:
        if(x===0x9003)this.tiles=[];
        this.ens=x===0x9005;break;
      case 0x124:this.tiles.push({image:await art.load(code.text(y),true),box:a.slice(2)});break;
      case 0x128:{
        const def=code.get(x);
        if(def.op!==0x5000)throw Error('动画定义错误');
        const sheet=await art.load(code.text(def.a[1]),true);
        const film:Film={frames:[],length:0,times:[],loop:false};
        let next=def.next;
        for(;;){
          const item=code.get(next);
          if(item.op===0x5002)break;
          if(item.op!==0x5001)throw Error('动画帧错误');
          film.frames.push({image:sheet,box:item.a.slice(0,8)});
          film.times.push(film.length+=item.a[8]); next=item.next;
        }
        this.films.set(def.a[0],film);break;
      }
      case 0x129:{
        const film=this.films.get(x);
        if(film){film.start=y===0x9302?this.now():undefined;film.loop=!!z}
        break;
      }
      case 0x11d:this.style=a;break;
      case 0x11e:this.credits.push({text:code.text(x),path:a.slice(1).map(i=>i|0),style:this.style,face:code.text(this.style[0]),start:this.now()});break;
    }
  }
  showLine(vm:Machine, text:string, dialogue:boolean) {
    this.layout=vm.layout;this.font=vm.font;
    this.dialogue=dialogue;this.text=text;this.visible=0;
    this.cursorFrame=-1;this.windowOn=dialogue;
  }
  cursorChanged(now:number){
    if(!this.text||this.visible<this.text.length||!this.cursor)return false;
    if(this.cursorFrame>=0&&now-this.cursorAt<=100)return false;
    this.cursorAt=now;this.cursorFrame=(this.cursorFrame+1)%20;
    return true;
  }
  drawText(g:Surface,now:number) {
    const [x,y,,,cell]=this.layout;
    if(this.dialogue&&this.windowOn&&this.frame){
      // 413865 and 41388E subtract half of the keyed top half, then copy the bottom half.
      const {width:w,height}=this.frame.canvas,h=height>>1;
      blit(g,this.frame,[this.windowX,this.windowY,0,0,w,h],0,0x10002);
      blit(g,this.frame,[this.windowX,this.windowY,0,h,w,h]);
    }
    g.save();g.textBaseline='top';
    g.font='500 '+(cell*2)+'px '+fontFace(this.font);
    const shown=this.text.slice(0,this.visible);
    for(const offset of [0,2,1]){
      let px=x+offset,py=y+offset;
      g.fillStyle=offset===1?'#fffff5':'#0f0f0f';
      for(const c of shown){
        if(c==='\n'){px=x+offset;py+=cell*2+2;continue}
        const width=units(c)*cell;
        g.fillText(c,px,py,width);px+=width;
      }
    }
    g.restore();
    this.cursorChanged(now);
    if(this.cursor&&this.cursorFrame>=0)blit(g,this.cursor,[600,440,this.cursorFrame*32,0,32,32]);
  }
  paint(now=this.now()) {
    if(!this.active())return;
    const g=this.ctx;
    if(!this.transition)this.merge(this.front);
    g.drawImage((this.transition?this.last:this.front).canvas,0,0);
    for(const f of this.films.values())if(f.start!==undefined){
      const frame=f.frames[frameAt(f.times,now-f.start,f.loop)];
      if(frame)blit(g,frame.image,frame.box,frame.box[6]&65535,frame.box[7]);
    }
    if(this.ens&&this.useEns)for(const item of this.tiles)blit(g,item.image,item.box);
    if(this.hover)blit(g,this.hover.image,this.hover.box);
    this.credits=this.credits.filter(line=>{
      const [x,y,x1,y1,ms]=line.path,elapsed=Math.max(0,now-line.start);
      if(elapsed>=ms)return false;
      const [,width,size,weight,color]=line.style;
      g.save();g.textBaseline='top';
      g.font=Math.max(1,Math.min(weight,1000))+' '+size+'px '+fontFace(line.face);
      g.fillStyle=colorRef(color);
      let px=crawlPos(x,x1,elapsed,ms);
      const py=crawlPos(y,y1,elapsed,ms);
      for(const c of line.text){
        const advance=units(c)*width;
        g.fillText(c,px,py,advance);px+=advance;
      }
      g.restore();return true;
    });
    if(this.text)this.drawText(g,now);
  }
}
