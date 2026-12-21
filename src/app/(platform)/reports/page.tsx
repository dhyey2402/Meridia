"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Download, Eye, FileText } from "lucide-react";
import { PdfPreviewModal } from "@/components/shared/pdf-preview-modal";
import { Badge, DecisionBadge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";

export default function ReportsPage() {
  const [previewTarget, setPreviewTarget] = useState<{
    id: string;
    title: string;
  } | null>(null);

  const { data: meData } = useQuery({
    queryKey: ["me"],
    queryFn: async () => (await fetch("/api/auth/me")).json(),
  });
  const baseCur: CurrencyCode = meData?.user?.company?.baseCurrency || "INR";

  const { data, isLoading } = useQuery({
    queryKey: ["reports"],
    queryFn: async () => {
      const res = await fetch("/api/reports");
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const evaluations = data?.evaluations || [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-bold tracking-tight text-slate-900">
          Immutable Evaluation Reports & PDF Export
        </h1>
        <p className="text-xs text-slate-500">
          Every PDF report renders directly from its versioned evaluation snapshot, preserving historical exchange rates, costs, and rules.
        </p>
      </div>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {isLoading ? (
            <div className="p-6 space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : evaluations.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              <FileText className="h-8 w-8 mx-auto text-slate-300 mb-2" />
              No evaluation snapshots generated yet.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-3 font-medium">RFQ & Version</th>
                  <th className="px-4 py-3 font-medium">Buyer</th>
                  <th className="px-4 py-3 font-medium">Decision</th>
                  <th className="px-4 py-3 font-medium text-right">Order Value</th>
                  <th className="px-4 py-3 font-medium text-right">Margin</th>
                  <th className="px-4 py-3 font-medium">Evaluated On</th>
                  <th className="px-4 py-3 font-medium">By</th>
                  <th className="px-4 py-3 font-medium text-right">Report Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {evaluations.map(
                  (ev: {
                    id: string;
                    versionNumber: number;
                    isLatest: boolean;
                    primaryDecision: string;
                    offeredOrderValueBase: string | null;
                    actualMarginPct: string | null;
                    createdAt: string;
                    createdBy: { name: string };
                    rfq: { rfqNumber: string; buyerName: string; buyerCountry: string };
                  }) => (
                    <tr key={ev.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3">
                        <span className="font-semibold text-slate-900">
                          {ev.rfq.rfqNumber}
                        </span>{" "}
                        <Badge className="ml-1 bg-slate-100 text-slate-700 border-slate-200">
                          v{ev.versionNumber}
                        </Badge>
                        {ev.isLatest && (
                          <Badge className="ml-1 bg-teal-50 text-teal-700 border-teal-200">
                            Latest
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-800">{ev.rfq.buyerName}</div>
                        <div className="text-[11px] text-slate-400">
                          {ev.rfq.buyerCountry}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <DecisionBadge decision={ev.primaryDecision} />
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatMoney(ev.offeredOrderValueBase, baseCur, { compact: true })}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {formatPct(ev.actualMarginPct)}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-600">
                        {formatDisplayDate(ev.createdAt)}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{ev.createdBy.name}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          <Button variant="outline" size="sm" asChild>
                            <Link href={`/evaluations/${ev.id}`}>
                              <Eye className="h-3.5 w-3.5" />
                              Inspect
                            </Link>
                          </Button>
                          <Button
                            size="sm"
                            onClick={() =>
                              setPreviewTarget({
                                id: ev.id,
                                title: `Meridia_${ev.rfq.rfqNumber}_v${ev.versionNumber}.pdf`,
                              })
                            }
                          >
                            <Download className="h-3.5 w-3.5" />
                            PDF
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
      <PdfPreviewModal
        open={Boolean(previewTarget)}
        onOpenChange={(open) => {
          if (!open) setPreviewTarget(null);
        }}
        evaluationId={previewTarget?.id ?? null}
        title={previewTarget?.title}
      />
    </div>
  );
}
