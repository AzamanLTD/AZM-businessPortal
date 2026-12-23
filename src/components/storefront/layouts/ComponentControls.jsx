// Building a storefront from parts: a ready combination, then each part on its
// own. Every choice is a small picture of the result.
import { useId, useState } from 'react';
import { COMPONENTS, presetOf, presetsFor, sampleOf } from '@/lib/storefrontComponents';

/** The picture of a choice. Edges and page colours are drawn; a picture that cannot load leaves the name. */
function Sample({ field, value }) {
  const [missing, setMissing] = useState(false);
  if (field === 'edge' || field === 'body') return <span className={`sfc-sample sfc-sample--${field}`} data-value={value} aria-hidden="true"><i /></span>;
  const src = sampleOf(field, value);
  return <span className="sfc-sample" aria-hidden="true">{src && !missing ? <img src={src} alt="" onError={() => setMissing(true)} /> : '—'}</span>;
}

/**
 * @param {object} props
 * @param {object} props.value                  blueprint.components
 * @param {Record<string, string>} [props.hints] a line under a part, by its field
 * @param {(value: object) => void} props.onChange
 */
export default function ComponentControls({ category, value, hints = {}, onChange }) {
  const name = useId();
  const chosen = presetOf(value, category);
  return (
    <div className="sfl-controls" data-testid="component-controls">
      <fieldset>
        <legend>Start from</legend>
        <div className="sfc-presets">
          {presetsFor(category).map((p) => <button key={p.title} type="button" aria-pressed={p === chosen} onClick={() => onChange({ ...p.value })}>{p.title}</button>)}
        </div>
        <p className="i-small" style={{ margin: '8px 0 0' }}>{chosen ? 'Change any part below to make it your own.' : 'Your own mix. Choosing one of these replaces every part below.'}</p>
      </fieldset>
      {COMPONENTS.filter(({ field }) => field !== 'edge' || value.banner !== 'none').map(({ field, title, options, size }) => (
        <fieldset key={field}>
          <legend>{title}</legend>
          {size[value[field]] && <span className="sfc-size">{size[value[field]]}</span>}
          <div className="sfc-options" data-field={field}>
            {Object.entries(options).map(([key, label]) => (
              <label key={key} className="sfl-choice sfc-option">
                <input type="radio" name={`${name}-${field}`} checked={value[field] === key} onChange={() => onChange({ ...value, [field]: key })} />
                <Sample field={field} value={key} />
                <span>{label}</span>
              </label>
            ))}
          </div>
          {hints[field] && <p className="i-small" style={{ margin: '8px 0 0' }}>{hints[field]}</p>}
        </fieldset>
      ))}
    </div>
  );
}
