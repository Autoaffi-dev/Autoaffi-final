"use client";

import Image from "next/image";
import { useLayoutEffect, useRef, useState } from "react";
import s from "./HomeSections.module.css";

export default function CreatorPhoto() {
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [still, setStill] = useState(false);

  useLayoutEffect(() => {
    const node = frame.current;
    const clip = video.current;
    if (!node || !clip) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const showStill = () => {
      if (!motion.matches) return;
      clip.pause();
      setStill(true);
    };
    if (motion.matches) {
      showStill();
      return;
    }
    motion.addEventListener("change", showStill);

    let started = false;
    const fail = () => setStill(true);
    const holdLastFrame = () => {
      if (!Number.isFinite(clip.duration) || clip.duration === 0) return;
      const end = Math.max(0, clip.duration - 0.05);
      if (clip.currentTime < end) clip.currentTime = end;
    };
    const playOnce = () => {
      if (started) return;
      started = true;
      clip.muted = true;
      clip.defaultMuted = true;
      clip.volume = 0;
      clip.play().catch(fail);
    };

    clip.addEventListener("error", fail);
    clip.addEventListener("ended", holdLastFrame);

    const section = node.closest("section") ?? node;
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some(
          (entry) => entry.isIntersecting && (entry.intersectionRatio >= 0.12 || entry.intersectionRect.height >= 160)
        );
        if (!visible) return;
        playOnce();
        observer.disconnect();
      },
      { threshold: [0, 0.12, 0.34, 0.6, 1] }
    );
    observer.observe(section);

    return () => {
      motion.removeEventListener("change", showStill);
      observer.disconnect();
      clip.removeEventListener("error", fail);
      clip.removeEventListener("ended", holdLastFrame);
    };
  }, []);

  return (
    <div ref={frame} className={s.photoFrame}>
      <Image
        className={s.photo}
        src="/media/creator-studio.webp"
        alt="Creator recording a product explanation in his studio"
        width={1100}
        height={733}
      />
      {!still && (
        <video
          ref={video}
          className={s.clip}
          poster="/media/creator-studio.webp"
          src="/media/creator-profile-reveal.mp4"
          muted
          playsInline
          preload="auto"
          disablePictureInPicture
          aria-label="Creator turning his laptop to show a profile"
        />
      )}
    </div>
  );
}
