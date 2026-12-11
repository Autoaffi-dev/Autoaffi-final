"use client";
import { motion } from "framer-motion";
import { signIn } from "next-auth/react";

export default function LoginPage() {
  return (
    <main className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#050912] px-6 text-[#faf8f3]">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[url('/media/autoaffi-gold-waves.png')] bg-cover bg-center opacity-40"
      />
      <motion.div
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, ease: "easeInOut" }}
        className="relative w-full max-w-md rounded-3xl border border-[#ffc847]/30 bg-[#070a10]/80 p-10 text-center shadow-xl"
      >
        <h1 className="mb-6 text-4xl font-extrabold">
          Welcome to{" "}
          <span className="text-[#ffc025]">Autoaffi</span>
        </h1>
        <p className="mb-8 text-[#faf8f3]/80">
          Log in to manage your campaigns, content and performance with ease.
        </p>
        <button
          onClick={() => signIn("google", { callbackUrl: "/login/dashboard" })}
          className="w-full rounded-full bg-[linear-gradient(125deg,#ffda56,#ffbb20)] py-3 font-semibold text-[#171005] shadow hover:brightness-110"
        >
          Continue with Google
        </button>
      </motion.div>
    </main>
  );
}