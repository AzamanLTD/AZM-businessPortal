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
