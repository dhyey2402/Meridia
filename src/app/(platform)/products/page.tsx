"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, Eye, Package, Plus, Search } from "lucide-react";
import { toast } from "sonner";
import { Badge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { formatMoney, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";

export default function ProductsPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const [newProd, setNewProd] = useState({
    sku: "",
    name: "",
    category: "Precision CNC Components",
    materialType: "Stainless Steel SS316",
    unit: "PCS",
    typicalBatchSize: "500",
    standardScrapPct: "2",
    defaultResourceId: "",
    cycleTimeMinutes: "12",
    setupTimeMinutes: "60",
    defaultQaDays: "2",
    defaultPackagingDays: "1",
    rawMaterialCost: "210",
    labourMachineCost: "140",
    overheadCost: "35",
  });

  const { data, isLoading } = useQuery({
    queryKey: ["products", search, includeArchived],
    queryFn: async () => {
      const qs = new URLSearchParams({
        ...(search ? { search } : {}),
        ...(includeArchived ? { includeArchived: "true" } : {}),
      });
      const res = await fetch(`/api/products?${qs.toString()}`);
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const { data: resData } = useQuery({
    queryKey: ["resources-list"],
    queryFn: async () => (await fetch("/api/production/resources")).json(),
  });

  const createMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        sku: newProd.sku,
        name: newProd.name,
        category: newProd.category,
        materialType: newProd.materialType,
        unit: newProd.unit,
        typicalBatchSize: Number(newProd.typicalBatchSize),
        standardScrapPct: Number(newProd.standardScrapPct),
        defaultResourceId: newProd.defaultResourceId || null,
        cycleTimeMinutes: Number(newProd.cycleTimeMinutes),
        setupTimeMinutes: Number(newProd.setupTimeMinutes),
        defaultQaDays: Number(newProd.defaultQaDays),
        defaultPackagingDays: Number(newProd.defaultPackagingDays),
        ...(newProd.defaultResourceId
          ? {
              operations: [
                {
                  sequence: 1,
                  operationName: "Primary Manufacturing",
                  resourceId: newProd.defaultResourceId,
                  cycleTimeMinutes: Number(newProd.cycleTimeMinutes),
                  setupTimeMinutes: Number(newProd.setupTimeMinutes),
                },
              ],
            }
          : {}),
        costComponents: [
          {
            category: "RAW_MATERIAL",
            costBasis: "PER_UNIT",
            amount: Number(newProd.rawMaterialCost || 0),
            currency: "INR",
            isCashOutflow: true,
          },
          {
            category: "MACHINE_OPERATION",
            costBasis: "PER_UNIT",
            amount: Number(newProd.labourMachineCost || 0),
            currency: "INR",
            isCashOutflow: true,
          },
          {
            category: "OVERHEAD",
            costBasis: "PER_UNIT",
            amount: Number(newProd.overheadCost || 0),
            currency: "INR",
            isCashOutflow: false,
          },
        ],
      };

      const res = await fetch("/api/products", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed");
      return json;
    },
    onSuccess: () => {
      toast.success("Product created");
      setCreateOpen(false);
      queryClient.invalidateQueries({ queryKey: ["products"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const archiveMutation = useMutation({
    mutationFn: async ({ id, isArchived }: { id: string; isArchived: boolean }) => {
      const res = await fetch(`/api/products/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isArchived }),
      });
      if (!res.ok) throw new Error("Failed");
    },
    onSuccess: () => {
      toast.success("Product status updated");
      queryClient.invalidateQueries({ queryKey: ["products"] });
    },
  });

  const products = data?.products || [];
  const resources = resData?.resources || [];

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Product Master & Routings
          </h1>
          <p className="text-xs text-slate-500">
            Maintain export SKUs, sequential manufacturing operations, cycle times, and default cost structures.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href="/imports">Import Products</Link>
          </Button>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Product
          </Button>
        </div>
      </div>

      <Card>
        <CardContent className="p-3.5 flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SKU, product name, material alloy..."
              className="pl-9"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={includeArchived}
              onChange={(e) => setIncludeArchived(e.target.checked)}
              className="rounded border-slate-300"
            />
            Show archived products
          </label>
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
          ) : products.length === 0 ? (
            <div className="py-12 text-center">
              <Package className="h-8 w-8 mx-auto text-slate-300 mb-2" />
              <div className="text-sm font-medium text-slate-700">No products found</div>
              <Button size="sm" className="mt-3" onClick={() => setCreateOpen(true)}>
                Create First Product
              </Button>
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">SKU</th>
                  <th className="px-4 py-3 font-medium">Product Name</th>
                  <th className="px-4 py-3 font-medium">Material</th>
                  <th className="px-4 py-3 font-medium">Routing</th>
                  <th className="px-4 py-3 font-medium text-right">Batch / Scrap</th>
                  <th className="px-4 py-3 font-medium text-right">Latest Cost</th>
                  <th className="px-4 py-3 font-medium text-right">RFQs</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map(
                  (p: {
                    id: string;
                    sku: string;
                    name: string;
                    category: string;
                    materialType: string;
                    unit: string;
                    typicalBatchSize: number;
                    standardScrapPct: string;
                    isArchived: boolean;
                    defaultResource?: { code: string } | null;
                    operations: Array<{ resource: { code: string } }>;
                    costHistories: Array<{
                      unitCost: string;
                      currency: CurrencyCode;
                      effectiveDate: string;
                    }>;
                    _count: { rfqLineItems: number };
                  }) => (
                    <tr key={p.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-mono font-semibold text-teal-800">
                        <Link href={`/products/${p.id}`} className="hover:underline">
                          {p.sku}
                        </Link>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900">
                          {p.name}
                          {p.isArchived && (
                            <Badge className="ml-2 bg-slate-100 text-slate-500 border-slate-200">
                              Archived
                            </Badge>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">{p.category}</div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{p.materialType}</td>
                      <td className="px-4 py-3 text-slate-600 font-mono">
                        {p.operations.length > 0
                          ? p.operations.map((o) => o.resource.code).join(" → ")
                          : p.defaultResource?.code ?? "—"}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600">
                        {p.typicalBatchSize} {p.unit} ({p.standardScrapPct}%)
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {p.costHistories[0] ? (
                          <div>
                            <div className="font-semibold text-slate-900">
                              {formatMoney(
                                p.costHistories[0].unitCost,
                                p.costHistories[0].currency
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {formatDisplayDate(p.costHistories[0].effectiveDate)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-amber-700 font-medium">No record</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums text-slate-600">
                        {p._count.rfqLineItems}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1">
                          <Button variant="ghost" size="sm" asChild>
                            <Link href={`/products/${p.id}`}>
                              <Eye className="h-3.5 w-3.5" />
                            </Link>
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() =>
                              archiveMutation.mutate({
                                id: p.id,
                                isArchived: !p.isArchived,
                              })
                            }
                            title={p.isArchived ? "Restore" : "Archive"}
                          >
                            <Archive className="h-3.5 w-3.5 text-slate-400" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Create Manufacturing Product</DialogTitle>
            <DialogDescription>
              Define SKU specifications, production cycle times, and baseline cost structure.
            </DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <Label>SKU / Part Code *</Label>
              <Input
                value={newProd.sku}
                onChange={(e) => setNewProd({ ...newProd, sku: e.target.value })}
                placeholder="MPC-FLG-204"
              />
            </div>
            <div className="space-y-1">
              <Label>Product Name *</Label>
              <Input
                value={newProd.name}
                onChange={(e) => setNewProd({ ...newProd, name: e.target.value })}
                placeholder="SS316 CNC Machined Flange"
              />
            </div>
            <div className="space-y-1">
              <Label>Category</Label>
              <Input
                value={newProd.category}
                onChange={(e) => setNewProd({ ...newProd, category: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label>Material Grade</Label>
              <Input
                value={newProd.materialType}
                onChange={(e) => setNewProd({ ...newProd, materialType: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label>Unit</Label>
              <Input
                value={newProd.unit}
                onChange={(e) => setNewProd({ ...newProd, unit: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label>Default Resource</Label>
              <Select
                value={newProd.defaultResourceId}
                onChange={(e) =>
                  setNewProd({ ...newProd, defaultResourceId: e.target.value })
                }
              >
                <option value="">Select production line/machine...</option>
                {resources.map((r: { id: string; code: string; name: string }) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Typical Batch Size</Label>
              <Input
                type="number"
                value={newProd.typicalBatchSize}
                onChange={(e) =>
                  setNewProd({ ...newProd, typicalBatchSize: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Standard Scrap %</Label>
              <Input
                type="number"
                step="0.5"
                value={newProd.standardScrapPct}
                onChange={(e) =>
                  setNewProd({ ...newProd, standardScrapPct: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Cycle Time (Min / Unit)</Label>
              <Input
                type="number"
                step="0.5"
                value={newProd.cycleTimeMinutes}
                onChange={(e) =>
                  setNewProd({ ...newProd, cycleTimeMinutes: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Setup Time (Min / Batch)</Label>
              <Input
                type="number"
                value={newProd.setupTimeMinutes}
                onChange={(e) =>
                  setNewProd({ ...newProd, setupTimeMinutes: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Default Raw Material Cost / Unit (INR)</Label>
              <Input
                type="number"
                value={newProd.rawMaterialCost}
                onChange={(e) =>
                  setNewProd({ ...newProd, rawMaterialCost: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Default Machining & Labour / Unit (INR)</Label>
              <Input
                type="number"
                value={newProd.labourMachineCost}
                onChange={(e) =>
                  setNewProd({ ...newProd, labourMachineCost: e.target.value })
                }
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={createMutation.isPending || !newProd.sku || !newProd.name}
              onClick={() => createMutation.mutate()}
            >
              {createMutation.isPending ? "Saving..." : "Create Product"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
