const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
const btn=(id:string)=>el<HTMLButtonElement>(id);
const canvas=el<HTMLCanvasElement>('screen'),ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true})!;
const dialog=el<HTMLDialogElement>('dialog'), panel=el('panel'), pick=el('pick'), zones=el('zones');
const form=el<HTMLFormElement>('nameForm'), field=el<HTMLInputElement>('name');
const skip=new SkipControl();
const syncLog=new URLSearchParams(location.search).has('sync');
let game:Player, sound:Sound, library:Library;
let timer=0, holdTimer=0, pointer=-1, heldOnce=false, controlsTimer=0;
const storageKey='xgame.v1.';
// Earlier Web versions included the disc prefix. Only read keys for this build.
function storedItem(key:string){
  const current=localStorage.getItem(storageKey+key);
  if(current!==null)return current;
  const suffix='.gtr0012c.v1.'+key;
  for(let i=0;i<localStorage.length;i++){
    const old=localStorage.key(i);
    if(old&&old.endsWith(suffix)&&/^[a-z0-9_-]+$/i.test(old.slice(0,-suffix.length)))
      return localStorage.getItem(old);
  }
  return null;
}
function readStore<T>(key:string,fallback:T):T {
  try{return JSON.parse(storedItem(key)||'null')??fallback}catch{return fallback}
}
function storeValue(key:string,value:unknown) {
  try{localStorage.setItem(storageKey+key,JSON.stringify(value));return true}
  catch{notifyUser('浏览器无法写入本地存档');return false}
}
const systemBank=readSlot('system')?.bank||blank();
const legacy=readStore<number[]>('history',[]);
if(Array.isArray(legacy)&&legacy.length===1024)legacy.forEach((b,i)=>{if(!systemBank.B[i])systemBank.B[i]=b});
const prefs={music:.55,voice:.9,ens:true,speed:20,fx:true,step:1000/60,buttonOnly:false,...readStore('prefs',{})};
skip.setButtonOnly(prefs.buttonOnly);
const pad=(n:number)=>String(n).padStart(2,'0');
function notifyUser(msg:string,ms=2200) {
  clearTimeout(timer);el('notice').textContent=msg;el('notice').hidden=!msg;
  if(ms)timer=window.setTimeout(()=>el('notice').hidden=true,ms);
}
function trackLabel(){
  if(!sound)return;
  const n=sound.track;
  el('track').textContent=!n?'CD-DA':sound.blocked?'开启声音':!sound.current?'静音计时 · '+pad(n):'TRACK '+pad(n);
  btn('audio').title=n?'音轨 '+pad(n)+' · '+(sound.current.toUpperCase()||'未找到可播放的文件'):'音乐与语音';
}
function cancelHold(){
  clearTimeout(holdTimer); pointer=-1;skip.release();
}
function stopFast(){
  cancelHold();skip.stop();
}
function clearInput(){
  pick.hidden=true;pick.replaceChildren();zones.replaceChildren();form.hidden=true;
  el('line').textContent='';
}
const interrupted=Symbol('cancelled');
type Wait='busy'|'text'|'advance'|'name'|'choice'|'spot'|'time'|'track'|'error';
const spotLabels:Record<number,string>={100:'New Game',101:'Option',102:'Premium',103:'Sound adjust',
  104:'Color adjust',105:'HINT',106:'Graphics',107:'Music',108:'Muhuhu',109:'Ending'};
