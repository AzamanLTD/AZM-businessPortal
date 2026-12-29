import { usePhotoFrame } from '@/components/PhotoFrame';
import { historyRows, stableJson } from '@/lib/storefrontVersions';
import { storefrontAt } from '@/lib/storefrontWorkplace';
import { createContext, useContext, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus } from '@/components/icons';
import { Button } from '@/components/instrument';
import { safeImageUrl } from '@/lib/safeUrl';
import pack from '@/assets/studio/fluent-v1/catalog.json';
import { ACTION_CORNERS, canPublishCorners, localStudioPreview } from '@/lib/storefrontComponents';
import { SWIPE_FORMS } from './SwipeBanner';

export const baseSections = {
  version: 1, flow: 'rail', price: 'below', paper: null, accent: null,
  blocks: ['banner', 'categories', 'products'].map(kind => ({ kind, id: kind })),
};
const stickers = import.meta.glob('/src/assets/studio/fluent-v1/*.png', { eager: true, query: '?url', import: 'default' });
export const stickerUrl = id => stickers['/src/assets/studio/fluent-v1/' + id + '.png'];

export function contrastingInk(hex) {
  const channels = hex.slice(1).match(/../g).map(v => parseInt(v, 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722 > .21 ? '#171914' : '#ffffff';
}
export function lightAccent(hex) {
  if (contrastingInk(hex) === '#171914') return hex;
  return '#' + hex.slice(1).match(/../g).map(v => Math.round(parseInt(v, 16) * .35 + 255 * .65).toString(16)).join('');
}

const formOptions = {
  "masthead": {"classic": "Layout header", "poster": "Poster heading", "rule": "Ruled heading"}, "hero": {"classic": "Layout banner", "stories": "Story rail", "pair": "Twin posters"}, "detail": {"classic": "Layout title", "editorial": "Editorial title", "poster": "Condensed title"}, "navigation": {"classic": "Header controls", "dock": "Action dock", "strip": "Action strip"},
  "card": {
    "classic": "From layout",
    "alternating": "Alternating rows",
    "diner": "Diner grid",
    "framed": "Colour frames",
    "swipeStack": "Swipe stack",
    "swipeMosaic": "Swipe mosaic"
  },
  "basket": {
    "classic": "Photo rows",
    "ruled": "Ruled rows",
    "tray": "Colour tray"
  },
  "checkout": {
    "classic": "Standard bar",
    "ledger": "Ledger",
    "panel": "Inset panel"
  },
  "receipt": {
    "classic": "Standard receipt",
    "ticket": "Printed ticket",
    "note": "Thank-you note"
  },
  "discovery": {
    "classic": "Standard card",
    "portrait": "Portrait",
    "landscape": "Landscape",
    "square": "Square"
  }
};

function VisualChoice({ field, title, choices, selected, onChange }) {
  return <fieldset><legend>{title}</legend>
    <div className="sfc-section-options">
      {Object.entries(choices).map(([key, label]) =>
        <button type="button" key={key} aria-pressed={selected === key} onClick={() => onChange({ [field]: key })}>
          <img alt="" loading="lazy" src={'/studio/sections/' + field + '-' + key + '.png'} />
          {label}
        </button>)}
    </div>
  </fieldset>;
}

// Reuse artwork without copying catalogue identity, prices or uploaded pixels.
function artwork({ fill, sticker, x, y, size, opacity, blur, layers, composition }) {
  return { fill, sticker, x, y, size, opacity, blur, ...(composition ? {composition} : {}), ...(layers ? { layers } : {}) };
}

function readLibrary(key) {
  if (!key) return [];
  try { return checkedArtwork(JSON.parse(localStorage.getItem(key) || '[]')); }
  catch { return []; }
}

function checkedArtwork(rows) {
  try {
    const valid = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
    return rows.slice(0, 12).filter(b => b && /^#[0-9a-f]{6}$/i.test(b.fill)
      && (b.sticker === null || stickerUrl(b.sticker)) && valid(b.x, 0, 100) && valid(b.y, 0, 100)
      && (b.composition === undefined || ['split','reverse','poster'].includes(b.composition))
      && (b.layers === undefined || (Array.isArray(b.layers) && b.layers.length <= 5 && b.layers.every(a =>
        a && (Object.keys(a).length === 7 || (Object.keys(a).length === 8 && a.sticker === null && safeImageUrl(a.image)) || (Object.keys(a).length === 10 && a.sticker === null &&
          typeof a.text === 'string' && a.text.trim() && a.text.length <= 48 && /^#[0-9a-f]{6}$/i.test(a.ink)
          && ['sans','serif','poster'].includes(a.face))) && (a.sticker === null || stickerUrl(a.sticker))
        && valid(a.x, 0, 100) && valid(a.y, 0, 100) && valid(a.rotation, -180, 180)
        && valid(a.size, 30, 250) && valid(a.opacity, 0, 100) && valid(a.blur, 0, 10))))
      && valid(b.size, 30, 160) && valid(b.opacity, 0, 100) && valid(b.blur, 0, 10)).map(artwork);
  } catch { return []; }
}

export function Lettering({ art }) {
  return <span className="sfc-lettering" data-face={art.face} style={{color:art.ink}}><span>{art.text}</span></span>;
}

function ArtPosition({ block, item, commit }) {
  const drag = useRef(null);
  const [point, setPoint] = useState(null);
  const src = block.sticker ? stickerUrl(block.sticker) : safeImageUrl(block.image || item?.images?.[0]);
  if (!src && block.text == null) return null;
  const clamp = v => Math.min(100, Math.max(0, Math.round(v)));
  const move = e => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return null;
    return { x: clamp(block.x + (e.clientX - d.x) * 100 / d.width), y: clamp(block.y + (e.clientY - d.y) * 100 / d.height) };
  };
  return <div>
    <p>Drag the artwork here or use the position sliders.</p>
    <div className="sfc-drag-art" style={{ background: block.fill }}
      onPointerDown={e => {
        if (drag.current || e.button !== 0) return;
        const { width, height } = e.currentTarget.getBoundingClientRect();
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, width, height };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={e => { const p = move(e); if (p) setPoint(p); }}
      onPointerUp={e => {
        const p = move(e);
        if (!p) return;
        drag.current = null;
        setPoint(null);
        if (p.x !== block.x || p.y !== block.y) commit(p);
      }}
      onLostPointerCapture={() => { drag.current = null; setPoint(null); }}>
      <span style={{ left: (point || block).x + '%', top: (point || block).y + '%',
        transform: 'translate(-50%, -50%) rotate(' + (block.rotation || 0) + 'deg)', width: block.size + '%', opacity: block.opacity / 100, objectFit: block.sticker ? 'contain' : 'cover', filter: 'blur(' + block.blur + 'px)' }}>
        {block.text != null ? <Lettering art={block} /> : <img src={src} alt="" draggable={false} />}
      </span>
    </div>
  </div>;
}

const freshArt = () => ({ x: 50, y: 50, size: 100, rotation: 0, opacity: 100, blur: 0, sticker: null });
const StudioImages = createContext([]);

function StudioUpload({ businessId, add }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const framePhoto=usePhotoFrame();
  async function upload(file) {
    if (!file || busy) return;
    if (file.size > 10485760 || !['image/png','image/jpeg','image/webp'].includes(file.type)) {
      setMessage('Choose a JPEG, PNG or WebP up to 10 MB.');
      return;
    }
    setBusy(true);
    setMessage('Uploading image…');
    try {
      const body = new FormData();
      body.append('purpose','studio');
      const cropped = await framePhoto(file,'artwork',10485760);
      if (!cropped) { setMessage(''); return; }
      body.append('file',cropped);
      const result = await storefrontAt(businessId).uploadMedia(body);
      if (!result?.url?.startsWith('https://res.cloudinary.com/')) throw new Error();
      add(result.url);
      setMessage('Uploaded. Choose the image in a category or banner layer and save your design.');
    } catch {
      setMessage('Upload failed. Check your image and try again.');
    } finally { setBusy(false); }
  }
  return <>
    <label>Upload artwork<input type="file" disabled={busy} accept="image/jpeg,image/png,image/webp"
      onChange={e => { upload(e.target.files?.[0]); e.target.value = ''; }} /></label>
    {message && <p role="status">{message}</p>}
  </>;
}

function updatedArt(art, patch) {
  const result = {...art,...patch};
  if (!result.image) delete result.image;
  return result;
}

function ArtTools({ art, item, edit }) {
  const images = useContext(StudioImages);
  return <>
    {art.text != null ? <>
      <label>Banner text<input maxLength={48} value={art.text} onChange={e => edit({text:e.target.value})} /></label>
      {!art.text.trim() && <p role="alert">Enter a caption or delete the text layer before saving.</p>}
      <label>Text colour<input type="color" value={art.ink} onChange={e => edit({ink:e.target.value})} /></label>
      <label>Typeface<select value={art.face} onChange={e => edit({face:e.target.value})}>
        <option value="sans">Inter</option><option value="serif">DM Serif Display</option><option value="poster">Anton</option>
      </select></label>
    </> : <label>Layer image<select value={art.image || art.sticker || ''} onChange={e => {
        const value = e.target.value;
        edit(images.includes(value) ? {image:value,sticker:null} : {image:undefined,sticker:value || null});
      }}>
      {images.map((url,i) => <option key={url} value={url}>Upload {i+1}</option>)}
      <option value="">Catalogue photo</option>
      {pack.items.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
    </select></label>}
    <ArtPosition block={art} item={item} commit={edit} />
    {Object.entries({ x: 'Across', y: 'Down', size: 'Zoom', rotation: 'Rotate', opacity: 'Opacity', blur: 'Blur' }).map(([key, label]) =>
      <label key={key}>{label} {art[key]}{key === 'rotation' ? '°' : key === 'blur' ? ' px' : '%'}
        <input type="range" min={key === 'rotation' ? -180 : key === 'size' ? 30 : 0}
          max={({ size: 250, rotation: 180, blur: 10 })[key] || 100}
          value={art[key]} onChange={e => edit({ [key]: Number(e.target.value) })} /></label>)}
  </>;
}

function Layers({ block, item, commit }) {
  const list = block.layers || [];
  const move = (i, j) => {
    const copy = [...list];
    copy.splice(j, 0, ...copy.splice(i, 1));
    commit(copy);
  };
  return <div>
    {list.map((art, i) => <details key={i}>
      <summary>Layer {i + 1} · {art.text ?? (art.sticker || 'Photo')}</summary>
      <ArtTools art={art} item={item} edit={patch => commit(list.map((a, n) => n === i ? updatedArt(a,patch) : a))} />
      <div className="sfc-tools">
        <Button disabled={!i} onClick={() => move(i, i - 1)}>Send back</Button>
        <Button disabled={i === list.length - 1} onClick={() => move(i, i + 1)}>Bring forward</Button>
        <Button disabled={list.length >= 5} onClick={() => commit([...list, { ...art, x: Math.min(100, art.x + 8) }])}>Copy layer</Button>
        <Button onClick={() => commit(list.filter((_, n) => n !== i))}>Delete layer</Button>
      </div>
    </details>)}
    <Button disabled={list.length >= 5} onClick={() => commit([...list, { ...freshArt(), size: 45, x: 28, y: 72, sticker: 'fire' }])}>Add artwork layer</Button>
    <Button disabled={list.length >= 5} onClick={() => commit([...list, { ...freshArt(), sticker:null, text:'New arrivals', ink:contrastingInk(block.fill), face:'poster' }])}>Add text layer</Button>
  </div>;
}

function CategoryArt({ items, category, list = [], commit }) {
  const names = [...new Set(items.map(x => category === 'FOOD_BEVERAGE' && x.kind !== x.group ? '' : x.kind))].filter(n => n && n.length <= 120);
  const [choice, choose] = useState('');
  const all = [...new Set([...names, ...list.map(a => a.name)])];
  if (!all.length) return null;
  const name = all.includes(choice) ? choice : all[0];
  const art = list.find(a => a.name === name);
  const other = list.filter(a => a.name !== name);
  const edit = patch => commit([...other, updatedArt(art,patch)]);
  return <details>
    <summary>Category images · {list.length} customised</summary>
    <p>Use Photos or Tiles to see these images. Changes apply to the named category only.</p>
    <label>Category to edit<select value={name} onChange={e => choose(e.target.value)}>{all.map(n => <option key={n} value={n}>{n}{names.includes(n) ? '' : ' · unavailable'}</option>)}</select></label>
    {art ? <>
      <label>Source item<select value={art.productId} onChange={e => edit({ productId: e.target.value })}>
        {!items.some(x => x.id === art.productId) && <option value={art.productId}>Unavailable</option>}
        {items.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}
      </select></label>
      <label>Image background<input type="color" value={art.fill} onChange={e => edit({ fill: e.target.value })} /></label>
      <ArtTools art={art} item={items.find(x => x.id === art.productId)} edit={edit} />
      <Button onClick={() => commit(other)}>Reset category image</Button>
    </> : <Button disabled={list.length >= 40} onClick={() => edit({ ...freshArt(), name, fill: '#ffdc94', productId: items.find(x => x.kind === name).id })}>Customise image</Button>}
  </details>;
}

function Palette({ apply }) {
  const [colors, setColors] = useState([]);
  const [error, setError] = useState('');
  async function sample(file) {
    if (!file) return;
    setError('');
    setColors([]);
    try {
      if (file.size > 10 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw Error();
      const image = await createImageBitmap(file, { resizeWidth: 64, resizeHeight: 64 });
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 64;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(image, 0, 0);
      image.close();
      const pixels = ctx.getImageData(0, 0, 64, 64).data;
      const counts = new Map();
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 160) continue;
        const rgb = Array.from(pixels.slice(i, i + 3));
        const key = rgb.map(v => v >> 5).join('');
        const bucket = counts.get(key) || { n: 0, rgb };
        bucket.n++;
        counts.set(key, bucket);
      }
      if (!counts.size) throw Error();
      setColors([...counts.values()].sort((a, b) => b.n - a.n).slice(0, 6)
        .map(b => '#' + b.rgb.map(x => x.toString(16).padStart(2, '0')).join('')));
    } catch { setError('Choose a visible PNG, JPEG or WebP up to 10 MB.'); }
  }
  return <div><label>Pick colours from a local image<input type="file" accept="image/jpeg,image/png,image/webp" onChange={e => sample(e.target.files[0])} /></label>
    {error && <p role="alert">{error}</p>}
    {colors.length > 0 && <><p>Choose an accent. Dark shades are lightened for readability.</p>
      {colors.map(hex => <button type="button" key={hex} aria-label={'Use accent ' + hex} style={{ background: hex, width: 48 }} onClick={() => apply(hex)} />)}</>}
  </div>;
}

export default function SectionControls({ businessId, category, value, onChange, items }) {
  const s = value || baseSections;
  const [uploads,setUploads] = useState([]);
  const images = [...new Set([...uploads,...(s.categoryArt || []),...s.blocks.flatMap(b => b.layers || [])]
    .map(a => typeof a === 'string' ? a : a.image).filter(Boolean))];
  const key = businessId ? 'studio.artwork.v1.' + businessId : null;
  const [library, setLibrary] = useState(() => readLibrary(key));
  const [message, setMessage] = useState('');
  const keep = next => {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      setLibrary(next);
      setMessage('Artwork library updated on this device.');
    } catch { setMessage('This browser could not save your artwork.'); }
  };
  const [history,setHistory] = useState([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const loadHistory = async () => {
    setLoadingHistory(true);
    try {
      const rows = historyRows(await storefrontAt(businessId).getHistory(20));
      if (!rows) throw new Error();
      const unique = new Map();
      for (const row of rows) {
        const blocks = row?.layoutJson?.experience?.sections?.blocks;
        if (!Array.isArray(blocks)) continue;
        for (const art of checkedArtwork(blocks.filter(b => b?.kind === 'feature'))) {
          const id = stableJson(art);
          if (!unique.has(id)) unique.set(id,{art,version:row.version});
        }
      }
      setHistory([...unique.values()]);
      setMessage(unique.size ? 'Choose a saved design to apply to a current item.' : 'No item banners in the last 20 versions.');
    } catch {
      setMessage('Could not load previous banners. Try again.');
    } finally { setLoadingHistory(false); }
  };
  const [redo,setRedo]=useState([]);
  const [undo, setUndo] = useState([]);
  const change = patch => {
    setRedo([]);
    setUndo(last => [...last.slice(-19), value || null]);
    onChange({ ...s, ...patch });
  };
  const chooseForm = (part, option) => {
    const forms = { ...s.forms, [part]: option };
    if ((part === 'corners' && option === 'classic') ||
        (part === 'card' && SWIPE_FORMS.includes(option) && localStudioPreview() && !canPublishCorners())) {
      delete forms.corners;
    }
    change({ forms });
  };
  const move = (i, j) => {
    if (!Number.isInteger(i) || i < 0 || i >= s.blocks.length || i === j || j < 0 || j >= s.blocks.length) return;
    const blocks = [...s.blocks];
    blocks.splice(j, 0, ...blocks.splice(i, 1));
    change({ blocks });
  };
  const add = (block, i) => {
    if (s.blocks.length >= 11) return;
    const blocks = [...s.blocks];
    const id = Array.from({ length: 12 }, (_, n) => 'feature-' + n).find(k => !blocks.some(b => b.id === k));
    blocks.splice(i, 0, { ...block, id });
    change({ blocks });
  };
  const update = (b, patch) => change({ blocks: s.blocks.map(entry => entry === b ? { ...entry, ...patch } : entry) });
  return <StudioImages.Provider value={images}><fieldset className="sfc-editor">
    <legend>Arrange sections</legend>
    <VisualChoice title="Category layout" field="flow" selected={s.flow} onChange={change}
      choices={{ rail: 'Scroll sideways', wrap: 'Wrap to more rows', list: 'Vertical list', text: 'Text tabs', capsules:'Illustrated capsules' }} />
    <VisualChoice title="Price position" field="price" selected={s.price} onChange={change}
      choices={{ below: 'Below the name', above: 'Above the name', ticket: 'Price ticket' }} />
    <p>Order examples show a sample basket and unpaid order. Your store sets the look. The order sets the amount and payment status.</p>
    {Object.entries(formOptions).map(([part, options]) =>
      <fieldset key={part}><legend>{{masthead:'Store heading',navigation:'Search and basket',hero:'Featured items',detail:'Product detail',card:'Product cards', basket:'Basket lines', checkout:'Checkout', receipt:'Order confirmation', discovery:'Discovery photo'}[part]}</legend>
        <div className="sfc-section-options">
          {Object.entries(options).map(([value,label]) => <button type="button" key={value}
            aria-pressed={(s.forms?.[part] || 'classic') === value}
            onClick={() => chooseForm(part, value)}>
            {part === 'detail' ? <span aria-hidden="true" className="sfc-detail-example" data-face={value}>Aa</span> : part === 'discovery'
              ? <span className="sfc-shape" aria-hidden="true"><span style={{aspectRatio:({portrait:.76,landscape:1.52})[value] || 1}} /></span>
              : <img loading="lazy" alt="" src={'/studio/sections/' + part + '-' + value + '.png'} />}
            {label}</button>)}
        </div>
      </fieldset>)}
    {(canPublishCorners() || localStudioPreview()) && !SWIPE_FORMS.includes(s.forms?.card) &&
      <fieldset>
        <legend>Product button corners</legend>
        <div className="sfc-section-options">
          {Object.entries(ACTION_CORNERS).map(([key, label]) =>
            <button type="button" key={key}
              aria-pressed={(s.forms?.corners ?? 'classic') === key}
              onClick={() => chooseForm('corners', key)}>
              <span aria-hidden="true" className="sfc-corner-example" data-corners={key} />
              {label}
            </button>)}
        </div>
        {!canPublishCorners() && <p>Preview only. Return to Layout default to save other edits.</p>}
      </fieldset>}
    <VisualChoice title="Product photo" field="frame" selected={s.frame || 'default'} onChange={change}
      choices={{ default: 'Soft corners', square: 'Square corners', round: 'Oval' }} />
    {category === 'FOOD_BEVERAGE' && <label>Show declared calories on cards<input type="checkbox" checked={!!s.calories} onChange={e => change({ calories: e.target.checked })} /></label>}
    {['paper', 'accent', 'iconFill'].map((key, i) => <div className="sfc-tools" key={key}>
      <label>{['Custom page colour', 'Custom accent', 'Header icon background'][i]}<input type="color" value={s[key] || (i ? '#ffcc57' : '#ffffff')} onChange={e => change({ [key]: e.target.value })} /></label>
      {s[key] && <Button onClick={() => change({ [key]: null })}>Use preset</Button>}
    </div>)}
    <Button onClick={() => {
      const options = [
        { paper: '#fff9ed', accent: '#d1f85c', iconFill: '#ffaed1', frame: 'round', flow: 'wrap', price: 'ticket' },
        { paper: '#161723', accent: '#ffaed1', iconFill: '#bcb5fa', frame: 'default', flow: 'text', price: 'above' },
        { paper: '#f6f5ed', accent: '#ffab5f', iconFill: '#cee3f9', frame: 'square', flow: 'rail', price: 'below' },
      ].filter(o => o.paper !== s.paper);
      change(options[Math.floor(Math.random() * options.length)]);
    }}>Shuffle colours and layout</Button>
    {businessId && <StudioUpload businessId={businessId} add={url => setUploads(before => [...before,url])} />}
    <div className="sfc-tools">{images.map((url,i) => <figure key={url}><img width="64" height="64" style={{objectFit:'contain'}} alt="" src={safeImageUrl(url)} /><figcaption>Upload {i+1}</figcaption></figure>)}</div>
    <CategoryArt category={category} items={items} list={s.categoryArt} commit={categoryArt => change({ categoryArt })} />
    <Palette apply={accent => change({ accent })} />
    <p>Drag sections or use the arrows. Each extra banner opens a catalogue item.</p>
    {s.blocks.map((b, i) => {
      const extra = b.kind === 'feature';
      const name = extra ? 'Item banner' : { banner: 'Main banner', products: 'Products', categories: 'Categories' }[b.kind];
      return <div key={b.id} className="sfc-entry" onDragOver={e => e.preventDefault()} onDrop={e => {
        e.preventDefault();
        move(s.blocks.findIndex(x => x.id === e.dataTransfer.getData('application/x-studio-section')), i);
      }}>
        <div className="sfc-tools"><strong draggable onDragStart={e => e.dataTransfer.setData('application/x-studio-section', b.id)}>{name}</strong>
          <Button iconOnly icon={ArrowUp} aria-label={'Move ' + name + ' up'} disabled={!i} onClick={() => move(i, i - 1)} />
          <Button iconOnly icon={ArrowDown} aria-label={'Move ' + name + ' down'} disabled={i === s.blocks.length - 1} onClick={() => move(i, i + 1)} />
        </div>
        {extra && <>
          <label>Linked item<select value={b.productId} onChange={e => update(b, { productId: e.target.value })}>
            {!items.some(x => x.id === b.productId) && <option value={b.productId}>Unavailable · hidden in store</option>}
            {items.map(x => <option key={x.id} value={x.id}>{x.title}</option>)}
          </select></label>
          <label>Banner layout<select value={b.composition || 'split'} onChange={e => update(b, { composition:e.target.value })}>
            <option value="split">Artwork on right</option>
            <option value="reverse">Artwork on left</option>
            <option value="poster">Full-width poster</option>
          </select></label>
          <label>Banner colour<input type="color" value={b.fill} onChange={e => update(b, { fill: e.target.value })} /></label>
          <label>Artwork<select value={b.sticker || ''} onChange={e => update(b, { sticker: e.target.value || null })}>
            <option value="">Catalogue photo</option>{pack.items.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}
          </select></label>
          <Layers block={b} item={items.find(x => x.id === b.productId)} commit={layers => update(b, { layers })} />
          <ArtPosition block={b} item={items.find(x => x.id === b.productId)} commit={patch => update(b, patch)} />
          {Object.entries({ x: 'Across', y: 'Down', size: 'Size', opacity: 'Opacity', blur: 'Blur' }).map(([key, label]) =>
            <label key={key}>{label} {b[key]}{key === 'blur' ? ' px' : '%'}<input type="range" min={key === 'size' ? 30 : 0} max={key === 'size' ? 160 : key === 'blur' ? 10 : 100}
              value={b[key]} onChange={e => update(b, { [key]: Number(e.target.value) })} /></label>)}
          <div className="sfc-tools"><Button disabled={s.blocks.length >= 11} onClick={() => add(b, i + 1)}>Duplicate</Button>
            {key && <Button disabled={library.length >= 12} onClick={() => keep([...library, artwork(b)])}>Save artwork</Button>}
            <Button onClick={() => change({ blocks: s.blocks.filter(x => x !== b) })}>Remove</Button></div>
        </>}
      </div>;
    })}
    {businessId && <Button disabled={loadingHistory} onClick={loadHistory}>{loadingHistory ? 'Loading previous banners…' : 'Browse previous banners'}</Button>}
    {message && <p role="status">{message}</p>}
    {history.length > 0 && <fieldset><legend>Previous versions of this store</legend>
      {history.map(({art,version},i) => <div key={i} className="sfc-tools">
        <span style={{background:art.fill,color:contrastingInk(art.fill),padding:8}}>Version {version ?? '—'} · {art.layers?.find(a=>a.text)?.text || art.sticker || 'Photo'}</span>
        <Button disabled={!items.length || s.blocks.length>=11} onClick={()=>add({...art,kind:'feature',productId:items[0].id},1)}>Copy banner {i+1}</Button>
      </div>)}
    </fieldset>}
    {library.length > 0 && <fieldset><legend>Saved artwork on this device</legend>
      {library.map((art, i) => <div className="sfc-tools" key={i}>
        <span style={{ background: art.fill, width: 48, height: 48, borderRadius: 12 }}>
          {art.sticker && <img width="48" height="48" src={stickerUrl(art.sticker)} alt="" />}
        </span>
        <Button disabled={!items.length || s.blocks.length >= 11} onClick={() => add({ ...art, kind: 'feature', productId: items[0].id }, 1)}>Reuse artwork {i + 1}</Button>
        <Button onClick={() => keep(library.filter((_, index) => index !== i))}>Forget {i + 1}</Button>
      </div>)}
    </fieldset>}
    <div className="sfc-tools">
      <Button icon={Plus} disabled={!items.length || s.blocks.length >= 11} onClick={() => add({ kind: 'feature', fill: '#ffaed1', productId: items[0].id, sticker: null, x: 50, y: 50, size: 100, blur: 0, opacity: 100 }, 1)}>Add item banner</Button>
      <Button disabled={!undo.length} onClick={() => { setRedo([...redo,value || null]); onChange(undo.at(-1)); setUndo(undo.slice(0, -1)); }}>Undo section edit</Button>
      <Button disabled={!redo.length} onClick={()=>{setUndo([...undo,value || null]);onChange(redo.at(-1));setRedo(redo.slice(0,-1));}}>Redo section edit</Button>
    </div>
  </fieldset></StudioImages.Provider>;
}
