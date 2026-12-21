import { redirect } from "next/navigation";
import { prisma } from "@/lib/database/prisma";
import { getSession } from "@/lib/security/auth";
import { AppShell } from "@/components/layout/app-shell";

export default async function PlatformLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  const company = await prisma.company.findUnique({
    where: { id: session.companyId },
    select: { isDemo: true, name: true, baseCurrency: true },
  });

  return (
    <AppShell
      user={{
        id: session.userId,
        name: session.name,
        email: session.email,
        companyName: company?.name ?? session.companyName,
        baseCurrency: company?.baseCurrency ?? session.baseCurrency,
        isDemo: company?.isDemo ?? false,
      }}
    >
      {children}
    </AppShell>
  );
}
