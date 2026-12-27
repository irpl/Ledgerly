"use client";

import { useState } from "react";
import { Check, X, Plus } from "lucide-react";
import type { CategoryDTO } from "@/lib/category-shared";
import { CATEGORY_KINDS, CATEGORY_KIND_LABELS, CATEGORY_COLORS } from "@/lib/category-shared";
import { Field, FormError, SaveForm, SelectField, labelOptions } from "@/components/fields";
import { Button, RowActions, Section } from "@/components/ui";
import { closeForm, useForm, useSend } from "@/components/use-form";

const ADD = (
  <>
    <Plus size={16} aria-hidden />
    Add category
  </>
);

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Color">
      {Object.entries(CATEGORY_COLORS).map(([c, name]) => (
        <button
          key={c}
          type="button"
          aria-pressed={value === c}
          aria-label={name}
          onClick={() => onChange(c)}
          className={`h-6 w-6 rounded-full cursor-pointer transition-transform duration-150 hover:scale-110 focus-ring forced-color-adjust-none ${
            value === c ? "ring-2 ring-white/80 scale-110" : ""
          }`}
          style={{ backgroundColor: c }}
        />
      ))}
    </div>
  );
}

function EditCategory({ category, onClose }: { category: CategoryDTO; onClose: () => void }) {
  const { values, set, bind, busy, error, ...form } = useForm(category.id, {
    name: category.name,
    color: category.color ?? "",
  });

  async function save() {
    const body = { name: values.name, color: values.color || null };
    if (await form.save("/api/categories", category.id, body)) onClose();
  }

  return (
    <li>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
        className="p-3 space-y-2"
      >
        <div className="flex items-center gap-2">
          <input className="input flex-1" aria-label="Category name" autoFocus {...bind("name")} />
          <Button
            icon={Check}
            type="submit"
            disabled={busy || !values.name.trim()}
            className="btn-primary px-2.5!"
            aria-label="Save"
          />
          <Button icon={X} onClick={onClose} className="btn-ghost px-2.5!" aria-label="Cancel" />
        </div>
        <ColorPicker value={values.color} onChange={(color) => set({ color })} />
        <FormError error={error} />
      </form>
    </li>
  );
}

function CategoryRow({ category }: { category: CategoryDTO }) {
  const [editing, setEditing] = useState(false);
  const { busy, error, confirmDelete } = useSend();
  const { id, name, color, transactionCount: count = 0 } = category;

  function remove() {
    const warning = count > 0 ? ` ${count} transaction(s) will lose this category.` : "";
    confirmDelete(`/api/categories/${id}`, `Delete "${name}"?${warning}`, "Failed to delete.");
  }

  if (editing) {
    const close = () => closeForm(id, () => setEditing(false));
    return <EditCategory category={category} onClose={close} />;
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-3 p-3">
      <div className="flex flex-1 items-center gap-3 min-w-0">
        <span
          className="h-3 w-3 shrink-0 rounded-full"
          style={{ backgroundColor: color ?? "#64748b" }}
          aria-hidden
        />
        <span className="truncate font-medium">{name}</span>
        {count > 0 && <span className="text-xs text-muted">{count} txns</span>}
      </div>
      <div className="flex items-center gap-1">
        <RowActions id={id} name={name} busy={busy} onEdit={() => setEditing(true)} onDelete={remove} />
      </div>
      <FormError error={error} className="basis-full text-sm" />
    </li>
  );
}

export function CategoryManager({ categories }: { categories: CategoryDTO[] }) {
  const form = useForm("cat", { name: "", kind: "expense", color: Object.keys(CATEGORY_COLORS)[0] });
  const { values, set, bind } = form;

  async function create() {
    if (await form.save("/api/categories", undefined, values)) set({ name: "" });
  }

  return (
    <div className="space-y-8">
      <SaveForm
        form={form}
        save={create}
        label={ADD}
        busyLabel={ADD}
        disabled={!values.name.trim()}
        className="card space-y-3 max-w-lg"
      >
        <div className="flex gap-3">
          <Field
            label="New category"
            box="flex-1"
            placeholder="e.g. Subscriptions"
            required
            {...bind("name")}
          />
          <SelectField
            label="Kind"
            list={labelOptions(CATEGORY_KINDS, CATEGORY_KIND_LABELS)}
            {...bind("kind")}
          />
        </div>
        <ColorPicker value={values.color} onChange={(color) => set({ color })} />
      </SaveForm>

      {CATEGORY_KINDS.map((kind) => ({ kind, items: categories.filter((c) => c.kind === kind) }))
        .filter(({ items }) => items.length > 0)
        .map(({ kind, items }) => (
          <Section key={kind} title={CATEGORY_KIND_LABELS[kind]}>
            <ul className="list-card">
              {items.map((c) => (
                <CategoryRow key={c.id} category={c} />
              ))}
            </ul>
          </Section>
        ))}
    </div>
  );
}
