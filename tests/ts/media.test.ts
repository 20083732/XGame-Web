import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load} from './lab.ts';

// One stereo frame or four mono samples, generated directly from numbers.
function wave(adpcm: boolean) {
  const size = adpcm ? 26 : 16, data = adpcm ? 8 : 4;
  const buf = Buffer.alloc(28+size+data);
  buf.write('RIFF'); buf.writeUInt32LE(buf.length-8,4); buf.write('WAVEfmt ',8);
  buf.writeUInt32LE(size,16); buf.writeUInt16LE(adpcm ? 2 : 1,20);
  buf.writeUInt16LE(adpcm ? 1 : 2,22); buf.writeUInt32LE(8000,24);
  buf.writeUInt32LE(adpcm ? 16000 : 32000,28);
  buf.writeUInt16LE(data,32); buf.writeUInt16LE(adpcm ? 4 : 16,34);
  buf.write('data',20+size); buf.writeUInt32LE(data,24+size);
  if (adpcm) {
    buf.writeUInt16LE(8,36); buf.writeUInt16LE(4,38);
    buf.writeUInt16LE(1,40); buf.writeUInt16LE(256,42);
    buf.set([0,16,0,32,0,0,0,0x1f],28+size);
  } else {
    buf.writeInt16LE(-32768,44); buf.writeInt16LE(16384,46);
  }
  return buf;
}

test('PCM channels and ADPCM prediction are decoded from handcrafted blocks', () => {
  const {decodeWave} = load();
  const decoded = decodeWave(wave(false));
  assert.equal(decoded.rate,8000);
  assert.equal(decoded.frames,1);
  assert.deepEqual(decoded.pcm.map((c: Float32Array)=>c[0]),[-1,0.5]);
  const block = wave(true);
  assert.deepEqual(Array.from(decodeWave(block).pcm[0] as Float32Array,v=>v*32768),[0,32,48,32]);
  block[54] = 1;
  assert.throws(() => decodeWave(block));
  assert.throws(() => decodeWave(wave(false).subarray(0,-1)));
});

test('a decoder failure tries the next format at the last media time, then a silent clock', () => {
  const {Sound,clock} = load();
  const sound = new Sound({tracks:{7:['m4a','ogg'],8:['mp3']}},()=>{});
  sound.play(7,true);
  assert.equal(sound.media.src,'/cd/7/0');
  assert.equal(sound.media.loop,true);
  sound.media.currentTime = 1.25;
  assert.equal(sound.seconds(),1.25);
  const oldError = sound.media.onerror;
  oldError();
  assert.equal(sound.current,'ogg');
  assert.equal(sound.media.src,'/cd/7/1');
  sound.media.currentTime = 0;
  sound.media.onloadedmetadata();
  assert.equal(sound.media.currentTime,1.25);
  sound.media.onerror();
  assert.equal(sound.current,'');
  clock.ms += 500;
  assert.equal(sound.seconds(),1.75);
  sound.pause(true);
  clock.ms += 3000;
  assert.equal(sound.seconds(),1.75);
  sound.pause(false);
  clock.ms += 250;
  assert.equal(sound.seconds(),2);
  sound.play(8,false);
  oldError();
  assert.equal(sound.current,'mp3');
  sound.stop();
  assert.equal(sound.finished(),true);
});

test('a stalled decoder falls back once, while a paused decoder stays selected', () => {
  const {Sound,clock} = load();
  const sound = new Sound({tracks:{9:['wav','mp3']}},()=>{});
  sound.play(9,false);
  sound.pause(true);
  clock.ms += 9000;
  sound.seconds();
  assert.equal(sound.current,'wav');
  sound.pause(false);
  clock.ms += 6001;
  sound.seconds();
  assert.equal(sound.current,'mp3');
  sound.seconds();
  assert.equal(sound.current,'mp3');
});

for (const hz of [30,60,120]) {
  test('player follows absolute track deadlines despite a dropped frame at '+hz+' Hz', async () => {
    const api = load();
    const media = new api.Sound({tracks:{}}, ()=>{});
    const player = api.player(media);
    player.vm.code = {name:'opinit'};
    player.intro = true;
    player.status = player.stage.paint = () => {};
    player.prime = async () => {};
    let lag = true, ticks = 0;
    player.tick = async () => {
      assert.ok(++ticks < 800, 'virtual playback must finish');
      api.clock.ms += 1000/hz;
      if (lag && api.clock.ms >= 1150) {
        lag = false;
        api.clock.ms += 185;
      }
    };
    const send = (op: number,...a: number[]) => player.execute({op, a, at:4, next:12});
    await send(0x109,2,0);
    await send(0x115,0,1);
    const frames: number[] = [];
    await player.animate(1250,(t: number)=>frames.push(t));
    await send(0x115,0,2); // Animation crosses this cue. It must not be cut short.
    await send(0x115,0,3);
    assert.equal(lag,false);
    assert.equal(frames.at(-1),1);
    assert.ok(frames.every((v,i)=>!i || v>frames[i-1]));
    const expected = [1,2.25,3];
    assert.deepEqual(player.trace.map((row: {requested:number})=>row.requested),[1,2,3]);
    for (const [i,row] of player.trace.entries()) {
      assert.equal(row.track,2);
      assert.ok(Math.abs(row.actual-expected[i]) <= 1/hz + 0.001,JSON.stringify(row));
    }
    await send(0x11c);
    assert.equal(media.track,0);
    assert.equal(player.timeline,undefined);
  });
}
