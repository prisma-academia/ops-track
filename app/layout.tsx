import { cn } from "@/lib/utils";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { ThemeProvider } from "@/components/theme-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { PwaStatus } from "@/components/pwa/pwa-status";
import { resolveHostMetadata } from "@/lib/tenant/page-metadata";
import "./globals.css";

// Body copy + headings
const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
});
// Monospace (data/IDs/coords)
const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export async function generateMetadata(): Promise<Metadata> {
  return resolveHostMetadata();
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const messages = await getMessages();
  return (
    <html
      lang={locale}
      className={cn(
        "h-full antialiased font-sans",
        geist.variable,
        geistMono.variable
      )}
      suppressHydrationWarning
    >
      <body className="min-h-full flex flex-col bg-background text-foreground">
        <NextIntlClientProvider locale={locale} messages={messages}>
          <ThemeProvider attribute="class" defaultTheme="light" enableSystem themes={["light", "dark", "field"]}>
            <TooltipProvider>
              {children}
            </TooltipProvider>
            <Toaster position="top-center" />
            {/* UX-012: service worker, offline banner and the device outbox. */}
            <PwaStatus />
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}