const assert = require('node:assert/strict');
const vm = require('node:vm');
const src = require('node:fs').readFileSync(__dirname+'/../src/poe2_kit_ui.nim','utf8');
const script = src.split('<script>').at(-1).split('</script>')[0];
async function test(search) {
  const element = () => ({children:[],classList:{add(){},remove(){},toggle(){}},style:{},
    appendChild(c){this.children.push(c)},replaceChildren(){this.children=[]},addEventListener(){}});
  const ids = Object.fromEntries([...src.matchAll(/ id="([^"]+)"/g)].map(m=>[m[1],element()]));
  let selected = '';
  const document = {body:element(),getElementById:id=>ids[id],createElement:element,
    querySelectorAll:()=>[],querySelector:q=>{selected=q;return element()}};
  const timers = {}, requests = [];
  const ctx = {document,location:{search},URLSearchParams,window:element(),
    setInterval(fn,ms){timers[ms]=fn},fetch:()=>new Promise(()=>{})};
  vm.runInNewContext(script,ctx);
  ctx.fetch = async url => { requests.push(url); return {json:async()=>({})}; };
  document.hidden = !search;
  ctx.window.frameElement = {getClientRects:()=>[]};
  await Promise.all([timers[400](),timers[4000]()]);
  assert.equal(requests.length,0);
  document.hidden = false;
  ctx.window.frameElement.getClientRects = ()=>[{}];
  await Promise.all([timers[400](),timers[400](),timers[4000](),timers[4000]()]);
  assert.deepEqual(requests,['/api/events?since=0','/api/poe2/state']);
  ctx.renderTelemetry({currentZone:'Ato 1',sessionSec:65,deaths:2,totalLootEx:17});
  assert.match(ids.sessionSummary.textContent,/Ato 1.*1m 05s.*Mortes 2.*17 Ex/);
  ids.sessionSummary.onclick();
  assert.equal(selected,'.tab[data-tab="session"]');
  ids.itemA.value = 'Item Class: Boots\nRarity: Magic\nOld Sabatons\n--------\nArmour: 40\n--------\nItem Level: 25\n--------\n+8% to Cold Resistance';
  ids.itemB.value = '';
  await ids.compareNow.onclick();
  assert.match(ids.comparison.textContent,/Cole os dois/);
  ids.itemB.value = ids.itemA.value.replace('Boots','Gloves');
  await ids.compareNow.onclick();
  assert.match(ids.comparison.textContent,/mesma classe/);
  ids.itemB.value = 'Item Class: Boots\nRarity: Rare\nWind Stride\nRound Sandals\n--------\nEnergy Shield: 110\n--------\nItem Level: 75\n--------\n30% increased Movement Speed\n+82 to maximum Life\n+30% to Fire Resistance\n+28% to Lightning Resistance';
  if (process.argv[2]) {
    ctx.fetch = async (url, opts) => {
      assert.equal(url,'/api/poe2/ai/compare');
      const raw = require('node:child_process').execFileSync(process.argv[2],[],{input:opts.body});
      return {json:async()=>JSON.parse(raw)};
    };
    await ids.compareNow.onclick();
    console.log(ids.comparison.textContent);
    assert.match(ids.comparison.textContent,/^B tem maior/);
    const pending = ids.compareNow.onclick();
    ids.itemB.oninput();
    await pending;
    assert.equal(ids.comparison.textContent,'');
  }
  let clicked = false;
  ids.btnSellEval.click = () => {clicked = true};
  ids.priceCandidate.onclick();
  assert.equal(ids.sellText.value,ids.itemB.value);
  assert.equal(selected,'.tab[data-tab="sell"]');
  assert.ok(clicked);
  ctx.fetch = async url => ({json:async()=> url === '/api/poe2/state' ? {bossCatalog:[
    {areaId:'g1_15',bossName:'Candlemass e Conde Geonor',recommendedRes:'Gelo 50%+',mechanics:['Lobos'],threatLevel:'HIGH'},
    {areaId:'g1_12',bossName:'Rei nas Névoas',recommendedRes:'Caos 25%+',mechanics:['Totens'],threatLevel:'MEDIUM'}
  ]} : {}});
  await ctx.loadState();
  assert.equal(ids.bossList.children.length,2);
  ids.bossFilter.value = 'g1_15';
  ids.bossFilter.oninput();
  assert.equal(ids.bossList.children.length,1);
}
Promise.all(['','?embed=1'].map(test)).then(()=>console.log('OK kit standalone + embedded (mock DOM)'));
