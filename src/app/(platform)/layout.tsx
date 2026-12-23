import { redirect } from "next/navigation";
import { prisma } from "@/lib/database/prisma";
import { getSession } from "@/lib/security/auth";
import { AppShell } from "@/components/layout/app-shell";
import { BreadcrumbProvider } from "@/components/layout/breadcrumb-context";

export default async function PlatformLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getSession();
  if (!session) {
    redirect("/login");
  }

  const [company, user] = await Promise.all([
    prisma.company.findUnique({
      where: { id: session.companyId },
      select: { isDemo: true, name: true, baseCurrency: true },
    }),
    prisma.user.findUnique({
      where: { id: session.userId },
      select: { onboardingDismissed: true },
    }),
  ]);

  return (
    <BreadcrumbProvider>
      <AppShell
        user={{
          id: session.userId,
          name: session.name,
          email: session.email,
          companyName: company?.name ?? session.companyName,
          baseCurrency: company?.baseCurrency ?? session.baseCurrency,
          isDemo: company?.isDemo ?? false,
          onboardingDismissed: user?.onboardingDismissed ?? false,
        }}
      >
        {children}
      </AppShell>
    </BreadcrumbProvider>
  );
}
