import { expect, it } from 'vitest';
import { placement } from './PhotoFrame';

it.each([1,2.5,4/3])('covers the whole crop even after rotating and dragging at ratio %f',ratio=>{
  for(const turn of [0,1,2,3]) for(const zoom of [1,2,4]) for(const offset of [-20,0,20]){
    const {scale,x,y}=placement(600,1200,ratio,turn,zoom,offset,offset);
    const [w,h]=turn%2?[1200,600]:[600,1200];
    expect(w*scale/2-Math.abs(x)).toBeGreaterThanOrEqual(.5-1e-8);
    expect(h*scale/2-Math.abs(y)).toBeGreaterThanOrEqual(.5/ratio-1e-8);
  }
});
