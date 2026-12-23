"use client";

import React, { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/badge";
import { formatDisplayDate, toIsoDate } from "@/lib/dates/calendar";

export default function SettingsPage() {
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ["company-settings"],
    queryFn: async () => (await fetch("/api/company")).json(),
  });

  const [companyForm, setCompanyForm] = useState({
    name: "",
    registeredName: "",
    industry: "",
    address: "",
    city: "",
    state: "",
    country: "",
    gstin: "",
    iec: "",
    contactPerson: "",
    email: "",
    phone: "",
    baseCurrency: "INR",
    timeZone: "Asia/Kolkata",
  });

  const [rulesForm, setRulesForm] = useState({
    defaultTargetMarginPct: "20",
    minAcceptableMarginPct: "12",
    marginTolerancePctPts: "0",
    maxOrderConcessionBase: "",
    availableWorkingCapital: "1500000",
    committedWorkingCapital: "0",
    defaultEfficiencyPct: "85",
    dailyWorkingHours: "8",
    defaultProductionBufferDays: "2",
    defaultMaterialLeadDays: "7",
    defaultQaDurationDays: "2",
    defaultPackagingDurationDays: "1",
    costStalenessDays: "90",
    fxStalenessDays: "30",
    defaultFreightResponsibility: "BUYER_PAID",
    planningHorizonDays: "180",
    holidaysCsv: "",
  });

  const [newRate, setNewRate] = useState({
    sourceCurrency: "USD",
    targetCurrency: "INR",
    rate: "85.00",
    effectiveDate: toIsoDate(new Date()),
    sourceNote: "Manual treasury reference",
  });

  const [pwForm, setPwForm] = useState({
    currentPassword: "",
    newPassword: "",
  });

  useEffect(() => {
    if (data?.company) {
      const c = data.company;
      setCompanyForm({
        name: c.name || "",
        registeredName: c.registeredName || "",
        industry: c.industry || "",
        address: c.address || "",
        city: c.city || "",
        state: c.state || "",
        country: c.country || "",
        gstin: c.gstin || "",
        iec: c.iec || "",
        contactPerson: c.contactPerson || "",
        email: c.email || "",
        phone: c.phone || "",
        baseCurrency: c.baseCurrency || "INR",
        timeZone: c.timeZone || "Asia/Kolkata",
      });
    }
    if (data?.settings) {
      const s = data.settings;
      setRulesForm({
        defaultTargetMarginPct: String(Number(s.defaultTargetMargin) * 100),
        minAcceptableMarginPct: String(Number(s.minAcceptableMargin) * 100),
        marginTolerancePctPts: String(Number(s.marginTolerance ?? 0) * 100),
        maxOrderConcessionBase:
          s.maxOrderConcessionBase !== null && s.maxOrderConcessionBase !== undefined
            ? String(s.maxOrderConcessionBase)
            : "",
        availableWorkingCapital: String(s.availableWorkingCapital),
        committedWorkingCapital: String(s.committedWorkingCapital),
        defaultEfficiencyPct: String(s.defaultEfficiencyPct),
        dailyWorkingHours: String(s.dailyWorkingHours),
        defaultProductionBufferDays: String(s.defaultProductionBufferDays),
        defaultMaterialLeadDays: String(s.defaultMaterialLeadDays),
        defaultQaDurationDays: String(s.defaultQaDurationDays),
        defaultPackagingDurationDays: String(s.defaultPackagingDurationDays),
        costStalenessDays: String(s.costStalenessDays),
        fxStalenessDays: String(s.fxStalenessDays),
        defaultFreightResponsibility: s.defaultFreightResponsibility,
        planningHorizonDays: String(s.planningHorizonDays),
        holidaysCsv: Array.isArray(s.holidays) ? s.holidays.join(", ") : "",
      });
    }
  }, [data]);

  const saveSettingsMutation = useMutation({
    mutationFn: async () => {
      const holidays = rulesForm.holidaysCsv
        .split(",")
        .map((x) => x.trim())
        .filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));

      const res = await fetch("/api/company", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          company: {
            ...companyForm,
            gstin: companyForm.gstin || null,
            iec: companyForm.iec || null,
          },
          settings: {
            defaultTargetMargin: Number(rulesForm.defaultTargetMarginPct) / 100,
            minAcceptableMargin: Number(rulesForm.minAcceptableMarginPct) / 100,
            marginTolerance: Number(rulesForm.marginTolerancePctPts || 0) / 100,
            maxOrderConcessionBase:
              rulesForm.maxOrderConcessionBase.trim() === ""
                ? null
                : Number(rulesForm.maxOrderConcessionBase),
            availableWorkingCapital: Number(rulesForm.availableWorkingCapital),
            committedWorkingCapital: Number(rulesForm.committedWorkingCapital),
            defaultEfficiencyPct: Number(rulesForm.defaultEfficiencyPct),
            dailyWorkingHours: Number(rulesForm.dailyWorkingHours),
            defaultProductionBufferDays: Number(rulesForm.defaultProductionBufferDays),
            defaultMaterialLeadDays: Number(rulesForm.defaultMaterialLeadDays),
            defaultQaDurationDays: Number(rulesForm.defaultQaDurationDays),
            defaultPackagingDurationDays: Number(rulesForm.defaultPackagingDurationDays),
            costStalenessDays: Number(rulesForm.costStalenessDays),
            fxStalenessDays: Number(rulesForm.fxStalenessDays),
            defaultFreightResponsibility: rulesForm.defaultFreightResponsibility,
            planningHorizonDays: Number(rulesForm.planningHorizonDays),
            holidays,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed to save settings");
      return json;
    },
    onSuccess: () => {
      toast.success("Company profile and business rules saved");
      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
      queryClient.invalidateQueries({ queryKey: ["me"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const addRateMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/company/exchange-rates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newRate),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed");
      return json;
    },
    onSuccess: () => {
      toast.success("Exchange rate added");
      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteRateMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/company/exchange-rates?id=${id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Delete failed");
    },
    onSuccess: () => {
      toast.success("Exchange rate removed");
      queryClient.invalidateQueries({ queryKey: ["company-settings"] });
    },
  });

  const passwordMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pwForm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed");
      return json;
    },
    onSuccess: () => {
      toast.success("Password updated and sessions refreshed");
      setPwForm({ currentPassword: "", newPassword: "" });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-48" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  const exchangeRates = data?.exchangeRates || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Company Settings & Configurable Business Rules
          </h1>
          <p className="text-xs text-slate-500">
            Values below are editable prototype assumptions (not fixed industry benchmarks) snapshotted on every RFQ evaluation.
          </p>
        </div>
        <Button
          size="sm"
          disabled={saveSettingsMutation.isPending}
          onClick={() => saveSettingsMutation.mutate()}
        >
          <Save className="h-3.5 w-3.5" />
          {saveSettingsMutation.isPending ? "Saving..." : "Save All Settings"}
        </Button>
      </div>

      {/* Company Profile */}
      <Card>
        <CardHeader>
          <CardTitle>Company Identity & Compliance Profile</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="space-y-1">
            <Label>Company Name</Label>
            <Input
              value={companyForm.name}
              onChange={(e) => setCompanyForm({ ...companyForm, name: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label>Registered Legal Name</Label>
            <Input
              value={companyForm.registeredName}
              onChange={(e) =>
                setCompanyForm({ ...companyForm, registeredName: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Industry</Label>
            <Input
              value={companyForm.industry}
              onChange={(e) =>
                setCompanyForm({ ...companyForm, industry: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Base Currency</Label>
            <Select
              value={companyForm.baseCurrency}
              onChange={(e) =>
                setCompanyForm({ ...companyForm, baseCurrency: e.target.value })
              }
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
            </Select>
          </div>
          <div className="space-y-1">
            <Label>City</Label>
            <Input
              value={companyForm.city}
              onChange={(e) => setCompanyForm({ ...companyForm, city: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label>State</Label>
            <Input
              value={companyForm.state}
              onChange={(e) => setCompanyForm({ ...companyForm, state: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label>GSTIN (Optional)</Label>
            <Input
              value={companyForm.gstin}
              onChange={(e) => setCompanyForm({ ...companyForm, gstin: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label>IEC Code (Optional)</Label>
            <Input
              value={companyForm.iec}
              onChange={(e) => setCompanyForm({ ...companyForm, iec: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label>Contact Person</Label>
            <Input
              value={companyForm.contactPerson}
              onChange={(e) =>
                setCompanyForm({ ...companyForm, contactPerson: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Email</Label>
            <Input
              value={companyForm.email}
              onChange={(e) => setCompanyForm({ ...companyForm, email: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label>Phone</Label>
            <Input
              value={companyForm.phone}
              onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <Label>Time Zone</Label>
            <Input
              value={companyForm.timeZone}
              onChange={(e) =>
                setCompanyForm({ ...companyForm, timeZone: e.target.value })
              }
            />
          </div>
        </CardContent>
      </Card>

      {/* Configurable Business Rules */}
      <Card>
        <CardHeader>
          <CardTitle>Configurable Evaluation Assumptions & Thresholds</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="space-y-1">
              <Label>Default Target Margin (%)</Label>
              <Input
                type="number"
                step="0.1"
                min="0"
                max="99.99"
                value={rulesForm.defaultTargetMarginPct}
                onChange={(e) =>
                  setRulesForm({ ...rulesForm, defaultTargetMarginPct: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Min Acceptable Floor Margin (%)</Label>
              <Input
                type="number"
                step="0.1"
                min="0"
                max="99.99"
                value={rulesForm.minAcceptableMarginPct}
                onChange={(e) =>
                  setRulesForm({ ...rulesForm, minAcceptableMarginPct: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Margin Tolerance (percentage points)</Label>
              <Input
                type="number"
                step="0.05"
                min="0"
                max="100"
                value={rulesForm.marginTolerancePctPts}
                onChange={(e) =>
                  setRulesForm({ ...rulesForm, marginTolerancePctPts: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Max Concession Cap ({companyForm.baseCurrency}, blank = uncapped)</Label>
              <Input
                type="number"
                step="0.01"
                min="0"
                placeholder="Uncapped"
                value={rulesForm.maxOrderConcessionBase}
                onChange={(e) =>
                  setRulesForm({ ...rulesForm, maxOrderConcessionBase: e.target.value })
                }
              />
            </div>
          </div>

          {(() => {
            const targetPct = Number(rulesForm.defaultTargetMarginPct || 0);
            const floorPct = Number(rulesForm.minAcceptableMarginPct || 0);
            const tolPts = Number(rulesForm.marginTolerancePctPts || 0);
            const capVal =
              rulesForm.maxOrderConcessionBase.trim() === ""
                ? null
                : Number(rulesForm.maxOrderConcessionBase);
            const policyInvalid =
              floorPct < 0 ||
              floorPct > targetPct ||
              targetPct >= 100 ||
              tolPts < 0 ||
              tolPts > 100 ||
              (capVal !== null && capVal < 0);
            const effectiveThresholdPct = Math.max(floorPct, targetPct - tolPts);
            const sampleCost = 90;
            const strictQuote =
              targetPct < 100 ? Math.ceil((sampleCost / (1 - targetPct / 100)) * 100) / 100 : 0;
            const toleratedMinQuote =
              effectiveThresholdPct < 100
                ? Math.ceil((sampleCost / (1 - effectiveThresholdPct / 100)) * 100) / 100
                : 0;
            return (
              <div
                className={`rounded-md border px-3 py-2.5 text-xs ${
                  policyInvalid
                    ? "border-rose-300 bg-rose-50 text-rose-800"
                    : "border-slate-200 bg-slate-50 text-slate-700"
                }`}
              >
                {policyInvalid ? (
                  <span className="font-medium">
                    Invalid policy: require 0% ≤ Floor ≤ Target &lt; 100%, 0 ≤ Tolerance ≤ 100
                    pp, and non-negative concession cap.
                  </span>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>Live Approval Threshold:</strong> max({floorPct.toFixed(2)}% floor,{" "}
                      {targetPct.toFixed(2)}% target − {tolPts.toFixed(2)} pp tolerance) ={" "}
                      <strong className="text-slate-900">
                        {effectiveThresholdPct.toFixed(2)}%
                      </strong>
                      {tolPts === 0 || capVal === 0 ? " (No below-target concession allowed)" : ""}
                    </span>
                    <span className="tabular-nums text-slate-600">
                      Example on ₹90 unit cost: target quote{" "}
                      <strong>{companyForm.baseCurrency} {strictQuote.toFixed(2)}</strong>
                      {effectiveThresholdPct < targetPct
                        ? ` · tolerated down to ${companyForm.baseCurrency} ${toleratedMinQuote.toFixed(2)}${
                            capVal !== null ? ` (order cap ${companyForm.baseCurrency} ${capVal.toFixed(2)})` : ""
                          }`
                        : ""}
                    </span>
                  </div>
                )}
              </div>
            );
          })()}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="space-y-1">
            <Label>Available Working Capital ({companyForm.baseCurrency})</Label>
            <Input
              type="number"
              value={rulesForm.availableWorkingCapital}
              onChange={(e) =>
                setRulesForm({ ...rulesForm, availableWorkingCapital: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Committed Working Capital ({companyForm.baseCurrency})</Label>
            <Input
              type="number"
              value={rulesForm.committedWorkingCapital}
              onChange={(e) =>
                setRulesForm({ ...rulesForm, committedWorkingCapital: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Default QA Duration (Days)</Label>
            <Input
              type="number"
              value={rulesForm.defaultQaDurationDays}
              onChange={(e) =>
                setRulesForm({ ...rulesForm, defaultQaDurationDays: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Default Packaging Duration (Days)</Label>
            <Input
              type="number"
              value={rulesForm.defaultPackagingDurationDays}
              onChange={(e) =>
                setRulesForm({
                  ...rulesForm,
                  defaultPackagingDurationDays: e.target.value,
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Default Production Buffer (Days)</Label>
            <Input
              type="number"
              value={rulesForm.defaultProductionBufferDays}
              onChange={(e) =>
                setRulesForm({
                  ...rulesForm,
                  defaultProductionBufferDays: e.target.value,
                })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Planning Horizon (Days)</Label>
            <Input
              type="number"
              value={rulesForm.planningHorizonDays}
              onChange={(e) =>
                setRulesForm({ ...rulesForm, planningHorizonDays: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>Cost Staleness Threshold (Days)</Label>
            <Input
              type="number"
              value={rulesForm.costStalenessDays}
              onChange={(e) =>
                setRulesForm({ ...rulesForm, costStalenessDays: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>FX Staleness Threshold (Days)</Label>
            <Input
              type="number"
              value={rulesForm.fxStalenessDays}
              onChange={(e) =>
                setRulesForm({ ...rulesForm, fxStalenessDays: e.target.value })
              }
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>Company Holidays (YYYY-MM-DD, comma separated)</Label>
            <Input
              value={rulesForm.holidaysCsv}
              onChange={(e) =>
                setRulesForm({ ...rulesForm, holidaysCsv: e.target.value })
              }
              placeholder="2026-01-26, 2026-08-15, 2026-10-02"
            />
          </div>
          </div>
        </CardContent>
      </Card>

      {/* Multi-Currency Manual Exchange Rates */}
      <Card>
        <CardHeader>
          <CardTitle>Manual Exchange Rate Configuration (Explicit Direction)</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 items-end text-xs">
            <div className="space-y-1">
              <Label>1 Unit Of</Label>
              <Select
                value={newRate.sourceCurrency}
                onChange={(e) =>
                  setNewRate({ ...newRate, sourceCurrency: e.target.value })
                }
              >
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="INR">INR</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Equals (Rate)</Label>
              <Input
                type="number"
                step="0.01"
                value={newRate.rate}
                onChange={(e) => setNewRate({ ...newRate, rate: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label>Target Currency</Label>
              <Select
                value={newRate.targetCurrency}
                onChange={(e) =>
                  setNewRate({ ...newRate, targetCurrency: e.target.value })
                }
              >
                <option value="INR">INR</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Effective Date</Label>
              <Input
                type="date"
                value={newRate.effectiveDate}
                onChange={(e) =>
                  setNewRate({ ...newRate, effectiveDate: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Source / Note</Label>
              <Input
                value={newRate.sourceNote}
                onChange={(e) =>
                  setNewRate({ ...newRate, sourceNote: e.target.value })
                }
              />
            </div>
            <Button
              size="sm"
              disabled={addRateMutation.isPending}
              onClick={() => addRateMutation.mutate()}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Rate
            </Button>
          </div>

          <div className="border border-slate-200 rounded-md overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2">Explicit Conversion</th>
                  <th className="px-4 py-2">Effective Date</th>
                  <th className="px-4 py-2">Source Note</th>
                  <th className="px-4 py-2 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {exchangeRates.map(
                  (r: {
                    id: string;
                    sourceCurrency: string;
                    targetCurrency: string;
                    rate: string;
                    effectiveDate: string;
                    sourceNote: string | null;
                  }) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2 font-mono font-semibold text-slate-900">
                        1 {r.sourceCurrency} = {Number(r.rate).toFixed(4)} {r.targetCurrency}
                      </td>
                      <td className="px-4 py-2 tabular-nums">
                        {formatDisplayDate(r.effectiveDate)}
                      </td>
                      <td className="px-4 py-2 text-slate-600">{r.sourceNote || "—"}</td>
                      <td className="px-4 py-2 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => deleteRateMutation.mutate(r.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-slate-400 hover:text-red-600" />
                        </Button>
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Account Password Change */}
      <Card>
        <CardHeader>
          <CardTitle>Security — Change Administrator Password</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
          <div className="space-y-1">
            <Label>Current Password</Label>
            <Input
              type="password"
              value={pwForm.currentPassword}
              onChange={(e) =>
                setPwForm({ ...pwForm, currentPassword: e.target.value })
              }
            />
          </div>
          <div className="space-y-1">
            <Label>New Password (min 8 chars)</Label>
            <Input
              type="password"
              value={pwForm.newPassword}
              onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
            />
          </div>
          <div>
            <Button
              variant="outline"
              size="sm"
              disabled={
                !pwForm.currentPassword ||
                pwForm.newPassword.length < 8 ||
                passwordMutation.isPending
              }
              onClick={() => passwordMutation.mutate()}
            >
              Update Password
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
