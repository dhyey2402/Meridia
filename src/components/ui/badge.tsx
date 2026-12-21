import * as React from "react";
import { cn } from "@/lib/utils";

export function Badge({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium tracking-tight",
        className
      )}
    >
      {children}
    </span>
  );
}

const DECISION_STYLES: Record<string, { label: string; classes: string }> = {
  ACCEPT: {
    label: "ACCEPT",
    classes: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  REPRICE: {
    label: "REPRICE",
    classes: "bg-amber-50 text-amber-800 border-amber-200",
  },
  CHANGE_DATE: {
    label: "CHANGE DATE",
    classes: "bg-orange-50 text-orange-800 border-orange-200",
  },
  CHANGE_TERMS: {
    label: "CHANGE TERMS",
    classes: "bg-blue-50 text-blue-700 border-blue-200",
  },
  NEED_INPUT: {
    label: "NEED INPUT",
    classes: "bg-slate-100 text-slate-700 border-slate-300",
  },
};

export function DecisionBadge({
  decision,
  size = "sm",
}: {
  decision: string | null | undefined;
  size?: "sm" | "lg";
}) {
  if (!decision) {
    return (
      <Badge className="bg-slate-50 text-slate-500 border-slate-200">
        PENDING
      </Badge>
    );
  }
  const style = DECISION_STYLES[decision] ?? {
    label: decision,
    classes: "bg-slate-100 text-slate-700 border-slate-200",
  };
  return (
    <Badge
      className={cn(
        style.classes,
        size === "lg" && "px-3 py-1 text-sm font-semibold tracking-wide"
      )}
    >
      {style.label}
    </Badge>
  );
}

export function GateBadge({ status }: { status: "PASS" | "FAIL" | "MISSING" | string }) {
  if (status === "PASS") {
    return (
      <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">PASS</Badge>
    );
  }
  if (status === "FAIL") {
    return <Badge className="bg-red-50 text-red-700 border-red-200">FAIL</Badge>;
  }
  return (
    <Badge className="bg-slate-100 text-slate-700 border-slate-300">MISSING</Badge>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return (
    <div className={cn("animate-pulse rounded-md bg-slate-200/70", className)} />
  );
}
