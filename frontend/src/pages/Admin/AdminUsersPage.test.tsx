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

describe('AdminUsersPage - Edit User Role', () => {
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
    vi.mocked(adminApi.updateUserRole).mockResolvedValue({
      id: 'user-2',
      username: 'alice',
      role: 'moderator',
      is_verified: true,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('disables role select for self and updates another user role via Edit modal', async () => {
    render(<AdminUsersPage />);

    await waitFor(() => {
      expect(screen.getByText('alice')).toBeInTheDocument();
    });

    const editButtons = screen.getAllByRole('button', { name: 'admin.common.edit' });
    expect(editButtons).toHaveLength(2);

    // Self edit: role select should be disabled
    fireEvent.click(editButtons[0]);
    const selfRoleSelect = screen.getByLabelText('admin.users.colRole') as HTMLSelectElement;
    expect(selfRoleSelect).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'admin.common.cancel' }));

    // Another user edit: role select enabled and saves via updateUserRole
    fireEvent.click(editButtons[1]);
    const roleSelect = screen.getByLabelText('admin.users.colRole') as HTMLSelectElement;
    expect(roleSelect).toBeEnabled();
    expect(roleSelect.value).toBe('listener');

    fireEvent.change(roleSelect, { target: { value: 'moderator' } });
    fireEvent.click(screen.getByRole('button', { name: 'admin.users.saveChanges' }));

    await waitFor(() => {
      expect(adminApi.updateUserRole).toHaveBeenCalledWith('user-2', 'moderator', true);
    });
    expect(notifyMock).toHaveBeenCalledWith('admin.users.updateSuccess', 'success');
    expect(adminApi.getUsers).toHaveBeenCalledTimes(2);
  });
});
