// What every twin owes a person who cannot, or does not want to, use the picture: the same things as a list of
// buttons, an unknown state as a dash, and no money moving on screen.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import FloorTwin from '@/components/floor3d/FloorTwin';
import StayTwin from '@/components/stay3d/StayTwin';
import ShelfTwin from '@/components/shelves/ShelfTwin';
import RideTwin from '@/components/ride3d/RideTwin';
import FuelTwin from '@/components/fuel3d/FuelTwin';
import { forecourtOf, pumpsFrom, tanksFrom } from '@/components/fuel3d/fuelModel';
import { sceneForecourt } from '@/components/fuel3d/fuelSupport';
import { routeBoard } from '@/components/ride3d/rideModel';
import { sceneRoutes } from '@/components/ride3d/rideSupport';
import { layoutScene } from '@/components/floor3d/floorTwinModel';
import { savedLayoutOf } from '@/components/floor3d/savedLayout';
import { buildingOf } from '@/components/stay3d/stayTwinModel';
import { layoutAisles } from '@/components/shelves/shelfModel';
import { sceneShelves } from '@/components/shelves/shelvesSupport';

afterEach(cleanup);

describe('the keyboard and screen-reader list beside each twin', () => {
  it('floor: every table is a button, an unknown status is said as unknown', () => {
    const tables = [
      { id: 't1', label: 'Table 1', metadata: {}, currentTab: null },
      { id: 't2', label: 'Table 2', metadata: {}, currentTab: { status: 'SOMETHING_NEW' } },
    ];
    const onSelect = vi.fn();
    render(<FloorTwin scene={layoutScene(tables, savedLayoutOf)} selectedId="t1" onSelect={onSelect} />);
    const list = screen.getByTestId('floor-3d-list');
    expect(list).toHaveTextContent('The tables as a list (2)');
    fireEvent.click(screen.getByRole('button', { name: 'Table 2, status unknown', hidden: true }));
    expect(onSelect).toHaveBeenCalledWith('t2');
    expect(screen.getByRole('button', { name: /^Table 1, free$/i, hidden: true })).toHaveAttribute('aria-pressed', 'true');
  });

  it('building: every room is a button, a room with no status is not read as vacant', () => {
    const rooms = [{ id: 'r1', roomNumber: '101', floor: 1, status: 'AVAILABLE' }, { id: 'r2', roomNumber: '102', floor: 1 }];
    const onSelect = vi.fn();
    render(<StayTwin building={buildingOf(rooms)} onSelect={onSelect} />);
    expect(screen.getByRole('button', { name: 'Room 101, vacant', hidden: true })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Room 102, status unknown', hidden: true }));
    expect(onSelect).toHaveBeenCalledWith('r2');
  });

  it('shelves: every product is a button, untracked stock is said as not tracked, never zero', () => {
    const products = [
      { id: 'p1', name: 'Rice', isActive: true, stockQty: 12, stockLevel: 'OK' },
      { id: 'p2', name: 'Soap', isActive: true, stockQty: null, stockLevel: 'UNTRACKED' },
    ];
    const onSelect = vi.fn();
    render(<ShelfTwin scene={sceneShelves(layoutAisles(products, []).aisles)} onSelect={onSelect} />);
    fireEvent.click(screen.getByRole('button', { name: 'Soap, Stock not tracked', hidden: true }));
    expect(onSelect).toHaveBeenCalledWith('p2');
    expect(screen.getByTestId('shelf-3d-list')).not.toHaveTextContent(/\b0 in stock/);
  });

  it('vehicles: every vehicle is a button, one on the road is said as position not shared, never as on time', () => {
    const trips = [
      { id: 'v1', routeName: 'X', origin: 'Accra', destination: 'Kumasi', departureAt: '2026-12-15T14:00:00', status: 'SCHEDULED', vehicle: { licensePlate: 'GR-1', capacity: 40 }, _count: { seats: 12 } },
      { id: 'v2', routeName: 'X', origin: 'Accra', destination: 'Kumasi', departureAt: '2026-12-15T15:00:00', status: 'DEPARTED', vehicle: { licensePlate: 'GR-2' } },
    ];
    const board = routeBoard(trips, new Date('2026-12-15T10:00:00').getTime());
    const onSelect = vi.fn();
    render(<RideTwin board={board} scene={sceneRoutes(board)} onSelect={onSelect} />);
    expect(screen.getByTestId('ride-3d-list')).toHaveTextContent('The vehicles as a list (2)');
    fireEvent.click(screen.getByRole('button', { name: /^GR-2, on the road, position not shared, departs 15:00, seats not known$/i, hidden: true }));
    expect(onSelect).toHaveBeenCalledWith('v2');
    expect(screen.getByTestId('ride-3d-list')).not.toHaveTextContent(/on time/i);
  });

  it('forecourt: every pump and tank is a button; no state is not idle, no reading is not an empty tank', () => {
    const fc = forecourtOf({
      pumps: pumpsFrom({ pumps: [{ pumpId: 'p1', number: 1, state: 'IDLE' }, { pumpId: 'p2', number: 2 }] }),
      tanks: tanksFrom({ tanks: [{ tankId: 't1', label: 'Tank 1', grade: 'Diesel', capacityL: 1000 }] }),
    });
    const onSelect = vi.fn();
    render(<FuelTwin forecourt={fc} scene={sceneForecourt(fc)} onSelect={onSelect} />);
    expect(screen.getByTestId('fuel-3d-list')).toHaveTextContent('The pumps and tanks as a list (3)');
    fireEvent.click(screen.getByRole('button', { name: 'Pump 2, state not known', hidden: true }));
    expect(onSelect).toHaveBeenCalledWith('p2');
    expect(screen.getByRole('button', { name: 'Tank 1, Diesel, level not known', hidden: true })).toBeInTheDocument();
    expect(screen.getByTestId('fuel-3d-list')).not.toHaveTextContent(/\b0 L\b|empty/i);
  });
});

const here = resolve(__dirname, '..');
const walk = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? walk(p) : [p];
});
const twinSources = ['stage', 'components/floor3d', 'components/stay3d', 'components/shelves', 'components/ride3d', 'components/fuel3d']
  .flatMap((d) => walk(join(here, d)))
  // The flat 2D plans are plain pages and may show a price; the picture and its wrappers may not.
  .filter((p) => /\.(jsx?|css)$/.test(p) && !/\.test\./.test(p) && !/[\\/]Flat[A-Za-z0-9]*\.jsx$/.test(p));

