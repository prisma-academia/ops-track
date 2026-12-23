import { FROM, getTransport } from "./transport";
import { htmlToText } from "./html";
import { logger } from "@/lib/logger";

export type SendInput = {
  to: string;
  subject: string;
  html: string;
  text?: string;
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
    });
  } catch (err) {
    logger.error({ err, to: input.to, subject }, "email_send_failed");
    throw err;
  }
}