interface Entry {line:string; voice:string}
interface Slot {time:number; bank:Bank}
class Player {
  vm:Machine;
  stage:Stage;
  wait:Wait='busy';
  lastAt=0;
  backlog:Entry[]=[];
  answer?:number;
  private cut=false;
  private nextLine=false;
  private voice='';
  private jumpPending=false;
  private quick=false;
  private intro=false;
  private previousLabel='';
  private suspended?:number;
  private pausedMs=0;
  private now(){return (this.suspended??performance.now())-this.pausedMs}
  pause(on:boolean){
    if(on)this.suspended??=performance.now();
    else if(this.suspended!==undefined){
      this.pausedMs+=performance.now()-this.suspended;
      this.suspended=undefined;
    }
  }
  constructor() {
    this.vm=new Machine(library,systemBank.B);
    this.stage=new Stage(ctx,(ms,fn,fixed)=>this.animate(ms,fn,fixed),()=>game===this,()=>this.now());
    this.stage.useEns=prefs.ens;
  }
  get title(){return this.vm.code?.name==='opening' && this.wait==='spot' && this.lastAt===0xa00}
  get cutscene(){return this.intro && (this.vm.code.name==='opinit'||this.vm.code.name==='opening'&&this.lastAt<0x888)}
  get canSkip(){
    return !this.cutscene && !['spot','name','choice','error'].includes(this.wait)
        && (this.vm.code.name!=='opening'||this.wait==='text');
  }
  status() {
    const vm=this.vm, n=vm.code?.name;
    const label=this.title?'标题画面':this.cutscene?'片头动画':n==='opening'?'菜单':n==='clesit'?'制作人员':
      n==='endg0'?'ENDING  '+pad(vm.bank.I[20]):vm.bank.I[0]?'第 '+vm.bank.I[0]+' 天　'+vm.bank.S[2]:'XGame Web';
    const hint=this.title?'选择 New Game 开始':this.cutscene?'单击跳过片头':
      this.wait==='spot'||this.wait==='choice'?(vm.enabled?'右键或 Esc 返回':'请选择'):
      this.wait==='name'?'输入名字后按回车':skip.fast?'跳过中 · 单击停止':
      skip.buttonMode?'单击继续　按钮跳过':'单击继续　长按跳过';
    if(this.previousLabel!==label+'|'+hint){
      el('section').textContent=label;el('hint').textContent=hint;this.previousLabel=label+'|'+hint;
    }
    btn('home').querySelector('span')!.textContent=this.title?'片头':this.cutscene?'略过':'标题';
    btn('saveBtn').disabled=!vm.canSave||!vm.checkpoint||this.cutscene;
    btn('backlog').disabled=!this.backlog.length;
    btn('skipBtn').disabled=!this.canSkip&&!skip.running;
    btn('skipBtn').setAttribute('aria-pressed',String(skip.running));
    btn('skipBtn').querySelector('span')!.textContent=skip.running?'停止':'跳过';
    btn('skipBtn').title=skip.buttonMode?'仅按钮跳过，可在设置中恢复长按':'点击将切换为仅按钮跳过';
    canvas.dataset.position=n+'/'+hex(this.lastAt);
    canvas.dataset.wait=this.wait;
  }
  async tick() {
    do {
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
      if(game!==this||this.jumpPending)throw interrupted;
    }while(dialog.open||document.hidden);
  }
  private timeline?:CueTimeline;
  readonly trace:{track:number;pc:string;requested:number;actual:number}[]=[];
  private async animate(ms:number,draw:(t:number)=>void,essential=false) {
    if(!ms||this.quick||skip.fast||(!prefs.fx&&!essential)){draw(1);return}
    const clock=this.timeline;
    const progress=clock?.span(ms);
    const start=this.now();
    let last=-1;
    while(!skip.fast&&!this.cut){
      const p=progress?(sound.finished()?1:progress(sound.seconds()*1000)):
        Math.min(1,(this.now()-start)/ms);
      if(last!==p){draw(p);this.stage.paint();last=p}
      if(p>=1)break;
      await this.tick();
    }
    if(last!==1){draw(1);this.stage.paint()}
    this.cut=false;
  }
  private async prime(code:Scenario,until:number) {
    const seen=new Set<string>();
    for(const {op,a,at} of code.records.values()){
      if(game!==this||at>=until||!this.intro)return;
      if(![0x104,0x200,0x203,0x204].includes(op))continue;
      const name=code.text(a[0]);
      if(seen.has(name))continue;
      seen.add(name);
      try{await art.load(name,op===0x200&&!!(a[7]&65536))}catch{/* Report at actual use. */}
      await new Promise(resolve=>setTimeout(resolve,30));
    }
  }
  branch(mask:number) {
    if(this.vm.jump(mask)){
      this.jumpPending=true;stopFast();sound.stopVoice();clearInput();
      this.stage.cancelEffects();
      this.answer=undefined;
      return true;
    }
    return false;
  }
  skipIntro(){
    if(this.vm.code.name==='opening' && this.branch(128)){
      this.timeline=undefined;this.intro=false;
    }else if(this.vm.code.name==='opinit' && this.branch(64)){
      this.timeline=undefined;this.quick=true;this.intro=false;
    }else start('title');
  }
  advance(){
    if(dialog.open||this.jumpPending)return;
    if(this.cutscene){this.skipIntro();return}
    if(skip.running){stopFast();this.status();return}
    if(this.wait==='text'||this.wait==='advance')this.nextLine=true;
    else if(this.wait==='busy')this.cut=true;
    else if(this.wait==='track'||this.wait==='time')this.branch(128);
  }
  choose(value:number){
    if(this.answer===undefined&&['choice','spot','name'].includes(this.wait)&&!dialog.open){
      this.answer=value;clearInput();this.stage.hover=undefined;canvas.focus({preventScroll:true});
    }
  }
  private async selection(type:'name'|'choice'|'spot',r:Cmd){
    const {vm,stage:g}=this;
    stopFast();this.answer=undefined;this.wait=type;this.status();g.paint();
    if(type==='name'){
      field.value=vm.bank.S[r.a[0]]||vm.bank.S[0]||'リョウジ';
      form.hidden=false;field.focus();field.select();
    }else if(type==='choice'){
      const list=r.op===6?vm.choices(r.a):vm.menu.map(o=>o.s);
      pick.className=list.length>6?'many':'';
      list.forEach((s,i)=>{
        const button=document.createElement('button');
        button.textContent=s;button.onclick=()=>this.choose(i);pick.append(button);
      });
      pick.hidden=false;
    }else{
      const all=await Promise.all(vm.spots.map(async item=>({...item,image:await art.load(item.name,true)})));
      if(game!==this||this.jumpPending)throw interrupted;
      for(const {id,name,box,image} of all){
        const [x,y,,,w,h]=box;
        const b=document.createElement('button');
        b.setAttribute('aria-label',(/humapp/i.test(name)?'地图 '+(id+1):spotLabels[id]||'选项 '+id));
        b.dataset.id=String(id);
        Object.assign(b.style,{left:x/6.4+'%',top:y/4.8+'%',width:w/6.4+'%',height:h/4.8+'%'});
        b.onpointerenter=b.onfocus=()=>{g.hover={image,box};g.paint()};
        b.onpointerleave=b.onblur=()=>{g.hover=undefined;g.paint()};
        b.onclick=()=>this.choose(id);zones.append(b);
      }
    }
    while(this.answer===undefined)await this.tick();
    const value=Number(this.answer);
    if(type==='name')vm.bank.S[r.a[0]]=value===1?field.value.trim():'';
    else{
      vm.result=value;
      if(r.op===11)vm.label=vm.menu[value].value;
    }
    this.answer=undefined;g.paint();
  }
  private async line(text:string,normal:boolean){
    for(const page of textPages(text,this.vm.layout))await this.page(page,normal);
  }
  private async page(text:string,normal:boolean){
    const g=this.stage;
    this.nextLine=false;
    this.wait=text?'text':'advance';
    if(text){
      g.showLine(this.vm,text,normal);el('line').textContent=text;
      this.backlog.push({line:text,voice:this.voice});this.voice='';
      if(this.backlog.length>250)this.backlog.shift();
    }
    this.status();
    let elapsed=0,prev=this.now(),fastSince=0,first=true;
    for(;;){
      const now=this.now();
      elapsed+=Math.min(now-prev,100);prev=now;
      const visible=g.visible;
      if(skip.fast||!prefs.speed)g.visible=text.length;
      else g.visible=Math.min(text.length,Math.max(g.visible,Math.floor(elapsed/prefs.speed)+1));
      if(this.nextLine){
        this.nextLine=false;
        if(visible>=text.length)break;
        g.visible=text.length;
      }
      if(first || g.visible!==visible || g.credits.length||g.films.size||g.cursorChanged(now))g.paint(now);
      first=false;
      if(skip.fast){
        if(!fastSince)fastSince=now;
        if(now-fastSince>=42)break;
      }else fastSince=0;
      await this.tick();
    }
    g.text='';el('line').textContent='';
  }
  private async delay(r:Cmd){
    const [x,y]=r.a, timer=r.op===0x116, clock=this.timeline;
    this.wait=timer?'time':'track'; this.status();
    const start=this.now();
    const elapsed=timer&&clock?clock.span(x):undefined;
    let first=true;
    while(!skip.fast){
      if(first||this.stage.credits.length||this.stage.films.size)this.stage.paint();
      // The 10 ms and 9 ms title cards can expire within a single display refresh.
      // Give each one a presentation opportunity, keeping the next cue absolute.
      if(first&&elapsed&&x<=10&&!sound.finished())await this.tick();
      first=false;
      if(timer){
        if(elapsed ? sound.finished()||elapsed(sound.seconds()*1000)>=1 : this.now()-start>=x)break;
      }else if(sound.finished()||r.op===0x115&&(clock?clock.reached(sound.seconds(),x,y):Math.floor(sound.seconds())>=60*x+y))break;
      await this.tick();
    }
    if(clock&&r.op===0x115){
      const target=x*60+y;
      clock.cue(target);
      const row={track:sound.track,pc:hex(r.at),requested:target,actual:+sound.seconds().toFixed(3)};
      this.trace.push(row);
      if(this.trace.length>64)this.trace.shift();
      if(syncLog)console.info('XGame CD-DA',JSON.stringify(row));
    }
    if(r.op===0x11b)this.timeline=undefined;
  }
  private async execute(r:Cmd) {
    const {vm,stage:g}=this, {op,a}=r, [x,y]=a, code=vm.code;
    switch(op){
      case 6: case 11:await this.selection('choice',r);break;
      case 0x46:openSlots(false);await this.tick();break;
      case 0x48:
        if(vm.checkpoint&&code.name.startsWith('evt')){
          putSlot('auto',vm.checkpoint);
        }
        break;
      case 0x102:case 0x114:
        await this.line(vm.phrase(code.text(x)),op===0x102);break;
      case 0x210:await this.line(vm.bank.S[x],true);break;
      case 0x109:
        this.timeline=this.cutscene&&(x===2||x===33)?new CueTimeline():undefined;
        if(this.timeline)void this.prime(code,x===33?0x180:0x888);
        sound.play(x,!!y);break;
      case 0x11c:this.timeline=undefined;sound.stop();break;
      case 0x10d:case 0x118:case 0x300:
        this.voice=clean(code.text(x));if(!skip.fast)void sound.voice(this.voice);break;
      case 0x115:case 0x116:case 0x11b:await this.delay(r);break;
      case 0x117:await this.selection('name',r);break;
      case 0x120:await this.line('',false);break;
      case 0x127:if(x===0x9105)await this.selection('spot',r);break;
      case 0xffff:
        if(code.name==='endg0'||!vm.pending){
          writeSystem(vm.bank);
        }
        if(!vm.pending){start('title');return}
        vm.enter(vm.pending);
        if(this.quick&&vm.code.name==='opening'){
          vm.pc=0x888;this.quick=false;
        }
        if(vm.code.name==='game')this.intro=false;
        break;
      default:
        if(op>=0x100 && op<0x300 || op===0x1003)await g.draw(code,r);
    }
  }
  async run(mode:'title'|'opening'|Bank) {
    const vm=this.vm;
    try{
      this.quick=mode==='title';this.intro=mode==='opening';
      if(typeof mode==='string')vm.enter('opinit');
      else{
        vm.restore(mode);
        this.stage.frame=await art.load('window00.bmp',true);
      }
      this.stage.cursor=await art.load('curs.bmp',true);
      let batch=0;
      while(game===this){
        try{
          if(dialog.open||++batch>=128){await this.tick();batch=0}
          if(this.quick&&vm.code.name==='opinit'&&vm.pc===0x50)vm.pc=0x180;
          const r=vm.step();this.wait='busy';this.lastAt=r.at;
          if(vm.code.name==='opening'&&r.at>=0x888)this.intro=false;
          await this.execute(r);
          if(this.jumpPending)throw interrupted;
        }catch(err){
          if(err!==interrupted||game!==this)throw err;
          this.jumpPending=false;this.cut=false;this.nextLine=false;
        }
      }
    }catch(err){
      if(game!==this||err===interrupted)return;
      this.wait='error';stopFast();this.status();
      notifyUser(vm.code.name+'/'+hex(this.lastAt)+' · '+String(err),0);console.error(err);
    }
  }
}
function start(mode:'title'|'opening'|Bank) {
  stopFast();clearInput();notifyUser('');
  sound.stopVoice();sound.stop();
  ctx.fillStyle='#111915';ctx.fillRect(0,0,640,480);
  game=new Player();void game.run(mode);
  if(game.vm.code)game.status();
}

