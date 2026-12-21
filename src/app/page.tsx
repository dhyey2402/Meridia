import { redirect } from "next/navigation";
import { getSession } from "@/lib/security/auth";

export default async function HomePage() {
  const session = await getSession();
  if (session) {
    redirect("/overview");
  }
  redirect("/login");
}
