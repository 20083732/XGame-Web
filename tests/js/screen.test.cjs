const {test} = require('node:test');
const assert = require('node:assert/strict');
const {load} = require('./lab.cjs');

test('a two-row BMP respects BGR order, row padding and bottom-up storage', () => {
  const {bitmap} = load();
  const data = Buffer.alloc(62);
  data.write('BM'); data.writeUInt32LE(54,10);
  data.writeUInt32LE(1,18); data.writeUInt32LE(2,22);
  data.writeUInt16LE(24,28);
  data.set([3,2,1,255,6,5,4,255],54);
  assert.deepEqual([...bitmap(data).data],[4,5,6,255,1,2,3,255]);
  assert.throws(() => bitmap(data.subarray(0,61)));
  data[28] = 16;
  assert.throws(() => bitmap(data));
});

test('all eight transition modes handle skipped steps, repeated steps and completion', () => {
  const {effectSteps,effectRenderer} = load();
  for (let mode=1;mode<=8;mode++) {
    const n = effectSteps(mode,8);
    const start = new Uint8ClampedArray(9*11*4).fill(40);
    const target = new Uint8ClampedArray(start.length).fill(200);
    const incremental = start.slice();
    const single = effectRenderer(mode,n,9,11,start,target);
    const many = effectRenderer(mode,n,9,11,incremental,target);
    const halfway = Math.floor(n/2);
    for (let k=1;k<=halfway;k++) many(k);
    assert.equal(single(halfway),true);
    assert.equal(single(halfway),false);
    assert.deepEqual(start,incremental);
    if (mode<=5) {
      assert.ok(start.includes(200) && start.includes(40));
    } else {
      assert.equal(start[0],[120,20,100][mode-6]);
    }
    single(n);
    assert.deepEqual(start,target);
  }
});

test('scrolling clamps the last step and frame boundaries obey loop mode', () => {
  const {scrollPlan,frameAt,crawlPos} = load();
  const plan = scrollPlan([0,13,4,12,5,1|8],650,493);
  assert.equal(plan.ms,36);
  assert.deepEqual(plan.at(0),[13,4]);
  assert.deepEqual(plan.at(2/3),[3,13]);
  assert.deepEqual(plan.at(1),[0,13]);
  assert.equal(frameAt([25,50,70],25,false),1);
  assert.equal(frameAt([25,50,70],70,false),2);
  assert.equal(frameAt([25,50,70],70,true),0);
  assert.equal(crawlPos(100,0,500,1000),50);
});

test('text layout accounts for wide glyphs, half-width forms and the screen edge', () => {
  const {textPages,fontFace} = load();
  assert.deepEqual(textPages('AB空ﾊC日XY',[0,0,4,2,8]), ['AB空\nﾊC日','XY']);
  assert.deepEqual(textPages('雪ABC',[624,462,40,8,8]), ['雪','AB','C']);
  assert.match(fontFace('明朝'), /Mincho/);
  assert.match(fontFace('ゴシック'), /Gothic/);
});
