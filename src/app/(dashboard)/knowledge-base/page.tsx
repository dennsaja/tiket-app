import { getWebPageData } from "@/lib/web-data/client";
import { KnowledgeBaseClient } from "./kb-client";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Pusat Bantuan & SOP",
};

export default async function KnowledgeBasePage() {
  const { articles, categoriesList } = await getWebPageData("knowledge");
  return (
    <KnowledgeBaseClient
      initialArticles={articles as any}
      categories={categoriesList as any}
    />
  );
}
