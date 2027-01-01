import { usePhotoFrame } from '@/components/PhotoFrame';
// src/components/storefront/TileConfigPanel.jsx
// Schema-driven tile configuration panel — reads the widget's configSchema
// from the backend catalog and renders the appropriate input for each property.
import { Button, Card, Switch, Tag } from '@/components/instrument';
import { Trash2, Settings, Upload, Loader2 } from '@/components/icons';
import CollectionSettings, { COLLECTION_KEYS } from './CollectionSettings';
import CollectionShare from './CollectionShare';
import { cardStyleOf, picksOf } from '@/lib/storefrontCollection';
import { useRef, useState } from 'react';
import { storefrontAt } from '@/lib/storefrontWorkplace';
import { toast } from '@/lib/toast';
import { safeImageUrl } from '@/lib/safeUrl';

// Human-readable labels for known config keys
const FIELD_LABELS = {
  title: 'Title',
  subtitle: 'Subtitle',
  mediaUrl: 'Background media URL',
  mediaType: 'Media type',
  overlayOpacity: 'Overlay opacity',
  height: 'Banner height',
  showHours: 'Show hours',
  showRating: 'Show rating',
  showCategory: 'Show category',
  customInfo: 'Custom info text',
  maxItems: 'Max items',
  columns: 'Columns',
  showPrice: 'Show price',
  autoplay: 'Autoplay',
  maxReviews: 'Max reviews',
  minRating: 'Minimum rating',
  showPhone: 'Show phone',
  showWhatsApp: 'Show WhatsApp',
  showEmail: 'Show email',
  showWebsite: 'Show website',
  zoom: 'Map zoom level',
  showOrder: 'Show order button',
  showBook: 'Show book button',
  showFollow: 'Show follow button',
  showShare: 'Show share button',
  videoUrl: 'Video URL',
  posterUrl: 'Poster image URL',
  loop: 'Loop video',
  muted: 'Muted',
  ctaText: 'Button text',
  ctaAction: 'Button action URL',
  backgroundColor: 'Background color',
  platform: 'Platform',
  handle: 'Social handle',
  maxPosts: 'Max posts',
  showFollowers: 'Show followers',
  showReviews: 'Show reviews count',
  showOrders: 'Show orders count',
  label: 'Label',
  value: 'Value',
  suffix: 'Suffix',
  prefix: 'Prefix',
  html: 'HTML content',
  sanitize: 'Sanitize HTML',
  gradientFrom: 'Gradient start color',
  gradientTo: 'Gradient end color',
  animationSpeed: 'Animation speed',
};

// Fields that support file upload
const UPLOADABLE_FIELDS = new Set(['mediaUrl', 'videoUrl', 'posterUrl']);

// A number as it is typed. The box may be empty or half typed; only a number
// the setting allows reaches the draft, and leaving the box shows what it holds.
function NumberInput({ id, schemaProp, value, onChange }) {
  const [typed, setTyped] = useState(null); // { text, value }: the text, and the setting it stands for
  const integer = schemaProp.type === 'integer';

  const change = (text) => {
    const number = text.trim() === '' ? NaN : Number(text);
    if (!Number.isFinite(number)) { setTyped({ text, value }); return; }
    const next = Math.min(schemaProp.maximum ?? Infinity, Math.max(schemaProp.minimum ?? -Infinity, integer ? Math.trunc(number) : number));
    setTyped({ text, value: next });
    onChange(next);
  };

  return (
    <input
      id={id}
      type="number"
      // An undo, or another draft, changes the setting under the text: show it.
      value={typed && typed.value === value ? typed.text : value ?? schemaProp.default ?? ''}
      min={schemaProp.minimum}
      max={schemaProp.maximum}
      step={integer ? '1' : '0.1'}
      onChange={(e) => change(e.target.value)}
      onBlur={() => setTyped(null)}
      className="i-input i-num"
    />
  );
}

