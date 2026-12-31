import {rectify, ROW, WIDTH} from './registerScan';

type Rule = {x:number;slope:number;score:number};
type Boundary = {y:number;slope:number;score:number};
type Columns = {l:Rule;m:Rule;r:Rule;quality:number};
type Frame = ReturnType<typeof rulers>;
type Chain = {cost:number;chain:Boundary[]};

// Locate the vertical rules first. A printed rule stays dark over hundreds of
// scan lines, even where individual letters are much darker.
function rulers(image:ImageData){
  const scale=Math.max(1,Math.max(image.width,image.height)/1200);
  const w=Math.floor(image.width/scale), h=Math.floor(image.height/scale);
  const gray=new Uint8Array(w*h), horizontal=new Uint8Array(w*h);
  const xs=[],ys=[],weights=[];
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const i=4*(Math.floor(y*scale)*image.width+Math.floor(x*scale));
    gray[y*w+x]=image.data[i+1];
  }
  for(let y=4;y<h-4;y++)for(let x=4;x<w-4;x++){
    const i=y*w+x;
    const ink=Math.min(gray[i-3],gray[i+3])-gray[i];
    if(ink>=7&&gray[i]<=gray[i-1]&&gray[i]<gray[i+1]){
      xs.push(x);ys.push(y-h/2);weights.push(Math.min(1,ink/23));
    }
    const edge=(gray[i-3*w]+gray[i+3*w])/2-gray[i];
    horizontal[i]=Math.max(0,Math.min(32,edge));
  }
  const lines:Rule[]=[];
  const votes=new Float32Array(w);
  for(let t=-100;t<=100;t++){
    const slope=t/240;
    votes.fill(0);
    for(let i=0;i<xs.length;i++){
      const x=Math.round(xs[i]-ys[i]*slope);
      if(x>=0&&x<w)votes[x]+=weights[i];
    }
    for(let x=2;x<w-2;x++){
      const score=votes[x-1]+votes[x]+votes[x+1];
      if(score>h*.095&&votes[x]>=votes[x-1]&&votes[x]>votes[x+1])lines.push({x,slope,score});
    }
  }
  const peaks:Rule[]=[];
  for(const l of lines.sort((a,b)=>b.score-a.score)){
    if(peaks.some(p=>Math.abs(p.x-l.x)<w*.026))continue;
    peaks.push(l);
    if(peaks.length>=12)break;
  }
  return {peaks,horizontal,w,h,scale};
}
function triples({peaks,h}:Frame){
 const options:Columns[]=[];
 const sorted=[...peaks].sort((a,b)=>a.x-b.x);
 for(const l of sorted)for(const m of sorted)for(const r of sorted){
   const width=r.x-l.x,frac=(m.x-l.x)/width;
   if(width<h*.175||width>h*.55||frac<.43||frac>.78) continue;
   if(Math.abs(l.slope-r.slope)>.2||Math.abs(l.slope*(1-frac)+r.slope*frac-m.slope)>.035)continue;
   const quality=Math.cbrt(l.score*m.score*r.score)/h;
   if(quality<.24)continue;
   options.push({l,m,r,quality});
 }
 return options.sort((a,b)=>b.quality-a.quality);
}
function at(rule:Rule,y:number,h:number){return rule.x+(y-h/2)*rule.slope}
function crossings({l,r}:Columns,{horizontal,w,h}:Frame){
 const cx=(l.x+r.x)*.5;
 const sy=-(l.slope+r.slope)*.5;
 const scores:Boundary[]=[];
 const sample=40;
 // Test slanted rules independently so converging lines still fit.
 for(let y=5;y<h-5;y++){
   const left=at(l,y,h),right=at(r,y,h),width=right-left;
   if(width<20)continue;
   const step=2.1/width;
   let best=0,slope=0;
   const range=Math.abs(sy)>.19?.36:.25;
   for(let s=sy-range;s<=sy+range;s+=step){
     let sum=0;
     for(let k=0;k<sample;k++){
       const x=Math.round(left+(.04+.92*k/sample)*width);
       const yy=Math.round(y+(x-cx)*s);
       if(yy>1&&yy<h-2&&x>=0&&x<w){
         const i=yy*w+x;
         sum+=Math.max(horizontal[i],horizontal[i-w]*.8,horizontal[i+w]*.8);
       }
     }
     if(sum>best){best=sum;slope=s}
   }
   scores.push({y,slope,score:best/sample});
 }
 return scores.filter((p,i)=>p.score>6&&p.score>=scores[i-1]?.score&&p.score>scores[i+1]?.score)
 .sort((a,b)=>b.score-a.score).filter((p,i,all)=>!all.slice(0,i).some(b=>Math.abs(p.y-b.y)<(r.x-l.x)*.027))
 .sort((a,b)=>a.y-b.y);
}
// Maximise support for a continuous sequence of evenly spaced lines. A mild
// change in spacing and slope is expected when a phone is tilted.
function sequence(lines:Boundary[],triple:Columns,frame:Frame){
 const {l,r}=triple,{h}=frame;
 const paths:(Chain & {step:number})[][]=lines.map(()=>[]);
 let best:Chain={cost:0,chain:[]};
 for(let i=0;i<lines.length;i++){
   const p=lines[i],width=at(r,p.y,h)-at(l,p.y,h);
   for(let j=i-1;j>=0;j--){
     const b=lines[j],step=p.y-b.y,diff=Math.abs(p.slope-b.slope);
     if(step>width*.118)break;
     if(step<width*.047||diff>.07)continue;
     let prev={cost:b.score,chain:[b]};
     for(const prior of paths[j]){
       const err=Math.abs(step-prior.step)/prior.step;
       const cost=prior.cost-err*48;
       if(err<.27&&cost>prev.cost)prev={cost,chain:prior.chain};
     }
     const path={cost:prev.cost+p.score-diff*125,chain:[...prev.chain,p],step};
     paths[i].push(path);
     if(path.cost>best.cost)best=path;
   }
 }
 return best.chain;
}
function point(rule:Rule,line:Boundary,cx:number,h:number,scale:number){
 const y=(line.y+line.slope*(rule.x-h*.5*rule.slope-cx))/(1-rule.slope*line.slope);
 return {x:at(rule,y,h)*scale,y:y*scale};
}
export type Section = {name:string;start:number;count:number};
type Grid = {grid:Uint8ClampedArray; reverse:false; sections?:Section[]};
const rowBytes=WIDTH*ROW*4;

