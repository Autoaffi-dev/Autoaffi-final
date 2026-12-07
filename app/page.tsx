import Hero from "@/components/Hero";
import AboutAutoaffi from "@/components/AboutAutoaffi";
import WhyChoose from "@/components/WhyChoose";
import AffiliateExplained from "@/components/AffiliateExplained";
import SuccessBarrier from "@/components/SuccessBarrier";
import HowItWorks from "@/components/HowItWorks";
import Pricing from "@/components/Pricing";
import FAQ from "@/components/FAQ";
import styles from "@/components/HomeSections.module.css";

export default function HomePage() {
  return (
    <div className={styles.page}>
      <Hero />
      <AboutAutoaffi />
      <WhyChoose />
      <AffiliateExplained />
      <SuccessBarrier />
      <HowItWorks />
      <Pricing />
      <FAQ />
    </div>
  );
}