function ConfigField({ fieldKey, schemaProp, value, onChange, businessId }) {
  const fileInputRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const label = FIELD_LABELS[fieldKey] || fieldKey.replace(/([A-Z])/g, ' $1').toLowerCase().replace(/^./, s => s.toUpperCase());
  const type = schemaProp?.type || 'string';
  const isUploadable = UPLOADABLE_FIELDS.has(fieldKey);

  const framePhoto=usePhotoFrame();
  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      const media = file.type.startsWith('image/') ? await framePhoto(file, 'banner', 10485760) : file;
      if (!media) return;
      formData.append('file', media);
      const result = await storefrontAt(businessId).uploadMedia(formData);
      if (!result?.url) throw new Error('Azaman did not return the file.');
      if (onChange({ [fieldKey]: result.url }) === false) {
        toast.stop('Upload not used', { description: 'The section it was for is no longer open in the editor.' });
      } else {
        toast.go('Upload complete', { description: 'It is in your draft. Publish when you want customers to see it.' });
      }
    } catch (err) {
      toast.stop('Upload failed', { description: err?.message || 'The file did not reach Azaman.' });
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const fieldId = `tile-field-${fieldKey}`;

  // Boolean → switch
  if (type === 'boolean') {
    return (
      <label className="flex items-center justify-between gap-3">
        <span className="i-label">{label}</span>
        <Switch checked={!!value} onChange={(next) => onChange({ [fieldKey]: next })} />
      </label>
    );
  }

  // Enum → select dropdown
  if (schemaProp?.enum) {
    return (
      <div className="i-field">
        <label className="i-label" htmlFor={fieldId}>{label}</label>
        <select
          id={fieldId}
          value={value ?? schemaProp.default ?? ''}
          // The schema's own value, so a number stays a number.
          onChange={e => onChange({ [fieldKey]: schemaProp.enum.find(opt => String(opt) === e.target.value) })}
          className="i-input"
          style={{ cursor: 'pointer', appearance: 'auto' }}
        >
          {schemaProp.enum.map(opt => (
            <option key={opt} value={opt}>{String(opt).charAt(0).toUpperCase() + String(opt).slice(1)}</option>
          ))}
        </select>
      </div>
    );
  }

  // Number → number input
  if (type === 'number' || type === 'integer') {
    return (
      <div className="i-field">
        <label className="i-label" htmlFor={fieldId}>{label}</label>
        <NumberInput id={fieldId} schemaProp={schemaProp} value={value} onChange={(next) => onChange({ [fieldKey]: next })} />
      </div>
    );
  }

  // Color fields (detected by key name)
  if (fieldKey.toLowerCase().includes('color') || fieldKey === 'gradientFrom' || fieldKey === 'gradientTo') {
    return (
      <div className="i-field">
        <label className="i-label" htmlFor={fieldId}>{label}</label>
        <div className="flex gap-2">
          <input
            type="color"
            aria-label={`${label} picker`}
            value={value || '#6C4FD1'}
            onChange={e => onChange({ [fieldKey]: e.target.value })}
            className="w-10 h-10 flex-shrink-0 cursor-pointer"
            style={{ background: 'transparent', border: '1px solid var(--line-firm)', borderRadius: 'var(--r2)', padding: 2 }}
          />
          <input
            id={fieldId}
            type="text"
            value={value || ''}
            onChange={e => onChange({ [fieldKey]: e.target.value })}
            placeholder="#6C4FD1"
            className="i-input i-code"
          />
        </div>
      </div>
    );
  }

  // HTML content → textarea with hint
  if (fieldKey === 'html') {
    return (
      <div className="i-field">
        <label className="i-label" htmlFor={fieldId}>{label}</label>
        <textarea
          id={fieldId}
          value={value || ''}
          onChange={e => onChange({ [fieldKey]: e.target.value })}
          rows={5}
          placeholder="<p>Custom HTML content</p>"
          className="i-input i-code resize-none"
        />
        <p className="i-field__hint" style={{ margin: 0 }}>Sanitized on render. Supports basic HTML tags.</p>
      </div>
    );
  }

  // URL with upload support
  if (isUploadable) {
    return (
      <div className="i-field">
        <label className="i-label" htmlFor={fieldId}>{label}</label>
        <div className="flex gap-2">
          <input
            id={fieldId}
            type="url"
            value={value || ''}
            onChange={e => onChange({ [fieldKey]: e.target.value })}
            placeholder="https://..."
            className="i-input"
          />
          <Button
            iconOnly
            icon={uploading ? Loader2 : Upload}
            className={uploading ? 'flex-shrink-0 [&>svg]:animate-spin' : 'flex-shrink-0'}
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
            title="Upload file"
            aria-label="Upload file"
          />
        </div>
        <input ref={fileInputRef} type="file" className="hidden" accept="image/*,video/*" onChange={handleUpload} />
        {/* What was typed or uploaded is shown only from a source the one
            safe-URL check accepts; anything else is said, not loaded. */}
        {value && (safeImageUrl(value) ? (
          <div className="overflow-hidden" style={{ maxHeight: 80, borderRadius: 'var(--r2)' }}>
            {/\.(mp4|mov|avi|webm)$/i.test(String(value).trim()) ? (
              <video src={safeImageUrl(value)} className="w-full h-20 object-cover" controls />
            ) : (
              <img src={safeImageUrl(value)} alt="" className="w-full h-20 object-cover" />
            )}
          </div>
        ) : (
          <p data-testid={`tile-media-unsafe-${fieldKey}`} className="i-field__hint" style={{ margin: 0 }}>
            Not previewed: only a full http(s) link is shown.
          </p>
        ))}
      </div>
    );
  }

  // Long text (subtitle, ctaAction) → textarea
  if (fieldKey === 'subtitle' || fieldKey === 'ctaAction') {
    return (
      <div className="i-field">
        <label className="i-label" htmlFor={fieldId}>{label}</label>
        <textarea
          id={fieldId}
          value={value || ''}
          onChange={e => onChange({ [fieldKey]: e.target.value })}
          rows={2}
          className="i-input resize-none"
          style={{ minHeight: 64 }}
        />
      </div>
    );
  }

  // Default → text input
  return (
    <div className="i-field">
      <label className="i-label" htmlFor={fieldId}>{label}</label>
      <input
        id={fieldId}
        type="text"
        value={value ?? ''}
        onChange={e => onChange({ [fieldKey]: e.target.value })}
        className="i-input"
      />
    </div>
  );
}

