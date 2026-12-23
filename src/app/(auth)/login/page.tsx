import { redirect } from "next/navigation";
import { LoginForm } from "@/components/auth/login-form";
import { prisma } from "@/lib/database/prisma";
import { getSession } from "@/lib/security/auth";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const session = await getSession();
  if (session) {
    redirect("/overview");
  }

  const demoEnvAllowed =
    process.env.NODE_ENV !== "production" ||
    process.env.ENABLE_DEMO_LOGIN === "true";

  let showDemoShortcut = false;
  if (demoEnvAllowed) {
    const demoUser = await prisma.user.findUnique({
      where: { email: "rajesh.patel@meridianprecision.in" },
      select: { id: true },
    });
    showDemoShortcut = Boolean(demoUser);
  }

  return <LoginForm showDemoShortcut={showDemoShortcut} />;
}
