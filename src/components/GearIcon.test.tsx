import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import type { CatalogItem } from '../domain/types';

vi.mock('../assets/gearArt', () => ({
  gearSvg: (name: string) => {
    if (name === 'declared.svg') return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 400" data-icon-viewbox="10 20 30 40"><rect x="1" y="1" width="2" height="2"/></svg>';
    if (name === 'missing.svg') return null;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 400"><rect x="1" y="1" width="2" height="2"/></svg>';
  },
}));

import { GearIcon } from './GearIcon';

const item = (svg: string, slot: CatalogItem['slot'] = 'weapon'): CatalogItem =>
  ({ id: `x-${svg}`, name: 'Thing', slot, rarity: 'common', svg }) as CatalogItem;

const innerBox = (c: HTMLElement) => c.querySelector('svg svg')?.getAttribute('viewBox');

afterEach(() => {
  delete (SVGElement.prototype as unknown as Record<string, unknown>).getBBox;
});

describe('GearIcon crop', () => {
  it('falls back to the slot region when the art cannot be measured', () => {
    const { container } = render(<GearIcon item={item('plain-a.svg')} />);
    expect(innerBox(container)).toBe('134 136 66 208');
  });

  it('crops to the art bounding box plus about 8% padding', () => {
    (SVGElement.prototype as unknown as Record<string, unknown>).getBBox = () => ({ x: 100, y: 200, width: 2, height: 100 });
    const { container } = render(<GearIcon item={item('plain-b.svg')} />);
    // pad = 8% of 100 = 8
    expect(innerBox(container)).toBe('92 192 18 116');
  });

  it('ignores an empty measured box', () => {
    (SVGElement.prototype as unknown as Record<string, unknown>).getBBox = () => ({ x: 0, y: 0, width: 0, height: 0 });
    const { container } = render(<GearIcon item={item('plain-c.svg', 'hat')} />);
    expect(innerBox(container)).toBe('52 0 96 66');
  });

  it('lets the file choose its crop with data-icon-viewbox', () => {
    (SVGElement.prototype as unknown as Record<string, unknown>).getBBox = () => ({ x: 0, y: 0, width: 50, height: 50 });
    const { container } = render(<GearIcon item={item('declared.svg')} />);
    expect(innerBox(container)).toBe('10 20 30 40');
  });

  it('renders the frame without art', () => {
    const { container } = render(<GearIcon item={item('missing.svg')} />);
    expect(container.querySelector('svg svg')).toBeNull();
  });
});
