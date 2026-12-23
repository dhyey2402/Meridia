"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Cpu, Lock, Mail } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

export function LoginForm({ showDemoShortcut }: { showDemoShortcut: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error?.message ?? "Sign-in failed");
        return;
      }
      toast.success(`Welcome back, ${data.user.name}`);
      router.push("/overview");
      router.refresh();
    } catch {
      toast.error("Network error while signing in");
    } finally {
      setLoading(false);
    }
  };

  const fillDemo = () => {
    setEmail("rajesh.patel@meridianprecision.in");
    setPassword("Meridian@2026");
  };

  return (
    <div className="min-h-screen flex flex-col justify-center bg-slate-50 px-4 py-12">
      <div className="mx-auto w-full max-w-md">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white shadow-sm">
            <Cpu className="h-5 w-5 text-teal-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Meridia
            </h1>
            <p className="text-xs text-slate-500">
              Should you accept this export order? Decide with numbers before committing.
            </p>
          </div>
        </div>

        <Card>
          <CardContent className="p-6">
            <h2 className="text-base font-semibold text-slate-900">
              Sign in to your workspace
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Check the buyer&apos;s price, your factory schedule, material readiness, and working capital in one evaluation.
            </p>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email">Work Email</Label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <Input
                    id="email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.in"
                    className="pl-9"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="password">Password</Label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                  <Input
                    id="password"
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="pl-9"
                  />
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Signing in..." : "Sign In"}
              </Button>
            </form>

            {showDemoShortcut && (
              <div className="mt-5 rounded-md border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      Local Demo Company (Fictional Sample Data)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Meridian Precision Components Pvt. Ltd., Rajkot
                    </div>
                  </div>
                  <Button type="button" variant="outline" size="sm" onClick={fillDemo}>
                    Fill Demo
                  </Button>
                </div>
                <div className="mt-2 font-mono text-[11px] text-slate-600">
                  rajesh.patel@meridianprecision.in / Meridian@2026
                </div>
              </div>
            )}

            <div className="mt-5 text-center text-xs text-slate-500">
              New exporter?{" "}
              <Link
                href="/register"
                className="font-medium text-teal-700 hover:underline"
              >
                Register your company
              </Link>
            </div>
          </CardContent>
        </Card>

        <p className="mt-6 text-center text-[11px] text-slate-400">
          Meridia Prototype 0 · Pre-Order Trade Execution Intelligence
        </p>
      </div>
    </div>
  );
}
