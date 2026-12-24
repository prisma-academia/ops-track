import { FROM, getTransport } from "./transport";
import { htmlToText, type EmailDocument } from "./html";
import { logger } from "@/lib/logger";

export type SendInput = {
  to: string;
  subject: string;
  /** SEC-017: built by a template in lib/email/templates.ts (or `emailDocument(html\`...\`)`), never by hand. */
  html: EmailDocument;
  text?: string;
  /** FIN-010: files sent with the message (exports); keep them small. */
  attachments?: { filename: string; content: Buffer | string; contentType?: string }[];
};

export async function sendEmail(input: SendInput): Promise<void> {
  // SEC-017: a subject is one line (a value with a newline could add headers in some transports).
  const subject = input.subject.replace(/[\r\n]+/g, " ").trim();
  try {
    await getTransport().sendMail({
      from: FROM,
      to: input.to,
      subject,
      html: input.html,
      text: input.text ?? htmlToText(input.html),
      ...(input.attachments?.length ? { attachments: input.attachments } : {}),
    });
  } catch (err) {
    logger.error({ err, to: input.to, subject }, "email_send_failed");
    throw err;
  }
}
