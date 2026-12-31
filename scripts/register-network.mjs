// The model sees only the right part of a row and nearby ink. No names,
// file identifiers or row numbers are included in the input vector.
const W=320,H=24,cols=18,bands=8;
const inputs=cols*bands+1;
const sigmoid=x=>1/(1+Math.exp(-Math.max(-30,Math.min(30,x))));
const random=n=>new Float32Array(n).map(()=>Math.random()-.5);

export function features(grid,row,dx=0,dy=0){
  const vector=new Float32Array(inputs);
  const height=grid.length/(W*4);
  for(let j=0;j<bands;j++) for(let i=0;i<cols;i++){
    let ink=0;
    for(let y=0;y<5;y++)for(let x=0;x<8;x++){
      const px=172+i*8+x+dx,py=row*H-8+j*5+y+dy;
      if(py<0||py>=height)continue;
      let strongest=0;
      for(let c=0;c<3;c++){
        const p=(py*W+px)*4+c;
        const a=py>11?p-12*W*4:p+12*W*4,b=py+12<height?p+12*W*4:a;
        strongest=Math.max(strongest,(grid[a]+grid[b])*.5-grid[p]);
      }
      ink+=Math.min(1,Math.max(0,(strongest-18)/64));
    }
    vector[j*cols+i]=ink/40;
  }
  vector[inputs-1]=1;
  return vector;
}

export function network(hidden=12){
  const w=random(inputs*hidden),v=random(hidden+1),act=new Float32Array(hidden);
  function predict(x){
    let out=v[hidden];
    for(let j=0;j<hidden;j++){
      let total=0;
      for(let i=0;i<inputs;i++)total+=w[j*inputs+i]*x[i];
      act[j]=Math.tanh(total);
      out+=v[j]*act[j];
    }
    return sigmoid(out);
  }
  function learn(x,y,rate){
    const delta=rate*(predict(x)-y);
    for(let j=0;j<hidden;j++){
      const step=delta*v[j]*(1-act[j]*act[j]);
      for(let i=0;i<inputs;i++)w[j*inputs+i]-=step*x[i];
      v[j]-=delta*act[j];
    }
    v[hidden]-=delta;
  }
  return {predict,learn,save:()=>({version:1,hidden,w:Array.from(w),v:Array.from(v)})};
}

export function measure(model,samples){
  const scores=samples.map(s=>({y:s.tick,p:model.predict(s.vectors[0])}));
  let best;
  for(const threshold of [.5,.55,.6,.65,.7,.75,.8,.85,.9]){
    let hits=0,extra=0,missed=0;
    for(const {p,y} of scores){
      if(p>=threshold){if(y)hits++;else extra++}
      else if(y)missed++;
    }
    // F0.5 prioritises avoiding extra ticks over maximising recall.
    const score=5*hits/(5*hits+4*extra+missed||1);
    if(!best||score>best.score)best={score,hits,extra,missed,threshold};
  }
  return best;
}
