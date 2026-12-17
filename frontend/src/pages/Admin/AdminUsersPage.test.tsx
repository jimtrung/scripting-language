import '@testing-library/jest-dom/vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import AdminUsersPage from './AdminUsersPage';
import { adminApi } from '../../api/admin.api';

const notifyMock = vi.fn();
const tMock = (key: string) => key;
const i18nMock = { language: 'vi' };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: tMock,
    i18n: i18nMock,
  }),
}));

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({
    user: { id: 'admin-1', username: 'rootadmin', role: 'admin' },
    profile: { userId: 'admin-1' },
  }),
}));

vi.mock('./components/AdminToast', () => ({
  useAdminToast: () => ({ notify: notifyMock }),
}));

vi.mock('../../api/admin.api', () => ({
  adminApi: {
    getUsers: vi.fn(),
    changeUserRole: vi.fn(),
    updateUserRole: vi.fn(),
    grantUserPremium: vi.fn(),
    revokeUserPremium: vi.fn(),
    deleteUser: vi.fn(),
  },
}));

describe('AdminUsersPage - Change Role', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(adminApi.getUsers).mockResolvedValue([
      {
        id: 'admin-1',
        username: 'rootadmin',
        email: 'admin@example.com',
        role: 'admin',
        is_verified: true,
        is_premium: false,
      },
      {
        id: 'user-2',
        username: 'alice',
        email: 'alice@example.com',
        role: 'listener',
        is_verified: true,
        is_premium: false,
      },
    ]);
    vi.mocked(adminApi.changeUserRole).mockResolvedValue({
      id: 'user-2',
      username: 'alice',
      role: 'moderator',
      previous_role: 'listener',
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('disables role change for self and changes another user role via PATCH endpoint', async () => {
    render(<AdminUsersPage />);

    await waitFor(() => {
      expect(screen.getByText('alice')).toBeInTheDocument();
    });

    const changeRoleButtons = screen.getAllByRole('button', { name: 'admin.users.changeRole' });
    expect(changeRoleButtons).toHaveLength(2);
    expect(changeRoleButtons[0]).toBeDisabled();
    expect(changeRoleButtons[1]).toBeEnabled();

    fireEvent.click(changeRoleButtons[1]);

    const roleSelect = screen.getByLabelText('admin.users.newRole') as HTMLSelectElement;
    expect(roleSelect.value).toBe('listener');

    const submitBtn = screen.getByRole('button', { name: 'admin.users.confirmRoleChange' });
    expect(submitBtn).toBeDisabled();

    fireEvent.change(roleSelect, { target: { value: 'moderator' } });
    expect(submitBtn).toBeEnabled();

    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(adminApi.changeUserRole).toHaveBeenCalledWith('user-2', 'moderator');
    });
    expect(notifyMock).toHaveBeenCalledWith('admin.users.roleChangeSuccess', 'success');
    expect(adminApi.getUsers).toHaveBeenCalledTimes(2);
  });
});