describe('a twin never shows money moving, and never downloads a model', () => {
  it('has no coin, parcel or payment drawn or animated, and no money fields read, in any twin source', () => {
    const hits = [];
    twinSources.forEach((p) => {
      const text = readFileSync(p, 'utf8');
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      if (/\b(coin|parcel|banknote|cedi|usdc|priceGhs|amountGhs|lineTotal|payment)\b/i.test(code)) hits.push(p.replace(here, ''));
    });
    expect(hits).toEqual([]);
  });

  it('loads no model, texture or environment file from anywhere', () => {
    const hits = [];
    twinSources.forEach((p) => {
      const code = readFileSync(p, 'utf8');
      if (/useGLTF|GLTFLoader|useTexture|TextureLoader|RGBELoader|useFBX|OBJLoader|\.glb|\.gltf|\.hdr\b|files=/.test(code.replace(/^\s*\*.*$/gm, '').replace(/^\s*\/\/.*$/gm, ''))) hits.push(p.replace(here, ''));
    });
    expect(hits).toEqual([]);
  });

  it('keeps every three.js import inside the lazy scene files, never in a twin wrapper or a page', () => {
    const eager = twinSources.filter((p) => /\/(FloorTwin|StayTwin|ShelfTwin|RideTwin|RideRouteBoard|FuelTwin|ForecourtCard|StageGate|Flat2D|TwinList|TwinBoundary)\.jsx$|Support\.js$|Model\.js$|index\.js$/.test(p));
    const hits = eager.filter((p) => /from '(three|@react-three\/[a-z-]+)'/.test(readFileSync(p, 'utf8'))).map((p) => p.replace(here, ''));
    expect(hits).toEqual([]);
  });
});
