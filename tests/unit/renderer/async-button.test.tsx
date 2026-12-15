// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AsyncButton } from '../../../src/renderer/src/components/AsyncButton';

describe('AsyncButton', () => {
  it('is disabled and busy while loading', () => {
    const onClick = vi.fn();
    render(
      <AsyncButton busy onClick={onClick}>
        Save
      </AsyncButton>,
    );
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('fires when not busy', () => {
    const onClick = vi.fn();
    render(<AsyncButton onClick={onClick}>Save</AsyncButton>);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute(
      'aria-busy',
    );
  });
});
