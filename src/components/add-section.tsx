"use client";

import { useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { Button, Section } from "@/components/ui";
import { closeForm } from "@/components/use-form";

/** A list with a button that opens a form to add to it. */
export function AddSection({
  title,
  add,
  form,
  children,
}: {
  title: string;
  /** The button's text. */
  add: string;
  form: (close: () => void) => ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Section
      title={title}
      action={
        <Button icon={Plus} data-opens={add} onClick={() => setOpen(!open)} className="btn-primary">
          {add}
        </Button>
      }
    >
      {open && <div className="card mb-4">{form(() => closeForm(add, () => setOpen(false)))}</div>}
      {children}
    </Section>
  );
}
