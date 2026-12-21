import { createRef } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, act, cleanup } from '@testing-library/react';
import { TurnstileWidget, type TurnstileWidgetHandle } from './TurnstileWidget';
import { resetTurnstileConfigCache } from '../../../services/turnstile.service';
import { authApi } from '../../../api/auth.api';

vi.mock('../../../api/auth.api', () => ({
  authApi: {
    getCaptchaConfig: vi.fn(),
  },
}));

describe('TurnstileWidget', () => {
  let renderedOptions: any = null;
  const mockRender = vi.fn((_container: any, options: any) => {
    renderedOptions = options;
    return 'widget-id-1';
  });
  const mockReset = vi.fn();
  const mockRemove = vi.fn();

  beforeEach(() => {
    renderedOptions = null;
    vi.clearAllMocks();
    resetTurnstileConfigCache();
    window.turnstile = {
      render: mockRender,
      reset: mockReset,
      remove: mockRemove,
      getResponse: vi.fn(),
    };
  });

  afterEach(() => {
    cleanup();
    delete window.turnstile;
    resetTurnstileConfigCache();
  });

  it('renders nothing when Turnstile is disabled on backend', async () => {
    vi.mocked(authApi.getCaptchaConfig).mockResolvedValue({
      enabled: false,
      provider: 'none',
      siteKey: '',
    });
    const onTokenChange = vi.fn();
    const onAvailabilityChange = vi.fn();

    const { container } = render(
      <TurnstileWidget
        action="signup"
        onTokenChange={onTokenChange}
        onAvailabilityChange={onAvailabilityChange}
      />,
    );

    await waitFor(() => {
      expect(onAvailabilityChange).toHaveBeenCalledWith(false);
    });
    expect(container.firstChild).toBeNull();
    expect(mockRender).not.toHaveBeenCalled();
  });

  it('renders widget, emits token on completion, resets on expiry and imperative reset', async () => {
    vi.mocked(authApi.getCaptchaConfig).mockResolvedValue({
      enabled: true,
      provider: 'turnstile',
      siteKey: '0x4AAAAAAG6FJtuK5DslIr8q',
    });
    const onTokenChange = vi.fn();
    const ref = createRef<TurnstileWidgetHandle>();

    render(
      <TurnstileWidget
        ref={ref}
        action="signup"
        onTokenChange={onTokenChange}
      />,
    );

    await waitFor(() => {
      expect(mockRender).toHaveBeenCalledTimes(1);
    });
    expect(renderedOptions.sitekey).toBe('0x4AAAAAAG6FJtuK5DslIr8q');
    expect(renderedOptions.action).toBe('signup');

    act(() => {
      renderedOptions.callback('valid-turnstile-token-abc');
    });
    expect(onTokenChange).toHaveBeenCalledWith('valid-turnstile-token-abc');
    expect(ref.current?.getToken()).toBe('valid-turnstile-token-abc');

    // Expiry clears token and triggers auto-refresh reset
    act(() => {
      renderedOptions['expired-callback']();
    });
    expect(onTokenChange).toHaveBeenCalledWith(null);
    expect(mockReset).toHaveBeenCalledWith('widget-id-1');

    // Imperative reset (e.g. after failed form submission)
    act(() => {
      ref.current?.reset();
    });
    expect(mockReset).toHaveBeenCalledTimes(2);
  });

  it('shows accessible error message on Turnstile error callback', async () => {
    vi.mocked(authApi.getCaptchaConfig).mockResolvedValue({
      enabled: true,
      provider: 'turnstile',
      siteKey: '0x4AAAAAAG6FJtuK5DslIr8q',
    });
    const onTokenChange = vi.fn();

    render(<TurnstileWidget action="login" onTokenChange={onTokenChange} />);

    await waitFor(() => {
      expect(mockRender).toHaveBeenCalledTimes(1);
    });

    act(() => {
      renderedOptions['error-callback']('300010');
    });

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/failed to load/i);
    expect(onTokenChange).toHaveBeenCalledWith(null);
  });
});
