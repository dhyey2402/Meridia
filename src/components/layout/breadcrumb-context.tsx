"use client";

import React, { createContext, useContext, useState } from "react";

interface BreadcrumbOverrideState {
  entityLabel: string | null;
  parentHref: string | null;
  parentLabel: string | null;
}

interface BreadcrumbContextValue extends BreadcrumbOverrideState {
  setBreadcrumbOverride: (next: Partial<BreadcrumbOverrideState>) => void;
  resetBreadcrumbOverride: () => void;
}

const DEFAULT_STATE: BreadcrumbOverrideState = {
  entityLabel: null,
  parentHref: null,
  parentLabel: null,
};

const BreadcrumbContext = createContext<BreadcrumbContextValue>({
  ...DEFAULT_STATE,
  setBreadcrumbOverride: () => {},
  resetBreadcrumbOverride: () => {},
});

export function BreadcrumbProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<BreadcrumbOverrideState>(DEFAULT_STATE);

  const setBreadcrumbOverride = (next: Partial<BreadcrumbOverrideState>) => {
    setState((prev) => ({ ...prev, ...next }));
  };

  const resetBreadcrumbOverride = () => {
    setState(DEFAULT_STATE);
  };

  return (
    <BreadcrumbContext.Provider
      value={{ ...state, setBreadcrumbOverride, resetBreadcrumbOverride }}
    >
      {children}
    </BreadcrumbContext.Provider>
  );
}

export function useBreadcrumbContext() {
  return useContext(BreadcrumbContext);
}
