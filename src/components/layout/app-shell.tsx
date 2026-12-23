"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Factory,
  FileSpreadsheet,
  FileText,
  GitCompare,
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
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ShellUser {
  id: string;
  name: string;
  email: string;
  companyName: string;
  baseCurrency: string;
  isDemo?: boolean;
}

const NAV_ITEMS = [
  { href: "/overview", label: "Overview", icon: LayoutDashboard },
  { href: "/rfqs", label: "RFQs & Orders", icon: FileText },
  { href: "/evaluate/new", label: "New Evaluation", icon: Plus },
  { href: "/products", label: "Products", icon: Package },
  { href: "/historical-costs", label: "Historical Costs", icon: IndianRupee },
  { href: "/capacity", label: "Production Capacity", icon: Factory },
  { href: "/scenarios", label: "Scenario Comparison", icon: GitCompare },
  { href: "/reports", label: "Reports", icon: BarChart3 },
  { href: "/imports", label: "Data Import", icon: FileSpreadsheet },
  { href: "/settings", label: "Company Settings", icon: Settings },
];

function getBreadcrumbs(pathname: string): Array<{ label: string; href: string }> {
  const parts = pathname.split("/").filter(Boolean);
  if (parts.length === 0) return [{ label: "Overview", href: "/overview" }];
  const labelMap: Record<string, string> = {
    overview: "Overview",
    rfqs: "RFQs & Orders",
    evaluate: "Evaluation",
    evaluations: "Evaluation Results",
    new: "New Evaluation",
    products: "Products",
    "historical-costs": "Historical Costs",
    capacity: "Production Capacity",
    scenarios: "Scenario Comparison",
    reports: "Reports",
    imports: "Data Import",
    settings: "Company Settings",
    profile: "Profile",
  };
  const hrefOverride: Record<string, string> = {
    evaluate: "/rfqs",
    evaluations: "/reports",
  };
  return parts.map((p, idx) => ({
    label: labelMap[p] ?? p,
    href: hrefOverride[p] ?? "/" + parts.slice(0, idx + 1).join("/"),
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
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<
    Array<{ type: string; id: string; title: string; subtitle: string; href: string }>
  >([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchOpen(false);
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

  const breadcrumbs = getBreadcrumbs(pathname);

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Mobile Sidebar Overlay */}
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

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2.5 py-3">
          {NAV_ITEMS.map((item) => {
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
                Base Currency: <span className="font-mono font-medium">{user.baseCurrency}</span>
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
        {/* Contextual Top Bar */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 lg:px-6 backdrop-blur-xs">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden inline-flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 text-slate-600"
            >
              <Menu className="h-4 w-4" />
            </button>
            <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-1.5 text-xs">
              {breadcrumbs.map((b, i) => (
                <React.Fragment key={b.href}>
                  {i > 0 && <span className="text-slate-300">/</span>}
                  <Link
                    href={b.href}
                    className={cn(
                      "truncate max-w-[160px]",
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
          <div className="flex items-center gap-2.5">
            <Button asChild size="sm" className="hidden sm:inline-flex">
              <Link href="/evaluate/new">
                <Plus className="h-3.5 w-3.5" />
                New Evaluation
              </Link>
            </Button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((o) => !o)}
                className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <User className="h-3.5 w-3.5 text-slate-500" />
                <span className="hidden md:inline max-w-[120px] truncate">
                  {user.name}
                </span>
              </button>

              {profileMenuOpen && (
                <div
                  className="absolute right-0 top-10 z-50 w-56 rounded-md border border-slate-200 bg-white p-1.5 shadow-lg"
                  onMouseLeave={() => setProfileMenuOpen(false)}
                >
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
