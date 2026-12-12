import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import TwoFactorSecurityCard from './TwoFactorSecurityCard';
import { authApi } from '../../api/auth.api';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts?.count !== undefined ? `${key}:${opts.count}` : key,
  }),
}));

vi.mock('../../api/auth.api', () => ({
  authApi: {
    getTwoFactorStatus: vi.fn(),
    beginTwoFactorSetup: vi.fn(),
    verifyTwoFactorSetup: vi.fn(),
    regenerateRecoveryCodes: vi.fn(),
    disableTwoFactor: vi.fn(),
  },
}));

describe('TwoFactorSecurityCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('completes the full 2FA enable flow, hides secret after activation, and displays 10 recovery codes once', async () => {
    const recoveryCodes = Array.from({ length: 10 }, (_, i) => `AAAAA-0000${i}`);
    vi.mocked(authApi.getTwoFactorStatus).mockResolvedValue({
      enabled: false,
      confirmedAt: null,
      enrolledAt: null,
      remainingRecoveryCodes: 0,
      hasPassword: true,
    });
    vi.mocked(authApi.beginTwoFactorSetup).mockResolvedValue({
      secret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      manualEntryKey: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      otpauthUri: 'otpauth://totp/Resonance:alice@example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
      qrCodeDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      qrCodeUrl: 'data:image/png;base64,iVBORw0KGgo=',
    });
    vi.mocked(authApi.verifyTwoFactorSetup).mockResolvedValue({
      enabled: true,
      recoveryCodes,
      remainingRecoveryCodes: 10,
    });

    render(<TwoFactorSecurityCard />);

    await waitFor(() => {
      expect(screen.getByText('security.statusDisabled')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'security.enable2fa' }));

    await waitFor(() => {
      expect(screen.getByTestId('2fa-setup-panel')).toBeInTheDocument();
    });

    const qrImg = screen.getByAltText('Two-Factor Authentication QR Code');
    expect(qrImg).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
    expect(screen.getByTestId('2fa-manual-secret')).toHaveTextContent(
      'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP',
    );

    const codeInput = screen.getByLabelText('security.setupStep2Title');
    fireEvent.change(codeInput, { target: { value: '123456' } });
    fireEvent.click(screen.getByRole('button', { name: 'security.verifyAndActivate' }));

    await waitFor(() => {
      expect(screen.getByTestId('2fa-recovery-codes')).toBeInTheDocument();
    });

    // Secret must no longer be visible after activation
    expect(screen.queryByTestId('2fa-setup-panel')).not.toBeInTheDocument();
    expect(screen.queryByText('JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP')).not.toBeInTheDocument();

    // All 10 recovery codes displayed with copy & download actions
    for (const code of recoveryCodes) {
      expect(screen.getByText(code)).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'security.copyAllCodes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'security.downloadCodes' })).toBeInTheDocument();
    expect(screen.getByText('security.statusEnabled')).toBeInTheDocument();
  });

  it('supports disabling 2FA with password and OTP confirmation', async () => {
    vi.mocked(authApi.getTwoFactorStatus).mockResolvedValue({
      enabled: true,
      confirmedAt: '2026-12-12T00:00:00Z',
      enrolledAt: '2026-12-12T00:00:00Z',
      remainingRecoveryCodes: 10,
      hasPassword: true,
    });
    vi.mocked(authApi.disableTwoFactor).mockResolvedValue({
      disabled: true,
      enabled: false,
    });

    render(<TwoFactorSecurityCard />);

    await waitFor(() => {
      expect(screen.getByText('security.statusEnabled')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'security.disable2fa' }));
    expect(screen.getByTestId('2fa-disable-panel')).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('security.currentPassword'), {
      target: { value: 'StrongPass123!' },
    });
    fireEvent.change(screen.getByLabelText('security.authenticatorCodeLabel'), {
      target: { value: '654321' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'security.confirmDisable' }));

    await waitFor(() => {
      expect(authApi.disableTwoFactor).toHaveBeenCalledWith({
        password: 'StrongPass123!',
        code: '654321',
      });
      expect(screen.getByText('security.statusDisabled')).toBeInTheDocument();
    });
  });
});