function box(title:string, pause=true) {
  stopFast();game.status();
  panel.replaceChildren();el('panelTitle').textContent=title;
  if(!dialog.open)dialog.showModal();
  dialog.scrollTop=0;game.pause(true);sound.pause(pause||game.cutscene||document.hidden);
}
function closeBox(){
  if(!dialog.open)return;
  dialog.close();game.pause(document.hidden);sound.pause(document.hidden);
  if(form.hidden)canvas.focus({preventScroll:true});
}
function add<K extends keyof HTMLElementTagNameMap>(tag:K, text='',host:HTMLElement=panel,cls='') {
  const node=document.createElement(tag);
  node.textContent=text;node.className=cls;host.append(node);return node;
}
function action(title:string,fn:()=>void,host:HTMLElement=panel,cls='') {
  const b=add('button',title,host,cls);b.onclick=fn;return b;
}
function confirmAction(title:string,message:string,yes:string,fn:()=>void) {
  box(title);add('p',message);
  const row=add('div','',panel,'row');
  action('取消',closeBox,row);action(yes,()=>{closeBox();fn()},row,'solid');
}
function readSlot(key:string):Slot|null {
  const value=readStore<{bank?:Bank;time:number;sav?:string}|null>(key,null);
  if(!value)return null;
  try{
    const bank=value.sav?fromBinaryString(value.sav):value.bank;
    if(bank)return {time:value.time,bank};
  }catch(e){console.warn('存档损坏',key,e)}
  return null;
}
function putSlot(key:string,bank:Bank){
  try{return storeValue(key,{time:Date.now(),sav:toBinaryString(bank)})}
  catch(e){
    // Old Web checkpoints may contain names outside the original character set.
    if(!storeValue(key,{time:Date.now(),bank}))return false;
    console.warn(e);return true;
  }
}
function writeSystem(bank:Bank) {
  systemMerge(systemBank,bank);
  putSlot('system',systemBank);storeValue('history',systemBank.B);
}
async function readNative(name:string) {
  const r=await fetch('/saves/'+encodeURIComponent(name));
  if(!r.ok)throw Error('无法读取 '+name);
  return unpackSave(new Uint8Array(await r.arrayBuffer()));
}
type SavePicker=(options:{suggestedName:string; types:{description:string;accept:Record<string,string[]>}[]})=>
  Promise<{name:string; createWritable():Promise<{write(data:Blob):Promise<void>;close():Promise<void>;abort():Promise<void>}>}>;
