"use client";

import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Calendar, Factory, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Badge, Skeleton } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { addCalendarDays, formatDisplayDate, toIsoDate } from "@/lib/dates/calendar";

export default function ProductionCapacityPage() {
  const queryClient = useQueryClient();
  const [resModal, setResModal] = useState(false);
  const [commModal, setCommModal] = useState(false);

  const [newRes, setNewRes] = useState({
    code: "",
    name: "",
    resourceType: "CNC_MACHINE",
    machineCount: "2",
    workingHoursPerDay: "8",
    shifts: "1",
    efficiencyPct: "85",
    plannedDowntimeHoursPerDay: "0.5",
  });

  const [newComm, setNewComm] = useState({
    resourceId: "",
    title: "",
    referenceCode: "",
    startDate: toIsoDate(new Date()),
    endDate: toIsoDate(addCalendarDays(new Date(), 10)),
    committedHoursTotal: "60",
    committedHoursPerDay: "8",
  });

  const { data: resData, isLoading: resLoading } = useQuery({
    queryKey: ["resources"],
    queryFn: async () => (await fetch("/api/production/resources")).json(),
  });

  const { data: commData, isLoading: commLoading } = useQuery({
    queryKey: ["commitments"],
    queryFn: async () => (await fetch("/api/production/commitments")).json(),
  });

  const createResource = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/production/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newRes),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed");
    },
    onSuccess: () => {
      toast.success("Production resource added");
      setResModal(false);
      queryClient.invalidateQueries({ queryKey: ["resources"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const createCommitment = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/production/commitments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(newComm),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error?.message || "Failed");
    },
    onSuccess: () => {
      toast.success("Confirmed commitment booked");
      setCommModal(false);
      queryClient.invalidateQueries({ queryKey: ["commitments"] });
      queryClient.invalidateQueries({ queryKey: ["resources"] });
      queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteCommitment = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/production/commitments/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed");
    },
    onSuccess: () => {
      toast.success("Commitment removed");
      queryClient.invalidateQueries({ queryKey: ["commitments"] });
      queryClient.invalidateQueries({ queryKey: ["resources"] });
    },
  });

  const resources = resData?.resources || [];
  const commitments = commData?.commitments || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold tracking-tight text-slate-900">
            Production Capacity & Confirmed Commitments
          </h1>
          <p className="text-xs text-slate-500">
            Formula: Daily Net Effective Hours = ((Machines × Hours/Shift × Shifts) − (Downtime × Machines)) × Efficiency%. Hypothetical RFQs simulate on top of confirmed commitments.
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => setCommModal(true)}>
            <Calendar className="h-3.5 w-3.5" />
            Book Commitment
          </Button>
          <Button size="sm" onClick={() => setResModal(true)}>
            <Plus className="h-3.5 w-3.5" />
            Add Resource
          </Button>
        </div>
      </div>

      {/* Resources Table */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Factory className="h-4 w-4 text-teal-700" />
            Shop-Floor Production Resources
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {resLoading ? (
            <div className="p-6 space-y-2">
              {Array.from({ length: 5 }).map((_, i) => (
                <Skeleton key={i} className="h-10" />
              ))}
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Code</th>
                  <th className="px-4 py-2.5">Resource Name</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5 text-right">Machines</th>
                  <th className="px-4 py-2.5 text-right">Hrs/Shift × Shifts</th>
                  <th className="px-4 py-2.5 text-right">Efficiency</th>
                  <th className="px-4 py-2.5 text-right">Effective Hrs/Day</th>
                  <th className="px-4 py-2.5 text-right">Active Bookings</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {resources.map(
                  (r: {
                    id: string;
                    code: string;
                    name: string;
                    resourceType: string;
                    machineCount: number;
                    workingHoursPerDay: string;
                    shifts: number;
                    efficiencyPct: string;
                    plannedDowntimeHoursPerDay: string;
                    isActive: boolean;
                    commitments: Array<{ id: string }>;
                  }) => {
                    const netDaily = Math.max(
                      0,
                      (r.machineCount * Number(r.workingHoursPerDay) * r.shifts -
                        Number(r.plannedDowntimeHoursPerDay) * r.machineCount) *
                        (Number(r.efficiencyPct) / 100)
                    );
                    return (
                      <tr key={r.id}>
                        <td className="px-4 py-2.5 font-mono font-semibold text-teal-800">
                          {r.code}
                        </td>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {r.name}
                          {!r.isActive && (
                            <Badge className="ml-2 bg-slate-100 text-slate-500">
                              Inactive
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {r.resourceType.replace(/_/g, " ")}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {r.machineCount}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {r.workingHoursPerDay}h × {r.shifts}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {r.efficiencyPct}%
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {netDaily.toFixed(1)} hrs/day
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {r.commitments.length}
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

      {/* Commitments Table */}
      <Card>
        <CardHeader>
          <CardTitle>Confirmed Production Commitments</CardTitle>
        </CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          {commLoading ? (
            <div className="p-6">
              <Skeleton className="h-24" />
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-4 py-2.5">Resource</th>
                  <th className="px-4 py-2.5">Order / Commitment Title</th>
                  <th className="px-4 py-2.5">Window</th>
                  <th className="px-4 py-2.5 text-right">Total Hours</th>
                  <th className="px-4 py-2.5 text-right">Daily Cap</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {commitments.map(
                  (c: {
                    id: string;
                    title: string;
                    referenceCode: string | null;
                    startDate: string;
                    endDate: string;
                    committedHoursTotal: string;
                    committedHoursPerDay: string;
                    status: string;
                    resource: { code: string; name: string };
                  }) => (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5 font-mono font-medium text-teal-800">
                        {c.resource.code}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-medium text-slate-900">{c.title}</div>
                        {c.referenceCode && (
                          <div className="text-[11px] text-slate-400">
                            Ref: {c.referenceCode}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-slate-600">
                        {formatDisplayDate(c.startDate)} → {formatDisplayDate(c.endDate)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums font-semibold">
                        {c.committedHoursTotal} hrs
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                        {c.committedHoursPerDay} hrs/day
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge className="bg-emerald-50 text-emerald-700 border-emerald-200">
                          {c.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => deleteCommitment.mutate(c.id)}
                        >
                          <Trash2 className="h-3.5 w-3.5 text-slate-400 hover:text-red-600" />
                        </Button>
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      {/* Add Resource Modal */}
      <Dialog open={resModal} onOpenChange={setResModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Production Resource</DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <Label>Resource Code *</Label>
              <Input
                value={newRes.code}
                onChange={(e) => setNewRes({ ...newRes, code: e.target.value })}
                placeholder="CNC-06"
              />
            </div>
            <div className="space-y-1">
              <Label>Resource Type</Label>
              <Select
                value={newRes.resourceType}
                onChange={(e) =>
                  setNewRes({ ...newRes, resourceType: e.target.value })
                }
              >
                <option value="CNC_MACHINE">CNC Machine</option>
                <option value="CASTING_LINE">Casting Line</option>
                <option value="HEAT_TREATMENT">Heat Treatment</option>
                <option value="FINISHING_LINE">Finishing Line</option>
                <option value="INSPECTION">Inspection</option>
              </Select>
            </div>
            <div className="space-y-1 col-span-2">
              <Label>Resource Name *</Label>
              <Input
                value={newRes.name}
                onChange={(e) => setNewRes({ ...newRes, name: e.target.value })}
                placeholder="Mazak CNC Turning Center"
              />
            </div>
            <div className="space-y-1">
              <Label>Machine Count</Label>
              <Input
                type="number"
                value={newRes.machineCount}
                onChange={(e) =>
                  setNewRes({ ...newRes, machineCount: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Hours per Shift</Label>
              <Input
                type="number"
                value={newRes.workingHoursPerDay}
                onChange={(e) =>
                  setNewRes({ ...newRes, workingHoursPerDay: e.target.value })
                }
              />
            </div>
            <div className="space-y-1">
              <Label>Shifts per Day</Label>
              <Input
                type="number"
                value={newRes.shifts}
                onChange={(e) => setNewRes({ ...newRes, shifts: e.target.value })}
              />
            </div>
            <div className="space-y-1">
              <Label>Efficiency %</Label>
              <Input
                type="number"
                value={newRes.efficiencyPct}
                onChange={(e) =>
                  setNewRes({ ...newRes, efficiencyPct: e.target.value })
                }
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button variant="outline" onClick={() => setResModal(false)}>
              Cancel
            </Button>
            <Button
              disabled={!newRes.code || !newRes.name || createResource.isPending}
              onClick={() => createResource.mutate()}
            >
              Save Resource
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Book Commitment Modal */}
      <Dialog open={commModal} onOpenChange={setCommModal}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Book Confirmed Production Commitment</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-xs">
            <div className="space-y-1">
              <Label>Production Resource *</Label>
              <Select
                value={newComm.resourceId}
                onChange={(e) =>
                  setNewComm({ ...newComm, resourceId: e.target.value })
                }
              >
                <option value="">Select resource...</option>
                {resources.map((r: { id: string; code: string; name: string }) => (
                  <option key={r.id} value={r.id}>
                    {r.code} — {r.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label>Order / Lot Title *</Label>
              <Input
                value={newComm.title}
                onChange={(e) => setNewComm({ ...newComm, title: e.target.value })}
                placeholder="Confirmed Export Order #EO-992"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Start Date</Label>
                <Input
                  type="date"
                  value={newComm.startDate}
                  onChange={(e) =>
                    setNewComm({ ...newComm, startDate: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>End Date</Label>
                <Input
                  type="date"
                  value={newComm.endDate}
                  onChange={(e) =>
                    setNewComm({ ...newComm, endDate: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Total Committed Hours</Label>
                <Input
                  type="number"
                  value={newComm.committedHoursTotal}
                  onChange={(e) =>
                    setNewComm({ ...newComm, committedHoursTotal: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label>Daily Commitment Cap (Hrs/Day)</Label>
                <Input
                  type="number"
                  value={newComm.committedHoursPerDay}
                  onChange={(e) =>
                    setNewComm({ ...newComm, committedHoursPerDay: e.target.value })
                  }
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setCommModal(false)}>
                Cancel
              </Button>
              <Button
                disabled={
                  !newComm.resourceId || !newComm.title || createCommitment.isPending
                }
                onClick={() => createCommitment.mutate()}
              >
                Book Capacity
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
