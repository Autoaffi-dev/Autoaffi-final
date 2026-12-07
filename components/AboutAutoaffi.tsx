import styles from "./HomeIntro.module.css";

export default function AboutAutoaffi() {
  return (
    <section id="about" aria-labelledby="story-title" className={styles.story}>
      <div className={styles.storyInner}>
        <h2 id="story-title">The Story Behind <span>Autoaffi</span></h2>
        <p>
          An offer in one dashboard, a link in a spreadsheet, a post still waiting to go live. We built Autoaffi to bring that work together.
        </p>
        <p>
          Find offers that fit your audience, create posts and Reels, and see which links get clicks. Those insights help you decide what to share next. Your brand and your voice stay yours.
        </p>
      </div>
    </section>
  );
}
