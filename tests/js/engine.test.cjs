const {test} = require('node:test');
const assert = require('node:assert/strict');
const {load, scenario} = require('./lab.cjs');

test('MSHH expands overlapping ring copies and rejects bad framing', () => {
  const {expand} = load();
  const data = Buffer.from([77,83,72,72, 9,0,0,0, 7,65,66,67,0xee,0xf3]);
  assert.equal(Buffer.from(expand(data)).toString(), 'ABCABCABC');
  assert.throws(() => expand(data.subarray(0,-1)));
  assert.throws(() => expand(Buffer.concat([data, Buffer.alloc(1)])));
  data[0] = 0;
  assert.throws(() => expand(data));
});

test('two custom choices reach distinct checkpoints and resume through a conditional branch', () => {
  const api = load();
  const code = scenario(api, [
    ['check',4,0,0,1], ['resume',0x20,'@done'],
    ['name',0x35,0,'$name'], ['choose',6,3,'$menu'], ['select',0x24,'@red','@blue'],
    ['red',0x32,12,-7], ['go',0x22,'@date'], ['blue',0x32,12,11],
    ['date',0x32,0,1], ['part',0x32,6,2], ['call',0x25,'@double'],
    ['snap',0x48], ['live',0x32,12,98], ['done',0x30,513],
    ['double',0x34,12,2,2], ['return',0x26]
  ], {name:'P',menu:'Red \\0\\nBlue\\n'});
  const lib = new Map([['game',code]]);
  for (const choice of [0,1]) {
    const vm = new api.Machine(lib);
    vm.enter('game');
    let prompts = 0;
    for (let i=0; i<24 && !vm.checkpoint; i++) {
      const record = vm.step();
      if (record.op === 6) {
        assert.deepEqual(vm.choices(record.a), ['Red P','Blue']);
        vm.result = choice;
        prompts++;
      }
    }
    assert.equal(prompts, 1);
    assert.equal(vm.stack.length, 0);
    assert.equal(vm.checkpoint.I[12], choice ? 22 : -14);
    vm.step();
    assert.equal(vm.bank.I[12], 98);
    const resumed = new api.Machine(lib);
    resumed.restore(api.unpackSave(api.packSave(vm.checkpoint)));
    api.checkProgress(resumed.bank);
    assert.deepEqual(resumed.bank, vm.checkpoint);
    assert.deepEqual([resumed.step().op,resumed.step().op,resumed.step().op], [4,0x20,0x30]);
    resumed.merge();
    assert.equal(resumed.history[513], 1);
    assert.equal(vm.checkpoint.B[513], 0);
  }
});

test('one-shot jump masks, invalid instructions, pointers and stack limits', () => {
  const api = load();
  const code = scenario(api, [['mask',0x41,4,'@return'],['enable',0x42,1],
    ['recursive',0x25,'@recursive'],['return',0x26]]);
  const vm = new api.Machine(new Map([['lab',code]]));
  assert.throws(() => vm.enter('missing'));
  vm.enter('lab');
  vm.step(); vm.step();
  assert.equal(vm.jump(2),false);
  const recurse = vm.pc;
  assert.equal(vm.jump(4),true);
  assert.equal(vm.jump(4),false);
  assert.throws(() => vm.step());
  vm.enter('lab',recurse);
  for (let i=0;i<36;i++) vm.step();
  assert.throws(() => vm.step());
  assert.throws(() => code.text(2));
  assert.throws(() => code.get(1));
  code.data[6] = 7;
  assert.throws(() => new api.Scenario('lab',code.data));
});

test('a button takes exclusive control until the player explicitly restores hold mode', () => {
  const skip = new (load().SkipControl)();
  skip.press(); assert.equal(skip.fast,true);
  skip.release(); assert.equal(skip.fast,false);
  skip.press(); skip.toggle(); skip.release();
  assert.equal(skip.fast,true);
  skip.toggle(); skip.press(); assert.equal(skip.fast,false);
  skip.toggle(); skip.stop(); skip.press(); assert.equal(skip.fast,false);
  skip.setButtonOnly(false); skip.press(); assert.equal(skip.fast,true);
  skip.setButtonOnly(true); skip.press(); assert.equal(skip.fast,false);
});
