"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  BookOpen,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Compass,
  Cpu,
  Factory,
  FileSpreadsheet,
  FileText,
  GitCompare,
  HelpCircle,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  Plus,
  Search,
  Settings,
  User,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { useBreadcrumbContext } from "@/components/layout/breadcrumb-context";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ShellUser {
  id: string;
  name: string;
  email: string;
  companyName: string;
  baseCurrency: string;
  isDemo?: boolean;
  onboardingDismissed?: boolean;
}

const NAV_GROUPS = [
  {
    group: "Orders",
    items: [
      { href: "/overview", label: "Overview", icon: LayoutDashboard },
      { href: "/rfqs", label: "RFQs & Orders", icon: FileText },
      { href: "/scenarios", label: "Compare Options", icon: GitCompare },
      { href: "/reports", label: "Reports", icon: BarChart3 },
    ],
  },
  {
    group: "Factory",
    items: [
      { href: "/products", label: "Products", icon: Package },
      { href: "/historical-costs", label: "Historical Costs", icon: IndianRupee },
      { href: "/capacity", label: "Production Capacity", icon: Factory },
    ],
  },
  {
    group: "Company",
    items: [
      { href: "/imports", label: "Import Data", icon: FileSpreadsheet },
      { href: "/settings", label: "Company Settings", icon: Settings },
    ],
  },
];

const GLOSSARY_TERMS = [
  {
    term: "RFQ",
    def: "Request for Quotation — a buyer enquiry specifying quantity, timing, and offered price before a firm order.",
  },
  {
    term: "Margin",
    def: "(Selling Price − Exporter Cost) ÷ Selling Price. Target 20% on ₹400 cost gives a ₹500 quote.",
  },
  {
    term: "Cargo-ready",
    def: "The date finished goods pass QA & export packing and are ready for dispatch from your factory.",
  },
  {
    term: "Working capital",
    def: "Uncommitted cash available to fund materials and production before buyer payments arrive.",
  },
  {
    term: "Funding gap",
    def: "Peak cash deficit minus uncommitted working capital. Nonzero means extra advance or credit is needed.",
  },
];

function buildBreadcrumbs(
  pathname: string,
  override: {
    entityLabel: string | null;
    parentHref: string | null;
    parentLabel: string | null;
  }
): Array<{ label: string; href: string }> {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) return [{ label: "Overview", href: "/overview" }];

  if (parts[0] === "sample") {
    return [
      { label: "Overview", href: "/overview" },
      { label: "Sample order", href: "/sample" },
    ];
  }

  if (parts[0] === "evaluate" && parts[1] === "new") {
    return [
      { label: "RFQs & Orders", href: "/rfqs" },
      { label: "Evaluate an order", href: "/evaluate/new" },
    ];
  }

  if (parts[0] === "evaluations" && parts[1]) {
    const items: Array<{ label: string; href: string }> = [
      { label: "RFQs & Orders", href: "/rfqs" },
    ];
    if (override.parentHref && override.parentLabel) {
      items.push({ label: override.parentLabel, href: override.parentHref });
    }
    items.push({
      label: override.entityLabel ?? "Result",
      href: pathname,
    });
    return items;
  }

  if (parts[0] === "rfqs" && parts[1]) {
    return [
      { label: "RFQs & Orders", href: "/rfqs" },
      { label: override.entityLabel ?? "Order Details", href: pathname },
    ];
  }

  if (parts[0] === "products" && parts[1]) {
    return [
      { label: "Products", href: "/products" },
      { label: override.entityLabel ?? "Product", href: pathname },
    ];
  }

  const labelMap: Record<string, string> = {
    overview: "Overview",
    rfqs: "RFQs & Orders",
    "historical-costs": "Historical Costs",
    capacity: "Production Capacity",
    scenarios: "Compare Options",
    reports: "Reports",
    imports: "Import Data",
    settings: "Company Settings",
    profile: "Profile",
  };

  return parts.map((p, idx) => ({
    label: labelMap[p] ?? p,
    href: "/" + parts.slice(0, idx + 1).join("/"),
  }));
}

