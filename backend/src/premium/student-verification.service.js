import crypto from 'crypto';
import path from 'path';
import {
  Injectable,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { query, isUuid } from '../database/pool';
import { uploadToRustFS } from '../storage/rustfs';
import { sendEmail } from '../auth/mailer';
import { logSecurityEvent } from '../security/security-logger';

const ALLOWED_DOC_EXTS = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

const MAX_DOC_BYTES = 10 * 1024 * 1024; // 10 MB

@Injectable()
export class StudentVerificationService {
  async submitApplication(userId, { schoolName, studentIdNumber, studentEmail, documentFile }) {
    if (!schoolName || !String(schoolName).trim()) {
      throw new BadRequestException('schoolName is required');
    }
    if (!studentIdNumber || !String(studentIdNumber).trim()) {
      throw new BadRequestException('studentIdNumber is required');
    }
    if (!documentFile || !documentFile.buffer || documentFile.buffer.length === 0) {
      throw new BadRequestException('A verification document (JPG, PNG, WebP, or PDF) is required');
    }
    if (documentFile.buffer.length > MAX_DOC_BYTES) {
      throw new BadRequestException('Verification document must be <= 10 MB');
    }

    const ext = path.extname(documentFile.originalname || '').toLowerCase();
    const contentType = ALLOWED_DOC_EXTS[ext];
    if (!contentType) {
      throw new BadRequestException(
        'Unsupported document format. Allowed: .jpg, .jpeg, .png, .webp, .pdf',
      );
    }

    const docId = crypto.randomUUID();
    const key = `documents/student-verifications/${userId}/${docId}${ext}`;
    let documentUrl = `/${key}`;
    try {
      const uploaded = await uploadToRustFS(
        documentFile.buffer,
        key,
        contentType,
        undefined,
        { cacheControl: 'private, no-store' },
      );
      documentUrl = uploaded.url;
    } catch (err) {
      console.warn('[StudentVerification] RustFS upload fallback:', err.message);
    }

    const res = await query(
      `INSERT INTO student_verifications (user_id, school_name, student_id_number, student_email, document_url, status)
       VALUES ($1, $2, $3, $4, $5, 'Pending')
       RETURNING id, user_id, school_name, student_id_number, student_email, status, expires_at, created_at`,
      [
        userId,
        String(schoolName).trim().slice(0, 150),
        String(studentIdNumber).trim().slice(0, 80),
        studentEmail ? String(studentEmail).trim().toLowerCase() : null,
        documentUrl,
      ],
    );

    return res.rows[0];
  }

  async getMyVerification(userId) {
    const res = await query(
      `SELECT id, user_id, school_name, student_id_number, student_email,
              status, rejection_reason, reviewed_at, expires_at, created_at, updated_at
       FROM student_verifications
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 10`,
      [userId],
    );
    return {
      latest: res.rows[0] || null,
      history: res.rows,
    };
  }

  async listApplications(status = '') {
    const params = [];
    const whereSql = status ? (params.push(status), 'WHERE sv.status = $1') : '';
    const res = await query(
      `SELECT sv.*, u.username, u.email AS user_email
       FROM student_verifications sv
       INNER JOIN users u ON u.id = sv.user_id
       ${whereSql}
       ORDER BY sv.created_at DESC
       LIMIT 100`,
      params,
    );
    return res.rows;
  }

  async approve(id, adminActor) {
    if (!isUuid(id)) throw new NotFoundException('Verification application not found');
    const expiresAt = new Date();
    expiresAt.setUTCFullYear(expiresAt.getUTCFullYear() + 1); // 12-month revalidation window

    const res = await query(
      `UPDATE student_verifications
       SET status = 'Verified', reviewed_by = $2, reviewed_at = now(),
           rejection_reason = NULL, expires_at = $3, updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, adminActor.userId, expiresAt],
    );
    const record = res.rows[0];
    if (!record) throw new NotFoundException('Verification application not found');

    logSecurityEvent('admin_student_verification_approved', {
      actorId: adminActor.userId,
      verificationId: id,
      userId: record.user_id,
    });

    this._notifyDecision(record, true).catch(() => {});
    return record;
  }

  async reject(id, adminActor, reason = 'Document could not be verified') {
    if (!isUuid(id)) throw new NotFoundException('Verification application not found');

    const res = await query(
      `UPDATE student_verifications
       SET status = 'Rejected', reviewed_by = $2, reviewed_at = now(),
           rejection_reason = $3, updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, adminActor.userId, String(reason || 'Rejected').slice(0, 300)],
    );
    const record = res.rows[0];
    if (!record) throw new NotFoundException('Verification application not found');

    logSecurityEvent('admin_student_verification_rejected', {
      actorId: adminActor.userId,
      verificationId: id,
      userId: record.user_id,
    });

    this._notifyDecision(record, false).catch(() => {});
    return record;
  }

  async _notifyDecision(record, approved) {
    const uRes = await query('SELECT email FROM users WHERE id = $1', [record.user_id]);
    const email = uRes.rows[0]?.email;
    if (!email) return;

    await sendEmail({
      to: email,
      subject: approved
        ? 'Student Verification Approved — Resonance Premium Student'
        : 'Student Verification Update — Resonance',
      html: approved
        ? `<p>Your student verification for <strong>${record.school_name}</strong> has been approved! You are now eligible for Premium Student until ${new Date(record.expires_at).toDateString()}.</p>`
        : `<p>Your student verification was not approved. Reason: ${record.rejection_reason}</p>`,
    });
  }
}
