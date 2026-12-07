import Image from "next/image";
import ReelPhone from "./ReelPhone";
import Link from "next/link";
import s from "./HomeIntro.module.css";

export default function Hero() {
  return (
    <section className={s.hero} aria-labelledby="home-title">
      <div className={s.copy}>
        <h1 id="home-title">
          Turn Autoaffi into your{" "}
          <span>always-on affiliate engine.</span>
        </h1>

        <p>
          Find offers, create posts and Reels, and follow your tracked links in
          one place.
        </p>

        <div className={s.actions}>
          <Link href="/login">
            Get Started <span aria-hidden="true">→</span>
          </Link>
          <a href="#reel-preview">View preview</a>
        </div>
      </div>

      <div
        id="reel-preview"
        className={s.scene}
        tabIndex={-1}
        role="group"
        aria-label="Reel preview"
      >
        <ReelPhone />

        <div className={s.cards}>
          <div className={s.card}>
            <strong>
              <b aria-hidden="true">◆</b> Saved offer
            </strong>

            <div className={s.details}>
              <Image
                src="/media/headphones.png"
                alt=""
                width={80}
                height={80}
              />
              <span className={s.offerName}>Studio headphones</span>
            </div>
          </div>

          <div className={s.card}>
            <strong>
              <b aria-hidden="true">↗</b> Tracked link
            </strong>

            <div className={s.clickStats}>
              <span>
                <strong>1,482</strong> clicks
              </span>

              <svg
                viewBox="0 0 64 28"
                aria-hidden="true"
                focusable="false"
                fill="currentColor"
              >
                {[7, 11, 16, 20, 25].map((h, i) => (
                  <rect
                    key={h}
                    x={12 + i * 9}
                    y={27 - h}
                    width="6"
                    height={h}
                    rx="2"
                  />
                ))}
              </svg>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}