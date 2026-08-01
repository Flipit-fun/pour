"use client";

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";

type LaunchModalContextValue = {
  isOpen: boolean;
  open: () => void;
  close: () => void;
};

const LaunchModalContext = createContext<LaunchModalContextValue | null>(null);

export function LaunchModalProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);

  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);

  const value = useMemo(
    () => ({ isOpen, open, close }),
    [isOpen, open, close]
  );

  return (
    <LaunchModalContext.Provider value={value}>
      {children}
    </LaunchModalContext.Provider>
  );
}

export function useLaunchModal() {
  const ctx = useContext(LaunchModalContext);
  if (!ctx) {
    throw new Error("useLaunchModal must be used within a LaunchModalProvider");
  }
  return ctx;
}
