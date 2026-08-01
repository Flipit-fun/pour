"use client";

import { useEffect, useRef, useState } from "react";
import { useLaunchModal } from "./LaunchModalContext";
import LaunchForm from "./launch/LaunchForm";
import StockLaunchForm from "./launch/StockLaunchForm";

type View = "choose" | "classic" | "stock";

export default function LaunchModal() {
  const { isOpen, close } = useLaunchModal();
  const [view, setView] = useState<View>("choose");
  const modalRef = useRef<HTMLDivElement>(null);
  const lastFocused = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        return;
      }
      // Focus trap: keep Tab cycling inside the modal while it's open.
      if (e.key === "Tab" && isOpen && modalRef.current) {
        const focusable = modalRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [close, isOpen]);

  // Reset to the chooser whenever the modal is (re)opened, and manage focus.
  useEffect(() => {
    if (isOpen) {
      setView("choose");
      lastFocused.current = document.activeElement as HTMLElement | null;
      // Move focus into the modal on the next frame.
      requestAnimationFrame(() => {
        modalRef.current
          ?.querySelector<HTMLElement>('button, a[href], input, select, textarea')
          ?.focus();
      });
    } else {
      // Restore focus to whatever opened the modal.
      lastFocused.current?.focus?.();
    }
  }, [isOpen]);

  const title =
    view === "classic" ? "Launch with ETH" : view === "stock" ? "Launch with a stock" : "Launch a token";

  return (
    <div
      className={`overlay${isOpen ? " on" : ""}`}
      aria-hidden={!isOpen}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div
        ref={modalRef}
        className={`modal${view === "choose" ? "" : " modal-lg"}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="modal-head">
          <div className="modal-head-left">
            {view !== "choose" && (
              <button className="modal-back" onClick={() => setView("choose")} aria-label="Back">
                ←
              </button>
            )}
            <h3>{title}</h3>
          </div>
          <button className="modal-close" onClick={close} aria-label="Close">
            ✕
          </button>
        </div>

        {view === "choose" && (
          <div className="launch-opts">
            <button className="opt" onClick={() => setView("classic")}>
              <span className="opt-tag">Classic</span>
              <h4>Fund with ETH</h4>
              <p>Set a name, ticker, and image, back it with ETH, and go live in one transaction.</p>
            </button>
            <button className="opt" onClick={() => setView("stock")}>
              <span className="opt-tag">Data-backed</span>
              <h4>Fund with a stock</h4>
              <p>
                Back your launch with a tokenized real-world stock — Apple, Nvidia, Microsoft, or any
                asset issued on Robinhood Chain.
              </p>
            </button>
          </div>
        )}

        {view === "classic" && <LaunchForm onClose={close} />}
        {view === "stock" && <StockLaunchForm onClose={close} />}
      </div>
    </div>
  );
}
