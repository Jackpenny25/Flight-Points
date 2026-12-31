// Sample a single name and mark pair of columns into a flat grid.
// Coordinates are in the upright image, clockwise from the top left.
export const WIDTH = 320, ROW = 24;
export type Corner = { x:number; y:number };
export function rectify(image: ImageData, corners: Corner[], count:number,linearStrip=false) {
  const [a,b,c,d] = corners;
  const dx=b.x-c.x, dy=b.y-c.y, ex=d.x-c.x, ey=d.y-c.y;
  const sx=a.x-b.x+c.x-d.x, sy=a.y-b.y+c.y-d.y;
  const det=dx*ey-dy*ex;
  if (!Number.isInteger(count) || count<1 || count>50 || !det ||
    corners.some((p,i)=>{
      const q=corners[(i+1)%4], r=corners[(i+2)%4];
      return (q.x-p.x)*(r.y-q.y)-(q.y-p.y)*(r.x-q.x)<=0;
    }) || b.x<=a.x || d.y<=a.y) throw Error('Select the four corners clockwise from the top left.');
  const g=(sx*ey-sy*ex)/det, h=(dx*sy-dy*sx)/det;
  const height=count*ROW, out=new Uint8ClampedArray(WIDTH*height*4);
  for(let y=0;y<height;y++) for(let x=0;x<WIDTH;x++){
    const u=(x+.5)/WIDTH,v=(y+.5)/height;
    const k=1+g*u+h*v;
    const px=Math.round(linearStrip?a.x+(b.x-a.x)*u+(d.x-a.x)*v+sx*u*v:
      ((b.x*(1+g)-a.x)*u+(d.x*(1+h)-a.x)*v+a.x)/k);
    const py=Math.round(linearStrip?a.y+(b.y-a.y)*u+(d.y-a.y)*v+sy*u*v:
      ((b.y*(1+g)-a.y)*u+(d.y*(1+h)-a.y)*v+a.y)/k);
    const i=4*(py*image.width+px), j=4*(y*WIDTH+x);
    for(let n=0;n<3;n++)out[j+n]=image.data[i+n];
    out[j+3]=255;
  }
  return out;
}

export const defaultPen = {colour:29, dark:48, length:11, rise:4, slope:0.15, offset:4};

type RowGroup = {start:number;count:number};
export function sectionGrid(grid:Uint8ClampedArray, group:RowGroup){
  const bytes=WIDTH*ROW*4;
  return grid.subarray(group.start*bytes,(group.start+group.count)*bytes);
}
export function readSections(grid:Uint8ClampedArray, sections?:RowGroup[], pen=defaultPen){
  return sections?sections.flatMap(group=>readMarks(sectionGrid(grid,group),pen)):readMarks(grid,pen);
}

export function readMarks(data: Uint8ClampedArray, pen=defaultPen){
  const w=WIDTH, h=data.length/(4*w);
  const rows:{line:boolean;marks:{x:number;y:number;span:number;rise:number;review?:boolean}[]}[]=Array.from({length:h/ROW},()=>({marks:[],line:false}));
  const mask=new Uint8Array(w*h);
  // Compare each channel to nearby paper to compensate for shadows and tinted light.
  for(let y=0;y<h;y++)for(let x=5;x<w-5;x++){
    const i=y*w+x;
    let low=300,high=-300;
    for(let c=0;c<3;c++){
      const n=i*4+c;
      let ref=0;
      for(const q of [-1,1])for(const r of [-1,1]){
        const j=n+4*(q*5+(y+r*13<0||y+r*13>=h?-r:r)*13*w);
        ref+=data[j];
      }
      const dark=ref/4-data[n];
      high=Math.max(high,dark);low=Math.min(low,dark);
    }
    const coloured=high-low>pen.colour && high>28;
    if(coloured||high>pen.dark&&low>25)mask[i]=1;
  }
  for(let y=0;y<h;y++){
    if(y%ROW<5||y%ROW>19)continue;
    for(const slope of [-.08,-.04,0,.04,.08]){
      let run=0;
      for(let x=6;x<155;x++){
        const i=(y+Math.round((x-70)*slope))*w+x;
        run=mask[i]||mask[i+w]?run+1:Math.max(0,run-4);
        if(run>=57)rows[Math.floor(y/ROW)].line=true;
      }
    }
  }
  // Match narrow vertical slices of ink along the rising stroke. Separate
  // adjacent ticks even when their ends touch the same printed line.
  const tracks:Corner[][]=[];
  let active:Corner[][]=[];
  for(let x=178;x<w-5;x++){
    const runs=[];
    for(let y=0;y<h;y++){
      if(!mask[y*w+x])continue;
      let top=y;
      while(y+1<h&&mask[(y+1)*w+x])y++;
      if(y-top<1||y-top>24)continue;
      runs.push({x,y:(top+y)/2});
    }
    const next=[];
    for(const run of runs){
      let best:Corner[]|undefined,dist=4;
      for(const path of active){
        const prev=path.at(-1),diff=Math.abs(run.y-prev.y+.4);
        if(prev.x<x&&diff<dist){best=path;dist=diff}
      }
      if(!best){best=[];tracks.push(best)}
      best.push(run); next.push(best);
    }
    active=next.concat(active.filter(p=>p.at(-1).x===x-1));
  }
  for(const path of tracks){
    if(path.length<pen.length)continue;
    const foot=path.reduce((a,b)=>a.y>b.y?a:b);
    const end=path.at(-1),span=end.x-foot.x,rise=foot.y-end.y;
    if(span<10||rise<pen.rise||rise/span<pen.slope||rise/span>1.8)continue;
    let err=0;
    for(const pt of path)if(pt.x>=foot.x)
      err+=Math.abs(pt.y-foot.y+(pt.x-foot.x)*rise/span);
    if(err/span>4)continue;
    const y=Math.max(0,Math.round(foot.y-pen.offset));
    rows[Math.floor(y/ROW)].marks.push({x:foot.x,y,span,rise});
  }
  for(const mark of colouredStrokes(data)){
    const index=Math.floor(mark.y/ROW);
    if(rows[index].marks.length)continue;
    if(mark.y%ROW<5&&rows[index-1]?.marks.length)continue;
    rows[index].marks.push({...mark,review:true});
  }
  return rows;
}