// Two matching name/tick tables separated by a narrow gutter. The shared
// register template puts short lists below the main flights on both sides.
function pairedLists(image:ImageData,frame:Frame,options:Columns[]):Grid|null{
  const sides=options.filter(({l,m,r})=>{
    const fraction=(m.x-l.x)/(r.x-l.x);
    return fraction>.56&&fraction<.74&&Math.min(l.score,m.score,r.score)>frame.h*.31;
  });
  for(const a of sides)for(const b of sides){
    const width=a.r.x-a.l.x, gap=b.l.x-a.r.x;
    if(gap<width*.065||gap>width*.22||Math.abs(b.r.x-b.l.x-width)>width*.16)continue;
    if(Math.abs(a.r.slope-b.l.slope)>.045)continue;
    const columns=[a,b].map(table=>{
      const {l,r}=table,cx=(l.x+r.x)/2;
      const lines=sequence(crossings(table,frame),table,frame);
      const blocks:{top:number;rows:Uint8ClampedArray[];shortHeader:boolean}[]=[];
      let blank=true;
      for(let i=1;i<lines.length;i++){
        const top=lines[i-1],bottom=lines[i];
        const bounds=[l,r,r,l].map((rule,j)=>point(rule,j<2?top:bottom,cx,frame.h,frame.scale));
        if(bounds.some(p=>p.x<0||p.y<0||p.x>=image.width||p.y>=image.height))continue;
        const row=rectify(image,bounds,1);
        let ink=0,extent=0;
        for(let y=5;y<19;y++)for(let x=6;x<175;x++){
          const z=4*(y*WIDTH+x)+1;
          if(Math.abs(row[z]-row[z+12])>32){ink++;extent=Math.max(extent,x)}
        }
        if(ink<120){blank=true;continue}
        if(blank)blocks.push({top:top.y,rows:[],shortHeader:extent<56});
        blocks.at(-1)!.rows.push(row);
        blank=false;
      }
      // Disregard isolated titles before the first long list.
      const first=blocks.findIndex(block=>block.rows.length>=8);
      return first<0?[]:blocks.slice(first);
    });
    const [left,right]=columns;
    if(left.length!==2||right.length!==3||Math.abs(left[0].top-right[0].top)>width*.16)continue;
    if(!left[1].shortHeader||!right[2].shortHeader)continue;
    const lists=[
      ['Spitfire',left[0].rows],['Hurricane',right[0].rows],
      ['NEP',left[1].rows.slice(1)],['Additional group',right[1].rows],
      ['HQ',right[2].rows.slice(1)]
    ] as const;
    if(lists.some(([,rows])=>!rows.length))continue;
    const grid=new Uint8ClampedArray(lists.reduce((n,[,rows])=>n+rows.length,0)*rowBytes);
    const sections:Section[]=[];
    let start=0;
    for(const [name,rows] of lists){
      sections.push({name,start,count:rows.length});
      for(const row of rows)grid.set(row,start++*rowBytes);
    }
    return {grid,sections,reverse:false};
  }
  return null;
}

