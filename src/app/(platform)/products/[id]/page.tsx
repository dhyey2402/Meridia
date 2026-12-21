"use client";

import React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { DecisionBadge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate, toIsoDate } from "@/lib/dates/calendar";

export default function ProductDetailPage() {
  const params = useParams<{ id: string }>();

  const { data, isLoading } = useQuery({
    queryKey: ["product", params.id],
    queryFn: async () => {
      const res = await fetch(`/api/products/${params.id}`);
      if (!res.ok) throw new Error("Not found");
      return res.json();
    },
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
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="font-mono text-xs font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded">
              {product.sku}
            </span>
            <h1 className="text-lg font-bold text-slate-900">{product.name}</h1>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {product.category} · {product.materialType} · Typical Batch:{" "}
            {product.typicalBatchSize} {product.unit} · Scrap: {product.standardScrapPct}%
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/products">
            <ArrowLeft className="h-3.5 w-3.5" />
            All Products
          </Link>
        </Button>
      </div>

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
