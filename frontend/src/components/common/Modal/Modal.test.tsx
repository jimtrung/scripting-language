import { useState } from 'react';
import { afterEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import Modal from './Modal';

afterEach(() => {
  cleanup();
});

describe('Modal', () => {
  it('keeps focus on an input when typing causes a re-render with an inline onClose handler', () => {
    const TestHarness = () => {
      const [isOpen, setIsOpen] = useState(true);
      const [name, setName] = useState('');

      return (
        <Modal
          isOpen={isOpen}
          onClose={() => setIsOpen(false)}
          title="Edit Profile"
        >
          <input
            aria-label="Display name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Modal>
      );
    };

    render(<TestHarness />);

    const closeBtn = screen.getByRole('button', { name: 'Close dialog' });
    expect(document.activeElement).toBe(closeBtn);

    const input = screen.getByLabelText('Display name') as HTMLInputElement;
    input.focus();
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: 'A' } });
    expect(input.value).toBe('A');
    expect(document.activeElement).toBe(input);

    fireEvent.change(input, { target: { value: 'Ab' } });
    expect(input.value).toBe('Ab');
    expect(document.activeElement).toBe(input);
  });

  it('calls the latest onClose when Escape is pressed', () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={onClose} title="Edit Profile">
        <p>Body</p>
      </Modal>
    );

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
