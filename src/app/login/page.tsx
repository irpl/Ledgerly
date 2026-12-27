"use client";

import { Suspense } from "react";
import { getCsrfToken, signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { safeCallbackUrl } from "@/lib/callback-url";
import { UNREACHABLE } from "@/lib/send";
import { Field, SaveForm } from "@/components/fields";
import { useForm } from "@/components/use-form";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const form = useForm("", { email: "", password: "" }, { refresh: false });

  async function logIn() {
    const signedIn = await form.attempt(async () => {
      // Without a connection signIn would leave the page for an error page.
      if (!(await getCsrfToken())) return { data: null, error: UNREACHABLE };
      const res = await signIn("credentials", { ...form.values, redirect: false });
      if (!res) return { data: null, error: UNREACHABLE };
      if (!res.error) return { data: true, error: null };
      if (res.code === "too_many_attempts") {
        return { data: null, error: "Too many attempts. Wait 15 minutes, then try again." };
      }
      // Any other error is the server's own, such as a database that is down.
      const refused = res.error === "CredentialsSignin";
      const failed = "The server couldn't check your sign-in. Try again in a minute.";
      return { data: null, error: refused ? "Invalid email or password." : failed };
    });
    if (!signedIn) return;
    router.push(safeCallbackUrl(searchParams.get("callbackUrl"), window.location.origin));
    router.refresh();
  }

  return (
    <SaveForm
      form={form}
      save={logIn}
      label="Sign in"
      busyLabel="Signing in…"
      button="w-full py-2.5"
      className="card w-full max-w-sm space-y-4 p-6!"
    >
      <Field label="Email" type="email" required autoComplete="email" {...form.bind("email")} />
      <Field
        label="Password"
        type="password"
        required
        autoComplete="current-password"
        {...form.bind("password")}
      />
    </SaveForm>
  );
}

export default function LoginPage() {
  return (
    <main className="min-h-dvh flex flex-col items-center justify-center px-4">
      <h1 className="text-2xl font-bold mb-6">Ledgerly</h1>
      <Suspense>
        <LoginForm />
      </Suspense>
    </main>
  );
}