export default function TileConfigPanel({ tile, widget, onUpdate, onRemove, businessId, collectionScope }) {
  const props = tile?.props || {};
  const schema = widget?.configSchema?.properties || {};
  // Use schema keys if available, otherwise fall back to props keys
  const listedKeys = Object.keys(schema).length > 0
    ? Object.keys(schema)
    : Object.keys(props).filter(k => typeof props[k] === 'string' || typeof props[k] === 'number' || typeof props[k] === 'boolean');
  // A product collection has its own controls for its look and its items. A
  // setting that would change nothing is not offered: columns belong to the
  // grid, and a hand-picked list is as long as its picks.
  const isCollection = tile?.widgetType === 'product_grid';
  const editableKeys = isCollection
    ? listedKeys.filter((k) => !COLLECTION_KEYS.has(k)
      && !(k === 'columns' && cardStyleOf(props) !== 'grid')
      && !(k === 'maxItems' && picksOf(props).length > 0))
    : listedKeys;

  return (
    <div className="p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Settings size={16} strokeWidth={1.75} style={{ color: 'var(--text-3)' }} />
          <h3 className="i-h3">Configure</h3>
        </div>
        <Tag>{widget?.displayName || tile?.widgetType}</Tag>
      </div>
      {isCollection && collectionScope && <CollectionShare tile={tile} {...collectionScope} />}
      {isCollection && <CollectionSettings props={props} onChange={onUpdate} businessId={businessId} />}
      {!(isCollection && editableKeys.length === 0) && <Card className="p-4 space-y-4">
        {editableKeys.length === 0 ? (
          <p className="i-small text-center" style={{ margin: 0 }}>
            No configurable properties for this widget.
          </p>
        ) : (
          editableKeys.map(key => (
            <ConfigField
              key={key}
              fieldKey={key}
              schemaProp={schema[key]}
              value={props[key]}
              onChange={onUpdate}
              businessId={businessId}
            />
          ))
        )}
      </Card>}
      <Button variant="danger" icon={Trash2} onClick={onRemove} className="w-full">
        Remove widget
      </Button>
    </div>
  );
}
