"use client";

import { motion } from "framer-motion";
import Link from "next/link";

export default function ViralHeadsUpPage() {
  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-slate-50">
      <div className="mx-auto max-w-5xl px-4 py-10 md:py-16">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.6 }}
          className="mb-10"
        >
          <h1 className="text-3xl font-extrabold text-yellow-300 mb-3">
            Viral Heads-Up
          </h1>
          <p className="text-slate-400 text-sm max-w-2xl">
            Verified trends for your niche will show up here.
          </p>
        </motion.div>

        <section className="mb-12">
          <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
            <p className="text-sm text-slate-100">No verified trends yet.</p>
            <Link
              href="/login/dashboard/smart-suggestions"
              className="mt-3 inline-block text-sm font-semibold text-yellow-300 hover:text-yellow-200"
            >
              Smart Suggestions
            </Link>
          </div>
        </section>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
          className="text-center"
        >
          <Link
            href="/login/dashboard/network"
            className="inline-block rounded-full bg-yellow-400 text-slate-900 font-semibold px-5 py-2 hover:brightness-110 transition"
          >
            Join Community Boost →
          </Link>
        </motion.div>
      </div>
    </main>
  );
}
