// server/lib/mailer.ts
// Email is used only for password reset, email verification and admin invites (no SMS).
import nodemailer, { type Transporter } from 'nodemailer';

export interface MailMessage { to: string; subject: string; text: string }
export interface Mailer { send(message: MailMessage): Promise<void> }

class ConsoleMailer implements Mailer {
  async send(m: MailMessage) {
    console.log(`\n[mail] to=${m.to}\n[mail] subject=${m.subject}\n${m.text}\n`);
  }
}

/** Tests read sent mail from this outbox. */
export const outbox: MailMessage[] = [];
class MemoryMailer implements Mailer {
  async send(m: MailMessage) { outbox.push(m); }
}

let smtpTransport: Transporter | null = null;

class SmtpMailer implements Mailer {
  async send(message: MailMessage) {
    const host = process.env.SMTP_HOST?.trim();
    const portValue = process.env.SMTP_PORT?.trim();
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASS;
    const from = process.env.SMTP_FROM?.trim() || user;
    const missing = [
      !host && 'SMTP_HOST',
      !portValue && 'SMTP_PORT',
      !user && 'SMTP_USER',
      !pass && 'SMTP_PASS',
    ].filter((name): name is string => Boolean(name));
    if (missing.length) throw new Error(`SMTP email is enabled but missing configuration: ${missing.join(', ')}`);

    const port = Number(portValue);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('SMTP_PORT must be a valid port number between 1 and 65535.');
    }

    smtpTransport ??= nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port !== 465,
      auth: { user, pass },
    });
    await smtpTransport.sendMail({ from, to: message.to, subject: message.subject, text: message.text });
  }
}

export function getMailer(): Mailer {
  switch (process.env.MAILER?.trim().toLowerCase()) {
    case 'memory':
      return new MemoryMailer();
    case 'smtp':
      return new SmtpMailer();
    case undefined:
    case '':
    case 'console':
      return new ConsoleMailer();
    default:
      throw new Error('MAILER must be set to "console", "memory", or "smtp".');
  }
}
