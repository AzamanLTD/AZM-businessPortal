import { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { expect, test } from 'vitest';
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
