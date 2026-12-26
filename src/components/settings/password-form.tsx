"use client";

import { Field, SaveForm } from "@/components/fields";
import { useForm } from "@/components/use-form";

/** Input props for choosing a new password. */
export const NEW_PASSWORD = {
  type: "password",
  required: true,
  minLength: 8,
  autoComplete: "new-password",
} as const;

export function PasswordForm() {
  const form = useForm("pw", { current: "", new: "", confirm: "" }, { refresh: false });
  const { values, bind, reset, fail, run } = form;

  async function save() {
    if (values.new !== values.confirm) return fail("New passwords do not match.");
    const body = { currentPassword: values.current, newPassword: values.new };
    if (await run("/api/me/password", "POST", body, "Could not change password.")) reset();
  }

  return (
    <SaveForm
      form={form}
      save={save}
      label="Change password"
      busyLabel="Changing…"
      saved="Password changed. Other devices have been logged out."
      className="card max-w-lg space-y-4"
    >
      <Field
        label="Current password"
        type="password"
        required
        autoComplete="current-password"
        {...bind("current")}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="New password" {...NEW_PASSWORD} {...bind("new")} />
        <Field label="Confirm new password" {...NEW_PASSWORD} {...bind("confirm")} />
      </div>
      <p className="text-xs text-muted">
        At least 8 characters. Changing it logs out your other devices.
      </p>
    </SaveForm>
  );
}
