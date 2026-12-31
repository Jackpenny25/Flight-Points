import { useEffect, useRef, useState } from 'react';
import { estimateRows, rectify, readMarks, readSections, WIDTH, ROW, type Corner } from '../../utils/registerScan';
import {findRegister,type Section} from '../../utils/registerFrame';
import './registerReader.css';

type Props = {
  cadets?: {id:string;name:string}[];
  apply?: (ids:string[])=>void;
  cancel?: ()=>void;
};
type Scan = { sections?:Section[]; grid: Uint8ClampedArray; rows: ReturnType<typeof readMarks> };
const corners = ['top left','top right','bottom right','bottom left'];

function rowLabel(row: Scan['rows'][number]) {
  if (row.line) return 'Check name';
  if (!row.marks.length) return 'No tick found';
  const mark = row.marks[0];
  const y = mark.y % ROW;
  if (mark.review || row.marks.length>1 || y<5 || y>19 || mark.span<21 || mark.rise<7) return 'Check mark';
  return 'Likely tick';
}

function Strip({grid,index}:{grid: Scan['grid'];index:number}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const ctx=ref.current!.getContext('2d')!;
    const start=index*ROW*WIDTH*4;
    ctx.putImageData(new ImageData(grid.slice(start,start+ROW*WIDTH*4),WIDTH,ROW),0,0);
  },[grid,index]);
  return <canvas ref={ref} aria-label={'Paper row '+(index+1)} width={WIDTH} height={ROW}/>;
}