// Pale ink can lose part of its rising stroke against a printed rule.
// Compare the local channel differences, and only suggest the result for review.
function colouredStrokes(data:Uint8ClampedArray){
 const w=WIDTH,h=data.length/(w*4),mask=new Uint8Array(w*h), marks=[];
 for(let y=0;y<h;y++)for(let x=180;x<w;x++){
  const i=y*w+x;
  let lo=300,hi=-300;
  for(let k=0;k<3;k++){
   let bg=0;
   for(const off of [-13,-7,7,13]){
    const yy=y+off>=h||y+off<0?y-off:y+off;
    bg+=data[(yy*w+x)*4+k];
   }
   const z=bg/4-data[i*4+k];lo=Math.min(lo,z);hi=Math.max(hi,z)
  }
  if(hi-lo>25&&hi>20)mask[i]=1;
 }
 for(let i=0;i<mask.length;i++)if(mask[i]){
  let x0=320,x1=0,y0=h,y1=0;
  let q=[i];mask[i]=0;
  for(let k=0;k<q.length;k++){
   const p=q[k],x=p%w,y=Math.floor(p/w);
   x0=Math.min(x,x0);x1=Math.max(x,x1);y0=Math.min(y,y0);y1=Math.max(y,y1);
   for(const d of [1,-1,w,-w,w+1,w-1,-w+1,-w-1]){
    if(mask[p+d]){q.push(p+d);mask[p+d]=0}
   }
  }
  if(x1-x0<16||q.length<48||y1-y0<4||y1-y0>60)continue;
  const foot=q.filter(p=>Math.floor(p/w)>=y1-2);
  const x=foot.reduce((s,p)=>s+p%w,0)/foot.length;
  const tip=q.filter(p=>p%w>x1-5);
  const y=tip.reduce((s,p)=>s+Math.floor(p/w),0)/tip.length;
  if(x>x0+(x1-x0)*.66||y>y1-3)continue;
  marks.push({x:Math.round(x),y:Math.max(0,y1-4),span:x1-x0,rise:y1-y0})
 }
 return marks;
}

// Suggest the number of printed rows from the regularly spaced horizontal rules.
export function estimateRows(image: ImageData,points:Corner[]){
  const grid=rectify(image,points,40);
  const height=40*ROW;
  const ink=new Float64Array(height);
  for(let y=5;y<height-5;y++){
    for(let x=8;x<WIDTH-8;x+=2){
      const i=4*(y*WIDTH+x)+1;
      const contrast=(grid[i-5*WIDTH*4]+grid[i+5*WIDTH*4])/2-grid[i];
      ink[y]+=Math.min(48,Math.max(0,contrast));
    }
  }
  let best=0,score=0;
  for(let n=8;n<=36;n++){
    let real=0,imag=0;
    for(let y=0;y<height;y++){
      real+=Math.cos(2*Math.PI*n*y/height)*ink[y];
      imag+=Math.sin(2*Math.PI*n*y/height)*ink[y];
    }
    const strength=Math.hypot(real,imag);
    if(strength>score){score=strength;best=n}
  }
  return score>ink.reduce((a,b)=>a+b,0)*.10?best:null;
}
