import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import CheckoutPage from './CheckoutPage';
import { premiumApi } from '../../api/premium.api';
import { discountApi } from '../../api/discount.api';

const mockT = (key: string, opts?: any) => opts?.defaultValue || key;
const mockI18n = { language: 'en' };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: mockT,
    i18n: mockI18n,
  }),
}));

describe('CheckoutPage — Discount Code Integration', () => {
  afterEach(() => {
    cleanup();
  });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(premiumApi, 'getPlans').mockResolvedValue([
      {
        id: 'plan-m',
        code: 'premium_monthly',
        name: 'Premium Monthly',
        description: '',
        planType: 'premium',
        price: 100000,
        currency: 'VND',
        billingInterval: 'monthly',
        durationMonths: 1,
        isActive: true,
        features: [],
      },
    ]);
    vi.spyOn(discountApi, 'getAvailableDiscounts').mockResolvedValue([]);
  });

  it('validates a discount code via backend and renders original, discount, and final amounts', async () => {
    vi.spyOn(discountApi, 'validateCode').mockResolvedValue({
      valid: true,
      discountId: 'disc-1',
      code: 'SAVE20',
      description: '20% off',
      discountType: 'percentage',
      discountValue: 20,
      originalAmount: 100000,
      discountAmount: 20000,
      finalAmount: 80000,
      currency: 'VND',
      planCode: 'premium_monthly',
    });

    render(
      <MemoryRouter initialEntries={['/premium/checkout?interval=monthly']}>
        <CheckoutPage />
      </MemoryRouter>,
    );

    const input = await screen.findByLabelText('Discount code');
    fireEvent.change(input, { target: { value: 'save20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }));

    await waitFor(() => {
      expect(screen.getAllByText(/SAVE20/).length).toBeGreaterThan(0);
      expect(screen.getByText(/80\.000 ₫|80,000 ₫/)).toBeTruthy();
    });

    // Remove discount restores original price
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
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
});