export function findRegister(image:ImageData,legacy=false): Grid | {reverse:true} | null{
 const frame=rulers(image);
 const options=triples(frame);
 if(!legacy){
   const paired=pairedLists(image,frame,options);
   if(paired)return paired;
 }
 for(const triple of options.slice(0,4)){
 const {l,r}=triple;
 const cx=(l.x+r.x)/2;
 const rules=crossings(triple,frame);
 const chain=sequence(rules,triple,frame);
 if(chain.length<21)continue;
 if((chain.at(-1).y-chain[0].y)/(chain.length-1)>(r.x-l.x)*.11)continue;
 // A reflection can break a short run near the header. Bridge only plausible neighbours.
 const spacing=(chain[5].y-chain[0].y)/5;
 for(let j=0;j<4;j++){
   const top=chain[0];
   const earlier=rules.find(p=>Math.abs(p.y-top.y+spacing)<.22*spacing&&Math.abs(p.slope-top.slope)<.075&&p.score>=10);
   if(!earlier)break;
   chain.unshift(earlier);
 }
 // A pen crossing can pull a ruling towards the tick. A single narrow
 // trapezoid then stretches the name horizontally during rectification.
 const distortions=chain.map((p,i)=>i>0&&
   Math.abs(p.slope-chain[i-1].slope)*(r.x-l.x)>.7*(p.y-chain[i-1].y));
 const warped=!legacy&&distortions.some((bad,i)=>bad&&distortions[i+1]);
 const fitted=warped?chain.map((p,i)=>{
   const nearby=chain.slice(Math.max(0,i-3),i+4);
   const median=(values:number[])=>values.sort((a,b)=>a-b)[Math.floor(values.length/2)];
   const slope=median(nearby.map(line=>line.slope));
   const pitch=median(nearby.slice(1).map((line,j)=>line.y-nearby[j].y));
   const y=median(nearby.map((line,j)=>line.y+(Math.min(i,3)-j)*pitch));
   return {...p,slope,y};
 }):chain;
 const left=fitted.map(line=>point(l,line,cx,frame.h,frame.scale));
 const right=fitted.map(line=>point(r,line,cx,frame.h,frame.scale));
 const strips:Uint8ClampedArray[]=[];
 const contrast=[];
 const outside=(i:number)=>[left[i],right[i]].some(p=>p.x<0||p.x>=image.width||p.y<0||p.y>=image.height);
 while(left.length&&outside(left.length-1)){left.pop();right.pop()}
 while(left.length&&outside(0)){left.shift();right.shift()}
 if(left.length<14)continue;
 if(left.some((p,i)=>p.x>=right[i].x||i>0&&(p.y<=left[i-1].y||right[i].y<=right[i-1].y)))continue;
 for(let i=1;i<left.length;i++){
   const pixels=rectify(image,[left[i-1],right[i-1],right[i],left[i]],1,warped);
   strips.push(pixels);
   const texture=[];
   for(const base of [9,202]){
     let score=0;
     for(let y=5;y<19;y++)for(let x=base;x<base+108;x++){
       const z=4*(y*WIDTH+x)+1;
       if(Math.abs(pixels[z]-pixels[z+12])>32)score++;
     }
     texture.push(score);
   }
   contrast.push(texture);
 }
 const reverse=contrast.filter(([a,b])=>b>180&&b>a).length>contrast.length*.42;
 if(reverse) return {reverse};
 // Use dense letter edges in the names column to separate the title and blank paper.
 const first=contrast.findIndex(([a],i)=>a>155&&contrast.slice(i,i+5).filter(([a])=>a>160).length>=4&&contrast[i+1]?.[0]>170);
 if(first<0)continue;
 let last=first;
 for(let i=first+1;i<contrast.length&&i<=last+2;i++){
   if(contrast[i][0]>175)last=i;
 }
 if(last-first<12)continue;
 const grid=new Uint8ClampedArray((last-first+1)*ROW*WIDTH*4);
 for(let i=first;i<=last;i++)grid.set(strips[i],(i-first)*ROW*WIDTH*4);
 return {grid,reverse:false};
 }
 return null;
}
