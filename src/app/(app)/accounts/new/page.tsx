import { AccountForm } from "@/components/account-form";
import { Page } from "@/components/ui";

export const metadata = { title: "New account" };

export default function NewAccountPage() {
  return (
    <Page title="New account">
      <AccountForm />
    </Page>
  );
}
