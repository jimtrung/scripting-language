import nodemailer from 'nodemailer';

let cachedTransporter = null;
let cachedConfigKey = null;

function getSmtpConfig() {
  const host =
    process.env.EMAIL_HOST || process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = parseInt(
    process.env.EMAIL_PORT || process.env.SMTP_PORT || '587',
    10,
  );
  const user = (
    process.env.EMAIL_USERNAME ||
    process.env.SMTP_USERNAME ||
    ''
  ).trim();
  const pass = (
    process.env.EMAIL_PASSWORD ||
    process.env.SMTP_PASSWORD ||
    ''
  )
    .trim()
    .replace(/^["']|["']$/g, '');
  const from = (
    process.env.EMAIL_FROM ||
    process.env.SMTP_FROM ||
    user ||
    'noreply@musicstreaming.local'
  ).trim();

  return {
    host,
    port: Number.isFinite(port) ? port : 587,
    secure: port === 465, // 465 = SMTPS implicit TLS, 587 = STARTTLS
    user,
    pass,
    from,
  };
}

function getTransporter(cfg) {
  const key = `${cfg.host}:${cfg.port}:${cfg.user}`;
  if (cachedTransporter && cachedConfigKey === key) {
    return cachedTransporter;
  }

  cachedTransporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: {
      user: cfg.user,
      pass: cfg.pass,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
  });
  cachedConfigKey = key;
  return cachedTransporter;
}

/**
 * Send an email using Nodemailer (supports both STARTTLS port 587 and SMTPS port 465).
 *
 * @param {Object} options
 * @param {string} options.to - Recipient email
 * @param {string} options.subject - Email subject
 * @param {string} options.html - HTML body
 * @param {string} [options.text] - Plaintext body
 * @returns {Promise<{ delivered: boolean, messageId?: string, error?: string }>}
 */
export async function sendEmail({ to, subject, html, text }) {
  const cfg = getSmtpConfig();

  if (!cfg.user || !cfg.pass) {
    console.warn('[Mailer] Missing SMTP credentials. Email not sent to:', to);
    return { delivered: false, error: 'SMTP credentials missing' };
  }

  try {
    const transporter = getTransporter(cfg);
    const info = await transporter.sendMail({
      from: cfg.from,
      to,
      subject,
      html,
      text: text || String(html || '').replace(/<[^>]+>/g, ' ').trim(),
    });
    console.info(`[Mailer] Email sent to ${to} (subject: "${subject}", messageId: ${info.messageId})`);
    return { delivered: true, messageId: info.messageId };
  } catch (err) {
    console.error('[Mailer] Failed to send email:', err.message);
    return { delivered: false, error: err.message };
  }
}
