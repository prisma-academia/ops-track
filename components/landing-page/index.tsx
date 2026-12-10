import HeroSection, { type LandingStats } from "@/components/landing-page/hero";
import Navbar from "@/components/landing-page/navbar";
import { NavLinkItem } from "@/components/landing-page/navbar";
import { DownloadAppSection } from "@/components/landing-page/download-app";
import Feature01 from "@/components/landing-page/features";
import Features from "@/components/features";
import Testimonial01 from "@/components/landing-page/testimonials";
import type { SuccessStoryLogo } from "@/components/testimonials";
import Pricing from "@/components/pricing";
import Faq from "@/components/landing-page/faq";
import Contact from "@/components/landing-page/contact";
import Footer from "@/components/landing-page/footer";

const Hero02Page = ({
  stats,
  clientLogos = [],
}: {
  stats: LandingStats;
  clientLogos?: SuccessStoryLogo[];
}) => {
  const navData: NavLinkItem[] = [
    { name: "Home", href: "/", isActive: true },
    { name: "Pricing", href: "/#pricing", isActive: false },
    { name: "FAQs", href: "/#faq", isActive: false },
    { name: "Contact", href: "/#contact", isActive: false },
    { name: "Register", href: "/auth/register", isActive: false },
  ];
  return (
    <>
      <Navbar navData={navData} />
      <main className="-mt-20 overflow-x-clip">
        <HeroSection stats={stats} />
        <Feature01 />
        <Features stats={stats} />
        <Testimonial01 clientLogos={clientLogos} />
        <div id="pricing">
          <Pricing />
        </div>
        <Faq />
        <Contact />
        <DownloadAppSection />
      </main>
      <Footer />
    </>
  );
};

export default Hero02Page;
