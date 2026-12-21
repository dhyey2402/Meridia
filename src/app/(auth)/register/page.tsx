"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, Cpu } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";

export default function RegisterPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState({
    companyName: "",
    registeredName: "",
    industry: "Precision Engineering & CNC Machining",
    city: "Rajkot",
    state: "Gujarat",
    country: "India",
    gstin: "",
    iec: "",
    phone: "",
    baseCurrency: "INR" as "INR" | "USD" | "EUR",
    name: "",
    email: "",
    password: "",
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error?.message ?? "Registration failed");
        return;
      }
      toast.success("Company workspace created");
      router.push("/overview");
      router.refresh();
    } catch {
      toast.error("Network error during registration");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-center bg-slate-50 px-4 py-10">
      <div className="mx-auto w-full max-w-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-900 text-white">
            <Cpu className="h-5 w-5 text-teal-400" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900">
              Meridia Onboarding
            </h1>
            <p className="text-xs text-slate-500">
              Set up your isolated manufacturing exporter workspace
            </p>
          </div>
        </div>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 mb-4">
              <Building2 className="h-4 w-4 text-teal-700" />
              Company & Primary Administrator Details
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Company Display Name *</Label>
                  <Input
                    required
                    value={form.companyName}
                    onChange={(e) => setForm({ ...form, companyName: e.target.value })}
                    placeholder="e.g. Apex Castings Pvt. Ltd."
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Registered Legal Name</Label>
                  <Input
                    value={form.registeredName}
                    onChange={(e) =>
                      setForm({ ...form, registeredName: e.target.value })
                    }
                    placeholder="Same as display name if omitted"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Manufacturing Industry</Label>
                  <Input
                    value={form.industry}
                    onChange={(e) => setForm({ ...form, industry: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Base Reporting Currency</Label>
                  <Select
                    value={form.baseCurrency}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        baseCurrency: e.target.value as "INR" | "USD" | "EUR",
                      })
                    }
                  >
                    <option value="INR">INR (Indian Rupee ₹)</option>
                    <option value="USD">USD (US Dollar $)</option>
                    <option value="EUR">EUR (Euro €)</option>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label>City</Label>
                  <Input
                    value={form.city}
                    onChange={(e) => setForm({ ...form, city: e.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>State / Country</Label>
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      value={form.state}
                      onChange={(e) => setForm({ ...form, state: e.target.value })}
                      placeholder="State"
                    />
                    <Input
                      value={form.country}
                      onChange={(e) => setForm({ ...form, country: e.target.value })}
                      placeholder="Country"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>GSTIN (Optional)</Label>
                  <Input
                    value={form.gstin}
                    onChange={(e) => setForm({ ...form, gstin: e.target.value })}
                    placeholder="24AABCM1234F1Z5"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>IEC Code (Optional)</Label>
                  <Input
                    value={form.iec}
                    onChange={(e) => setForm({ ...form, iec: e.target.value })}
                    placeholder="AABCM1234F"
                  />
                </div>
              </div>

              <div className="border-t border-slate-100 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <Label>Administrator Name *</Label>
                  <Input
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder="e.g. Rajesh Patel"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Phone</Label>
                  <Input
                    value={form.phone}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    placeholder="+91 98250 12345"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Work Email *</Label>
                  <Input
                    type="email"
                    required
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    placeholder="rajesh@company.in"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Password (min 8 chars) *</Label>
                  <Input
                    type="password"
                    required
                    minLength={8}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder="Create a strong password"
                  />
                </div>
              </div>

              <Button type="submit" className="w-full" disabled={loading}>
                {loading ? "Creating workspace..." : "Create Company Workspace"}
              </Button>
            </form>

            <div className="mt-4 text-center text-xs text-slate-500">
              Already registered?{" "}
              <Link href="/login" className="font-medium text-teal-700 hover:underline">
                Sign in here
              </Link>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
