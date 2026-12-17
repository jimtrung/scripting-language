import jwt from 'jsonwebtoken';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import { sequelize } from '../database/orm';
import { User, UserPermission } from '../database/models';
import { AdminService } from './admin.service';
import { AdminController } from './admin.controller';
import { getJwtSecret, getJwtIssuer, getJwtAudience } from '../auth/jwt-auth.guard';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ADMIN_ID = '11111111-1111-4111-8111-222222222222';
const TARGET_USER_ID = '22222222-2222-4222-8222-222222222222';

function makeAuthReq(userId, role) {
  const token = jwt.sign({ sub: userId, role }, getJwtSecret(), {
    algorithm: 'HS256',
    issuer: getJwtIssuer(),
    audience: getJwtAudience(),
    expiresIn: '1h',
  });
  return { headers: { authorization: `Bearer ${token}` }, ip: '127.0.0.1' };
}

function mockTransaction() {
  return jest
    .spyOn(sequelize, 'transaction')
    .mockImplementation(async (callback) => callback({ LOCK: { UPDATE: 'UPDATE' } }));
}

describe('Admin User Role Management', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('AdminService.updateUserRole', () => {
    it('changes a user role, invalidates RBAC cache, and returns previous_role', async () => {
      mockTransaction();
      const rbacService = { invalidateUserPermissions: jest.fn().mockResolvedValue(undefined) };
      const service = new AdminService(rbacService);

      const userMock = {
        id: TARGET_USER_ID,
        username: 'alice',
        email: 'alice@example.com',
        role: 'listener',
        is_verified: true,
        update: jest.fn().mockImplementation(async (patch) => ({
          get: () => ({
            id: TARGET_USER_ID,
            username: 'alice',
            email: 'alice@example.com',
            role: patch.role ?? 'listener',
            is_verified: true,
          }),
        })),
      };

      jest.spyOn(User, 'findByPk').mockResolvedValue(userMock);

      const result = await service.updateUserRole(
        TARGET_USER_ID,
        { role: 'artist' },
        { actorId: ADMIN_ID },
      );

      expect(userMock.update).toHaveBeenCalledWith(
        expect.objectContaining({ role: 'artist' }),
        expect.any(Object),
      );
      expect(rbacService.invalidateUserPermissions).toHaveBeenCalledWith(TARGET_USER_ID);
      expect(result).toEqual(
        expect.objectContaining({
          id: TARGET_USER_ID,
          role: 'artist',
          previous_role: 'listener',
        }),
      );
    });

    it('clears moderator permission overrides when demoting a moderator', async () => {
      mockTransaction();
      const rbacService = { invalidateUserPermissions: jest.fn().mockResolvedValue(undefined) };
      const service = new AdminService(rbacService);

      const userMock = {
        id: TARGET_USER_ID,
        username: 'moduser',
        role: 'moderator',
        update: jest.fn().mockResolvedValue({
          get: () => ({ id: TARGET_USER_ID, username: 'moduser', role: 'listener' }),
        }),
      };

      jest.spyOn(User, 'findByPk').mockResolvedValue(userMock);
      const destroySpy = jest.spyOn(UserPermission, 'destroy').mockResolvedValue(2);

      const result = await service.updateUserRole(
        TARGET_USER_ID,
        { role: 'listener' },
        { actorId: ADMIN_ID },
      );

      expect(destroySpy).toHaveBeenCalledWith(
        expect.objectContaining({ where: { user_id: TARGET_USER_ID } }),
      );
      expect(rbacService.invalidateUserPermissions).toHaveBeenCalledWith(TARGET_USER_ID);
      expect(result.previous_role).toBe('moderator');
      expect(result.role).toBe('listener');
    });

    it('rejects invalid roles with BadRequestException', async () => {
      const service = new AdminService({ invalidateUserPermissions: jest.fn() });
      await expect(
        service.updateUserRole(TARGET_USER_ID, { role: 'superadmin' }, { actorId: ADMIN_ID }),
      ).rejects.toThrow(BadRequestException);
    });

    it('rejects invalid UUID with NotFoundException', async () => {
      const service = new AdminService({ invalidateUserPermissions: jest.fn() });
      await expect(
        service.updateUserRole('not-a-uuid', { role: 'artist' }, { actorId: ADMIN_ID }),
      ).rejects.toThrow(NotFoundException);
    });

    it('prevents an admin from changing their own role', async () => {
      const service = new AdminService({ invalidateUserPermissions: jest.fn() });
      jest.spyOn(User, 'findByPk').mockResolvedValue({
        id: ADMIN_ID,
        username: 'rootadmin',
        role: 'admin',
      });

      await expect(
        service.updateUserRole(ADMIN_ID, { role: 'listener' }, { actorId: ADMIN_ID }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('prevents demoting the last remaining administrator', async () => {
      const service = new AdminService({ invalidateUserPermissions: jest.fn() });
      jest.spyOn(User, 'findByPk').mockResolvedValue({
        id: OTHER_ADMIN_ID,
        username: 'onlyadmin',
        role: 'admin',
      });
      jest.spyOn(User, 'count').mockResolvedValue(1);

      await expect(
        service.updateUserRole(OTHER_ADMIN_ID, { role: 'moderator' }, { actorId: ADMIN_ID }),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows demoting an admin when multiple administrators exist', async () => {
      mockTransaction();
      const rbacService = { invalidateUserPermissions: jest.fn().mockResolvedValue(undefined) };
      const service = new AdminService(rbacService);
      const userMock = {
        id: OTHER_ADMIN_ID,
        username: 'secondadmin',
        role: 'admin',
        update: jest.fn().mockResolvedValue({
          get: () => ({ id: OTHER_ADMIN_ID, username: 'secondadmin', role: 'moderator' }),
        }),
      };

      jest.spyOn(User, 'findByPk').mockResolvedValue(userMock);
      jest.spyOn(User, 'count').mockResolvedValue(2);

      const result = await service.updateUserRole(
        OTHER_ADMIN_ID,
        { role: 'moderator' },
        { actorId: ADMIN_ID },
      );

      expect(result.role).toBe('moderator');
      expect(result.previous_role).toBe('admin');
      expect(rbacService.invalidateUserPermissions).toHaveBeenCalledWith(OTHER_ADMIN_ID);
    });
  });

  describe('AdminController.patchUserRole', () => {
    it('rejects non-admin callers with ForbiddenException', async () => {
      jest.spyOn(User, 'findByPk').mockResolvedValue({ role: 'moderator', is_suspended: false });
      const ctrl = new AdminController(
        { updateUserRole: jest.fn() },
        { recordAuditLog: jest.fn().mockResolvedValue(undefined) },
      );

      await expect(
        ctrl.patchUserRole(
          TARGET_USER_ID,
          { role: 'artist' },
          makeAuthReq(TARGET_USER_ID, 'moderator'),
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects missing role with 400 HttpException', async () => {
      jest.spyOn(User, 'findByPk').mockResolvedValue({ role: 'admin', is_suspended: false });
      const ctrl = new AdminController(
        { updateUserRole: jest.fn() },
        { recordAuditLog: jest.fn().mockResolvedValue(undefined) },
      );

      await expect(
        ctrl.patchUserRole(TARGET_USER_ID, {}, makeAuthReq(ADMIN_ID, 'admin')),
      ).rejects.toThrow(HttpException);
    });

    it('updates role and records audit log with previousRole and role', async () => {
      jest.spyOn(User, 'findByPk').mockResolvedValue({ role: 'admin', is_suspended: false });
      const adminService = {
        updateUserRole: jest.fn().mockResolvedValue({
          id: TARGET_USER_ID,
          role: 'moderator',
          previous_role: 'listener',
        }),
      };
      const analyticsService = {
        recordAuditLog: jest.fn().mockResolvedValue(undefined),
      };
      const ctrl = new AdminController(adminService, analyticsService);

      const res = await ctrl.patchUserRole(
        TARGET_USER_ID,
        { role: 'moderator' },
        makeAuthReq(ADMIN_ID, 'admin'),
      );

      expect(adminService.updateUserRole).toHaveBeenCalledWith(
        TARGET_USER_ID,
        { role: 'moderator' },
        { actorId: ADMIN_ID },
      );
      expect(analyticsService.recordAuditLog).toHaveBeenCalledWith(
        expect.objectContaining({
          actorId: ADMIN_ID,
          action: 'user_role_updated',
          targetType: 'user',
          targetId: TARGET_USER_ID,
          details: { previousRole: 'listener', role: 'moderator' },
        }),
      );
      expect(res.role).toBe('moderator');
    });
  });
});
