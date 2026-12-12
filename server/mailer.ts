import { connect as netConnect, type Socket } from "node:net";
import { connect as tlsConnect } from "node:tls";

export type EmailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

function smtpConfig() {
  const host = process.env.SMTP_HOST?.trim();
  if (!host) return null;
  const port = Number(process.env.SMTP_PORT || 587);
  return {
    host,
    port: Number.isInteger(port) && port > 0 ? port : 587,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    user: process.env.SMTP_USER?.trim() || "",
    password: process.env.SMTP_PASS || "",
    from: process.env.SMTP_FROM?.trim() || "Bingwa <info@hencill.com>",
  };
}

export function emailCodesConfigured() {
  return Boolean(smtpConfig());
}

function envelopeAddress(value: string) {
  const match = value.match(/<([^>]+)>/);
  return (match?.[1] || value).trim();
}

export function buildEmailMessage(message: EmailMessage, from: string) {
  const headers = [
    `From: ${from}`,
    `To: ${message.to}`,
    `Subject: ${message.subject.replace(/[\r\n]+/g, " ")}`,
    "MIME-Version: 1.0",
  ];
  const textBody = message.text.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
  if (!message.html) {
    return [...headers, "Content-Type: text/plain; charset=utf-8", "", textBody, ".", ""].join("\r\n");
  }
  const boundary = "bingwa-mail-boundary";
  const htmlBody = message.html.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
  return [
    ...headers,
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=utf-8",
    "",
    textBody,
    `--${boundary}`,
    "Content-Type: text/html; charset=utf-8",
    "",
    htmlBody,
    `--${boundary}--`,
    ".",
    "",
  ].join("\r\n");
}

class SmtpConnection {
  private buffer = "";
  private waiters: Array<{ resolve: (value: string) => void; reject: (error: Error) => void }> = [];

  constructor(private socket: Socket) {
    socket.setEncoding("utf8");
    socket.on("data", chunk => {
      this.buffer += chunk;
      this.flush();
    });
    socket.on("error", error => this.rejectAll(error));
  }

  private rejectAll(error: Error) {
    for (const waiter of this.waiters.splice(0)) waiter.reject(error);
  }

  private flush() {
    while (this.waiters.length > 0) {
      const lines = this.buffer.split("\r\n");
      // A complete SMTP reply ends with "250 " (space), while continuation
      // lines use "250-". Wait until that final line has fully arrived.
      const finalIndex = lines.findIndex(line => /^\d{3} /.test(line));
      if (finalIndex < 0 || finalIndex === lines.length - 1) return;
      const reply = lines.slice(0, finalIndex + 1).join("\n");
      this.buffer = lines.slice(finalIndex + 1).join("\r\n");
      this.waiters.shift()?.resolve(reply);
    }
  }

  readReply(): Promise<string> {
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      this.flush();
    });
  }

  async command(command: string, expected: number[]) {
    this.socket.write(`${command}\r\n`);
    const reply = await this.readReply();
    const code = Number(reply.slice(0, 3));
    if (!expected.includes(code)) throw new Error(`Email server rejected the message (${code}).`);
    return reply;
  }

  writeRaw(value: string) {
    this.socket.write(value);
  }

  end() {
    this.socket.end();
  }

  upgrade(host: string): Promise<SmtpConnection> {
    return new Promise((resolve, reject) => {
      const secureSocket = tlsConnect({ socket: this.socket, servername: host }, () => {
        resolve(new SmtpConnection(secureSocket));
      });
      secureSocket.once("error", reject);
    });
  }
}

function openSocket(host: string, port: number, secure: boolean): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const socket = secure
      ? tlsConnect({ host, port, servername: host }, () => resolve(socket))
      : netConnect({ host, port }, () => resolve(socket));
    socket.setTimeout(15_000, () => socket.destroy(new Error("Email server timed out.")));
    socket.once("error", reject);
  });
}

/**
 * Send through the operator's SMTP account. Email codes stay unavailable
 * until SMTP_HOST/SMTP_USER/SMTP_PASS are configured; password and passkey
 * confirmation do not depend on email delivery.
 */
export async function sendEmail(message: EmailMessage): Promise<void> {
  const config = smtpConfig();
  if (!config) {
    throw new Error("Email codes are not set up yet. Use your password or passkey.");
  }
  let connection = new SmtpConnection(await openSocket(config.host, config.port, config.secure));
  try {
    const greeting = await connection.readReply();
    if (!greeting.startsWith("220")) throw new Error("Email server is unavailable.");
    let capabilities = await connection.command("EHLO bingwa.jinwiiltech.co.uk", [250]);
    if (!config.secure && /STARTTLS/i.test(capabilities)) {
      await connection.command("STARTTLS", [220]);
      connection = await connection.upgrade(config.host);
      capabilities = await connection.command("EHLO bingwa.jinwiiltech.co.uk", [250]);
    }
    if (config.user || config.password) {
      await connection.command("AUTH LOGIN", [334]);
      await connection.command(Buffer.from(config.user).toString("base64"), [334]);
      await connection.command(Buffer.from(config.password).toString("base64"), [235]);
    }
    await connection.command(`MAIL FROM:<${envelopeAddress(config.from)}>`, [250]);
    await connection.command(`RCPT TO:<${envelopeAddress(message.to)}>`, [250, 251]);
    await connection.command("DATA", [354]);
    connection.writeRaw(buildEmailMessage(message, config.from));
    const accepted = await connection.readReply();
    if (!accepted.startsWith("250")) throw new Error("Email server rejected the message.");
    await connection.command("QUIT", [221]).catch(() => "");
  } finally {
    connection.end();
  }
}
