"use client";

import { useState } from "react";
import { Field, SaveForm, SelectField } from "@/components/fields";
import { NEW_PASSWORD } from "@/components/settings/password-form";
import { Table } from "@/components/ui";
import { closeForm, useForm } from "@/components/use-form";

type ManagedUser = {
  id: string;
  email: string;
  displayName: string | null;
  role: string;
  accountCount: number;
};

function ResetPasswordForm({ user, onClose }: { user: ManagedUser; onClose: (done: boolean) => void }) {
  const form = useForm("reset", { password: "" }, { refresh: false });

  async function save() {
    const url = `/api/admin/users/${user.id}/password`;
    if (await form.run(url, "POST", form.values, "Could not reset password.")) onClose(true);
  }

  return (
    <SaveForm
      form={form}
      save={save}
      label="Set password"
      busyLabel="Setting…"
      onCancel={() => onClose(false)}
      className="card max-w-lg space-y-3"
    >
      <Field
        label={`New password for ${user.email}`}
        placeholder="At least 8 characters"
        autoFocus
        {...NEW_PASSWORD}
        {...form.bind("password")}
      />
    </SaveForm>
  );
}

function CreateUserForm({ onClose }: { onClose: () => void }) {
  const form = useForm("nu", { email: "", name: "", password: "", role: "user" });
  const { values, bind } = form;

  async function save() {
    const { email, name, password, role } = values;
    const body = { email: email.trim(), displayName: name.trim() || null, password, role };
    if (await form.run("/api/admin/users", "POST", body, "Could not create user.")) onClose();
  }

  return (
    <SaveForm
      form={form}
      save={save}
      label="Create user"
      busyLabel="Creating…"
      onCancel={onClose}
      className="card max-w-lg space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Email" type="email" required autoFocus {...bind("email")} />
        <Field label="Display name (optional)" maxLength={100} {...bind("name")} />
        <Field label="Initial password" {...NEW_PASSWORD} {...bind("password")} />
        <SelectField label="Role" list={[["user", "User"], ["admin", "Admin"]]} {...bind("role")} />
      </div>
      <p className="text-xs text-muted">
        The new user starts with the default category set and an empty ledger.
      </p>
    </SaveForm>
  );
}

export function UserManagement({ users, currentUserId }: { users: ManagedUser[]; currentUserId: string }) {
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<ManagedUser | null>(null);
  const [resetDone, setResetDone] = useState<string | null>(null);

  return (
    <div className="space-y-4 max-w-2xl">
      <Table columns={[["User"], ["Role"], ["Accounts", "text-right"], [""]]}>
        {users.map((u) => (
          <tr key={u.id} className="hover:bg-surface-raised transition-colors duration-150">
            <td className="p-3">
              <div className="font-medium">
                {u.displayName ?? u.email}
                {u.id === currentUserId && <span className="ml-2 text-xs text-muted">(you)</span>}
              </div>
              {u.displayName && <div className="text-xs text-muted">{u.email}</div>}
            </td>
            <td className="p-3">{u.role}</td>
            <td className="p-3 text-right amount">{u.accountCount}</td>
            <td className="p-3 text-right">
              {u.id !== currentUserId && (
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  data-opens={u.id}
                  onClick={() => {
                    setResetting(resetting?.id === u.id ? null : u);
                    setResetDone(null);
                  }}
                >
                  Reset password
                </button>
              )}
              {resetDone === u.id && <span className="ml-2 text-xs text-secondary">Done</span>}
            </td>
          </tr>
        ))}
      </Table>

      {resetting && (
        // Keyed, so a password typed for one user is never sent for another.
        <ResetPasswordForm
          key={resetting.id}
          user={resetting}
          onClose={(done) => {
            closeForm(resetting.id, () => setResetting(null));
            if (done) setResetDone(resetting.id);
          }}
        />
      )}

      {creating ? (
        <CreateUserForm onClose={() => closeForm("new-user", () => setCreating(false))} />
      ) : (
        <button
          type="button"
          className="btn-primary"
          data-opens="new-user"
          onClick={() => setCreating(true)}
        >
          + User
        </button>
      )}
    </div>
  );
}
