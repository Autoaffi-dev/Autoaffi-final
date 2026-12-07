"use client";

import { useRef, useState } from "react";
import styles from "./ReelPhone.module.css";

export default function ReelPhone() {
  const player = useRef<HTMLVideoElement>(null);
  const [started, setStarted] = useState(false);

  async function playReel() {
    const video = player.current;
    if (!video) return;
    setStarted(true);
    try {
      await video.play();
      video.focus();
    } catch {
      // Keep native controls available for a retry.
      video.focus();
    }
  }

  return (
    <div className={styles.device}>
      <div className={styles.glass}>
        <span className={styles.island} aria-hidden="true" />
        <div className={styles.display}>
          <video ref={player} playsInline controls={started} preload="none"
            poster="/media/reel-cover.jpg" tabIndex={0}
            aria-label="Miss My Turn — Autoaffi creator reel"
            src="/media/Autoaffi-Miss-My-Turn-Premium.mp4" />
          {!started && (
            <button type="button" className={styles.play} onClick={playReel}
              aria-label="Play reel with sound">
              <span aria-hidden="true">▶</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
