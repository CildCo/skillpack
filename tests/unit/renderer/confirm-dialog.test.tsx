// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ConfirmDialog } from '../../../src/renderer/src/components/ConfirmDialog';

function dialog(props: { busy?: boolean; onCancel: () => void }) {
  render(
    <ConfirmDialog
      open
      title="Remove skill"
      description="Remove alpha?"
      confirmLabel="Remove"
      cancelLabel="Cancel"
      busy={props.busy}
      onConfirm={() => undefined}
      onCancel={props.onCancel}
    />,
  );
  return screen.getByRole('dialog');
}

describe('ConfirmDialog', () => {
  it('does not cancel while busy', () => {
    const onCancel = vi.fn();
    dialog({ busy: true, onCancel });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('cancels on escape when idle', () => {
    const onCancel = vi.fn();
    dialog({ onCancel });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalled();
  });
});
