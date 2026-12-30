import {test} from 'node:test';
import assert from 'node:assert/strict';
import {load,bundle} from './lab.ts';
import exerciseDownloads from './exports.ts';

function sample(api: ReturnType<typeof load>, index: number) {
  const bank = api.blank();
  bank.I[0] = 2; bank.I[6] = 3;
  bank.B[100+index] = 1;
  bank.I[15] = -2147483648;
  bank.I[63] = 2147483647;
  bank.S[0] = '空A';
  bank.S[15] = 'sample'+index;
  return bank;
}

test('little-endian layout, signed limits and CP932 bytes match hand-written expectations', () => {
  const api = load(), bank = sample(api,1);
  const raw = Buffer.from(api.packSave(bank));
  assert.equal(raw.length,1370);
  assert.equal(raw.subarray(0,16).toString('hex'),'00040000000000004000000010000000');
  assert.equal(raw[16+101],1);
  assert.equal(raw.readInt32LE(1040+15*4),-2147483648);
  assert.equal(raw.subarray(1296,1303).toString('hex'),'030000008bf341');
  assert.deepEqual(api.unpackSave(raw),bank);
  assert.deepEqual(Buffer.from(api.packSave(api.unpackSave(raw))),raw);
});

test('refuse truncation, trailing bytes, invalid encodings, out-of-range fields and unsafe paths', () => {
  const api = load(), bank = sample(api,2);
  const data = api.packSave(bank);
  for (const bytes of [data.slice(0,100),data.slice(0,-1),Buffer.concat([data,Buffer.alloc(1)])])
    assert.throws(() => api.unpackSave(bytes));
  for (const [offset,value] of [[1,0],[1298,1],[1300,0],[1301,0xff]]) {
    const corrupt = data.slice();
    corrupt[offset] = value;
    assert.throws(() => api.unpackSave(corrupt));
  }
  for (const s of ['\0','🧪','a'.repeat(1024)]) {
    bank.S[0] = s;
    assert.throws(() => api.packSave(bank));
  }
  for (const [day,part] of [[0,1],[7,1],[1,0],[4,4]]) {
    bank.I[0] = day; bank.I[6] = part;
    assert.throws(() => api.checkProgress(bank));
  }
  for (const name of ['../bad.sav','foo.sys','Testsys.sav','bad name.sav'])
    assert.throws(() => api.nativeFilename({slots:[name]},0));
});

test('merging history preserves existing numbers and replaces text without aliasing', () => {
  const api = load(), a = sample(api,0), b = sample(api,1);
  a.B[513]=1; b.B[514]=1; b.B[524]=1;
  a.I[7]=42; b.I[7]=99; b.I[8]=-1;
  api.systemMerge(a,b);
  assert.equal(api.endingCount(a),3);
  assert.deepEqual(a.I.slice(7,9),[42,-1]);
  b.S[15]='later';
  assert.equal(a.S[15],'sample1');
  api.writeSystem(a);
  assert.deepEqual(api.readSlot('system').bank,a);
  assert.equal(api.putSlot('slot1',b),true);
  assert.deepEqual(api.readSlot('slot1').bank,b);
  api.memory.set('xgame.v1.slot1','{');
  assert.equal(api.readSlot('slot1'),null);
});

test('both export paths cover all slots, history, cancellation and rejected renames', async () => {
  const api = load();
  const slots = Array.from({length:10},(_,i)=>'Lab_'+i+'.sav');
  const banks = Array.from({length:11},(_,i)=>sample(api,i));
  const history = api.blank();
  history.B[515] = 1;
  const files = await exerciseDownloads(bundle, {slots,system:'Lab_sys.sav'}, banks,history);
  assert.equal(files.length,12);
  assert.equal(files[11].name,'Lab_sys.sav');
});
