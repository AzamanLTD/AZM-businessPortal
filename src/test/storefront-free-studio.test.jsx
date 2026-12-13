// Every Studio tool is free: no theme, widget or template is locked behind a stake.
import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import ThemePicker from '@/components/storefront/ThemePicker';
import WidgetPalette from '@/components/storefront/WidgetPalette';

const themes = [
  { id: 't1', key: 'plain', name: 'Plain', category: 'UNIVERSAL', tokenSet: {} },
  { id: 't2', key: 'grand', name: 'Grand', category: 'UNIVERSAL', tier: 'NITRO_GOLD', minAzmStake: 5000, tokenSet: {} },
];
const widgets = [
  { id: 'w1', widgetType: 'hero_header', displayName: 'Hero', category: 'HEADER' },
  { id: 'w2', widgetType: 'video_player', displayName: 'Video', category: 'MEDIA', tier: 'NITRO_SILVER', minAzmStake: 2000 },
];

describe('free Studio', () => {
  it('lets any theme be chosen, whatever stake the server still reports on it', () => {
    const onThemeChange = vi.fn();
    render(<ThemePicker themes={themes} currentThemeId="t1" onThemeChange={onThemeChange} />);
    const grand = screen.getByRole('button', { name: /grand/i });
    expect(grand).not.toBeDisabled();
    fireEvent.click(grand);
    expect(onThemeChange).toHaveBeenCalledWith('t2');
    expect(document.body.textContent).not.toMatch(/stake|locked/i);
  });

  it('lets any widget be added', () => {
    const onAdd = vi.fn();
    render(<WidgetPalette widgets={widgets} onAdd={onAdd} />);
    const video = screen.getByRole('button', { name: /video/i });
    expect(video).not.toBeDisabled();
    fireEvent.click(video);
    expect(onAdd).toHaveBeenCalledWith('video_player', {});
    expect(document.body.textContent).not.toMatch(/stake|bronze|silver|gold|pro\b/i);
  });
});
