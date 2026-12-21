"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label, Select } from "@/components/ui/input";
import { formatDisplayDate } from "@/lib/dates/calendar";

type EntityType =
  | "PRODUCTS"
  | "HISTORICAL_COSTS"
  | "PRODUCTION_RESOURCES"
  | "PRODUCTION_COMMITMENTS";

export default function ImportsPage() {
  const queryClient = useQueryClient();
  const [entityType, setEntityType] = useState<EntityType>("PRODUCTS");
  const [dragActive, setDragActive] = useState(false);
  const [preview, setPreview] = useState<{
    fileName: string;
    fileSizeBytes: number;
    headers: string[];
    totalRows: number;
    previewRows: Record<string, string>[];
    allRows: Record<string, string>[];
    schema: {
      requiredFields: Array<{ key: string; label: string }>;
      optionalFields: Array<{ key: string; label: string }>;
    };
  } | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [rowErrors, setRowErrors] = useState<Array<{ rowNumber: number; message: string }>>([]);

  const { data: historyData } = useQuery({
    queryKey: ["import-history"],
    queryFn: async () => (await fetch("/api/imports/history")).json(),
  });

  const handleFile = async (file: File) => {
    setRowErrors([]);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("entityType", entityType);

    const res = await fetch("/api/imports/preview", {
      method: "POST",
      body: fd,
    });
    const json = await res.json();
    if (!res.ok) {
      toast.error(json.error?.message || "Could not parse spreadsheet");
      return;
    }
    setPreview(json);
    setMapping(json.autoMapping || {});
    toast.success(`Loaded ${json.totalRows} rows from ${json.fileName}`);
  };

  const commitMutation = useMutation({
    mutationFn: async () => {
      if (!preview) throw new Error("No preview");
      const res = await fetch("/api/imports/commit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType,
          fileName: preview.fileName,
          fileSizeBytes: preview.fileSizeBytes,
          columnMapping: mapping,
          rows: preview.allRows,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (Array.isArray(json.error?.details)) {
          setRowErrors(json.error.details);
        }
        throw new Error(json.error?.message || "Import failed");
      }
      return json;
    },
    onSuccess: (res) => {
      toast.success(
        `Imported ${res.importedRows} row(s), skipped ${res.skippedRows} duplicate(s)`
      );
      setPreview(null);
      setRowErrors([]);
      queryClient.invalidateQueries({ queryKey: ["import-history"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["historical-costs"] });
      queryClient.invalidateQueries({ queryKey: ["resources"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const batches = historyData?.batches || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            CSV & Excel Data Import
          </h1>
          <p className="text-xs text-slate-500">
            Safely import master data with column mapping, duplicate detection, and atomic database transactions.
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <a href={`/api/imports/template?entityType=${entityType}`} download>
            <Download className="h-3.5 w-3.5" />
            Download CSV Template
          </a>
        </Button>
      </div>

      {/* Step 1: Select Dataset & Upload */}
      <Card>
        <CardContent className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
            <div className="space-y-1.5">
              <Label>Target Master Dataset</Label>
              <Select
                value={entityType}
                onChange={(e) => {
                  setEntityType(e.target.value as EntityType);
                  setPreview(null);
                  setRowErrors([]);
                }}
              >
                <option value="PRODUCTS">Products Master</option>
                <option value="HISTORICAL_COSTS">Historical Product Costs</option>
                <option value="PRODUCTION_RESOURCES">Production Resources</option>
                <option value="PRODUCTION_COMMITMENTS">
                  Existing Production Commitments
                </option>
              </Select>
            </div>
            <div className="sm:col-span-2 text-xs text-slate-500">
              Accepted formats: <span className="font-mono">.csv</span> and{" "}
              <span className="font-mono">.xlsx</span> (max 5 MB). Formula prefixes are neutralized and macros are never executed.
            </div>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              const f = e.dataTransfer.files[0];
              if (f) handleFile(f);
            }}
            className={`rounded-lg border-2 border-dashed p-8 text-center transition-colors ${
              dragActive
                ? "border-teal-600 bg-teal-50/60"
                : "border-slate-300 bg-slate-50/60"
            }`}
          >
            <Upload className="h-7 w-7 mx-auto text-slate-400 mb-2" />
            <div className="text-sm font-medium text-slate-800">
              Drag & drop a CSV or XLSX spreadsheet here
            </div>
            <div className="mt-1 text-xs text-slate-500">or choose a file from disk</div>
            <label className="mt-3 inline-flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-xs hover:bg-slate-50">
              <FileSpreadsheet className="h-3.5 w-3.5 text-teal-700" />
              Select File
              <input
                type="file"
                accept=".csv,.xlsx"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleFile(f);
                }}
              />
            </label>
          </div>
        </CardContent>
      </Card>

      {/* Column Mapping & Preview */}
      {preview && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>
              Column Mapping & Preview — {preview.fileName} ({preview.totalRows} rows)
            </CardTitle>
            <Button
              size="sm"
              disabled={commitMutation.isPending}
              onClick={() => commitMutation.mutate()}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {commitMutation.isPending ? "Importing..." : "Validate & Commit Import"}
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            {rowErrors.length > 0 && (
              <div className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-800 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4" />
                  Transaction Rolled Back — Row-Level Errors ({rowErrors.length})
                </div>
                <ul className="list-disc pl-5 space-y-0.5">
                  {rowErrors.slice(0, 15).map((err, i) => (
                    <li key={i}>
                      Row {err.rowNumber}: {err.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                ...preview.schema.requiredFields.map((f) => ({ ...f, req: true })),
                ...preview.schema.optionalFields.map((f) => ({ ...f, req: false })),
              ].map((field) => (
                <div key={field.key} className="space-y-1">
                  <Label>
                    {field.label} {field.req ? "*" : ""}
                  </Label>
                  <Select
                    value={mapping[field.key] || ""}
                    onChange={(e) =>
                      setMapping({ ...mapping, [field.key]: e.target.value })
                    }
                  >
                    <option value="">-- Unmapped --</option>
                    {preview.headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </Select>
                </div>
              ))}
            </div>

            <div className="border border-slate-200 rounded-md overflow-x-auto max-h-72">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 sticky top-0">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    {preview.headers.map((h) => (
                      <th key={h} className="px-3 py-2">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {preview.previewRows.map((row, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-1.5 text-slate-400">{idx + 2}</td>
                      {preview.headers.map((h) => (
                        <td key={h} className="px-3 py-1.5 text-slate-700 whitespace-nowrap">
                          {row[h]}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Import History */}
      <Card>
        <CardHeader>
          <CardTitle>Import Audit History</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Dataset</th>
                <th className="px-4 py-2.5">File Name</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Imported / Total</th>
                <th className="px-4 py-2.5 text-right">Duplicates Skipped</th>
                <th className="px-4 py-2.5">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    No spreadsheet imports executed yet.
                  </td>
                </tr>
              ) : (
                batches.map(
                  (b: {
                    id: string;
                    entityType: string;
                    fileName: string;
                    status: string;
                    importedRows: number;
                    totalRows: number;
                    skippedRows: number;
                    createdAt: string;
                  }) => (
                    <tr key={b.id}>
                      <td className="px-4 py-2.5 font-medium text-slate-800">
                        {b.entityType.replace(/_/g, " ")}
                      </td>
                      <td className="px-4 py-2.5 font-mono">{b.fileName}</td>
                      <td className="px-4 py-2.5">
                        <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">
                          {b.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {b.importedRows} / {b.totalRows}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-500">
                        {b.skippedRows}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-600">
                        {formatDisplayDate(b.createdAt)}
                      </td>
                    </tr>
                  )
                )
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
