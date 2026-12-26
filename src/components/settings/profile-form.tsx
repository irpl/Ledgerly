"use client";

import { Field, SaveForm } from "@/components/fields";
import { useForm } from "@/components/use-form";

export function ProfileForm({ email, displayName }: { email: string; displayName: string | null }) {
  const form = useForm("profile", { email, name: displayName ?? "" });
  const { values, bind, run } = form;

  const save = () =>
    run(
      "/api/me",
      "PATCH",
      { email: values.email.trim(), displayName: values.name.trim() || null },
      "Could not save profile."
    );

  return (
    <SaveForm
      form={form}
      save={save}
      label="Save profile"
      saved="Saved."
      className="card max-w-lg space-y-4"
    >
      <Field label="Display name" placeholder="e.g. Jan" maxLength={100} {...bind("name")} />
      <Field label="Email (login)" type="email" required {...bind("email")} />
    </SaveForm>
  );
}
