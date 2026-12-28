import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { expect, test } from 'vitest';
import { formFrom, productBody } from '@/lib/productsModel';
import { VariantRows } from './ProductOptionRows';

function Harness({ retail }) {
  const [rows, setRows] = useState([{ name: '42', priceDelta: '0' }]);
  return <VariantRows retail={retail} rows={rows} onChange={setRows} />;
}

test('footwear has foot ranges and switching kinds clears incompatible measurements', () => {
  const { rerender } = render(<Harness retail={false} />);
  expect(screen.queryByText(/Body size guide/)).toBeNull();
  rerender(<Harness retail />);
  fireEvent.click(screen.getByText(/Body size guide/));
  const category = screen.getByLabelText('Sizing category');
  fireEvent.change(category, { target: { value: 'shoes' } });
  const length = () => screen.getByLabelText('Longer foot length min (cm)');
  fireEvent.change(length(), { target: { value: '25.5' } });
  expect(length().value).toBe('25.5');
  fireEvent.change(category, { target: { value: 'shirts' } });
  expect(screen.queryByText('Foot width max (cm)')).toBeNull();
  expect(screen.getByLabelText('Bust or chest min (cm)').value).toBe('');
  fireEvent.change(category, { target: { value: 'shoes' } });
  expect(length().value).toBe('');
});

test('each clothing category offers only the measurements that suit it', () => {
  render(<Harness retail />);
  const choose = (value) => fireEvent.change(screen.getByLabelText('Sizing category'), { target: { value } });
  const arms = ['Shoulder breadth', 'Arm length', 'Upper arm'];
  for (const kind of ['shirts', 'dresses']) {
    choose(kind);
    for (const name of arms) expect(screen.getByLabelText(name + ' max (cm)')).toBeTruthy();
    expect(screen.getByText(/over the bent elbow, to the wrist/)).toBeTruthy();
    expect(screen.queryByLabelText('Thigh min (cm)')).toBeNull();
  }
  choose('trousers');
  expect(screen.getByLabelText('Thigh min (cm)')).toBeTruthy();
  for (const name of arms) expect(screen.queryByLabelText(name + ' min (cm)')).toBeNull();
  choose('shoes');
  for (const name of [...arms, 'Thigh']) expect(screen.queryByLabelText(name + ' min (cm)')).toBeNull();
});

function Editor({ initial = [], retail = true }) {
  const [rows, setRows] = useState(initial);
  return <VariantRows retail={retail} rows={rows} onChange={setRows} />;
}

const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

test('a shop can add a chart directly and see whether all example measurements fit', () => {
  render(<Editor />);
  fireEvent.click(screen.getByText('Add a size or type'));
  change('Size or type 1 name', 'Medium');
  change('Sizing category', 'shirts');
  change('Bust or chest min (cm)', '98,5');
  expect(screen.queryByRole('status')).toBeNull();
  change('Bust or chest max (cm)', '101');
  change('Waist min (cm)', '81');
  change('Waist max (cm)', '84');
  expect(screen.getByRole('status').textContent).toContain('Medium');
  change(/Preview a size match/, '10');
  expect(screen.getByRole('status').textContent).toContain('No size matches');
  expect(screen.getByLabelText('Waist max (cm)').value).toBe('84');
  change('Sizing category', '');
  expect(screen.queryByRole('status')).toBeNull();
});

test('the example includes overlapping sizes and excludes options without a guide', () => {
  const sized = { bodyKind: 'shoes', measurements: { length: ['25', '25.5'] } };
  render(<Editor initial={[{ ...sized, name: '40' }, { ...sized, name: '41' }, { name: '42' }]} />);
  expect(screen.getByRole('status').textContent).toContain('40, 41');
  expect(screen.getByRole('status').textContent).not.toContain('42');
});

test('an unnamed chart must be fixed before saving instead of disappearing', () => {
  const form = { ...formFrom(null), name: 'Shirt', category: 'RETAIL', priceGhs: '120',
    variants: [{ name: '', bodyKind: 'shirts', measurements: { chest: ['96', '101'] } }] };
  expect(productBody(form).error).toMatch(/Name size or type 1/);
});

test('ordinary food variants stay free of clothing prompts', () => {
  render(<Editor initial={[{ name: 'Regular' }]} retail={false} />);
  expect(screen.queryByText(/Body size guide/)).toBeNull();
  expect(screen.queryByRole('status')).toBeNull();
});
