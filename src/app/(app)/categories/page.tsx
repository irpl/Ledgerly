import { requireUserId } from "@/lib/current-user";
import { loadCategories } from "@/lib/page-data";
import { CategoryManager } from "@/components/category-manager";
import { Page } from "@/components/ui";

export const dynamic = "force-dynamic";
export const metadata = { title: "Categories" };

export default async function CategoriesPage() {
  return (
    <Page title="Categories">
      <CategoryManager categories={await loadCategories(await requireUserId())} />
    </Page>
  );
}
