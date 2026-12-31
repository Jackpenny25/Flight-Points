import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import {randomBytes} from 'node:crypto';
import {spawn} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import sharp from 'sharp';
import {decode,sha} from './register-images.mjs';
import {features,network,measure} from './register-network.mjs';
import {readSections,sectionGrid} from '../src/utils/registerScan.ts';

const home=path.join(process.env.LOCALAPPDATA,'FlightPoints','RegisterLab');
fs.mkdirSync(home,{recursive:true});
const {folder,photos}=JSON.parse(fs.readFileSync('outputs/register-labels.json','utf8'));
if(new Set(photos.map(p=>p.hash)).size!==photos.length)throw Error('Remove duplicate photos first.');
const read=(name,fallback)=>fs.existsSync(path.join(home,name))?JSON.parse(fs.readFileSync(path.join(home,name),'utf8')):fallback;
function write(name,obj){
  const filename=path.join(home,name);
  fs.writeFileSync(filename+'.tmp',JSON.stringify(obj));
  fs.renameSync(filename+'.tmp',filename);
}
const labels=read('labels.json',{});
let state={running:false,message:'Waiting for you to start.',epoch:0,round:0},cancel=false;
const load=(photo,preview)=>decode(path.join(folder,path.basename(photo.file)),photo.hash,preview,labels[photo.hash]?.grid);
const valid=(record,grid)=>record?.grid===sha(grid)&&record.labels.length===grid.length/(320*24*4);
const outdated=read('outdated-grids.json',{});
const summary=()=>photos.map(p=>{
  const saved=labels[p.hash],review=!!saved&&outdated[p.hash]===saved.grid;
  return {file:p.file,split:p.split,checked:!!saved&&!review,review};
});
const snapshot=()=>sha(JSON.stringify(photos.map(p=>[p.hash,p.split,labels[p.hash]??null]))).slice(0,20);
function bestFile(){return 'best-'+snapshot()+'.json'}
function historyFile(){return 'curve-'+snapshot()+'.json'}
let history=read(historyFile(),[]);
function saveHistory(){
  try{write(historyFile(),history)}
  catch{state.chartWarning='Could not save this graph to disk. The live graph is still available.'}
}
function status(){
  const saved=read(bestFile(),null);
  return {...state,photos:summary(),best:saved?.metrics??null,bestEpoch:saved?.epoch,history,home};
}
async function preview(index){
  const p=photos[index],{grid,original,sections,carried}=await load(p,true);
  if(!grid)throw Error('No grid found. Skip this photo.');
  const png=await sharp(grid,{raw:{width:320,height:grid.length/1280,channels:4}}).png().toBuffer();
  const saved=labels[p.hash];
  if(saved&&!valid(saved,grid)&&outdated[p.hash]!==saved.grid){
    outdated[p.hash]=saved.grid;
    write('outdated-grids.json',outdated);
  }
  return {sections,carried,changed:!!saved&&!valid(saved,grid),grid:sha(grid),original:original.toString('base64'),strips:png.toString('base64'),
    labels:valid(saved,grid)?saved.labels:readSections(grid,sections).map((r,i)=>i<carried?saved.labels[i]:r.line?'skip':r.marks.length?'tick':'blank')};
}
let saving=false;
async function save(index,body){
  if(state.running||saving)throw Error('Wait for training or saving to finish.');
  saving=true;
  try{
    const p=photos[index],{grid}=await load(p,false);
    if(!grid||!Array.isArray(body.labels)||!valid(body,grid)||body.labels.some(x=>!['tick','blank','skip'].includes(x)))throw Error('The photo changed. Reopen it before saving.');
    if(labels[p.hash]&&!valid(labels[p.hash],grid))write('labels-before-'+snapshot()+'.json',labels);
    const next={...labels};
    if(body.labels.every(x=>x==='skip'))delete next[p.hash];
    else next[p.hash]={grid:body.grid,labels:body.labels};
    write('labels.json',next);
    Object.assign(labels,next);
    if(!next[p.hash])delete labels[p.hash];
    history=read(historyFile(),[]);
    state={running:false,message:'Labels saved on this computer.',epoch:0,round:0};
  }finally{saving=false}
}
async function train(minutes){
  const file=bestFile();
  let best=read(file,null)?.metrics;
  let lastFlush=Date.now();
  const train=[],check=[];
  try{
    for(const photo of photos){
      if(cancel)return;
      const record=labels[photo.hash];
      if(!record)continue;
      state.message='Reading checked photos…';
      const {grid,sections}=await load(photo,false);
      if(!grid||!valid(record,grid))throw Error('Recheck and save photo '+(photos.indexOf(photo)+1)+' before training.');
      const validation=photo.split==='validation';
      record.labels.forEach((v,i)=>{
        if(v==='skip')return;
        const group=sections?.find(s=>i>=s.start&&i<s.start+s.count);
        const pixels=group?sectionGrid(grid,group):grid;
        const row=i-(group?.start??0);
        const shifts=validation?[[0,0]]:[[0,0],[3,0],[-3,0],[0,2],[0,-2],[2,-1],[-2,1]];
        (validation?check:train).push({tick:v==='tick'?1:0,vectors:shifts.map(([x,y])=>features(pixels,row,x,y))});
      });
      await delay(1);
    }
    for(const group of [train,check])if(!group.some(s=>s.tick)||!group.some(s=>!s.tick))throw Error('Both groups need ticks and blank rows.');
    const end=Date.now()+minutes*60000;
    Object.assign(state,{end,trainingRows:train.length,validationRows:check.length,message:'Training locally…'});
    let stale=0;
    while(!cancel&&Date.now()<end&&stale<30){
      state.round++;
      const model=network([8,12,16,24][state.round%4]);
      const rate=.015+Math.random()*.06;
      let improved=false;
      for(let e=0;e<80&&!cancel&&Date.now()<end;e++){
        for(let i=train.length-1;i>0;i--){
          const j=Math.floor(Math.random()*(i+1));
          [train[i],train[j]]=[train[j],train[i]];
        }
        for(const row of train){
          const x=row.vectors[Math.floor(Math.random()*row.vectors.length)];
          model.learn(x,row.tick,rate/(1+e*.02));
        }
        state.epoch++;
        if(e%4===3){
          const metrics=measure(model,check);
          if(!best||metrics.score>best.score){
            improved=true;
            write(file,{metrics,network:model.save(),epoch:state.epoch,created:new Date().toISOString()});
            best=metrics;
          }
          // Keep the latest run for this exact set of photos and labels.
          if(state.epoch===4)history=[];
          history.push({epoch:state.epoch,round:state.round,score:metrics.score,best:best.score});
          if(history.length>1600)history=history.filter((_,i)=>i%2===0);
          if(Date.now()-lastFlush>=3000){saveHistory();lastFlush=Date.now()}
          if(best.score===1){state.message='All validation rows matched. Test on new photos before relying on it.';return}
        }
        await delay(15);
      }
      stale=improved?0:stale+1;
    }
    state.message=stale>=30?'No improvement for 30 rounds. Best result kept.':'Time limit reached. Best result kept.';
  }catch(e){state.message=e.message}
  finally{
    if(state.epoch>=4)saveHistory();
    state.running=false;
    if(cancel)state.message='Stopped. Any saved best result is still available.';
  }
}

