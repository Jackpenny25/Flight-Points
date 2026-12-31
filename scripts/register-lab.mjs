import fs from 'node:fs';
import path from 'node:path';
import {decode} from './register-images.mjs';
import {readSections, defaultPen} from '../src/utils/registerScan.ts';

// No server, no source changes. The model only proposes six numbers.
const [mode='demo',provider='grid',iterations='10',model] = process.argv.slice(2);
const rounds = Number(iterations);
if (!['demo','tune','validate','inventory'].includes(mode) ||
    !['grid','ollama','lmstudio'].includes(provider) || !Number.isInteger(rounds) ||
    rounds<1 || rounds>50) throw Error('Use demo, tune, validate or inventory. Choose 1 to 50 rounds.');
const {folder, photos}=JSON.parse(fs.readFileSync('outputs/register-labels.json','utf8').replace(/^\uFEFF/,''));
const file = entry => path.join(folder,path.basename(entry.file));
const hashes=new Set();
for(const entry of photos){
  if(hashes.has(entry.hash))throw Error('Remove duplicate photos before testing.');
  hashes.add(entry.hash);
}
const subset=photos.filter(p=>mode==='inventory'||(mode==='demo'?p.rows&&p.split==='train':p.checked&&p.split===(mode==='validate'?'validation':'train')));
if (!subset.length) throw Error('No checked labels for this split. Review the labels first.');
const cases=[];
for (const item of subset){
  if(mode!=='inventory'&&(!Number.isInteger(item.rows)||item.rows<1||item.rows>50||
    !Array.isArray(item.ticks)||new Set(item.ticks).size!==item.ticks.length||
    item.ticks.some(n=>!Number.isInteger(n)||n<1||n>item.rows)))throw Error('Invalid row labels for '+item.file);
  const {grid,sections}=await decode(file(item),item.hash);
  cases.push({grid,sections,truth:new Set(item.ticks),rows:item.rows});
}
console.log('Photos:',cases.length,'Grids located:',cases.filter(c=>c.grid).length);
if(mode==='inventory')process.exit(0);
if(mode==='demo')console.log('Provisional labels only. This measures fit to the examples, not accuracy on new photos.');

function score(pen){
  let extra=0,missed=0,hits=0,misframed=0;
  for(const {grid,sections,truth,rows} of cases){
    const predicted=grid?readSections(grid,sections,pen):[];
    if(predicted.length!==rows)misframed++;
    const ticks=new Set(predicted.flatMap((r,i)=>r.marks.length?[i+1]:[]));
    for(const n of ticks) if(truth.has(n))hits++;else extra++;
    for(const n of truth) if(!ticks.has(n))missed++;
  }
  return {pen,hits,extra,missed,misframed,cost:extra*2+missed+misframed*3};
}
const limits={colour:[18,48],dark:[32,72],length:[8,23],rise:[3,10],slope:[.07,.35],offset:[1,8]};
function validate(p){
  if(!p||Object.keys(p).length!==6)throw Error('Expected six thresholds');
  for(const [key,[lo,hi]] of Object.entries(limits)){
    if(!Number.isFinite(p[key])||p[key]<lo||p[key]>hi||key!=='slope'&&!Number.isInteger(p[key]))throw Error('Invalid threshold '+key);
  }
  return p;
}
const baseline=score(defaultPen);
console.log('Baseline',JSON.stringify(baseline));
if(mode==='validate'){
  const candidate=JSON.parse(fs.readFileSync('outputs/tune-candidate.json','utf8'));
  if(subset.some(p=>candidate.training.includes(p.hash)))throw Error('Training photo in validation set');
  console.log('Validation',JSON.stringify(score(validate(candidate.best.pen))));
  process.exit(0);
}
const prompt=fs.readFileSync('scripts/register-prompt.txt','utf8');
const history=[baseline];
async function propose(){
  const ollama=provider==='ollama';
  const base=ollama?'http://127.0.0.1:11434/api/chat':'http://127.0.0.1:1234/v1/chat/completions';
  const schema={type:'object',additionalProperties:false,required:Object.keys(limits),
    properties:Object.fromEntries(Object.entries(limits).map(([k,[minimum,maximum]])=>
      [k,{type:k==='slope'?'number':'integer',minimum,maximum}]))};
  const payload={model:model||(ollama?'qwen3.5:2b-q4_K_M':'local-model'),
    messages:[{role:'system',content:prompt},{role:'user',content:JSON.stringify({limits,best,previous:history.slice(-5)})}],
    stream:false,...(ollama?{think:false,format:schema,options:{num_predict:160},keep_alive:'2m'}:{
      max_tokens:256,temperature:.4,response_format:{type:'json_schema',json_schema:{name:'thresholds',strict:true,schema}}})};
  const r=await fetch(base,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(90000)});
  if(!r.ok)throw Error('Local server returned '+r.status);
  const body=await r.json();
  return validate(JSON.parse(ollama?body.message.content:body.choices[0].message.content));
}
let best=baseline,stale=0;
const seen=new Set([JSON.stringify(Object.values(defaultPen))]);
for(let step=0;step<rounds&&stale<12&&best.cost>0;step++){
  let pen;
  if(provider==='grid'){
    const key=Object.keys(limits)[Math.floor(step/2)%6], [lo,hi]=limits[key];
    const value=lo+(hi-lo)*(((step%2?7:2)+Math.floor(step/12))%10)/10;
    pen={...best.pen,[key]:key==='slope'?Number(value.toFixed(3)):Math.round(value)};
  } else {
    try{pen=await propose()}catch(e){console.error('Suggestion rejected:',e.message);break}
  }
  const key=JSON.stringify(Object.keys(limits).map(k=>pen[k]));
  if(seen.has(key)){
    if(provider==='grid')continue;
    console.log('Repeated model suggestion, stopping.');break;
  }
  seen.add(key);
  const result=score(pen);
  history.push(result);
  console.log('Trial',step+1,JSON.stringify(result));
  if(result.cost<best.cost){best=result;stale=0}else stale++;
}
const out='outputs/'+mode+'-candidate.json';
fs.writeFileSync(out,JSON.stringify({training:subset.map(p=>p.hash),baseline,best,history},null,2));
console.log('Best',JSON.stringify(best),'Saved locally to',out);
