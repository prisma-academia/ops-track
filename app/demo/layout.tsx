import type { Metadata } from "next";

/** PLAT-002 / PLAT-004: the demo request page is a client component, so its metadata lives here. */
export const metadata: Metadata = {
  title: "Book a demo",
  description: "Tell us about your stations and fleet and we will set up a walkthrough of OpsTrack for your team.",
};

export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return children;
}
