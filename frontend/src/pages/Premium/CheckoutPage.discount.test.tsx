import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CheckoutPage from './CheckoutPage';
import { premiumApi } from '../../api/premium.api';
import { discountApi } from '../../api/discount.api';

const mockT = (key: string, opts?: any) => opts?.defaultValue || key;
const mockI18n = { language: 'en' };
const mockGetProfile = vi.fn().mockResolvedValue(null);

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: mockT,
    i18n: mockI18n,
  }),
}));

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    getProfile: mockGetProfile,
  }),
}));

describe('CheckoutPage — Discount Code, 0-VND Activation & Yearly Savings', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    mockGetProfile.mockClear();
    vi.spyOn(premiumApi, 'getPlans').mockResolvedValue([
      {
        id: 'plan-m',
        code: 'premium_monthly',
        name: 'Premium Monthly',
        description: '',
        planType: 'premium',
        price: 59000,
        currency: 'VND',
        billingInterval: 'monthly',
        durationMonths: 1,
        isActive: true,
        features: [],
      },
      {
        id: 'plan-y',
        code: 'premium_yearly',
        name: 'Premium Yearly',
        description: '',
        planType: 'premium',
        price: 590000,
        currency: 'VND',
        billingInterval: 'yearly',
        durationMonths: 12,
        isActive: true,
        features: [],
      },
    ]);
  });

  it('does not fetch or recommend public discounts and validates manual code', async () => {
    const availSpy = vi.spyOn(discountApi, 'getAvailableDiscounts');
    vi.spyOn(discountApi, 'validateCode').mockResolvedValue({
      valid: true,
      discountId: 'disc-1',
      code: 'SAVE20',
      description: '20% off',
      discountType: 'percentage',
      discountValue: 20,
      originalAmount: 59000,
      discountAmount: 11800,
      finalAmount: 47200,
      currency: 'VND',
      planCode: 'premium_monthly',
    });

    render(
      <MemoryRouter initialEntries={['/premium/checkout?interval=monthly']}>
        <CheckoutPage />
      </MemoryRouter>,
    );

    const input = await screen.findByLabelText('Discount code');
    expect(availSpy).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: 'save20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() => {
      expect(screen.getAllByText(/SAVE20/).length).toBeGreaterThan(0);
      expect(screen.getByText(/47\.200 ₫|47,200 ₫/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    });
  });

  it('activates Premium immediately without payment when finalAmount is 0 VND', async () => {
    vi.spyOn(discountApi, 'validateCode').mockResolvedValue({
      valid: true,
      discountId: 'disc-free',
      code: 'VIP100',
      description: '100% off exclusive',
      discountType: 'percentage',
      discountValue: 100,
      originalAmount: 59000,
      discountAmount: 59000,
      finalAmount: 0,
      currency: 'VND',
      planCode: 'premium_monthly',
    });

    const checkoutSpy = vi.spyOn(premiumApi, 'checkout').mockResolvedValue({
      activatedImmediately: true,
      payment: {
        id: 'pay-free-1',
        userId: 'user-1',
        planId: 'plan-m',
        billingInterval: 'monthly',
        provider: 'momo',
        status: 'Succeeded',
        amount: 0,
        originalAmount: 59000,
        discountAmount: 59000,
        discountCode: 'VIP100',
        currency: 'VND',
        referenceCode: 'RESFREE001',
        createdAt: new Date().toISOString(),
      },
      plan: {
        id: 'plan-m',
        code: 'premium_monthly',
        name: 'Premium Monthly',
        description: '',
        planType: 'premium',
        price: 59000,
        currency: 'VND',
        billingInterval: 'monthly',
        durationMonths: 1,
        isActive: true,
        features: [],
      },
      billingInterval: 'monthly',
    });

    render(
      <MemoryRouter initialEntries={['/premium/checkout?interval=monthly']}>
        <CheckoutPage />
      </MemoryRouter>,
    );

    const input = await screen.findByLabelText('Discount code');
    fireEvent.change(input, { target: { value: 'VIP100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    const claimBtn = await screen.findByRole('button', { name: 'Claim Premium Now (0 ₫)' });
    expect(screen.getByText('No payment required')).toBeTruthy();

    fireEvent.click(claimBtn);

    await waitFor(() => {
      expect(checkoutSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          billingInterval: 'monthly',
          discountCode: 'VIP100',
        }),
      );
      expect(mockGetProfile).toHaveBeenCalled();
      expect(screen.getByText('Premium Activated — Welcome to Premium!')).toBeTruthy();
    });
  });

  it('shows 12-month original price (708,000) minus 17% annual savings (118,000) = 590,000 for yearly plan', async () => {
    render(
      <MemoryRouter initialEntries={['/premium/checkout?interval=yearly']}>
        <CheckoutPage />
      </MemoryRouter>,
    );

    await waitFor(() => {
      expect(screen.getByText(/708\.000 ₫|708,000 ₫/)).toBeTruthy();
      expect(screen.getByText(/-118\.000 ₫|-118,000 ₫/)).toBeTruthy();
      expect(screen.getAllByText(/590\.000 ₫|590,000 ₫/).length).toBeGreaterThan(0);
    });
  });

  it('shows server error message when discount code is invalid', async () => {
    vi.spyOn(discountApi, 'validateCode').mockRejectedValue({
      response: { data: { message: 'This discount code has expired' } },
    });

    render(
      <MemoryRouter initialEntries={['/premium/checkout?interval=monthly']}>
        <CheckoutPage />
      </MemoryRouter>,
    );

    const input = await screen.findByLabelText('Discount code');
    fireEvent.change(input, { target: { value: 'EXPIRED' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('This discount code has expired');
  });

  it('displays MoMo as the only payment option with no VietQR or VNPay choices', async () => {
    render(
      <MemoryRouter initialEntries={['/premium/checkout?interval=monthly']}>
        <CheckoutPage />
      </MemoryRouter>,
    );

    await screen.findByLabelText('Discount code');
    expect(screen.getAllByText('checkout.momoTitle').length).toBeGreaterThan(0);
    expect(screen.queryByText('checkout.vnpayTitle')).toBeNull();
    expect(screen.queryByText('checkout.vietqrTitle')).toBeNull();
  });
});