export default function RegisterReader({cadets,apply,cancel}: Props) {
  const [manual,setManual]=useState(false);
  const [photo,setPhoto]=useState<HTMLCanvasElement|null>(null);
  const [count,setCount]=useState('');
  const [points,setPoints]=useState<Corner[]>([]);
  const [scan,setScan]=useState<Scan|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [matches,setMatches]=useState<Record<number,string>>({});
  const [filter,setFilter]=useState(false);
  const preview=useRef<HTMLCanvasElement>(null);
  const file=useRef<HTMLInputElement>(null);
  const request=useRef(0);
  useEffect(()=>()=>{request.current++},[]);

  function reset(){
    request.current++;
    setManual(false);setBusy(false); setPhoto(null); setPoints([]); setScan(null);
    setFilter(false);setMatches({});setError('');setCount('');
    if(file.current)file.current.value='';
  }
  async function load(input: File){
    reset();
    const id=request.current;
    setBusy(true);
    const url=URL.createObjectURL(input);
    try {
      const img=new Image();
      img.src=url;
      await img.decode();
      if(id!==request.current)return;
      const scale=Math.min(1,2040/Math.max(img.naturalWidth,img.naturalHeight));
      const canvas=document.createElement('canvas');
      canvas.width=Math.round(img.naturalWidth*scale);canvas.height=Math.round(img.naturalHeight*scale);
      canvas.getContext('2d')!.drawImage(img,0,0,canvas.width,canvas.height);
      setPhoto(canvas);
      await new Promise(resolve=>setTimeout(resolve,30));
      if(request.current===id) automatic(canvas);
    } catch { if(id===request.current)setError('This browser could not open the image. Try a JPEG or PNG.'); }
    finally {URL.revokeObjectURL(url);if(id===request.current)setBusy(false)}
  }
  function turned(src:HTMLCanvasElement,half=false){
    const next=document.createElement('canvas');
    next.width=half?src.width:src.height;next.height=half?src.height:src.width;
    const ctx=next.getContext('2d')!;
    ctx.translate(next.width,half?next.height:0);
    ctx.rotate(half?Math.PI:Math.PI/2);ctx.drawImage(src,0,0);
    return next;
  }
  function automatic(input:HTMLCanvasElement){
    setManual(false);setPoints([]);setError('');setCount('');
    let current=input.width>input.height?turned(input):input;
    try{
      for(let attempt=0;attempt<2;attempt++){
        const result=findRegister(current.getContext('2d')!.getImageData(0,0,current.width,current.height));
        if(result && 'grid' in result){
          const rows=readSections(result.grid,result.sections);
          setPhoto(current); setCount(String(rows.length)); setScan({grid:result.grid,sections:result.sections,rows});
          setFilter(false);setMatches({});return;
        }
        if(!attempt)current=turned(current,true);
      }
    }catch{ /* Offer a retake when the table cannot be safely sampled. */ }
    setPhoto(input);
    setError('Could not read the whole list. Retake from directly above with one list in view.');
  }
  function rotate(){
    setPhoto(turned(photo!));setPoints([]);setCount('');setError('');
  }
  const lines=Number(count);
  const valid=Number.isInteger(lines)&&lines>0&&lines<=50;
  useEffect(()=>{
    if(!photo||!preview.current||busy)return;
    const view=preview.current,ctx=view.getContext('2d')!;
    const scale=Math.min(1,1600/Math.max(photo.width,photo.height));
    view.width=Math.round(photo.width*scale);view.height=Math.round(photo.height*scale);
    ctx.drawImage(photo,0,0,view.width,view.height);
    ctx.scale(view.width/photo.width,view.height/photo.height);
    ctx.strokeStyle='#00e0ff';ctx.lineWidth=photo.width/240;
    ctx.beginPath();
    for(const p of points)ctx.lineTo(p.x,p.y);
    if(points.length===4)ctx.closePath();
    ctx.stroke();
    for(const p of points){
      ctx.beginPath();ctx.arc(p.x,p.y,photo.width/90,0,Math.PI*2);ctx.fillStyle='#063253';ctx.fill();ctx.stroke();
    }
  },[points,photo,scan,busy,manual]);
  function analyse(){
    if(!valid||points.length!==4||!photo)return;
    try{
      const data=photo.getContext('2d')!.getImageData(0,0,photo.width,photo.height);
      const grid=rectify(data,points,lines);
      setScan({grid,rows:readMarks(grid)});setMatches({});setFilter(false);setError('');
    }catch(e){setError(e instanceof Error?e.message:'Check the photo and corners.')}
  }

  const selected=Object.values(matches).filter(value=>value && value!=='skip' && value!=='left');
  const possible=scan?.rows.filter(r=>r.marks.length).length;
  return <section className="reader">
    <div className="rrBar"><strong>Scan register</strong>
      <button type="button" onClick={()=>{reset();cancel?.()}}>{cancel?'Close':'Clear photo'}</button>
    </div>
    <p>Processed on this device. The photo stays in this tab.</p>
    {error&&<p role="alert">{error}</p>}
    {busy&&<p role="status">Finding the register and reading ticks?</p>}
    {!photo&&!busy&&<div className="rrUpload">
      <strong>Photograph the whole register</strong>
      <span>Hold your phone above the sheet. Include the first and last names, and avoid glare.</span>
      <label className="rrPick rrMain">Take photo<input type="file" accept="image/*" capture="environment" onChange={e=>{const img=e.target.files?.[0];if(img)void load(img)}}/></label>
      <label className="rrPick">Choose existing photo<input ref={file} type="file" accept="image/*" onChange={e=>{const img=e.target.files?.[0];if(img)void load(img)}}/></label>
    </div>}
    {photo&&!busy&&!scan&&!manual&&<>
      <div className="rrBar"><button type="button" className="rrMain" onClick={reset}>Try another photo</button>
        <button type="button" onClick={()=>{setManual(true);setError('')}}>Frame manually</button></div>
      <canvas className="rrPhoto" ref={preview}/>
    </>}
    {photo&&!busy&&!scan&&manual&&<>
      <div className="rrBar"><button type="button" onClick={rotate}>Rotate 90°</button>
        <button type="button" onClick={()=>{setPoints(points.slice(0,-1));setError('')}} disabled={!points.length}>Undo corner</button>
        <button type="button" onClick={reset}>New photo</button></div>
      <p>Frame one list, including names and ticks. Include crossed out names. Stop at the last printed name, above any handwritten additions or spare lines.</p>
      <div className="rrPrompt" role="status">{points.length<4?'Tap the '+corners[points.length]+' corner of the list ('+(points.length+1)+' of 4)':'Check the outline and confirm the printed row count below.'}</div>
      <canvas className="rrPhoto" ref={preview} onClick={e=>{
        if(points.length===4)return;
        const b=e.currentTarget.getBoundingClientRect();
        const next=[...points,{x:(e.clientX-b.left)*photo.width/b.width,y:(e.clientY-b.top)*photo.height/b.height}];
        setPoints(next);
        if(next.length===4){
          try {
            const image=photo.getContext('2d')!.getImageData(0,0,photo.width,photo.height);
            setCount(String(estimateRows(image,next)??''));
          } catch {setError('Undo the corner and select the list clockwise.');}
        }
      }}/>
      {points.length===4&&<p>Check the suggested count against the paper. If blank, count the printed names including leavers.</p>}
      <div className="rrBar"><label>Printed rows <input type="number" disabled={points.length!==4} min="1" max="50" value={count} onChange={e=>setCount(e.target.value)}/></label>
        <button type="button" className="rrMain" disabled={points.length!==4||!valid} onClick={analyse}>Read ticks</button></div>
    </>}
    {scan&&<>
      <div className="rrBar"><strong>{possible} possible ticks in {lines} rows</strong>
        <button type="button" onClick={reset}>New photo</button></div>
      <details><summary>Check original photo</summary>
        <canvas className="rrPhoto" ref={preview}/>
        <button type="button" onClick={()=>{setScan(null);setMatches({});setManual(true)}}>Frame manually instead</button>
      </details>
      <p>{scan.sections?scan.sections.length+' sections found. ':'One list found. '}Check that every section and its first and last names match the paper. A line through a name may mean they left. Check the paper for faint marks, glare and handwritten additions.</p>
      <p>{cadets?'Select a matching cadet only for confirmed ticks. Blank choices leave your draft alone. Saving the final register will count unchecked cadets as absent.':'This is a practice screen. Your choices disappear when you clear the photo.'}</p>
      <label><input type="checkbox" checked={filter} onChange={e=>setFilter(e.target.checked)}/> Show only detected marks and possible crossings</label>
      <ol>{scan.rows.map((row,i)=>{
        const section=scan.sections?.find(s=>i>=s.start&&i<s.start+s.count);
        if(filter&&!row.line&&!row.marks.length)return null;
        const label=rowLabel(row);
        return <li key={i}>
          <div className="rrBar"><span>{section?section.name+' / Row '+(i-section.start+1)+' of '+section.count:'Row '+(i+1)}</span><b className={label==='Likely tick'?'rrYes':label.startsWith('Check')?'rrCheck':''}>{label}</b></div>
          <Strip grid={scan.grid} index={i}/>
          <select aria-label={'Review row '+(i+1)} value={matches[i]||''} onChange={e=>setMatches({...matches,[i]:e.target.value})}>
            <option value="">Leave unchanged</option>
            <option value="left">Left the flight · Skip</option>
            <option value="skip">No tick · Skip</option>
            {cadets?cadets.map(c=><option key={c.id} value={c.id} disabled={selected.includes(c.id)&&matches[i]!==c.id}>Present · {c.name}</option>):<option value="present">Confirm tick</option>}
          </select>
        </li>
      })}</ol>
      <div className="rrBar rrFooter"><strong>{selected.length} confirmed</strong>
        {apply?<button type="button" className="rrMain" disabled={!selected.length} onClick={()=>apply(selected)}>Add to draft</button>:<button type="button" onClick={reset}>New photo</button>}</div>
    </>}
  </section>;
}
