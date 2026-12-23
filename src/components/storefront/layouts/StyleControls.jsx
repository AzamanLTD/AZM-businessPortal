// Styling the details of a chosen layout: where the figure sits, the face of
// the headings, a label on each item and how photos are cut. Only choices that
// change something for this layout and this business are offered.
import { newStyling, restyle, stylingControls } from '@/lib/storefrontStyling';

export default function StyleControls({ Choices, styling, template, category, items, onChange }) {
  return (
    <div className="sfl-controls" data-testid="style-controls">
      <Choices legend="Details" options={{ own: 'The layout’s own', styled: 'Style them myself' }} value={styling ? 'styled' : 'own'}
        hint={styling ? '' : 'Headings, labels and figures look the way this layout was drawn.'}
        onChange={(v) => onChange(v === 'own' ? null : newStyling(template, items))} />
      {styling && <div className="sfl-pair">
        {stylingControls(styling, template, category, items).map(({ field, legend, options, hint }) => (
          <Choices key={field} legend={legend} options={options} hint={hint} value={styling[field]} onChange={(v) => onChange(restyle(styling, field, v, template))} />))}
      </div>}
    </div>
  );
}
