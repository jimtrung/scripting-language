import tls from 'tls';

/**
 * Sends an email using SMTP over TLS (port 465) or falls back gracefully.
 *
 * @param {Object} options
 * @param {string} options.to - Recipient email
 * @param {string} options.subject - Email subject
 * @param {string} options.html - HTML body
 * @param {string} [options.text] - Plaintext body
 * @returns {Promise<{ delivered: boolean, preview?: string, error?: string }>}
 */
export async function sendEmail({ to, subject, html, text }) {
  const host = process.env.EMAIL_HOST || process.env.SMTP_HOST || 'smtp.gmail.com';
  const username = process.env.EMAIL_USERNAME || process.env.SMTP_USERNAME;
  const password = (process.env.EMAIL_PASSWORD || process.env.SMTP_PASSWORD || '').replace(/^["']|["']$/g, '');
  const from = process.env.EMAIL_FROM || process.env.SMTP_FROM || username || 'noreply@musicstreaming.local';

  if (!username || !password) {
    console.warn('[Mailer] Missing SMTP credentials. Email simulated to:', to);
    return { delivered: false, error: 'SMTP credentials missing' };
  }

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try { client.destroy(); } catch (_) {}
      console.warn('[Mailer] SMTP connection timeout for recipient:', to);
      resolve({ delivered: false, error: 'SMTP connection timed out' });
    }, 7000);

    const client = tls.connect({ host, port: 465, rejectUnauthorized: false }, () => {
      // Connected via TLS
    });

    let step = 0;
    let buffer = '';

    client.setEncoding('utf8');

    client.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\r\n');
      buffer = lines.pop(); // keep partial line

      for (const line of lines) {
        if (!line) continue;
        const code = line.slice(0, 3);
        const isLastLine = line.charAt(3) === ' ';

        if (!isLastLine) continue;

        switch (step) {
          case 0: // Banner received
            if (code === '220') {
              step = 1;
              client.write('EHLO localhost\r\n');
            } else {
              cleanup(false, `Unexpected banner: ${line}`);
            }
            break;
          case 1: // EHLO response
            if (code === '250') {
              step = 2;
              client.write('AUTH LOGIN\r\n');
            } else {
              cleanup(false, `EHLO rejected: ${line}`);
            }
            break;
          case 2: // Prompt for username (334)
            if (code === '334') {
              step = 3;
              client.write(Buffer.from(username).toString('base64') + '\r\n');
            } else {
              cleanup(false, `AUTH LOGIN rejected: ${line}`);
            }
            break;
          case 3: // Prompt for password (334)
            if (code === '334') {
              step = 4;
              client.write(Buffer.from(password).toString('base64') + '\r\n');
            } else {
              cleanup(false, `Username rejected: ${line}`);
            }
            break;
          case 4: // Auth success (235)
            if (code === '235') {
              step = 5;
              client.write(`MAIL FROM:<${from}>\r\n`);
            } else {
              cleanup(false, `Auth failed: ${line}`);
            }
            break;
          case 5: // MAIL FROM ok (250)
            if (code === '250') {
              step = 6;
              client.write(`RCPT TO:<${to}>\r\n`);
            } else {
              cleanup(false, `MAIL FROM failed: ${line}`);
            }
            break;
          case 6: // RCPT TO ok (250)
            if (code === '250') {
              step = 7;
              client.write('DATA\r\n');
            } else {
              cleanup(false, `RCPT TO failed: ${line}`);
            }
            break;
          case 7: // DATA ready (354)
            if (code === '354') {
              step = 8;
              const safeText = text || html.replace(/<[^>]+>/g, ' ');
              const rawMessage = [
                `From: ${from}`,
                `To: ${to}`,
                `Subject: ${subject}`,
                'MIME-Version: 1.0',
                'Content-Type: text/html; charset=UTF-8',
                '',
                html,
                '.',
                '',
              ].join('\r\n');
              client.write(rawMessage);
            } else {
              cleanup(false, `DATA rejected: ${line}`);
            }
            break;
          case 8: // Sent ok (250)
            if (code === '250') {
              client.write('QUIT\r\n');
              cleanup(true);
            } else {
              cleanup(false, `Message rejected: ${line}`);
            }
            break;
        }
      }
    });

    client.on('error', (err) => {
      cleanup(false, err.message);
    });

    function cleanup(delivered, error) {
      clearTimeout(timer);
      try { client.end(); } catch (_) {}
      if (!delivered && error) {
        console.warn(`[Mailer] SMTP delivery note: ${error}`);
      }
      resolve({ delivered, error });
    }
  });
}

