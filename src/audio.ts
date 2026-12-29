// The cabinet's MS ADPCM fact values are unreliable. Decode complete blocks.
const adaptation=[230,230,230,230,307,409,512,614,768,614,512,409,307,230,230,230];
function decodeWave(bytes:Uint8Array) {
  const v=viewOf(bytes), u16=(p:number)=>v.getUint16(p,true);
  const s16=(p:number)=>v.getInt16(p,true), u32=(p:number)=>v.getUint32(p,true);
  let fmt=0, data=0, length=0;
  if(u32(0)!==0x46464952 || u32(8)!==0x45564157)throw Error('RIFF');
  for(let i=12;i+8<=bytes.length;) {
    const id=u32(i), n=u32(i+4);
    if(id===0x20746d66) fmt=i+8;
    if(id===0x61746164){data=i+8; length=n;break}
    i+=8+n+(n&1);
  }
  if(!fmt||!data||data+length>bytes.length)throw Error('WAV 长度错误');
  const tag=u16(fmt), channels=u16(fmt+2), rate=u32(fmt+4), block=u16(fmt+12), bits=u16(fmt+14);
  if((tag!==1 && tag!==2)||channels<1||channels>2||!block)throw Error('WAV 编码错误');
  const samples=tag===1?1:2+(block-7*channels)*2/channels;
  const frames=Math.floor(length/block)*samples;
  const pcm=Array.from({length:channels},()=>new Float32Array(frames));
  if(tag===1){
    for(let i=0;i<frames;i++)for(let ch=0;ch<channels;ch++) {
      const p=data+i*block;
      pcm[ch][i]=bits===16?s16(p+2*ch)/32768:(bytes[p+ch]-128)/128;
    }
  } else {
    const coeffs=u16(fmt+20);
    for(let p=data,t=0;p+block<=data+length;p+=block,t+=samples) {
      for(let c=0;c<channels;c++) {
        const index=bytes[p+c];
        if(index>=coeffs)throw Error('ADPCM 预测器错误 @'+hex(p+c));
        const k=fmt+22+4*index, c1=s16(k),c2=s16(k+2);
        let delta=u16(p+channels+2*c), s1=s16(p+3*channels+2*c),s2=s16(p+5*channels+2*c);
        const dst=pcm[c];
        dst[t]=s2/32768; dst[t+1]=s1/32768;
        for(let j=2;j<samples;j++){
          const h=(j-2)*channels+c, b=bytes[p+7*channels+(h>>1)];
          const code=h&1?b&15:b>>4;
          const prediction=Math.trunc((s1*c1+s2*c2)/256)+(code<8?code:code-16)*delta;
          s2=s1; s1=Math.min(32767,Math.max(-32768,prediction));
          dst[t+j]=s1/32768;
          delta=Math.max(16,Math.floor(delta*adaptation[code]/256));
        }
      }
    }
  }
  return {rate,pcm,frames};
}

interface DiscInfo {mode:string; python:string; tracks:Record<number,string[]>; unnumbered:string[]; saveNames:SaveNames}
// INDEX 01 to the next INDEX 01 in the supplied disc layout. Used only if media is missing.
const silentLength=[0,0,94.12,90.52,127.6,40.76,46.707,54.92,41.707,94.56,90.413,84.36,
  91.907,91.253,124.493,130.613,131.693,92.933,80.08,6,95.6,115.88,114.88,53.88,
  107.547,60.2,58.013,90.853,93.707,87.947,254.947,24.12,57.093,20.36,4.027];
