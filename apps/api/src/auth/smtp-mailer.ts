import net from 'node:net';

export interface SmtpMailOptions {
  host: string;
  port: number;
  from: string;
  to: string;
  subject: string;
  text: string;
}

function sanitizeHeader(val: string): string {
  return val.replace(/[\r\n]+/g, ' ').trim();
}

function extractAngleAddress(raw: string): string {
  const match = /<([^>]+)>/.exec(raw);
  return sanitizeHeader(match ? match[1]! : raw);
}

/**
 * Lightweight zero-dependency plain SMTP client for Mailpit / internal SMTP relays.
 */
export async function sendSmtpMail(opts: SmtpMailOptions): Promise<void> {
  const mailFrom = extractAngleAddress(opts.from);
  const rcptTo = extractAngleAddress(opts.to);

  await new Promise<void>((resolve, reject) => {
    const socket = net.createConnection({ host: opts.host, port: opts.port });
    let buffer = '';
    let step = 0;

    const commands = [
      'EHLO nova-studio.local\r\n',
      `MAIL FROM:<${mailFrom}>\r\n`,
      `RCPT TO:<${rcptTo}>\r\n`,
      'DATA\r\n',
      [
        `From: ${sanitizeHeader(opts.from)}`,
        `To: ${sanitizeHeader(opts.to)}`,
        `Subject: ${sanitizeHeader(opts.subject)}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=utf-8',
        '',
        opts.text.replace(/^\./gm, '..'),
        '.',
        '',
      ].join('\r\n'),
      'QUIT\r\n',
    ];

    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('SMTP connection timeout'));
    }, 5000);

    const finish = (err?: Error) => {
      clearTimeout(timer);
      socket.end();
      if (err) reject(err);
      else resolve();
    };

    socket.on('error', (err) => finish(err));
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\r\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line || line.length < 3) continue;
        // Multi-line SMTP reply continues with '-' at index 3
        if (line[3] === '-') continue;
        const code = Number(line.slice(0, 3));
        if (code >= 400) {
          finish(new Error(`SMTP error: ${line}`));
          return;
        }
        const nextCmd = commands[step];
        step += 1;
        if (nextCmd) {
          socket.write(nextCmd);
        } else {
          finish();
          return;
        }
      }
    });
  });
}
