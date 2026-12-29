// Exercise the compiled panel click handlers. All file handles stay in memory.
const assert=require('node:assert/strict');
const {Blob}=require('node:buffer');
module.exports=async function testExports(bundle,names,snapshots,system){
  const core=bundle.slice(0,bundle.indexOf('const el = '));
  const handlers=bundle.slice(bundle.indexOf('async function downloadSave('),bundle.indexOf('function openLog('));
  const buttons=[],warnings=[],downloads=[],game={vm:{}},window={setTimeout(){}};
  let blob;
  const document={
    body:{append(){}},
    createElement(){return {remove(){},click(){downloads.push({name:this.download,blob})}}}
  };
  const url={createObjectURL(b){blob=b;return 'blob:local'}};
  const mocks={
    Blob,window,document,URL:url,game,systemBank:system,sound:{info:{saveNames:names}},panel:{},
    box(){buttons.length=0},pad:i=>String(i).padStart(2,'0'),
    action(label,click,host,css){const b={label,click,css};buttons.push(b);return b},
    add(tag,text,host,css){if(css==='warn')warnings.push(text);return {}},
    readSlot(key){return key==='auto'?null:{time:0,bank:snapshots[+key.slice(4)]}},
    fetch:async()=>({json:async()=>[]})
  };
  const {openSlots,unpackSave,downloadSave,checkProgress,isSystemSave}=Function(...Object.keys(mocks),
    core+handlers+'\nreturn {openSlots,unpackSave,downloadSave,checkProgress,isSystemSave}')(...Object.values(mocks));
  const makePicker=async({suggestedName:name})=>({name,async createWritable(){
    let data;
    return {async write(b){data=b},async close(){downloads.push({name,blob:data})},async abort(){}};
  }});
  const samples=[];
  async function check(slot,bank,click){
    await click();
    assert.equal(warnings.length,0);
    assert.equal(downloads.length,1);
    const file=downloads.pop(),raw=Buffer.from(await file.blob.arrayBuffer());
    assert.equal(file.name,slot==='system'?names.system:names.slots[slot]);
    const restored=unpackSave(raw);
    assert.deepEqual(restored,bank);
    assert.equal(isSystemSave(file.name),slot==='system');
    if(slot!=='system')checkProgress(restored);
    return {slot,name:file.name,bytes:raw.toString('base64')};
  }
  for(const picker of [undefined,makePicker]){
    window.showSaveFilePicker=picker;
    for(const save of [true,false]){
      game.vm.checkpoint=snapshots[0];openSlots(save);
      const numbered=buttons.filter(b=>b.css==='fileBtn');
      assert.equal(numbered.length,10);
      for(const [i,b] of numbered.entries()){
        assert(!b.disabled);
        await check(i,save?snapshots[0]:snapshots[i+1],b.click);
      }
      await check('system',system,buttons.find(b=>b.label==='导出系统档').click);
    }
  }
  for(const [i,bank] of snapshots.entries()){
    const slot=i%10;
    samples.push(await check(slot,bank,()=>downloadSave(bank,slot)));
  }
  samples.push(await check('system',system,()=>downloadSave(system,'system')));
  window.showSaveFilePicker=async()=>{throw {name:'AbortError'}};
  await downloadSave(system,'system');
  assert.equal(warnings.length,0);assert.equal(downloads.length,0);
  window.showSaveFilePicker=async()=>({name:'wrong.sav',createWritable:()=>assert.fail()});
  await downloadSave(system,'system');
  assert.match(warnings.pop(),/文件名与原版/);assert.equal(downloads.length,0);
  window.showSaveFilePicker=async()=>{throw {name:'SecurityError'}};
  await check('system',system,()=>downloadSave(system,'system'));
  await downloadSave(system,10);
  assert.match(warnings.pop(),/无法取得/);assert.equal(downloads.length,0);
  return samples;
};
