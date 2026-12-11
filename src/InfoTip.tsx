// A small "i" that opens a note on hover, keyboard focus or a tap.
import { useId, useState, type ReactNode } from "react";

export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <span className={`tip info${open ? " open" : ""}`}>
      <button
        type="button"
        className="info-i"
        aria-label={label}
        aria-describedby={id}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onBlur={() => setOpen(false)}
      >
        i
      </button>
      <span role="tooltip" id={id} className="tip-box">
        {children}
      </span>
    </span>
  );
}