class Sound {
  ctx?:AudioContext;
  gain?:GainNode;
  source?:AudioBufferSourceNode;
  media=new Audio();
  track=0; loop=false; current=''; blocked=false;
  private serial=0;
  private voiceId=0;
  private origin=0;
  private lastTime=0;
  private movedAt=0;
  private pausedAt=0;
  private paused=false;
  private index=0;
  private resumeAt=0;
  music=0.55; speech=0.9;
  constructor(public info:DiscInfo, private status:()=>void) {}
  async refresh(){
    this.info=await (await fetch('/api/disc')).json();
    if(this.track)this.play(this.track,this.loop);
    this.status();
  }
  unlock() {
    if(!this.ctx && window.AudioContext){
      this.ctx=new AudioContext(); this.gain=this.ctx.createGain();
      this.gain.connect(this.ctx.destination); this.gain.gain.value=this.speech;
    }
    if(!this.paused && this.ctx?.state==='suspended')void this.ctx.resume();
    if(this.blocked && !this.paused && this.track){
      this.blocked=false;
      this.attempt(this.serial);
    }
  }
  volume(music:number,speech:number) {
    this.music=music; this.speech=speech;
    this.media.volume=music;
    if(this.gain)this.gain.gain.value=speech;
  }
  stopVoice() {
    this.voiceId++;
    this.source?.stop(); this.source=undefined;
  }
  async voice(name:string) {
    this.stopVoice();
    const id=this.voiceId, ctx=this.ctx;
    if(!ctx||!name||!this.speech)return;
    try{
      const bytes=await resource(name);
      if(id!==this.voiceId)return;
      const {pcm,frames,rate}=decodeWave(bytes);
      if(!frames)return;
      const buf=ctx.createBuffer(pcm.length,frames,rate);
      pcm.forEach((ch,i)=>buf.getChannelData(i).set(ch));
      this.source=ctx.createBufferSource();
      this.source.buffer=buf; this.source.connect(this.gain!); this.source.start();
    }catch(e){console.warn(name,e)}
  }
  stop() {
    this.serial++;
    this.media.onerror=null;this.media.onloadedmetadata=null; this.media.pause();
    this.media.removeAttribute('src'); this.media.load();
    this.track=0; this.blocked=false; this.current='';
    this.status();
  }
  play(n:number, loop:boolean) {
    this.stop(); this.track=n; this.loop=loop;
    this.origin=this.movedAt=this.paused?this.pausedAt:performance.now();
    this.lastTime=this.resumeAt=0;
    this.select(0);
  }
  private select(i:number) {
    const file=this.info.tracks[this.track]?.[i];
    const id=++this.serial;
    this.index=i;
    this.current=file||'';
    this.media.onerror=null;this.media.onloadedmetadata=null;
    if(file) {
      this.media.loop=this.loop; this.media.volume=this.music;
      this.resumeAt=this.lastTime;
      this.media.onloadedmetadata=()=>{
        if(id!==this.serial||!this.resumeAt)return;
        this.media.currentTime=Math.min(this.resumeAt,this.media.duration||Infinity);
        this.resumeAt=0;
      };
      this.media.src='/cd/'+this.track+'/'+i;
      this.media.onerror=()=>{if(id===this.serial)this.select(i+1)};
      if(!this.paused)this.attempt(id);
    } else {
      this.media.pause();
      this.origin=(this.paused?this.pausedAt:performance.now())-1000*this.lastTime;
    }
    this.status();
  }
  private attempt(id:number) {
    this.movedAt=performance.now();
    this.media.play().then(()=>{
      if(id===this.serial){this.blocked=false;this.status()}
    }).catch(e=>{
      if(id!==this.serial || this.paused || e.name==='AbortError')return;
      if(e.name==='NotAllowedError'){this.blocked=true;this.status()}
      // A codec error also fires the media element's error event, which tries the next file.
    });
  }
  pause(on:boolean) {
    if(this.paused===on)return;
    this.paused=on;
    if(on){
      this.pausedAt=performance.now(); this.media.pause();
      if(this.ctx)void this.ctx.suspend();
    }else{
      this.origin+=performance.now()-this.pausedAt;
      if(this.track&&this.current&&!this.media.ended)this.attempt(this.serial);
      if(this.ctx)void this.ctx.resume();
    }
  }
  // Do not let an unavailable decoder or a stalled stream deadlock a script.
  seconds() {
    const now=this.paused?this.pausedAt:performance.now();
    if(this.current){
      if(this.blocked||this.resumeAt>0&&now-this.movedAt<=6000)return this.lastTime;
      const t=this.resumeAt||this.media.currentTime;
      if(t!==this.lastTime){this.movedAt=now;this.lastTime=t}
      if(!this.paused&&!this.media.ended&&now-this.movedAt>6000){
        this.select(this.index+1);return this.lastTime;
      }else return t;
    }
    return Math.max(0,(now-this.origin)/1000);
  }
  finished(){
    if(!this.track)return true;
    const t=this.seconds();
    return this.current?this.media.ended:t>=(silentLength[this.track]||100);
  }
}

// 40EFF2 compares the integral TMSF time. Intermediate cues keep absolute
// media deadlines so a missed frame, disk read or slow paint cannot accumulate drift.
class CueTimeline {
  cursor=0;
  cue(s:number){this.cursor=Math.max(this.cursor,s*1000)}
  span(ms:number){
    const from=this.cursor;this.cursor+=ms;
    return (mediaMs:number)=>Math.max(0,Math.min(1,(mediaMs-from)/Math.max(1,ms)));
  }
  reached(seconds:number,minute:number,second:number){
    return Math.floor(seconds)>=minute*60+second;
  }
}