async function downloadSave(bank:Bank,target:SaveTarget){
  try{
    const name=nativeFilename(sound.info.saveNames,target);
    const blob=new Blob([new Uint8Array(packSave(bank))],{type:'application/octet-stream'});
    // A save dialog lets the player choose the original folder and confirm
    // replacement without the browser adding a duplicate-download suffix.
    const picker=(window as Window & {showSaveFilePicker?:SavePicker}).showSaveFilePicker;
    if(picker){
      let handle;
      try{
        handle=await picker.call(window,{suggestedName:name,types:[
          {description:'XGame 存档',accept:{'application/octet-stream':['.sav']}}
        ]});
      }catch(e){
        if((e as Error).name==='AbortError')return;
        if((e as Error).name!=='SecurityError'&&(e as Error).name!=='NotSupportedError')throw e;
      }
      if(handle){
        if(handle.name.toLowerCase()!==name.toLowerCase())
          throw Error('文件名与原版栏位不符。请重新导出并保留建议的文件名。');
        const stream=await handle.createWritable();
        try{await stream.write(blob);await stream.close()}
        catch(e){await stream.abort().catch(()=>{});throw e}
        return;
      }
    }
    const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);
    a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),30000);
  }catch(e){add('p',String(e),panel,'warn')}
}
function applyNative(name:string,b:Bank){
  if(isSystemSave(name)){
    const added=b.B.slice(513,525).filter((v,i)=>v===1&&!systemBank.B[i+513]).length;
    confirmAction('合并通关历史','系统档记录了 '+endingCount(b)+' 个结局。合并将新增 '+added+
      ' 个结局，保留现有进度。标题菜单会在下次显示时刷新。','合并',()=>{
      writeSystem(b);
      if(game.title)start('title');
      notifyUser('通关记录已合并 · '+endingCount(systemBank)+' / 12');
    });
  }else{
    checkProgress(b);
    confirmAction('读取原版存档',(b.I[0]?'第 '+b.I[0]+' 天 · '+b.S[2]:'序章')+
      '　'+b.S[0]+'。从检查点恢复，当前未保存的进度将丢失。','读取',()=>start(b));
  }
}
function fileError(err:unknown){
  box('无法读取存档');add('p',String(err),panel,'warn');action('返回读档',()=>openSlots(false),panel,'solid');
}
async function openNativeFile(file:File){
  try{
    if(!/\.sav$/i.test(file.name)||file.size>savLimit)throw Error('请选择 1 MiB 以内的 .sav 文件');
    const current=game;
    const bank=unpackSave(new Uint8Array(await file.arrayBuffer()));
    if(game===current)applyNative(file.name,bank);
  }catch(e){fileError(e)}
}
function openSlots(save:boolean){
  box(save?'存档':'读档');
  const bank=game.vm.checkpoint;
  if(!save){
    const input=add('input');
    input.type='file';input.accept='.sav';input.hidden=true;
    input.onchange=()=>{const file=input.files?.[0];if(file)void openNativeFile(file)};
    action('打开原版 .sav 文件',()=>input.click(),panel,'solid nativeOpen');
    const list=add('div');
    add('p','可直接拖入原版文件。编号存档恢复剧情，系统档合并通关历史。');
    fetch('/api/saves').then(r=>r.json()).then((names:string[])=>{
      for(const name of names){
        const label=name.startsWith('native')?
          (isSystemSave(name)?'原版系统档':'原版存档 '+name.slice(6,-4)):'saves / '+name;
        action(label,async()=>{
          try{
            const b=await readNative(name);
            if(list.isConnected&&dialog.open)applyNative(name,b);
          }catch(e){fileError(e)}
        },list,'slot nativeFile');
      }
    }).catch(e=>console.warn('存档目录不可用',e));
  }else add('p','点击栏位写入最近的章节检查点。点击右侧「导出」保存当前检查点。');
  add('p','导出 .sav 时自动使用原版文件名。请保留建议名称，覆盖前先备份。');
  const sys=add('div','',panel,'row summary');
  add('span','通关历史　'+endingCount(systemBank)+' / 12',sys);
  action('导出系统档',()=>downloadSave(systemBank,'system'),sys);
  for(let i=save?1:0;i<=10;i++){
    const key=i?'slot'+i:'auto';
    const s=readSlot(key);
    const write=()=>{
      if(bank&&putSlot(key,bank)){closeBox();notifyUser('已写入存档 '+pad(i))}
    };
    const row=add('div','',panel,'slotRow');
    const b=action('',()=>{
      if(save){
        if(!s)write();else confirmAction('覆盖存档 '+pad(i),'将替换此栏位的检查点。','覆盖',write);
      }else if(s){
        const load=()=>start(s.bank);
        if(game.title){closeBox();load()}
        else confirmAction('读取存档','当前进度将回到所选检查点。','读取',load);
      }
    },row,'slot');
    b.disabled=save?!bank:!s;
    add('b',i?pad(i):'A',b);
    const desc=add('span',(i?'':'自动 · ')+(s?'第 '+s.bank.I[0]+' 天　'+s.bank.S[2]:'空白存档'),b);
    if(s)add('small',new Date(s.time).toLocaleString('zh-CN'),desc);
    if(i){
      const target=save?bank:s?.bank;
      const down=action('导出 '+pad(i),()=>{if(target)return downloadSave(target,i-1)},row,'fileBtn');
      down.disabled=!target;down.title=save?'按原版栏位导出当前检查点':'导出此栏位保存的检查点';
    }
  }
}
function openLog(){
  box('对话回顾',false);
  for(const {line,voice} of game.backlog){
    const row=add('div',line,panel,'entry');row.lang='ja';
    if(voice)action('重播语音',()=>void sound.voice(voice),row);
  }
  dialog.scrollTop=dialog.scrollHeight;
}
function settings(audioOnly:boolean) {
  box(audioOnly?'音乐与语音':'播放设置',false);
  const save=()=>storeValue('prefs',prefs);
  function slider(title:string,value:number,max:number,change:(n:number)=>void) {
    const row=add('label',title,panel,'row'), input=add('input','',row);
    input.type='range';input.min='0';input.max=String(max);input.value=String(value);
    input.oninput=()=>{change(Number(input.value));save()};
  }
  function check(title:string,value:boolean,change:(b:boolean)=>void){
    const input=add('input','',add('label',title,panel,'row'));
    input.type='checkbox';input.checked=value;input.onchange=()=>{change(input.checked);save()};
  }
  slider('CD-DA 音量',prefs.music*100,100,n=>sound.volume(prefs.music=n/100,prefs.voice));
  slider('语音与音效',prefs.voice*100,100,n=>sound.volume(prefs.music,prefs.voice=n/100));
  if(audioOnly){
    const missing=Array.from({length:32},(_,i)=>i+2).filter(k=>!sound.info.tracks[k]);
    add('p','已识别 '+(32-missing.length)+' / 32 条剧本音轨。'+
      (missing.length?'缺少 '+missing.map(pad).join('、')+' 轨，播放时将使用静音计时。':''));
    if(sound.track)add('p','当前音轨 '+pad(sound.track)+' · '+(sound.current==='bin'?'Disc 2 镜像':sound.current.toUpperCase()||'静音计时')+(sound.loop?' · 循环':' · 单次'));
    if(sound.info.unnumbered.length)add('p','未识别轨号的文件　'+sound.info.unnumbered.join('、'));
    add('p','将 Track02.wav、03.m4a、04.ogg 等分轨放入 CD-DA 文件夹。相同轨号优先使用分轨。');
    if(game.cutscene)add('p','片头已暂停在 '+sound.seconds().toFixed(2)+' 秒，关闭面板后继续。');
    else action('重新扫描音轨',async()=>{await sound.refresh();settings(true)},panel,'solid');
    if(syncLog&&game.trace.length){
      const rows=add('details');add('summary','片头同步记录 · '+game.trace.length+' 个时间点',rows);
      rows.open=true;
      const data=add('pre','',rows);
      data.textContent='轨号  指令    等待目标    实际到达（秒）\n'+game.trace.map(r=>
        pad(r.track)+'    '+r.pc+'    '+String(r.requested).padStart(4)+'        '+r.actual.toFixed(3)).join('\n');
    }
  }else{
    const modes=add('div','',panel,'row');
    add('span','跳过方式',modes);
    const group=add('div','',modes,'segmented');
    const help=add('p');
    const render=()=>{
      Array.from(group.children).forEach((b,i)=>b.setAttribute('aria-pressed',String(!!i===skip.buttonMode)));
      help.textContent=skip.buttonMode?'长按已停用。点击工具栏的「跳过」开始，点击「停止」结束。':
        '按住画面约半秒跳过，松开停止。点击工具栏的「跳过」会同时切换到仅按钮模式。';
    };
    for(const label of ['长按跳过','仅按钮跳过'])action(label,()=>{
      cancelHold();prefs.buttonOnly=label==='仅按钮跳过';skip.setButtonOnly(prefs.buttonOnly);
      save();render();game.status();
    },group);
    render();
    const speeds=[60,45,20,10,0];
    const pos=speeds.reduce((a,b,i)=>Math.abs(prefs.speed-b)<Math.abs(prefs.speed-speeds[a])?i:a,0);
    slider('文字速度',pos,4,n=>prefs.speed=speeds[n]);
    check('显示 ENS 结局提示',prefs.ens,value=>{prefs.ens=game.stage.useEns=value;game.stage.paint()});
    check('画面转场',prefs.fx,value=>prefs.fx=value);
    const rates=[30,50,60,75,100,120];
    const label=add('label','转场步频',panel,'row');
    const rate=add('select','',label);
    for(const hz of rates){
      const opt=add('option',hz+' Hz'+(hz===60?'（默认）':''),rate);
      opt.value=String(hz);opt.selected=Math.round(1000/prefs.step)===hz;
    }
    rate.onchange=()=>{prefs.step=1000/Number(rate.value);save()};
    add('p','单击、空格或回车继续。右键或 Esc 返回上级菜单。全屏时移到画面下缘可使用工具栏。');
    add('p',(sound.info.mode==='ts'?'TypeScript':'JavaScript')+'　·　Python '+sound.info.python+'　·　XGame Web');
  }
}
function bindUI(){
  document.addEventListener('visibilitychange',()=>{
    game.pause(document.hidden||dialog.open);
    if(document.hidden){stopFast();sound.pause(true)}
    else if(!dialog.open)sound.pause(false);
  });
  document.addEventListener('pointerdown',()=>sound.unlock(),true);
  document.addEventListener('keydown',()=>sound.unlock(),true);
  btn('closeBtn').onclick=closeBox;
  dialog.oncancel=e=>{e.preventDefault();closeBox()};
  dialog.onclick=e=>{if(e.target===dialog){
    const b=dialog.getBoundingClientRect();
    if(e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom)closeBox();
  }};
  btn('home').onclick=()=>{
    if(game.title)start('opening');
    else if(game.cutscene)game.skipIntro();
    else if(!game.vm.checkpoint)start('title');
    else confirmAction('返回标题','未保存的对话进度将丢失，最近的自动检查点会保留。','返回标题',()=>start('title'));
  };
  btn('saveBtn').onclick=()=>openSlots(true);
  btn('loadBtn').onclick=()=>openSlots(false);
  btn('backlog').onclick=openLog;
  btn('prefs').onclick=()=>settings(false);
  btn('audio').onclick=()=>settings(true);
  btn('skipBtn').onclick=()=>{
    cancelHold();skip.toggle();prefs.buttonOnly=true;storeValue('prefs',prefs);if(skip.running)sound.stopVoice();game.status();
  };
  const main=el('player');
  btn('full').onclick=async()=>{
    if(document.fullscreenElement)await document.exitFullscreen();
    else if(main.classList.contains('wide'))main.classList.remove('wide');
    else try{await main.requestFullscreen()}catch{main.classList.add('wide')}
  };
  main.addEventListener('pointermove',e=>{
    if(e.clientY>innerHeight-65&&(document.fullscreenElement||main.classList.contains('wide'))){
      main.classList.add('controls');clearTimeout(controlsTimer);
      controlsTimer=window.setTimeout(()=>main.classList.remove('controls'),2500);
    }
  });
  form.onsubmit=e=>{e.preventDefault();if(field.value.trim())game.choose(1)};
  btn('cancelName').onclick=()=>game.choose(0);
  window.addEventListener('dragover',e=>{if(e.dataTransfer?.types.includes('Files'))e.preventDefault()});
  window.addEventListener('drop',e=>{
    e.preventDefault();const files=e.dataTransfer?.files;
    if(!files?.length)return;
    if(files.length!==1){fileError('请一次打开一个 .sav 文件');return}
    void openNativeFile(files[0]);
  });
  let downAt=0;
  canvas.onpointerdown=e=>{
    if(e.button!==0||!e.isPrimary||dialog.open)return;
    pointer=e.pointerId; heldOnce=false;downAt=performance.now();
    canvas.setPointerCapture(pointer);
    if(!skip.buttonMode&&game.canSkip&&['text','advance'].includes(game.wait)) {
      holdTimer=window.setTimeout(()=>{
        if(pointer!==e.pointerId||!game.canSkip||skip.buttonMode)return;
        heldOnce=true;skip.press();sound.stopVoice();game.status();
      },420);
    }
  };
  canvas.onpointerup=e=>{
    if(e.pointerId!==pointer||e.button!==0)return;
    cancelHold();game.status();
    if(!heldOnce&&!(skip.buttonMode&&performance.now()-downAt>=420))game.advance();
  };
  canvas.onpointercancel=()=>{cancelHold();game.status()};
  el('stage').oncontextmenu=e=>{
    e.preventDefault();if(!form.hidden){game.choose(0);return}
    if(game.cutscene)game.skipIntro();else game.branch(64);
  };
  window.addEventListener('blur',()=>{stopFast();game.status()});
  document.addEventListener('keydown',e=>{
    if(dialog.open||e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
    if(e.key==='Escape'){
      if(!form.hidden)game.choose(0);
      else if(main.classList.contains('wide'))main.classList.remove('wide');
      else if(skip.fast){stopFast();game.status()}
      else if(game.cutscene)game.skipIntro();
      else if(!game.branch(64))settings(false);
      return;
    }
    if(!form.hidden||e.repeat)return;
    const buttons=Array.from(document.querySelectorAll<HTMLButtonElement>('#zones button, #pick button'));
    if(buttons.length){
      const idx=buttons.indexOf(document.activeElement as HTMLButtonElement);
      if(/^Arrow/.test(e.key)){
        e.preventDefault();
        const d=['ArrowLeft','ArrowUp'].includes(e.key)?-1:1;
        buttons[idx<0?0:(buttons.length+idx+d)%buttons.length].focus();return;
      }
      if(/^[1-9]$/.test(e.key)){buttons[Number(e.key)-1]?.click();return}
    }
    if((e.key===' '||e.key==='Enter')&&!(e.target instanceof HTMLButtonElement)){
      e.preventDefault();game.advance();
    }
  });
  // Pointer-activated toolbar buttons should not capture subsequent Space/Enter.
  main.querySelectorAll<HTMLButtonElement>('header button,nav button').forEach(b=>
    b.addEventListener('click',e=>{if(e.detail&&!dialog.open&&form.hidden)canvas.focus({preventScroll:true})}));
}
async function boot(){
  try{
    const [info,lib]=await Promise.all([fetch('/api/disc').then(r=>r.json()),scripts()]);
    library=lib;
    let saveWarning='';
    try{
      const files:string[]=await (await fetch('/api/saves')).json();
      for(const name of files.filter(isSystemSave))writeSystem(await readNative(name));
    }catch(e){saveWarning='系统存档未载入 · '+String(e)}

    sound=new Sound(info,trackLabel);sound.volume(prefs.music,prefs.voice);
    start('title');bindUI();if(saveWarning)notifyUser(saveWarning,6000);
  }catch(err){notifyUser('启动失败 · '+String(err),0);console.error(err)}
}
if(typeof document!=='undefined')void boot();
