const fs = require('node:fs');
const path = require('node:path');
const bundle = fs.readFileSync(path.resolve(__dirname, '../../web/game.js'), 'utf8');

// Load a fresh copy of the shipped logic for every test. Disable only auto-boot.
function load() {
  const boot = bundle.lastIndexOf("if (typeof document !== 'undefined')");
  if (boot < 0 || !bundle.slice(boot).includes('void boot()')) throw Error('Unexpected boot guard');
  const clock = {ms: 0, now() { return this.ms; }};
  class Audio {
    currentTime = 0;
    duration = 100;
    ended = false;
    async play() {}
    pause() {}
    removeAttribute() {}
    load() {}
  }
  const memory = new Map();
  const localStorage = {
    get length() {return memory.size;},
    key(i) {return Array.from(memory.keys())[i];},
    setItem(k, v) {memory.set(k,v);},
    getItem(k) {return memory.get(k) ?? null;}
  };
  function element() {
    return {getContext() {
      return {canvas: this, fillRect(){},
        createImageData(w,h) {return {data:new Uint8ClampedArray(w*h*4)};},
        putImageData(image) {this.data = image.data;}
      };
    }};
  }
  const mocks = {
    Audio, localStorage, performance: clock, location: {search: ''},
    document: {getElementById: element, createElement: element},
    fetch() {throw Error('Unexpected request from synthetic test');}
  };
  const api = [
    'Scenario','Machine','expand','boundaries','SkipControl','blank','packSave','unpackSave',
    'checkProgress','systemMerge','endingCount','nativeFilename','writeSystem','putSlot','readSlot',
    'decodeWave','Sound','CueTimeline','scrollPlan','frameAt','textPages','fontFace','bitmap',
    'effectSteps','effectRenderer','crawlPos'
  ];
  const trailer = '\nreturn {' + api.join(',') + ', player(media) {' +
    'sound=media;library=new Map();return game=new Player()}};';
  return {clock, memory, ...Function(...Object.keys(mocks), bundle.slice(0,boot)+trailer)(...Object.values(mocks))};
}

// Assemble a small scenario from labelled instructions and ASCII literals.
// '@name' references a command, '$name' points into the string table.
function scenario(api, program, strings = {}) {
  const labels = new Map();
  let size = 4;
  for (const [name, , ...args] of program) {
    labels.set('@'+name, size);
    size += 8 + args.length*4;
  }
  api.boundaries.lab = size;
  for (const [name,text] of Object.entries(strings)) {
    labels.set('$'+name, size);
    size += Buffer.byteLength(text,'ascii')+1;
  }
  const data = Buffer.alloc(size);
  for (const [name,op,...args] of program) {
    const offset = labels.get('@'+name);
    data.writeUInt16LE(op,offset);
    data.writeUInt16LE(args.length*4,offset+2);
    args.forEach((arg,i) => {
      const value = typeof arg === 'number' ? arg : labels.get(arg);
      if (value === undefined) throw Error('Missing label '+arg);
      data.writeUInt32LE(value>>>0, offset+8+i*4);
    });
  }
  for (const [name,text] of Object.entries(strings))
    data.write(text, labels.get('$'+name), 'ascii');
  return new api.Scenario('lab', data);
}

module.exports = {bundle, load, scenario};
