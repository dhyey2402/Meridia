"use client";

import React, { useEffect, useState } from "react";
import { Download, ExternalLink, FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export function PdfPreviewModal({
  open,
  onOpenChange,
  evaluationId,
  title,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  evaluationId: string | null;
  title?: string;
}) {
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (open && evaluationId) {
      setLoading(true);
    }
  }, [open, evaluationId]);

  if (!evaluationId) return null;

  const previewUrl = `/api/evaluations/${evaluationId}/pdf?inline=1#view=FitH`;
  const downloadUrl = `/api/evaluations/${evaluationId}/pdf`;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl w-[95vw] h-[88vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader className="px-5 py-3.5 border-b border-slate-200 bg-slate-50/80 mb-0 pr-12 flex flex-row items-center justify-between gap-4 space-y-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-teal-50 border border-teal-200 text-teal-700">
              <FileText className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <DialogTitle className="text-sm truncate">
                {title || "PDF Evaluation Report Preview"}
              </DialogTitle>
              <DialogDescription className="text-[11px] truncate">
                Rendered from immutable evaluation snapshot
              </DialogDescription>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button variant="outline" size="sm" asChild>
              <a href={previewUrl} target="_blank" rel="noreferrer">
                <ExternalLink className="h-3.5 w-3.5" />
                Open Tab
              </a>
            </Button>
            <Button size="sm" asChild>
              <a href={downloadUrl} download>
                <Download className="h-3.5 w-3.5" />
                Download PDF
              </a>
            </Button>
          </div>
        </DialogHeader>

        <div className="relative flex-1 bg-slate-200/70">
          {loading && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-slate-50/90 z-10">
              <Loader2 className="h-6 w-6 animate-spin text-teal-700" />
              <span className="text-xs font-medium text-slate-600">
                Rendering PDF preview...
              </span>
            </div>
          )}
          <iframe
            key={evaluationId}
            src={previewUrl}
            title={title || "Evaluation PDF Preview"}
            className="h-full w-full border-0"
            onLoad={() => setLoading(false)}
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
