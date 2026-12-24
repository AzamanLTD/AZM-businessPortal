import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { openSafe, safeImageUrl, safeUrl } from './safeUrl';
import ReviewCard from '@/components/commerce/ReviewCard';
import { Avatar } from '@/components/instrument/Avatar';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const UNSAFE = [
  'javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', '\u0001javascript:alert(1)',
  'vbscript:x', 'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd', '/relative/path', 'photo.png', '', null, undefined, 42,
];

describe('safeUrl', () => {
  it('keeps absolute http(s) links, normalised', () => {
    expect(safeUrl('https://res.cloudinary.com/a/b.png')).toBe('https://res.cloudinary.com/a/b.png');
    expect(safeUrl('  HTTP://Example.com  ')).toBe('http://example.com/');
  });
  it.each(UNSAFE)('refuses %j', (value) => {
    expect(safeUrl(value)).toBeNull();
  });
  it('lets an image load inline image data and local previews, never script', () => {
    expect(safeImageUrl('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
    expect(safeImageUrl('data:image/svg+xml,%3Csvg%2F%3E')).toBe('data:image/svg+xml,%3Csvg%2F%3E');
    expect(safeImageUrl('data:text/html,<b>')).toBeNull();
    expect(safeImageUrl('javascript:alert(1)')).toBeNull();
    expect(safeImageUrl('https://a.example/x.jpg')).toBe('https://a.example/x.jpg');
  });
  it('opens only a safe link, with no opener', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    openSafe('javascript:alert(1)');
    expect(open).not.toHaveBeenCalled();
    openSafe('https://azaman.tech/storefront/b1');
    expect(open).toHaveBeenCalledWith('https://azaman.tech/storefront/b1', '_blank', 'noopener,noreferrer');
  });
});

describe('links and images built from server data', () => {
  it('a review photo that is not an http(s) URL is neither linked nor shown', () => {
    render(<ReviewCard review={{ id: 'r1', rating: 5, customerName: 'Ama', createdAt: new Date().toISOString(), photoUrls: ['javascript:alert(1)', 'https://cdn.example/p.jpg', 'data:text/html,x'] }} />);
    const links = screen.getAllByTestId('review-photo');
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('https://cdn.example/p.jpg');
  });
  it('an avatar with an unsafe source shows the initial instead', () => {
    const { container } = render(<Avatar name="Kofi" src="javascript:alert(1)" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toBe('K');
  });
});