export function AppShell({
  user,
  children,
}: {
  user: ShellUser;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const breadcrumbOverride = useBreadcrumbContext();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<
    Array<{ type: string; id: string; title: string; subtitle: string; href: string }>
  >([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const helpContainerRef = useRef<HTMLDivElement>(null);
  const profileContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (searchContainerRef.current && !searchContainerRef.current.contains(target)) {
        setSearchOpen(false);
      }
      if (helpContainerRef.current && !helpContainerRef.current.contains(target)) {
        setHelpOpen(false);
      }
      if (profileContainerRef.current && !profileContainerRef.current.contains(target)) {
        setProfileMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(trimmed)}`);
        if (res.ok) {
          const data = await res.json();
          setSearchResults(data.results || []);
        }
      } catch {
        // ignore transient search errors
      }
    }, 220);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    toast.success("Signed out");
    router.push("/login");
    router.refresh();
  };

  const handleReopenSetup = async () => {
    setHelpOpen(false);
    try {
      await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onboardingDismissed: false }),
      });
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    } catch {
      // Navigate cleanly even if preference update hits network issue
    }
    router.push("/overview#setup-checklist");
  };

  const breadcrumbs = buildBreadcrumbs(pathname, breadcrumbOverride);

  return (
    <div className="min-h-screen flex bg-slate-50">
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex flex-col border-r border-slate-200 bg-white transition-all duration-200 lg:static",
          collapsed ? "w-16" : "w-60",
          mobileOpen ? "translate-x-0" : "-translate-x-full lg:translate-x-0"
        )}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-200 px-3.5">
          <Link href="/overview" className="flex items-center gap-2.5 overflow-hidden">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-slate-900 text-white">
              <Cpu className="h-4 w-4 text-teal-400" />
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="text-sm font-bold tracking-tight text-slate-900">
                  Meridia
                </div>
                <div className="text-[10px] font-medium text-slate-500 truncate">
                  Pre-Order Intelligence
                </div>
              </div>
            )}
          </Link>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            className="hidden lg:inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <ChevronRight className="h-4 w-4" />
            ) : (
              <ChevronLeft className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Primary CTA inside sidebar */}
        <div className="p-2.5 border-b border-slate-100">
          <Button
            asChild
            size="sm"
            className={cn("w-full justify-center", collapsed && "px-0")}
            title="Evaluate an order"
          >
            <Link href="/evaluate/new" onClick={() => setMobileOpen(false)}>
              <Plus className="h-4 w-4 shrink-0" />
              {!collapsed && <span>Evaluate an order</span>}
            </Link>
          </Button>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
          {NAV_GROUPS.map((section) => (
            <div key={section.group} className="space-y-0.5">
              {!collapsed && (
                <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  {section.group}
                </div>
              )}
              {section.items.map((item) => {
                const Icon = item.icon;
                const active =
                  pathname === item.href ||
                  (item.href !== "/overview" && pathname.startsWith(item.href + "/")) ||
                  (item.href === "/rfqs" && pathname.startsWith("/evaluations/"));
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    title={collapsed ? item.label : undefined}
                    className={cn(
                      "flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors",
                      active
                        ? "bg-teal-50/90 text-teal-800 border border-teal-200/70"
                        : "text-slate-600 hover:bg-slate-100/80 hover:text-slate-900 border border-transparent",
                      collapsed && "justify-center px-2"
                    )}
                  >
                    <Icon
                      className={cn(
                        "h-4 w-4 shrink-0",
                        active ? "text-teal-700" : "text-slate-400"
                      )}
                    />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-200 p-3">
          {!collapsed ? (
            <div className="rounded-md bg-slate-50 border border-slate-200/80 p-2.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-slate-800 truncate">
                  {user.companyName}
                </span>
                {user.isDemo && (
                  <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                    DEMO
                  </span>
                )}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                Base currency:{" "}
                <span className="font-mono font-medium">{user.baseCurrency}</span>
              </div>
            </div>
          ) : (
            <div className="flex justify-center text-xs font-bold text-slate-700">
              {user.baseCurrency}
            </div>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-slate-200 bg-white/95 px-4 lg:px-6 backdrop-blur-xs">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 text-slate-600"
            >
              <Menu className="h-4 w-4" />
            </button>
            <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-1.5 text-xs">
              {breadcrumbs.map((b, i) => (
                <React.Fragment key={`${b.href}-${i}`}>
                  {i > 0 && <span className="text-slate-300">/</span>}
                  <Link
                    href={b.href}
                    className={cn(
                      "truncate max-w-[180px]",
                      i === breadcrumbs.length - 1
                        ? "font-semibold text-slate-900"
                        : "text-slate-500 hover:text-slate-700"
                    )}
                  >
                    {b.label}
                  </Link>
                </React.Fragment>
              ))}
            </nav>
          </div>

          {/* Global Search */}
          <div ref={searchContainerRef} className="relative flex-1 max-w-md">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={searchQuery}
                onFocus={() => setSearchOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSearchOpen(false);
                }}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchOpen(true);
                }}
                placeholder="Search RFQs, buyers, SKUs, machines..."
                aria-label="Global search"
                className="h-9 w-full rounded-md border border-slate-200 bg-slate-50/70 pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/25 focus:border-teal-600"
              />
            </div>

            {searchOpen && searchQuery.trim().length >= 2 && (
              <div className="absolute left-0 right-0 top-10 z-50 rounded-md border border-slate-200 bg-white shadow-lg">
                {searchResults.length === 0 ? (
                  <div className="px-3 py-3 text-xs text-slate-500">
                    No matching records found.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                    {searchResults.map((res) => (
                      <Link
                        key={`${res.type}-${res.id}`}
                        href={res.href}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          setSearchOpen(false);
                          setSearchQuery("");
                        }}
                        className="flex items-center justify-between px-3 py-2 hover:bg-slate-50 cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-slate-900 truncate">
                            {res.title}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {res.subtitle}
                          </div>
                        </div>
                        <span className="ml-2 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                          {res.type}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Actions */}
          <div className="flex items-center gap-2">
            <Button asChild size="sm" className="hidden md:inline-flex">
              <Link href="/evaluate/new">
                <Plus className="h-3.5 w-3.5" />
                Evaluate an order
              </Link>
            </Button>

            {/* Help & Guide Menu */}
            <div ref={helpContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setHelpOpen((o) => !o)}
                aria-label="Help and guide"
                className="inline-flex h-9 items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <HelpCircle className="h-3.5 w-3.5 text-teal-700" />
                <span className="hidden sm:inline">Help</span>
              </button>

              {helpOpen && (
                <div className="absolute right-0 top-10 z-50 w-80 rounded-md border border-slate-200 bg-white p-3 shadow-lg space-y-3">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-slate-900">
                      Quick actions
                    </div>
                    <Link
                      href="/sample"
                      onClick={() => setHelpOpen(false)}
                      className="flex items-center gap-2 rounded px-2 py-1.5 text-xs text-teal-800 hover:bg-teal-50 font-medium"
                    >
                      <Compass className="h-3.5 w-3.5" />
                      Explore a sample order (₹48,000 example)
                    </Link>
                    <button
                      type="button"
                      onClick={handleReopenSetup}
                      className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-xs text-slate-700 hover:bg-slate-100 text-left"
                    >
                      <CheckSquare className="h-3.5 w-3.5" />
                      Open company setup checklist
                    </button>
                  </div>

                  <div className="border-t border-slate-100 pt-2.5 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                      <BookOpen className="h-3.5 w-3.5 text-slate-500" />
                      Export terminology
                    </div>
                    <div className="space-y-1.5">
                      {GLOSSARY_TERMS.map((g) => (
                        <div key={g.term} className="text-[11px] leading-snug">
                          <span className="font-semibold text-slate-800">{g.term}: </span>
                          <span className="text-slate-600">{g.def}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* User Profile */}
            <div ref={profileContainerRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((o) => !o)}
                className="flex h-9 items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <User className="h-3.5 w-3.5 text-slate-500" />
                <span className="hidden lg:inline max-w-[120px] truncate">
                  {user.name}
                </span>
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 top-10 z-50 w-56 rounded-md border border-slate-200 bg-white p-1.5 shadow-lg">
                  <div className="px-2.5 py-2 border-b border-slate-100">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {user.name}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {user.email}
                    </div>
                  </div>
                  <Link
                    href="/settings"
                    onClick={() => setProfileMenuOpen(false)}
                    className="mt-1 flex items-center gap-2 rounded px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-100"
                  >
                    <Settings className="h-3.5 w-3.5" />
                    Company Settings & Profile
                  </Link>
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-xs text-red-600 hover:bg-red-50"
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
