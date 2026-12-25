"use client";

import { useEffect, useRef, type ReactNode } from "react";

type ModalProps = {
  label: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
};

export const DIALOG_CARD =
  "mx-auto mt-[12vh] w-[calc(100%-2rem)] max-w-lg rounded-xl border border-line bg-surface shadow-2xl";

/** Native modal dialog: traps focus, closes on Escape or a click outside. Mount it to open it. */
export function Modal({ label, onClose, children, className = DIALOG_CARD }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      className={`text-fg ${className}`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      {children}
    </dialog>
  );
}
