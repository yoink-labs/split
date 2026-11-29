import { useEffect, useId, useRef, type ReactNode } from "react";
import "./ledgerRows.css";

export function LedgerSheet({ title, heading, children, onClose }: {
  title: string;
  heading?: ReactNode;
  children: ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const titleID = useId();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const trigger = document.activeElement;
    element.showModal();
    close.current?.focus({ preventScroll: true });
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);

  return <dialog ref={dialog} className="ledger-sheet no-print" aria-labelledby={titleID}
    onCancel={(event) => { event.preventDefault(); onClose(); }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose();
    }}>
    <header className="drawer-head ledger-sheet-head">
      <div className="ledger-sheet-heading">
        <h3 id={titleID}>{title}</h3>
        {heading}
      </div>
      <button ref={close} type="button" className="btn btn-sm btn-ghost ledger-sheet-close" aria-label="Close" onClick={onClose}>×</button>
    </header>
    <div className="drawer-body ledger-sheet-body">{children}</div>
  </dialog>;
}
