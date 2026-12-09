import crypto from 'crypto';
import {
  Injectable,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { query, withTransaction, isUuid } from '../database/pool';
import { sendEmail } from '../auth/mailer';
import { escapeHtml } from '../security/file-validation';

const INVITE_TTL_MS = 72 * 60 * 60 * 1000; // 72 hours

function hashToken(raw) {
  return crypto.createHash('sha256').update(String(raw)).digest('hex');
}

@Injectable()
export class FamilyService {
  async createFamily(userId, name = 'My Family') {
    // Require an active Premium Family subscription
    const subRes = await query(
      `SELECT us.id, p.max_family_members
       FROM user_subscriptions us
       INNER JOIN subscription_plans p ON p.id = us.plan_id
       WHERE us.user_id = $1
         AND us.status IN ('Active', 'Cancelled')
         AND us.end_date > now()
         AND p.plan_type = 'family'
       ORDER BY us.end_date DESC
       LIMIT 1`,
      [userId],
    );
    const activeFamilySub = subRes.rows[0];
    if (!activeFamilySub) {
      throw new ForbiddenException(
        'An active Premium Family subscription is required to create a family group.',
      );
    }

    // Prevent user from belonging to multiple family groups
    const existingMember = await query(
      'SELECT family_id FROM family_members WHERE user_id = $1',
      [userId],
    );
    if (existingMember.rows[0]) {
      throw new ConflictException('You already belong to a family group.');
    }

    const family = await withTransaction(async (client) => {
      const fgRes = await client.query(
        `INSERT INTO family_groups (owner_id, subscription_id, name, max_members)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [
          userId,
          activeFamilySub.id,
          String(name || 'My Family').trim().slice(0, 80),
          activeFamilySub.max_family_members || 6,
        ],
      );
      const group = fgRes.rows[0];

      await client.query(
        `INSERT INTO family_members (family_id, user_id, role)
         VALUES ($1, $2, 'owner')`,
        [group.id, userId],
      );
      return group;
    });

    return this.getMyFamily(userId);
  }

  async getMyFamily(userId) {
    const memberRes = await query(
      `SELECT fg.*, fm.role AS my_role
       FROM family_members fm
       INNER JOIN family_groups fg ON fg.id = fm.family_id
       WHERE fm.user_id = $1
       LIMIT 1`,
      [userId],
    );
    const group = memberRes.rows[0];
    if (!group) {
      return { family: null, members: [], invitations: [] };
    }

    const membersRes = await query(
      `SELECT fm.id, fm.user_id, fm.role, fm.joined_at, u.username, u.email, p.name, p.avatar_url
       FROM family_members fm
       INNER JOIN users u ON u.id = fm.user_id
       LEFT JOIN profiles p ON p.user_id = u.id
       WHERE fm.family_id = $1
       ORDER BY CASE WHEN fm.role = 'owner' THEN 0 ELSE 1 END, fm.joined_at ASC`,
      [group.id],
    );

    const invitationsRes =
      group.my_role === 'owner'
        ? await query(
            `SELECT id, invitee_email, status, expires_at, accepted_at, created_at
             FROM family_invitations
             WHERE family_id = $1
             ORDER BY created_at DESC
             LIMIT 30`,
            [group.id],
          )
        : { rows: [] };

    return {
      family: {
        ...group,
        used_slots: membersRes.rows.length,
        available_slots: Math.max(0, group.max_members - membersRes.rows.length),
      },
      members: membersRes.rows,
      invitations: invitationsRes.rows,
    };
  }

  async inviteMember(ownerId, inviteeEmail) {
    if (!inviteeEmail || typeof inviteeEmail !== 'string' || !inviteeEmail.includes('@')) {
      throw new BadRequestException('A valid invitee email is required');
    }
    const normalizedEmail = inviteeEmail.trim().toLowerCase();

    const fgRes = await query(
      'SELECT * FROM family_groups WHERE owner_id = $1 LIMIT 1',
      [ownerId],
    );
    const group = fgRes.rows[0];
    if (!group) {
      throw new ForbiddenException('Only a family group owner can send invitations.');
    }

    const countRes = await query(
      'SELECT COUNT(*)::int AS cnt FROM family_members WHERE family_id = $1',
      [group.id],
    );
    if ((countRes.rows[0]?.cnt || 0) >= group.max_members) {
      throw new BadRequestException(
        `Family group has reached the maximum of ${group.max_members} members.`,
      );
    }

    // Prevent duplicate pending invitation
    const dupInvite = await query(
      `SELECT id FROM family_invitations
       WHERE family_id = $1 AND LOWER(invitee_email) = $2
         AND status = 'Pending' AND expires_at > now()`,
      [group.id, normalizedEmail],
    );
    if (dupInvite.rows[0]) {
      throw new ConflictException('A pending invitation already exists for this email.');
    }

    const rawToken = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashToken(rawToken);
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS);

    const invRes = await query(
      `INSERT INTO family_invitations (family_id, invited_by, invitee_email, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, family_id, invitee_email, status, expires_at, created_at`,
      [group.id, ownerId, normalizedEmail, tokenHash, expiresAt],
    );

    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
    const acceptUrl = `${frontendUrl}/subscription?tab=family&inviteToken=${rawToken}`;
    sendEmail({
      to: normalizedEmail,
      subject: `You're invited to join "${group.name}" on Resonance Premium Family`,
      html: `<p>You have been invited to join <strong>${escapeHtml(group.name)}</strong> on Resonance Premium Family.</p>
             <p><a href="${acceptUrl}">Accept Family Invitation</a> (expires in 72 hours).</p>
             <p>Or enter this invitation code on your Subscription → Family page: <code>${rawToken}</code></p>`,
    }).catch(() => {});

    return {
      invitation: invRes.rows[0],
      message: `Invitation sent to ${normalizedEmail}.`,
    };
  }

  async acceptInvitation(userId, rawToken) {
    if (!rawToken || typeof rawToken !== 'string') {
      throw new BadRequestException('Invitation token is required');
    }

    const tokenHash = hashToken(rawToken.trim());

    return withTransaction(async (client) => {
      const invRes = await client.query(
        `SELECT fi.*, fg.max_members
         FROM family_invitations fi
         INNER JOIN family_groups fg ON fg.id = fi.family_id
         WHERE fi.token_hash = $1 AND fi.status = 'Pending' AND fi.expires_at > now()
         FOR UPDATE`,
        [tokenHash],
      );
      const invite = invRes.rows[0];
      if (!invite) {
        throw new BadRequestException('Invalid or expired family invitation.');
      }

      const existingMember = await client.query(
        'SELECT id FROM family_members WHERE user_id = $1',
        [userId],
      );
      if (existingMember.rows[0]) {
        throw new ConflictException(
          'You already belong to a family group. Leave your current family first.',
        );
      }

      const countRes = await client.query(
        'SELECT COUNT(*)::int AS cnt FROM family_members WHERE family_id = $1',
        [invite.family_id],
      );
      if ((countRes.rows[0]?.cnt || 0) >= invite.max_members) {
        throw new BadRequestException('This family group is already full.');
      }

      await client.query(
        `INSERT INTO family_members (family_id, user_id, role)
         VALUES ($1, $2, 'member')`,
        [invite.family_id, userId],
      );
      await client.query(
        `UPDATE family_invitations
         SET status = 'Accepted', accepted_by = $2, accepted_at = now()
         WHERE id = $1`,
        [invite.id, userId],
      );
      await client.query(
        'UPDATE users SET is_premium = TRUE, updated_at = now() WHERE id = $1',
        [userId],
      );

      return { accepted: true, family_id: invite.family_id };
    });
  }

  async removeMember(ownerId, memberId) {
    if (!isUuid(memberId)) throw new NotFoundException('Family member not found');

    const fgRes = await query(
      'SELECT id FROM family_groups WHERE owner_id = $1 LIMIT 1',
      [ownerId],
    );
    const group = fgRes.rows[0];
    if (!group) {
      throw new ForbiddenException('Only the family owner can remove members.');
    }

    const memRes = await query(
      'SELECT * FROM family_members WHERE id = $1 AND family_id = $2',
      [memberId, group.id],
    );
    const member = memRes.rows[0];
    if (!member) throw new NotFoundException('Family member not found');
    if (member.role === 'owner') {
      throw new BadRequestException('The family owner cannot be removed.');
    }

    await query('DELETE FROM family_members WHERE id = $1', [memberId]);
    await query('UPDATE users SET is_premium = FALSE, updated_at = now() WHERE id = $1', [
      member.user_id,
    ]);

    return { removed: true, member_id: memberId };
  }

  async leaveFamily(userId) {
    const memRes = await query(
      'SELECT * FROM family_members WHERE user_id = $1 LIMIT 1',
      [userId],
    );
    const member = memRes.rows[0];
    if (!member) {
      throw new NotFoundException('You are not a member of any family group.');
    }
    if (member.role === 'owner') {
      throw new BadRequestException(
        'Family owner cannot leave the group. Cancel your Family subscription instead.',
      );
    }

    await query('DELETE FROM family_members WHERE id = $1', [member.id]);
    await query('UPDATE users SET is_premium = FALSE, updated_at = now() WHERE id = $1', [
      userId,
    ]);

    return { left: true };
  }

  async listAllFamilies() {
    const res = await query(
      `SELECT fg.*, u.username AS owner_username, u.email AS owner_email,
              COUNT(fm.id)::int AS member_count
       FROM family_groups fg
       INNER JOIN users u ON u.id = fg.owner_id
       LEFT JOIN family_members fm ON fm.family_id = fg.id
       GROUP BY fg.id, u.username, u.email
       ORDER BY fg.created_at DESC
       LIMIT 100`,
    );
    return res.rows;
  }
}
