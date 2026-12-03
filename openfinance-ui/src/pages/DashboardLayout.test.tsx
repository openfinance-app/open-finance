import { useEffect, useState, type ReactNode } from 'react';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderWithProviders, mockAuthentication } from '@/test/test-utils';
import { GRID_LAYOUT_COLS } from '@/constants/breakpoints';
import DashboardPage from '@/pages/DashboardPage';

interface Item {
  i: string;
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
}
interface GridProps {
  children: ReactNode;
  layouts: Record<string, Item[]>;
  onLayoutChange?: (current: Item[], all: Record<string, Item[]>) => void;
  breakpoint: string;
  onDragStop: (layout: Item[]) => void;
  onResizeStop: (layout: Item[]) => void;
}

const grid = vi.hoisted(() => ({
  current: undefined as GridProps | undefined,
  resize: vi.fn<(width: number) => void>(),
}));
vi.mock('react-grid-layout', async importOriginal => ({
  ...(await importOriginal<typeof import('react-grid-layout')>()),
  useContainerWidth: () => {
    const [width, resize] = useState(1280);
    grid.resize.mockImplementation(resize);
    return { width, mounted: true, containerRef: null };
  },
}));

vi.mock('react-grid-layout/legacy', () => ({
  Responsive: (props: GridProps) => {
    grid.current = props;
    const { children, layouts, onLayoutChange, onDragStop, onResizeStop } = props;
    // A controlled widget may echo equivalent automatic layouts after receiving props.
    useEffect(() => {
      const current = layouts.lg.map(item => ({ ...item }));
      onLayoutChange?.(current, { ...layouts, lg: current });
    }, [layouts, onLayoutChange]);
    return (
      <div>
        <button onClick={() => grid.resize(1024)}>Use tablet layout</button>
        <button onClick={() => onDragStop([])}>Finish empty move</button>
        <button onClick={() => onDragStop(layouts.lg)}>Finish unchanged move</button>
        <button onClick={() => onResizeStop([{ i: 'netWorth', x: 0, y: 1, w: 6, h: 8 }])}>
          Complete card resize
        </button>
        <button onClick={() => onDragStop([{ i: 'new-card', x: 0, y: 20, w: 6, h: 6 }])}>
          Append new card
        </button>
        <button
          onClick={() => {
            onDragStop([{ i: 'netWorth', x: 2, y: 0, w: 4, h: 5 }]);
          }}
        >
          Complete card move
        </button>
        {children}
      </div>
    );
  },
}));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.removeItem('dashboard_period');
  grid.current = undefined;
  mockAuthentication();
});

it('fills every column in each default layout', async () => {
  renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  for (const [breakpoint, cards] of Object.entries(grid.current!.layouts)) {
    const height = Math.max(...cards.map(card => card.y + card.h));
    const width = GRID_LAYOUT_COLS[breakpoint as keyof typeof GRID_LAYOUT_COLS];
    for (let x = 0; x < width; x++) {
      const column = cards
        .filter(card => card.x <= x && x < card.x + card.w)
        .sort((a, b) => a.y - b.y);
      let bottom = 0;
      for (const card of column) {
        expect(card.y, `${breakpoint} column ${x} above ${card.i}`).toBe(bottom);
        bottom += card.h;
      }
      expect(bottom, `${breakpoint} column ${x}`).toBe(height);
    }
  }
});

it('places finance news next to the map and borrowing capacity next to cash flow', async () => {
  renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  for (const [breakpoint, cards] of Object.entries(grid.current!.layouts)) {
    for (const [chartId, companionId] of [
      ['financialMap', 'financeNews'],
      ['cashFlow', 'borrowingCapacity'],
    ]) {
      const chart = cards.find(card => card.i === chartId)!;
      const companion = cards.find(card => card.i === companionId)!;
      if (breakpoint === 'lg' || breakpoint === 'md') {
        expect(companion).toMatchObject({ x: chart.x + chart.w, y: chart.y, h: chart.h });
      } else {
        expect(companion).toMatchObject({ x: chart.x, y: chart.y + chart.h, w: chart.w });
      }
    }
  }
});

it.each(['{broken', 'null', '[]', '{}', '{"lg":{}}', '{"lg":[],"xs":5}'])(
  'recovers safely from malformed saved layout %s',
  async saved => {
    localStorage.setItem('open_finance_dashboard_layouts', saved);
    renderWithProviders(<DashboardPage />);
    await screen.findByRole('button', { name: 'Complete card move' });
    expect(grid.current?.layouts.lg.some(item => item.i === 'netWorth')).toBe(true);
    expect(Array.isArray(grid.current?.layouts.xs)).toBe(true);
  }
);

