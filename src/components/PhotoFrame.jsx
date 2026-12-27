import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { validateImageFile } from '@/lib/uploads';
import './photo-frame.css';

export function placement(width, height, ratio, turn, zoom, x, y) {
  const [w,h] = turn % 2 ? [height,width] : [width,height];
  const scale = Math.max(1/w, 1/(ratio*h)) * zoom;
  const limit = (v, range) => Math.min(range, Math.max(-range, v));
  return { scale, x: limit(x, Math.max(0,(w*scale-1)/2)), y: limit(y, Math.max(0,(h*scale-1/ratio)/2)) };
}

const start = {turn:0, zoom:1, x:0, y:0};

function Frame({ image, kind, finish }) {
  const modal = useRef(null), canvas = useRef(null), drag = useRef(null);
  const [view, set] = useState(start);
  const [error, problem] = useState('');
  const [busy, saving] = useState(false);
  const avatar = kind === 'logo';
  const [ratio,setAspect] = useState(avatar ? 1 : kind === 'banner' ? 2.5 : 4/3);
  const [width,height] = [image.naturalWidth,image.naturalHeight];
  const place = v => placement(width,height,ratio,v.turn,v.zoom,v.x,v.y);
  const move = next => {
    const {x,y} = place(next);
    set({...next,x,y});
  };
  useEffect(() => {modal.current.showModal();}, []);
  const draw = (target, pixels) => {
    target.width = pixels;
    target.height = Math.round(pixels/ratio);
    const ctx = target.getContext('2d');
    const {x,y,scale} = place(view);
    ctx.translate((0.5+x)*pixels,target.height/2+y*pixels);
    ctx.rotate(view.turn*Math.PI/2);
    ctx.scale(scale*pixels,scale*pixels);
    ctx.drawImage(image,-width/2,-height/2);
  };
  const preview = useRef(null);
  useEffect(() => {draw(canvas.current,800); draw(preview.current,480);}, [view,ratio]);
  const save = () => {
    saving(true);
    const out = document.createElement('canvas');
    draw(out, Math.max(1,Math.min(avatar ? 960 : 1600,Math.round(1/place(view).scale))));
    out.toBlob(blob => {
      if (!blob) { problem('Could not prepare this picture.'); saving(false); return; }
      const file = new File([blob],avatar?'logo.png':kind==='artwork'?'artwork.png':'photo.jpg',{type:blob.type});
      const reason = validateImageFile(file);
      if (reason) { problem(reason); saving(false); return; }
      finish(file);
    },avatar||kind==='artwork'?'image/png':'image/jpeg',0.91);
  };
  return <dialog className="az-frame" ref={modal} aria-label="Position your photo" onCancel={()=>finish(null)}>
    <h2>Position your photo</h2>
    <p>Drag or use arrow keys to position the {kind}.</p>
    {kind==='artwork' && <label>Shape <select value={ratio} onChange={e=>{setAspect(Number(e.target.value));set(start);}}>
      <option value={1}>Square</option><option value={2.5}>Banner</option><option value={4/3}>Gallery</option></select></label>}
    <div className="az-frame-grid">
      <div>
        <div className="az-frame-guide">
          <canvas tabIndex={0} aria-label="Move photo" ref={canvas}
            onPointerDown={e=>{e.currentTarget.setPointerCapture(e.pointerId);drag.current=[e.clientX,e.clientY,view];}}
            onLostPointerCapture={()=>{drag.current=null;}}
            onPointerMove={e=>{
              if(!drag.current || busy)return;
              const [x,y,v]=drag.current, w=e.currentTarget.clientWidth;
              move({...v,x:v.x+(e.clientX-x)/w,y:v.y+(e.clientY-y)/w});
            }}
            onKeyDown={e=>{
              const step={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];
              if(!step)return;
              e.preventDefault();
              move({...view,x:view.x+step[0]*.025,y:view.y+step[1]*.025});
            }}/>
        </div>
        <label>Zoom <input type="range" min="1" max="4" step=".01" value={view.zoom} onChange={e=>move({...view,zoom:Number(e.target.value)})}/>{Math.round(view.zoom*100)}%</label>
        <button onClick={()=>set({...start,turn:(view.turn+1)%4})}>Rotate 90 degrees</button>
        <button onClick={()=>set(start)}>Reset</button>
      </div>
      <div><strong>Storefront preview</strong><canvas className={avatar?'az-frame-avatar':''} ref={preview}/></div>
    </div>
    {error && <p role="alert">{error}</p>}
    <footer><button onClick={()=>finish(null)}>Cancel</button><button disabled={busy} onClick={save}>Use this crop</button></footer>
  </dialog>;
}

// This promise belongs to the current page. Navigation cancels any pending crop.
export function usePhotoFrame() {
  const active = useRef(null);
  useEffect(()=>()=>active.current?.(),[]);
  return async (file, kind, limit=5242880) => {
    const reason = validateImageFile({type:file.type,size:0});
    if(file.size>limit) throw new Error('Choose a smaller photo.');
    if(reason) throw new Error(reason);
    active.current?.();
    const image = new Image();
    const url = URL.createObjectURL(file);
    let stopped = false;
    active.current=()=>{stopped=true;};
    try {
      image.src=url;
      await image.decode();
      if(stopped)return null;
      return await new Promise(resolve=>{
        const host=document.body.appendChild(document.createElement('div'));
        const root=createRoot(host);
        const finish=value=>{
          if(stopped)return;
          stopped=true;
          active.current=null;
          resolve(value);
          queueMicrotask(()=>{root.unmount();host.remove();});
        };
        active.current=()=>finish(null);
        root.render(<Frame image={image} kind={kind} finish={finish}/>);
      });
    } finally { URL.revokeObjectURL(url); }
  };
}
