"use client";

import { useState } from "react";
import { Loader2, Mail, MapPin, Phone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { COMPANY_EMAIL, COMPANY_PHONE, COMPANY_PHONE_TEL } from "@/lib/branding";

const DETAILS = [
  {
    label: "Email",
    value: COMPANY_EMAIL,
    note: "Questions, onboarding and billing.",
    href: `mailto:${COMPANY_EMAIL}`,
    icon: Mail,
  },
  {
    label: "Phone",
    value: COMPANY_PHONE,
    note: "Monday to Friday, 9am to 5pm WAT.",
    href: `tel:${COMPANY_PHONE_TEL}`,
    icon: Phone,
  },
  {
    label: "Office",
    value: "Lagos, Nigeria",
    note: "Visits by appointment.",
    icon: MapPin,
  },
];

export default function Contact() {
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setError(null);
    setStatus("sending");
    try {
      const company = String(data.get("company") ?? "").trim();
      const subject = String(data.get("subject") ?? "").trim();
      const message = String(data.get("message") ?? "").trim();
      const res = await fetch("/api/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: company || "Website enquiry",
          contactName: String(data.get("name") ?? "").trim(),
          email: String(data.get("email") ?? "").trim(),
          interestedIn: [],
          message: `${subject ? `[${subject}] ` : ""}${message}`.slice(0, 2000),
          _hp: String(data.get("website") ?? ""),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.error?.message ?? "Could not send your message.");
      }
      form.reset();
      setStatus("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send your message.");
      setStatus("idle");
    }
  }

  return (
    <section id="contact" className="scroll-mt-24">
      <div className="mx-auto grid max-w-7xl gap-12 px-4 py-8 sm:px-6 lg:grid-cols-2 lg:gap-20 lg:px-8 xl:py-24">
        <div className="flex flex-col gap-8">
          <div className="flex flex-col gap-4">
            <Badge
              variant="outline"
              className="h-auto w-fit border-0 px-3 py-1 text-sm outline outline-border"
            >
              Contact us
            </Badge>
            <h2 className="max-w-md text-5xl font-medium">Talk to the team behind OpsTrack</h2>
            <p className="max-w-md text-lg text-muted-foreground">
              Questions about onboarding, pricing or moving your stations and fleet over? Send a
              message and a real person will reply.
            </p>
          </div>

          <dl className="divide-y border-y">
            {DETAILS.map((d) => {
              const Icon = d.icon;
              const body = (
                <>
                  <dt className="flex w-28 shrink-0 items-center gap-2 text-sm text-muted-foreground">
                    <Icon className="size-4" />
                    {d.label}
                  </dt>
                  <dd className="min-w-0">
                    <p className="text-lg font-medium break-words">{d.value}</p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{d.note}</p>
                  </dd>
                </>
              );
              return d.href ? (
                <a
                  key={d.label}
                  href={d.href}
                  className="flex items-start gap-4 py-5 transition-colors hover:text-primary"
                >
                  {body}
                </a>
              ) : (
                <div key={d.label} className="flex items-start gap-4 py-5">
                  {body}
                </div>
              );
            })}
          </dl>
        </div>

        <form
          onSubmit={onSubmit}
          className="flex flex-col gap-5 rounded-2xl border bg-card p-6 shadow-xs md:p-8"
        >
          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span className="font-mono uppercase tracking-wider">Send a message</span>
            <span>Replies within one business day</span>
          </div>

          {status === "sent" ? (
            <div className="rounded-xl border bg-muted/40 px-4 py-10 text-center">
              <p className="text-lg font-medium">Message received</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Thanks, we will be in touch within one business day.
              </p>
              <Button
                type="button"
                variant="outline"
                className="mt-5 rounded-full"
                onClick={() => setStatus("idle")}
              >
                Send another
              </Button>
            </div>
          ) : (
            <>
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="contact-name">Name</Label>
                  <Input id="contact-name" name="name" required maxLength={200} placeholder="Your name" />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="contact-email">Email</Label>
                  <Input
                    id="contact-email"
                    name="email"
                    type="email"
                    required
                    placeholder="you@company.com"
                  />
                </div>
              </div>
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="flex flex-col gap-2">
                  <Label htmlFor="contact-company">Company</Label>
                  <Input id="contact-company" name="company" maxLength={200} placeholder="Optional" />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="contact-subject">Subject</Label>
                  <Input id="contact-subject" name="subject" maxLength={100} placeholder="What is this about?" />
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="contact-message">Message</Label>
                <Textarea
                  id="contact-message"
                  name="message"
                  required
                  rows={5}
                  maxLength={1800}
                  placeholder="Tell us about your stations, fleet or question…"
                />
              </div>
              {/* Honeypot: hidden from people, filled in by bots */}
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                className="hidden"
              />
              {error ? (
                <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
              ) : null}
              <Button type="submit" size="lg" className="w-full rounded-full" disabled={status === "sending"}>
                {status === "sending" ? <Loader2 className="size-4 animate-spin" /> : "Send message"}
              </Button>
            </>
          )}
        </form>
      </div>
    </section>
  );
}
