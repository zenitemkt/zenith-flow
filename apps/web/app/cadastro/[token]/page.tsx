import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@zenite-mkt/db";
import { SignupForm } from "./SignupForm";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cadastro de cliente · Zenite", robots: { index: false, follow: false } };

export default async function SignupPage({ params }: { params: { token: string } }) {
  const signup = await prisma.clientSignup.findUnique({ where: { token: params.token }, select: { status: true } });
  if (!signup) notFound();
  return (
    <main className="min-h-screen bg-[#F7F5F2] px-4 py-8 text-[#101828]" style={{ fontFamily: "Manrope, system-ui, sans-serif" }}>
      <div className="mx-auto flex max-w-2xl flex-col gap-5">
        <header className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo-z.svg" alt="Zenite" className="h-9 w-9" />
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[#F84C12]">Zenite Marketing Hub</p>
            <h1 className="text-xl font-bold" style={{ fontFamily: "Poppins, system-ui, sans-serif" }}>Cadastro de cliente</h1>
          </div>
        </header>
        <SignupForm token={params.token} status={signup.status} />
      </div>
    </main>
  );
}
