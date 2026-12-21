"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { formatMoney, type CurrencyCode } from "@/lib/currency/decimal";
import { diffCalendarDays, formatDisplayDate, toIsoDate, toUtcDate } from "@/lib/dates/calendar";

export default function HistoricalCostsPage() {
  const queryClient = useQueryClient();
  const [productId, setProductId] = useState("");
  const [open, setOpen] = useState(false);

  const [form, setForm] = useState({
    productId: "",
    effectiveDate: toIsoDate(new Date()),
    batchQuantity: "500",
    currency: "INR" as CurrencyCode,
    costSource: "ACTUAL_BATCH",
    notes: "",
    rawMaterial: "200",
    directLabour: "65",
    machineOp: "75",
    electricity: "20",
    consumables: "15",
    qaPackaging: "25",
    overhead: "30",
  });

  const { data: prodData } = useQuery({
    queryKey: ["products-select"],
    queryFn: async () => (await fetch("/api/products")).json(),
  });

  const { data, isLoading } = useQuery({
    queryKey: ["historical-costs", productId],
    queryFn: async () => {
      const qs = productId ? `?productId=${productId}` : "";
      const res = await fetch(`/api/historical-costs${qs}`);
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const computedUnitCost =
    Number(form.rawMaterial || 0) +
    Number(form.directLabour || 0) +
    Number(form.machineOp || 0) +
    Number(form.electricity || 0) +
    Number(form.consumables || 0) +
    Number(form.qaPackaging || 0) +
    Number(form.overhead || 0);

  const createMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        productId: form.productId,
        effectiveDate: form.effectiveDate,
        batchQuantity: Number(form.batchQuantity),
        currency: form.currency,
        unitCost: computedUnitCost,
        costSource: form.costSource,
        notes: form.notes || undefined,
        components: [
          { category: "RAW_MATERIAL", costBasis: "PER_UNIT", amount: Number(form.rawMaterial || 0), currency: form.currency, isCashOutflow: true },
          { category: "DIRECT_LABOUR", costBasis: "PER_UNIT", amount: Number(form.directLabour || 0), currency: form.currency, isCashOutflow: true },
          { category: "MACHINE_OPERATION", costBasis: "PER_UNIT", amount: Number(form.machineOp || 0), currency: form.currency, isCashOutflow: true },
          { category: "ELECTRICITY", costBasis: "PER_UNIT", amount: Number(form.electricity || 0), currency: form.currency, isCashOutflow: true },
          { category: "CONSUMABLES", costBasis: "PER_UNIT", amount: Number(form.consumables || 0), currency: form.currency, isCashOutflow: true },
          { category: "QUALITY_ASSURANCE", costBasis: "PER_UNIT", amount: Number(form.qaPackaging || 0), currency: form.currency, isCashOutflow: true },
          { category: "OVERHEAD", costBasis: "PER_UNIT", amount: Number(form.overhead || 0), currency: form.currency, isCashOutflow: false },
        ],
      };
      const res = await fetch("/api/historical-costs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed");
      return json;
    },
    onSuccess: () => {
      toast.success("Historical cost record saved");
      setOpen(false);
      queryClient.invalidateQueries({ queryKey: ["historical-costs"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/historical-costs/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
    },
    onSuccess: () => {
      toast.success("Deleted cost record");
      queryClient.invalidateQueries({ queryKey: ["historical-costs"] });
    },
  });

  const products = prodData?.products || [];
  const records = data?.records || [];
  const stalenessDays = data?.costStalenessDays ?? 90;
  const todayUtc = toUtcDate(new Date());

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Historical Manufacturing Costs
          </h1>
          <p className="text-xs text-slate-500">
            Track component-level batch costs per SKU. Records older than {stalenessDays} days are flagged as stale.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href="/imports">Import Costs</Link>
          </Button>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add Cost Record
          </Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-3.5 flex items-center gap-3">
          <div className="w-72">
            <Select value={productId} onChange={(e) => setProductId(e.target.value)}>
              <option value="">All Products</option>
              {products.map((p: { id: string; sku: string; name: string }) => (
                <option key={p.id} value={p.id}>
                  {p.sku} — {p.name}
                </option>
              ))}
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {isLoading ? (
            <div className="p-6 space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">Product</th>
                  <th className="px-4 py-3 font-medium">Effective Date</th>
                  <th className="px-4 py-3 font-medium">Source</th>
                  <th className="px-4 py-3 font-medium text-right">Batch Qty</th>
                  <th className="px-4 py-3 font-medium text-right">Unit Cost</th>
                  <th className="px-4 py-3 font-medium text-right">Total Batch</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {records.map(
                  (r: {
                    id: string;
                    effectiveDate: string;
                    batchQuantity: number;
                    currency: CurrencyCode;
                    unitCost: string;
                    totalBatchCost: string | null;
                    costSource: string;
                    notes: string | null;
                    product: { id: string; sku: string; name: string; unit: string };
                  }) => {
                    const ageDays = Math.abs(
                      diffCalendarDays(todayUtc, toUtcDate(r.effectiveDate))
                    );
                    const isStale = ageDays > stalenessDays;
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <Link
                            href={`/products/${r.product.id}`}
                            className="font-semibold text-teal-800 hover:underline"
                          >
                            {r.product.sku}
                          </Link>
                          <div className="text-[11px] text-slate-500">
                            {r.product.name}
                          </div>
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {formatDisplayDate(r.effectiveDate)}
                        </td>
                        <td className="px-4 py-3 text-slate-600">
                          {r.costSource.replace(/_/g, " ")}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {r.batchQuantity} {r.product.unit}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold tabular-nums">
                          {formatMoney(r.unitCost, r.currency)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600">
                          {formatMoney(r.totalBatchCost, r.currency)}
                        </td>
                        <td className="px-4 py-3">
                          {isStale ? (
                            <Badge className="bg-amber-50 text-amber-800 border-amber-200 gap-1">
                              <AlertTriangle className="h-3 w-3" />
                              Stale ({ageDays}d)
                            </Badge>
                          ) : (
                            <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">
                              Valid ({ageDays}d)
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => deleteMutation.mutate(r.id)}
                          >
                            <Trash2 className="h-3.5 w-3.5 text-slate-400 hover:text-red-600" />
                          </Button>
                        </td>
                      </tr>
                    );
                  }
                )}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Record Historical Batch Cost</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1 col-span-2">
                <Label>Product *</Label>
                <Select
                  value={form.productId}
                  onChange={(e) => setForm({ ...form, productId: e.target.value })}
                >
                  <option value="">Select product...</option>
                  {products.map((p: { id: string; sku: string; name: string }) => (
                    <option key={p.id} value={p.id}>
                      {p.sku} — {p.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Effective Date</Label>
                <Input
                  type="date"
                  value={form.effectiveDate}
                  onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Batch Quantity</Label>
                <Input
                  type="number"
                  value={form.batchQuantity}
                  onChange={(e) => setForm({ ...form, batchQuantity: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Currency</Label>
                <Select
                  value={form.currency}
                  onChange={(e) =>
                    setForm({ ...form, currency: e.target.value as CurrencyCode })
                  }
                >
                  <option value="INR">INR</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Cost Source</Label>
                <Select
                  value={form.costSource}
                  onChange={(e) => setForm({ ...form, costSource: e.target.value })}
                >
                  <option value="ACTUAL_BATCH">Actual Batch</option>
                  <option value="SUPPLIER_QUOTE">Supplier Quote</option>
                  <option value="COSTING_SHEET">Costing Sheet</option>
                </Select>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-3">
              <div className="font-semibold text-slate-800 mb-2">
                Per-Unit Cost Components (Total:{" "}
                <span className="font-mono text-teal-800">
                  {formatMoney(computedUnitCost, form.currency)}
                </span>
                )
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { key: "rawMaterial", label: "Raw Material" },
                  { key: "directLabour", label: "Direct Labour" },
                  { key: "machineOp", label: "Machine Op" },
                  { key: "electricity", label: "Electricity" },
                  { key: "consumables", label: "Consumables" },
                  { key: "qaPackaging", label: "QA & Pkg" },
                  { key: "overhead", label: "Allocated OH" },
                ].map((f) => (
                  <div key={f.key} className="space-y-1">
                    <Label>{f.label}</Label>
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      value={form[f.key as keyof typeof form]}
                      onChange={(e) =>
                        setForm({ ...form, [f.key]: e.target.value })
                      }
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={!form.productId || createMutation.isPending}
                onClick={() => createMutation.mutate()}
              >
                Save Cost Record
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
