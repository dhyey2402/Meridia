"use client";

import React, { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Archive,
  Copy,
  Eye,
  FileText,
  Play,
  Plus,
  Search,
} from "lucide-react";
import { toast } from "sonner";
import { Badge, DecisionBadge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { formatMoney, formatPct, type CurrencyCode } from "@/lib/currency/decimal";
import { formatDisplayDate } from "@/lib/dates/calendar";

export default function RfqsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [decision, setDecision] = useState("");
  const [page, setPage] = useState(1);

  const { data: meData } = useQuery({
    queryKey: ["me"],
    queryFn: async () => (await fetch("/api/auth/me")).json(),
  });
  const baseCurrency: CurrencyCode = meData?.user?.company?.baseCurrency || "INR";

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["rfqs", search, status, decision, page],
    queryFn: async () => {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: "15",
        ...(search ? { search } : {}),
        ...(status ? { status } : {}),
        ...(decision ? { decision } : {}),
      });
      const res = await fetch(`/api/rfqs?${qs.toString()}`);
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const hasFilters = Boolean(search || status || decision);

  const duplicateMutation = useMutation({
    mutationFn: async (rfqId: string) => {
      const res = await fetch(`/api/rfqs/${rfqId}/duplicate`, { method: "POST" });
      if (!res.ok) throw new Error("Duplicate failed");
      return res.json();
    },
    onSuccess: (res) => {
      toast.success(`Created duplicate ${res.rfq.rfqNumber}`);
      queryClient.invalidateQueries({ queryKey: ["rfqs"] });
      router.push(`/rfqs/${res.rfq.id}`);
    },
    onError: () => toast.error("Could not duplicate RFQ"),
  });

  const evaluateMutation = useMutation({
    mutationFn: async (rfqId: string) => {
      const res = await fetch(`/api/rfqs/${rfqId}/evaluate`, { method: "POST" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Evaluation failed");
      return json;
    },
    onSuccess: (res) => {
      toast.success(`Evaluated (v${res.versionNumber}) -> ${res.result.primaryDecision}`);
      queryClient.invalidateQueries({ queryKey: ["rfqs"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
      router.push(`/evaluations/${res.evaluationId}`);
    },
    onError: (err: Error) => toast.error(err.message),
  });

  const archiveMutation = useMutation({
    mutationFn: async (rfqId: string) => {
      const res = await fetch(`/api/rfqs/${rfqId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "ARCHIVE" }),
      });
      if (!res.ok) throw new Error("Archive failed");
      return res.json();
    },
    onSuccess: () => {
      toast.success("RFQ archived");
      queryClient.invalidateQueries({ queryKey: ["rfqs"] });
    },
  });

  const rfqs = data?.rfqs || [];
  const pagination = data?.pagination;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            RFQs & Export Orders
          </h1>
          <p className="text-xs text-slate-500">
            Manage export enquiries, run deterministic evaluations, and compare evaluation versions.
          </p>
        </div>
        <Button asChild size="sm">
          <Link href="/evaluate/new">
            <Plus className="h-3.5 w-3.5" />
            New RFQ Evaluation
          </Link>
        </Button>
      </div>

      <Card>
        <CardContent className="p-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <div className="relative sm:col-span-2">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search RFQ #, buyer name, country..."
                className="pl-9"
              />
            </div>
            <Select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="">Active RFQs</option>
              <option value="DRAFT">Draft</option>
              <option value="READY_FOR_EVALUATION">Ready for Evaluation</option>
              <option value="EVALUATED">Evaluated</option>
              <option value="ARCHIVED">Archived</option>
            </Select>
            <Select
              value={decision}
              onChange={(e) => {
                setDecision(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All Decisions</option>
              <option value="ACCEPT">ACCEPT</option>
              <option value="REPRICE">REPRICE</option>
              <option value="CHANGE_DATE">CHANGE DATE</option>
              <option value="CHANGE_TERMS">CHANGE TERMS</option>
              <option value="NEED_INPUT">NEED INPUT</option>
            </Select>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0 overflow-x-auto">
          {isError ? (
            <div className="py-12 px-4 text-center space-y-2">
              <div className="text-sm font-medium text-red-700">
                Could not load RFQs right now.
              </div>
              <Button variant="outline" size="sm" onClick={() => refetch()}>
                Retry
              </Button>
            </div>
          ) : isLoading ? (
            <div className="p-6 space-y-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : rfqs.length === 0 ? (
            <div className="py-14 text-center">
              <FileText className="h-8 w-8 mx-auto text-slate-300 mb-2" />
              <div className="text-sm font-medium text-slate-700">
                {hasFilters ? "No matching RFQs found" : "No RFQs found"}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                {hasFilters
                  ? "Adjust your search or clear active filters to inspect your enquiries."
                  : "Create a new order evaluation to assess profitability, capacity, and working capital."}
              </p>
              <div className="mt-4 flex justify-center gap-2">
                {hasFilters && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSearch("");
                      setStatus("");
                      setDecision("");
                      setPage(1);
                    }}
                  >
                    Clear filters
                  </Button>
                )}
                <Button asChild size="sm">
                  <Link href="/evaluate/new">Evaluate an order</Link>
                </Button>
              </div>
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 sticky top-0">
                <tr>
                  <th className="px-4 py-3 font-medium">RFQ #</th>
                  <th className="px-4 py-3 font-medium">Buyer & Destination</th>
                  <th className="px-4 py-3 font-medium">Products</th>
                  <th className="px-4 py-3 font-medium">Lifecycle</th>
                  <th className="px-4 py-3 font-medium">Decision</th>
                  <th className="px-4 py-3 font-medium text-right">Value ({baseCurrency})</th>
                  <th className="px-4 py-3 font-medium text-right">Margin</th>
                  <th className="px-4 py-3 font-medium">Cargo-Ready</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rfqs.map(
                  (rfq: {
                    id: string;
                    rfqNumber: string;
                    buyerName: string;
                    buyerCountry: string;
                    orderCurrency: string;
                    status: string;
                    latestDecision: string | null;
                    requestedCargoReadyDate: string;
                    lineItems: Array<{ product: { name: string; sku: string } }>;
                    evaluations: Array<{
                      id: string;
                      versionNumber: number;
                      offeredOrderValueBase: string | null;
                      actualMarginPct: string | null;
                      feasibleCargoReadyDate: string | null;
                    }>;
                  }) => {
                    const latestEval = rfq.evaluations[0];
                    return (
                      <tr key={rfq.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <Link
                            href={
                              latestEval
                                ? `/evaluations/${latestEval.id}`
                                : `/rfqs/${rfq.id}`
                            }
                            className="font-semibold text-teal-700 hover:underline"
                          >
                            {rfq.rfqNumber}
                          </Link>
                          <div className="text-[11px] text-slate-400">
                            {rfq.orderCurrency}
                            {latestEval ? ` · v${latestEval.versionNumber}` : ""}
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">
                            {rfq.buyerName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {rfq.buyerCountry}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-slate-700 max-w-[200px]">
                          <div className="truncate">
                            {rfq.lineItems[0]?.product.name ?? "—"}
                          </div>
                          {rfq.lineItems.length > 1 && (
                            <span className="text-[10px] font-medium text-teal-700">
                              +{rfq.lineItems.length - 1} more item(s)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <Badge className="bg-slate-50 text-slate-700 border-slate-200">
                            {rfq.status.replace(/_/g, " ")}
                          </Badge>
                        </td>
                        <td className="px-4 py-3">
                          <DecisionBadge decision={rfq.latestDecision} />
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {formatMoney(
                            latestEval?.offeredOrderValueBase,
                            baseCurrency,
                            { compact: true }
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {formatPct(latestEval?.actualMarginPct)}
                        </td>
                        <td className="px-4 py-3 tabular-nums text-slate-600">
                          <div>Req: {formatDisplayDate(rfq.requestedCargoReadyDate)}</div>
                          {latestEval?.feasibleCargoReadyDate && (
                            <div className="text-[11px] text-slate-400">
                              Feas: {formatDisplayDate(latestEval.feasibleCargoReadyDate)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            {latestEval && (
                              <Button
                                variant="ghost"
                                size="sm"
                                asChild
                                title="View Evaluation Results"
                              >
                                <Link href={`/evaluations/${latestEval.id}`}>
                                  <Eye className="h-3.5 w-3.5" />
                                </Link>
                              </Button>
                            )}
                            <Button variant="ghost" size="sm" asChild title="Edit RFQ">
                              <Link href={`/rfqs/${rfq.id}`}>Edit</Link>
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Run Evaluation"
                              disabled={evaluateMutation.isPending}
                              onClick={() => evaluateMutation.mutate(rfq.id)}
                            >
                              <Play className="h-3.5 w-3.5 text-teal-700" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              title="Duplicate RFQ"
                              onClick={() => duplicateMutation.mutate(rfq.id)}
                            >
                              <Copy className="h-3.5 w-3.5" />
                            </Button>
                            {rfq.status !== "ARCHIVED" && (
                              <Button
                                variant="ghost"
                                size="sm"
                                title="Archive RFQ"
                                onClick={() => archiveMutation.mutate(rfq.id)}
                              >
                                <Archive className="h-3.5 w-3.5 text-slate-400" />
                              </Button>
                            )}
                          </div>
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

      {pagination && pagination.totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>
            Showing page {pagination.page} of {pagination.totalPages} ({pagination.total}{" "}
            RFQs)
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= pagination.totalPages}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