it('repairs missing and collapsed cards while retaining valid desktop positions', async () => {
  localStorage.setItem(
    'open_finance_dashboard_layouts',
    JSON.stringify({
      lg: [
        { i: 'netWorth', x: 2, y: 3, w: 4, h: 5 },
        { i: 'cashFlow', x: 0, y: 0, w: 1, h: 1 },
      ],
      md: [{ i: 'netWorth', x: 0, y: 0, w: 1, h: 1 }],
    })
  );
  renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  const saved = JSON.parse(localStorage.getItem('open_finance_dashboard_layouts')!);
  expect(saved.lg.find((item: Item) => item.i === 'netWorth')).toMatchObject({
    x: 2,
    y: 3,
    w: 4,
    h: 5,
  });
  expect(saved.lg.find((item: Item) => item.i === 'cashFlow')).toMatchObject({ w: 8, h: 9 });
  expect(saved.lg.length).toBeGreaterThan(10);
  expect(saved.md).toBeUndefined();
  expect(grid.current?.layouts.xs.find(item => item.i === 'netWorth')).toMatchObject({
    x: 0,
    y: 0,
    h: 7,
    minH: 7,
  });
});

it('rebuilds a collapsed non-desktop breakpoint even when the desktop layout is complete', async () => {
  const first = renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  const layout = grid.current!.layouts.lg;
  first.unmount();
  localStorage.setItem(
    'open_finance_dashboard_layouts',
    JSON.stringify({ lg: layout, md: [{ i: 'cashFlow', x: 0, y: 0, w: 1, h: 1 }] })
  );
  renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  expect(JSON.parse(localStorage.getItem('open_finance_dashboard_layouts')!).md).toBeUndefined();
});

it('enforces minimum card dimensions while retaining a usable saved phone layout', async () => {
  const first = renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  const layout = grid.current!.layouts.lg.map(item =>
    item.i === 'netWorth' ? { ...item, w: 2, h: 2 } : item
  );
  first.unmount();
  localStorage.setItem(
    'open_finance_dashboard_layouts',
    JSON.stringify({ lg: layout, xs: [{ i: 'netWorth', x: 0, y: 0, w: 2, h: 3 }] })
  );
  renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  expect(grid.current?.layouts.lg.find(item => item.i === 'netWorth')).toMatchObject({
    w: 3,
    h: 4,
  });
  expect(grid.current?.layouts.xs[0]).toMatchObject({ h: 7, minH: 7, w: 2 });
});

it('ignores empty and unchanged gestures without writing storage', async () => {
  renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  fireEvent.click(screen.getByRole('button', { name: 'Finish empty move' }));
  fireEvent.click(screen.getByRole('button', { name: 'Finish unchanged move' }));
  expect(localStorage.getItem('open_finance_dashboard_layouts')).toBeNull();
});

it('saves resize gestures in their active breakpoint and preserves desktop layout', async () => {
  renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  const original = grid.current!.layouts.lg;
  fireEvent.click(screen.getByRole('button', { name: 'Use tablet layout' }));
  fireEvent.click(screen.getByRole('button', { name: 'Complete card resize' }));
  const saved = JSON.parse(localStorage.getItem('open_finance_dashboard_layouts')!);
  expect(saved.md.find((item: Item) => item.i === 'netWorth')).toMatchObject({ y: 1, w: 6, h: 8 });
  expect(saved.lg).toEqual(original);
});

it('appends a newly available card without discarding existing geometry', async () => {
  renderWithProviders(<DashboardPage />);
  await screen.findByRole('button', { name: 'Complete card move' });
  fireEvent.click(screen.getByRole('button', { name: 'Append new card' }));
  const saved = JSON.parse(localStorage.getItem('open_finance_dashboard_layouts')!);
  expect(saved.lg.find((item: Item) => item.i === 'new-card')).toMatchObject({ y: 20, h: 6 });
  expect(saved.lg.some((item: Item) => item.i === 'netWorth')).toBe(true);
});

it('ignores automatic layout echoes and preserves other cards when saving a completed move', async () => {
  renderWithProviders(<DashboardPage />);
  const move = await screen.findByRole('button', { name: 'Complete card move' });
  expect(localStorage.getItem('open_finance_dashboard_layouts')).toBeNull();
  fireEvent.click(move);
  await waitFor(() => {
    const saved = JSON.parse(localStorage.getItem('open_finance_dashboard_layouts') ?? '{}');
    expect(saved.lg.find((item: Item) => item.i === 'netWorth').x).toBe(2);
    expect(saved.lg.some((item: Item) => item.i === 'cashFlow')).toBe(true);
  });
});