const token=randomBytes(24).toString('hex');
const app=fs.readFileSync(new URL('./register-studio.html',import.meta.url));
const port=47836;
const host='127.0.0.1:'+port,base='http://'+host;
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; frame-ancestors 'none'");
  if(req.headers.host!==host||req.url!=='/'+token){res.writeHead(404);res.end();return}
  if(req.method==='GET'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end(app);return}
  if(req.method!=='POST'||req.headers.origin!==base||req.headers['content-type']!=='application/json'){
    res.writeHead(403);res.end();return;
  }
  res.setHeader('Content-Type','application/json');
  try{
    let raw='';
    for await(const part of req){raw+=part;if(raw.length>4096)throw Error('Too much input')}
    const body=JSON.parse(raw);
    const i=body.index;
    if(['preview','save'].includes(body.action)&&(!Number.isInteger(i)||!photos[i]))throw Error('Unknown photo');
    switch(body.action){
      case 'preview':res.end(JSON.stringify(await preview(i)));return;
      case 'save':await save(i,body);break;
      case 'start':{
        if(state.running||saving||![1,10,60,240,480,720].includes(body.minutes))throw Error('Choose a valid duration when idle.');
        if(summary().some(p=>p.review))throw Error('Save updated photos before training.');
        const group=summary().filter(p=>p.checked);
        if(group.filter(p=>p.split==='train').length<2||!group.some(p=>p.split==='validation'))throw Error('Review at least two training photos and one validation photo.');
        cancel=false;
        state={running:true,message:'Preparing…',round:0,epoch:0};
        void train(body.minutes);break;
      }
      case 'stop':cancel=true;break;
      case 'quit':
        if(state.running||saving)throw Error('Stop training and wait for saving to finish first.');
        res.end(JSON.stringify({closed:true}));
        server.close();
        return;
      case 'status':break;
      default:throw Error('Unknown action');
    }
    res.end(JSON.stringify(status()));
  }catch(e){res.end(JSON.stringify({error:e.message}))}
});
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'Register Lab is already open or the port is busy.':e.message);process.exitCode=1});
server.listen(port,'127.0.0.1',()=>{
  const url=base+'/'+token;
  console.log('Register Lab is ready. Keep this window open while training.\n'+url);
  if(!process.argv.includes('--no-browser'))spawn('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true,stdio:'ignore'}).on('error',()=>console.log('Open the link above.'));
});
