"use client";

import { motion } from "framer-motion";

export default function Pricing() {
  return (
    <section
      id="pricing"
      className="relative py-24 bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-white px-6 md:px-12"
    >
      <motion.h2
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6 }}
        className="text-center text-4xl md:text-5xl font-extrabold mb-8"
      >
        Choose Your Plan
      </motion.h2>

      <p className="text-center text-slate-400 mb-4 max-w-2xl mx-auto">
        Plan prices stay the same. Checkout is not available from this page.
      </p>

      {/* ✅ Din “fee text” tillbaka i min version (globalt, diskret) */}
      <p className="text-center text-slate-500 text-xs mb-14 max-w-2xl mx-auto">
        Listed monthly prices are $9, $19 and $39. Purchase is not available here.
      </p>

      <div className="grid md:grid-cols-3 gap-8 max-w-6xl mx-auto">
        {/* BASIC */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
          className="rounded-3xl border border-slate-800 bg-slate-900/70 shadow-xl shadow-black/30 p-8 flex flex-col justify-between"
        >
          <div>
            <h3 className="text-2xl font-bold mb-2 text-yellow-400">Basic</h3>
            <p className="text-4xl font-extrabold mb-6">$9/mo</p>

            <ul className="mt-6 space-y-3 text-slate-300 text-sm mb-8">
              <li>✔ Save your own offer links</li>
              <li>✔ Simple link structure + tracking basics</li>
              <li>✔ Content planning foundations (routine + structure)</li>
              <li>✔ Daily focus guidance (starter level)</li>
              <li>✔ Email support</li>
            </ul>
          </div>

          <p className="w-full text-center rounded-full bg-slate-800 text-white py-2 font-semibold">
            Purchase is not available
          </p>
        </motion.div>

        {/* PRO */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.1, duration: 0.6 }}
          className="rounded-3xl border border-yellow-500 bg-gradient-to-b from-yellow-500/10 to-yellow-600/5 shadow-xl shadow-yellow-900/30 p-8 flex flex-col justify-between"
        >
          <div>
            <h3 className="text-2xl font-bold mb-2 text-yellow-400">Pro</h3>
            <p className="text-4xl font-extrabold mb-6">$19/mo</p>

            <ul className="space-y-3 text-slate-300 text-sm mb-8">
              <li>✔ Everything in Basic</li>
              <li>✔ Reels generator workflows</li>
              <li>✔ Viral Heads-Up and Smart Suggestions when a verified catalog exists</li>
              <li>✔ Autoaffi Pushes</li>
              <li>✔ AI Coach blueprint you can copy</li>
            </ul>
          </div>

          <p className="w-full text-center rounded-full bg-yellow-500 text-slate-900 font-semibold py-2">
            Purchase is not available
          </p>
        </motion.div>

        {/* ELITE */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.2, duration: 0.6 }}
          className="rounded-3xl border border-slate-800 bg-slate-900/70 shadow-xl shadow-black/30 p-8 flex flex-col justify-between"
        >
          <div>
            <h3 className="text-2xl font-bold mb-2 text-yellow-400">Elite</h3>
            <p className="text-4xl font-extrabold mb-6">$39/mo</p>

            <ul className="space-y-3 text-slate-300 text-sm mb-8">
              <li>✔ Everything in Pro</li>
              <li>✔ Priority support</li>
            </ul>
          </div>

          <p className="w-full text-center rounded-full bg-slate-800 text-white py-2 font-semibold">
            Purchase is not available
          </p>
        </motion.div>
      </div>
    </section>
  );
}