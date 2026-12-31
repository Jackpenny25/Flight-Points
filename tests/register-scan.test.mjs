import test from 'node:test';
import assert from 'node:assert/strict';
import { readMarks, rectify, WIDTH, ROW } from '../src/utils/registerScan.ts';
import { findRegister } from '../src/utils/registerFrame.ts';

test('paired register keeps the smaller groups and omits titles and gaps',()=>{
  const width=828,height=1104,data=new Uint8ClampedArray(width*height*4).fill(255);
  function bar(x,y,w,h){
    for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)data.set([20,20,20],4*(j*width+i));
  }
  for(const x of [100,440]){
    for(const offset of [0,195,296])bar(x+offset,202,2,745);
    for(let i=0;i<32;i++)bar(x,202+i*24,296,2);
    for(let i=0;i<31;i++){
      const title=x===100?i===21:i===27;
      const person=x===100?(i>=2&&i<=17)||(i>=22&&i<=27):
        (i>=2&&i<=16)||(i>=19&&i<=22)||i===28||i===29;
      if(person||title)for(let k=0;k<(title?6:18);k++)bar(x+8+k*6,208+i*24,3,13);
    }
  }
  const result=findRegister({data,width,height});
  assert.deepEqual(result?.sections?.map(s=>[s.start,s.count]),[[0,16],[16,15],[31,6],[37,4],[41,2]]);
  assert.equal(result.grid.length,43*WIDTH*ROW*4);
});

for (const [name, colour] of Object.entries({
  black: [20,20,20], blue: [20,75,180], green: [20,150,90], red: [195,35,25]
})) {
  test(name + ' ticks crossing rows and a crossed name', () => {
    const data = new Uint8ClampedArray(WIDTH * ROW * 5 * 4).fill(255);
    const paint = (x,y) => data.set(colour,4*(WIDTH*y+x));
    for (let x=10;x<130;x++) for(let y=10;y<=13;y++) paint(x,y);
    for (const row of [2,3]) {
      for (let dx=0;dx<47;dx++) {
        const y = row*ROW - 7 - Math.round(dx*.65);
        for(let dy=-2;dy<=2;dy++) paint(210+dx,y+dy);
      }
    }
    const rows = readMarks(data);
    assert.deepEqual(rows.map(row=>row.marks.length>0),[false,true,true,false,false]);
    assert.equal(rows[0].line,true);
  });
}

test('reversed or incomplete outlines cannot become attendance rows', () => {
  const box = [{x:0,y:0},{x:0,y:60},{x:80,y:60},{x:80,y:0}];
  assert.throws(()=>rectify({},box,10));
  assert.throws(()=>rectify({},box.reverse(),0));
});
