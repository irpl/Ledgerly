"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";

/** Text to copy by clicking it or the button beside it; the tick clears itself. */
export function Copyable({ value, label, className }: { value: string; label: string; className: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      // Clipboard needs a secure context; the text stays selectable.
    }
  }

  return (
    <div className="flex items-center gap-2">
      <code
        onClick={copy}
        title="Copy to clipboard"
        className={`amount flex-1 min-w-0 break-all rounded-lg border border-border-strong bg-surface-raised px-3 py-2 cursor-pointer transition-colors duration-200 hover:bg-surface hover:border-secondary ${className}`}
      >
        {value}
      </code>
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy ${label}`}
        className="btn-ghost px-2.5! py-2! shrink-0"
      >
        {copied ? <Check size={15} className="text-positive" aria-hidden /> : <Copy size={15} aria-hidden />}
      </button>
      <span role="status" className="sr-only">
        {copied ? "Copied to clipboard" : ""}
      </span>
    </div>
  );
}
