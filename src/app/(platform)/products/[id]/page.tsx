"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useBreadcrumbContext } from "@/components/layout/breadcrumb-context";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Edit3, Plus, Save, Trash2, X } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { DecisionBadge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { formatMoney, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate, toIsoDate } from "@/lib/dates/calendar";

interface EditableOperation {
  sequence: number;
  operationName: string;
  resourceId: string;
  cycleTimeMinutes: string;
  setupTimeMinutes: string;
}

export default function ProductDetailPage() {
  const params = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const { setBreadcrumbOverride, resetBreadcrumbOverride } = useBreadcrumbContext();
  const [editing, setEditing] = useState(false);

  const { data, isLoading } = useQuery({
    queryKey: ["product", params.id],
    queryFn: async () => {
      const res = await fetch(`/api/products/${params.id}`);
      if (!res.ok) throw new Error("Not found");
      return res.json();
    },
  });

  useEffect(() => {
    if (data?.product?.sku) {
      setBreadcrumbOverride({ entityLabel: data.product.sku });
    }
    return () => resetBreadcrumbOverride();
  }, [data?.product?.sku]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: resData } = useQuery({
    queryKey: ["production-resources-for-product"],
    queryFn: async () => (await fetch("/api/production/resources")).json(),
  });
  const resources = (resData?.resources || []) as Array<{
    id: string;
    code: string;
    name: string;
    isActive: boolean;
  }>;

  const [editForm, setEditForm] = useState<{
    name: string;
    category: string;
    description: string;
    materialType: string;
    unit: string;
    typicalBatchSize: string;
    standardScrapPct: string;
    defaultResourceId: string;
    cycleTimeMinutes: string;
    setupTimeMinutes: string;
    defaultQaDays: string;
    defaultPackagingDays: string;
    operations: EditableOperation[];
  } | null>(null);

  const openEditor = () => {
    const prod = data?.product;
    if (!prod) return;
    setEditForm({
      name: prod.name || "",
      category: prod.category || "",
      description: prod.description || "",
      materialType: prod.materialType || "",
      unit: prod.unit || "PCS",
      typicalBatchSize: String(prod.typicalBatchSize ?? 100),
      standardScrapPct: String(prod.standardScrapPct ?? "2"),
      defaultResourceId: prod.defaultResourceId || "",
      cycleTimeMinutes: String(prod.cycleTimeMinutes ?? "10"),
      setupTimeMinutes: String(prod.setupTimeMinutes ?? "60"),
      defaultQaDays: String(prod.defaultQaDays ?? 2),
      defaultPackagingDays: String(prod.defaultPackagingDays ?? 1),
      operations: (prod.operations || []).map(
        (op: {
          sequence: number;
          operationName: string;
          resourceId: string;
          cycleTimeMinutes: string;
          setupTimeMinutes: string;
        }) => ({
          sequence: op.sequence,
          operationName: op.operationName,
          resourceId: op.resourceId,
          cycleTimeMinutes: String(op.cycleTimeMinutes),
          setupTimeMinutes: String(op.setupTimeMinutes),
        })
      ),
    });
    setEditing(true);
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!editForm) return;
      const res = await fetch(`/api/products/${params.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editForm.name,
          category: editForm.category,
          description: editForm.description.trim() || null,
          materialType: editForm.materialType,
          unit: editForm.unit,
          typicalBatchSize: Number(editForm.typicalBatchSize),
          standardScrapPct: Number(editForm.standardScrapPct),
          defaultResourceId: editForm.defaultResourceId || null,
          cycleTimeMinutes: Number(editForm.cycleTimeMinutes),
          setupTimeMinutes: Number(editForm.setupTimeMinutes),
          defaultQaDays: Number(editForm.defaultQaDays),
          defaultPackagingDays: Number(editForm.defaultPackagingDays),
          operations: editForm.operations.map((op, idx) => ({
            sequence: idx + 1,
            operationName: op.operationName,
            resourceId: op.resourceId,
            cycleTimeMinutes: Number(op.cycleTimeMinutes),
            setupTimeMinutes: Number(op.setupTimeMinutes),
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed to update product");
      return json;
    },
    onSuccess: () => {
      toast.success("Product & sequential operation routing updated");
      setEditing(false);
      queryClient.invalidateQueries({ queryKey: ["product", params.id] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-24" />
        <Skeleton className="h-72" />
      </div>
    );
  }

  const product = data?.product;
  if (!product) return null;

  const trendData = [...(product.costHistories || [])]
    .reverse()
    .map(
      (h: { effectiveDate: string; unitCost: string; currency: string }) => ({
        date: toIsoDate(h.effectiveDate),
        unitCost: Number(h.unitCost),
        currency: h.currency,
      })
    );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-xs font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
              {product.sku}
            </span>
            <h1 className="text-lg font-bold text-slate-900">{product.name}</h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {product.category} · {product.materialType} · Typical Batch:{" "}
            {product.typicalBatchSize} {product.unit} · Scrap: {product.standardScrapPct}% · QA{" "}
            {product.defaultQaDays}d · Pack {product.defaultPackagingDays}d
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!editing ? (
            <Button size="sm" onClick={openEditor}>
              <Edit3 className="h-3.5 w-3.5" />
              Edit Product & Routing
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => setEditing(false)}>
              <X className="h-3.5 w-3.5" />
              Cancel Edit
            </Button>
          )}
          <Button variant="outline" size="sm" asChild>
            <Link href="/products">
              <ArrowLeft className="h-3.5 w-3.5" />
              All Products
            </Link>
          </Button>
        </div>
      </div>

      {editing && editForm && (
        <Card className="border-teal-200 bg-teal-50/20">
          <CardHeader>
            <CardTitle>Edit Product Master & Multi-Operation Routing</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <Label>Product Name *</Label>
                <Input
                  value={editForm.name}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Category</Label>
                <Input
                  value={editForm.category}
                  onChange={(e) => setEditForm({ ...editForm, category: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Material Type</Label>
                <Input
                  value={editForm.materialType}
                  onChange={(e) =>
                    setEditForm({ ...editForm, materialType: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Unit</Label>
                <Input
                  value={editForm.unit}
                  onChange={(e) => setEditForm({ ...editForm, unit: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <Label>Typical Batch Size</Label>
                <Input
                  type="number"
                  min="1"
                  value={editForm.typicalBatchSize}
                  onChange={(e) =>
                    setEditForm({ ...editForm, typicalBatchSize: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Standard Scrap (%)</Label>
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  max="99.9"
                  value={editForm.standardScrapPct}
                  onChange={(e) =>
                    setEditForm({ ...editForm, standardScrapPct: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Default QA Duration (Days)</Label>
                <Input
                  type="number"
                  min="0"
                  value={editForm.defaultQaDays}
                  onChange={(e) =>
                    setEditForm({ ...editForm, defaultQaDays: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Default Packaging (Days)</Label>
                <Input
                  type="number"
                  min="0"
                  value={editForm.defaultPackagingDays}
                  onChange={(e) =>
                    setEditForm({ ...editForm, defaultPackagingDays: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-200 pt-3">
              <div className="space-y-1">
                <Label>Fallback Single Default Resource</Label>
                <Select
                  value={editForm.defaultResourceId}
                  onChange={(e) =>
                    setEditForm({ ...editForm, defaultResourceId: e.target.value })
                  }
                >
                  <option value="">None / Use Operations Below</option>
                  {resources
                    .filter((r) => r.isActive)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.code} — {r.name}
                      </option>
                    ))}
                </Select>
              </div>
              <div className="space-y-1">
                <Label>Default Cycle Time (min/unit)</Label>
                <Input
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={editForm.cycleTimeMinutes}
                  onChange={(e) =>
                    setEditForm({ ...editForm, cycleTimeMinutes: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Default Setup Time (min/batch)</Label>
                <Input
                  type="number"
                  step="1"
                  min="0"
                  value={editForm.setupTimeMinutes}
                  onChange={(e) =>
                    setEditForm({ ...editForm, setupTimeMinutes: e.target.value })
                  }
                />
              </div>
            </div>

            <div className="space-y-1">
              <Label>Description</Label>
              <Textarea
                rows={2}
                value={editForm.description}
                onChange={(e) =>
                  setEditForm({ ...editForm, description: e.target.value })
                }
              />
            </div>

            <div className="border-t border-slate-200 pt-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <div className="font-semibold text-slate-900">
                    Sequential Multi-Operation Route ({editForm.operations.length})
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Leave empty to use the fallback single default resource above, or add sequential stages (Casting → CNC → Heat Treatment → Finishing).
                  </div>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    setEditForm({
                      ...editForm,
                      operations: [
                        ...editForm.operations,
                        {
                          sequence: editForm.operations.length + 1,
                          operationName: "Machining / Operation",
                          resourceId: resources[0]?.id || editForm.defaultResourceId || "",
                          cycleTimeMinutes: "10",
                          setupTimeMinutes: "30",
                        },
                      ],
                    })
                  }
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Operation Step
                </Button>
              </div>

              {editForm.operations.map((op, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end rounded border border-slate-200 bg-white p-2.5"
                >
                  <div className="sm:col-span-1 text-center font-mono font-semibold text-slate-500 py-2">
                    #{idx + 1}
                  </div>
                  <div className="sm:col-span-3 space-y-1">
                    <Label>Operation Name</Label>
                    <Input
                      value={op.operationName}
                      onChange={(e) => {
                        const next = [...editForm.operations];
                        next[idx] = { ...next[idx]!, operationName: e.target.value };
                        setEditForm({ ...editForm, operations: next });
                      }}
                    />
                  </div>
                  <div className="sm:col-span-4 space-y-1">
                    <Label>Production Resource</Label>
                    <Select
                      value={op.resourceId}
                      onChange={(e) => {
                        const next = [...editForm.operations];
                        next[idx] = { ...next[idx]!, resourceId: e.target.value };
                        setEditForm({ ...editForm, operations: next });
                      }}
                    >
                      <option value="">Select resource...</option>
                      {resources.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.code} — {r.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="sm:col-span-2 space-y-1">
                    <Label>Cycle (min/u)</Label>
                    <Input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={op.cycleTimeMinutes}
                      onChange={(e) => {
                        const next = [...editForm.operations];
                        next[idx] = { ...next[idx]!, cycleTimeMinutes: e.target.value };
                        setEditForm({ ...editForm, operations: next });
                      }}
                    />
                  </div>
                  <div className="sm:col-span-1 space-y-1">
                    <Label>Setup (m)</Label>
                    <Input
                      type="number"
                      min="0"
                      value={op.setupTimeMinutes}
                      onChange={(e) => {
                        const next = [...editForm.operations];
                        next[idx] = { ...next[idx]!, setupTimeMinutes: e.target.value };
                        setEditForm({ ...editForm, operations: next });
                      }}
                    />
                  </div>
                  <div className="sm:col-span-1 flex justify-end">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      onClick={() =>
                        setEditForm({
                          ...editForm,
                          operations: editForm.operations.filter((_, i) => i !== idx),
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-500" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" size="sm" onClick={() => setEditing(false)}>
                Cancel
              </Button>
              <Button
                size="sm"
                disabled={saveMutation.isPending}
                onClick={() => saveMutation.mutate()}
              >
                <Save className="h-3.5 w-3.5" />
                {saveMutation.isPending ? "Saving..." : "Save Product & Routing"}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Historical Unit Cost Trend</CardTitle>
          </CardHeader>
          <CardContent className="h-64">
            {trendData.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-500">
                No historical cost records recorded yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={trendData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <RechartsTooltip />
                  <Line
                    type="monotone"
                    dataKey="unitCost"
                    stroke="#0f766e"
                    strokeWidth={2}
                    dot={{ r: 4 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sequential Manufacturing Operations</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {(product.operations || []).length === 0 ? (
              <div className="text-slate-500">
                Single default resource:{" "}
                {product.defaultResource
                  ? `${product.defaultResource.code} — ${product.defaultResource.name}`
                  : "Unassigned"}{" "}
                ({product.cycleTimeMinutes} min/unit, {product.setupTimeMinutes} min setup)
              </div>
            ) : (
              product.operations.map(
                (op: {
                  id: string;
                  sequence: number;
                  operationName: string;
                  cycleTimeMinutes: string;
                  setupTimeMinutes: string;
                  resource: { code: string; name: string };
                }) => (
                  <div
                    key={op.id}
                    className="flex items-center justify-between rounded border border-slate-200 px-3 py-2"
                  >
                    <div>
                      <span className="font-semibold text-slate-900">
                        {op.sequence}. {op.operationName}
                      </span>
                      <div className="text-[11px] text-slate-500">
                        {op.resource.code} — {op.resource.name}
                      </div>
                    </div>
                    <div className="font-mono text-slate-700 tabular-nums">
                      {op.cycleTimeMinutes}m/u · {op.setupTimeMinutes}m setup
                    </div>
                  </div>
                )
              )
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Historical Cost Records</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Effective Date</th>
                  <th className="px-4 py-2.5 text-right">Batch Qty</th>
                  <th className="px-4 py-2.5 text-right">Unit Cost</th>
                  <th className="px-4 py-2.5">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {product.costHistories.map(
                  (h: {
                    id: string;
                    effectiveDate: string;
                    batchQuantity: number;
                    unitCost: string;
                    currency: CurrencyCode;
                    costSource: string;
                  }) => (
                    <tr key={h.id}>
                      <td className="px-4 py-2.5">{formatDisplayDate(h.effectiveDate)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {h.batchQuantity}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                        {formatMoney(h.unitCost, h.currency)}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{h.costSource}</td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Associated RFQs</CardTitle>
          </CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">RFQ #</th>
                  <th className="px-4 py-2.5">Buyer</th>
                  <th className="px-4 py-2.5 text-right">Qty</th>
                  <th className="px-4 py-2.5">Decision</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {product.rfqLineItems.map(
                  (li: {
                    id: string;
                    quantity: string;
                    rfq: {
                      id: string;
                      rfqNumber: string;
                      buyerName: string;
                      latestDecision: string | null;
                    };
                  }) => (
                    <tr key={li.id}>
                      <td className="px-4 py-2.5">
                        <Link
                          href={`/rfqs/${li.rfq.id}`}
                          className="font-semibold text-teal-700 hover:underline"
                        >
                          {li.rfq.rfqNumber}
                        </Link>
                      </td>
                      <td className="px-4 py-2.5">{li.rfq.buyerName}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{li.quantity}</td>
                      <td className="px-4 py-2.5">
                        <DecisionBadge decision={li.rfq.latestDecision} />
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
