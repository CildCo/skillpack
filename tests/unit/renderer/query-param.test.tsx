// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { MemoryRouter, useLocation, useSearchParams } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { useConsumeQueryParam } from '../../../src/renderer/src/hooks/useConsumeQueryParam';

function Probe({ onValue }: { onValue: (value: string | null) => void }) {
  const location = useLocation();
  useConsumeQueryParam('status', onValue);
  return <div data-testid="search">{location.search}</div>;
}

function NavProbe({ onValue }: { onValue: (value: string | null) => void }) {
  const [, setParams] = useSearchParams();
  const location = useLocation();
  useConsumeQueryParam('status', onValue);
  return (
    <>
      <button type="button" onClick={() => setParams({ status: 'drift' })}>
        go
      </button>
      <div data-testid="search">{location.search}</div>
    </>
  );
}

function DualProbe({
  onValue,
}: {
  onValue: (value: string | null, name: string) => void;
}) {
  const location = useLocation();
  useConsumeQueryParam(['all', 'severity'], onValue);
  return <div data-testid="search">{location.search}</div>;
}

describe('useConsumeQueryParam', () => {
  it('consumes the value once and clears the param under StrictMode', async () => {
    const onValue = vi.fn();
    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/skills?status=drift&keep=1']}>
          <Probe onValue={onValue} />
        </MemoryRouter>
      </StrictMode>,
    );
    expect(onValue).toHaveBeenCalledTimes(1);
    expect(onValue).toHaveBeenCalledWith('drift', 'status');
    expect(await screen.findByTestId('search')).toHaveTextContent('?keep=1');
  });

  it('does nothing when the param is absent', () => {
    const onValue = vi.fn();
    render(
      <MemoryRouter initialEntries={['/skills']}>
        <Probe onValue={onValue} />
      </MemoryRouter>,
    );
    expect(onValue).not.toHaveBeenCalled();
    expect(screen.getByTestId('search')).toHaveTextContent('');
  });

  it('consumes again when the same param is set after being cleared', () => {
    const onValue = vi.fn();
    render(
      <MemoryRouter initialEntries={['/skills']}>
        <NavProbe onValue={onValue} />
      </MemoryRouter>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    fireEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(onValue).toHaveBeenCalledTimes(2);
    expect(onValue).toHaveBeenNthCalledWith(1, 'drift', 'status');
    expect(onValue).toHaveBeenNthCalledWith(2, 'drift', 'status');
    expect(screen.getByTestId('search')).toHaveTextContent('');
  });

  it('clears two params consumed on the same render', () => {
    const seen: Array<[string | null, string]> = [];
    render(
      <MemoryRouter initialEntries={['/audit?all=1&severity=high']}>
        <DualProbe
          onValue={(value, name) => {
            seen.push([value, name]);
          }}
        />
      </MemoryRouter>,
    );
    expect(seen).toEqual([
      ['1', 'all'],
      ['high', 'severity'],
    ]);
    expect(screen.getByTestId('search')).toHaveTextContent('');
  });
});
