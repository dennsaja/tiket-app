"use client";

import * as React from "react";
import { useSession } from "next-auth/react";
import { apiFetch } from "@/lib/network/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Modal } from "@/components/ui/modal";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { BookOpen, FileText, ChevronRight, Eye, ThumbsUp, Plus, Trash2, Search } from "lucide-react";
import toast from "react-hot-toast";

interface KbCategory {
  id: string;
  name: string;
  description?: string | null;
}

interface KbArticleItem {
  id: string;
  title: string;
  slug: string;
  content: string;
  excerpt?: string | null;
  status: string;
  categoryId?: string | null;
  views: number;
  helpfulCount: number;
  category?: { id: string; name: string } | null;
  author?: { id: string; name: string } | null;
}

export function KnowledgeBaseClient({
  initialArticles,
  categories,
}: {
  initialArticles: KbArticleItem[];
  categories: KbCategory[];
}) {
  const { data: session } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role || "user";
  const canManage = ["noc", "owner", "admin"].includes(role);

  const [articles, setArticles] = React.useState<KbArticleItem[]>(initialArticles);
  const [selectedCatId, setSelectedCatId] = React.useState<string>("all");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [activeArticle, setActiveArticle] = React.useState<KbArticleItem | null>(null);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [form, setForm] = React.useState({
    title: "",
    excerpt: "",
    content: "",
    categoryId: "none",
  });

  const searchInputId = React.useId();

  const reloadArticles = async () => {
    try {
      const res = await apiFetch("/api/kb");
      if (res.ok) {
        const data = await res.json();
        setArticles(data.articles || []);
      }
    } catch {}
  };

  const openArticle = async (art: KbArticleItem) => {
    setActiveArticle(art);
    try {
      const res = await apiFetch(`/api/kb/${art.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "view" }),
      });
      if (res.ok) {
        const updated = await res.json();
        setArticles((prev) =>
          prev.map((a) => (a.id === art.id ? { ...a, views: updated.views } : a))
        );
        setActiveArticle((prev) =>
          prev && prev.id === art.id ? { ...prev, views: updated.views } : prev
        );
      }
    } catch {}
  };

  const markHelpful = async (artId: string) => {
    try {
      const res = await apiFetch(`/api/kb/${artId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "helpful" }),
      });
      if (res.ok) {
        const updated = await res.json();
        setArticles((prev) =>
          prev.map((a) => (a.id === artId ? { ...a, helpfulCount: updated.helpfulCount } : a))
        );
        setActiveArticle((prev) =>
          prev && prev.id === artId ? { ...prev, helpfulCount: updated.helpfulCount } : prev
        );
        toast.success("Terima kasih atas masukan Anda");
      }
    } catch {}
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiFetch("/api/kb", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: form.title,
          excerpt: form.excerpt || undefined,
          content: form.content,
          categoryId: form.categoryId === "none" ? null : form.categoryId,
          status: "published",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan artikel");
      toast.success("Panduan berhasil diterbitkan");
      setCreateOpen(false);
      setForm({ title: "", excerpt: "", content: "", categoryId: "none" });
      await reloadArticles();
    } catch (err: any) {
      toast.error(err.message || "Gagal membuat panduan");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (artId: string) => {
    if (!window.confirm("Hapus artikel panduan ini?")) return;
    try {
      const res = await apiFetch(`/api/kb/${artId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Gagal menghapus artikel");
      toast.success("Artikel dihapus");
      setActiveArticle(null);
      await reloadArticles();
    } catch (err: any) {
      toast.error(err.message || "Gagal menghapus artikel");
    }
  };

  const filtered = articles.filter((art) => {
    const catMatch = selectedCatId === "all" || art.categoryId === selectedCatId || art.category?.id === selectedCatId;
    const q = searchQuery.trim().toLowerCase();
    const qMatch =
      !q ||
      art.title.toLowerCase().includes(q) ||
      art.content.toLowerCase().includes(q) ||
      (art.excerpt || "").toLowerCase().includes(q);
    return catMatch && qMatch;
  });

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 py-4 border-b border-zinc-200 dark:border-zinc-800">
        <div className="flex items-center gap-3">
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-black text-white dark:bg-white dark:text-black shrink-0">
            <BookOpen className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100">
              Pusat Bantuan &amp; SOP Teknis
            </h1>
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              Panduan operasional lapangan, standar redaman, dan pemecahan masalah jaringan
            </p>
          </div>
        </div>
        {canManage && (
          <Button
            type="button"
            size="sm"
            onClick={() => setCreateOpen(true)}
            leftIcon={<Plus className="h-3.5 w-3.5" />}
          >
            Tulis Panduan
          </Button>
        )}
      </div>

      {/* Search filter */}
      <search>
        <div className="relative">
          <label htmlFor={searchInputId} className="sr-only">
            Cari artikel panduan
          </label>
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
          <input
            id={searchInputId}
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari panduan SOP, standar redaman, atau prosedur teknis..."
            className="w-full h-10 rounded-xl border border-zinc-200 bg-white pl-9 pr-3 text-xs text-zinc-900 placeholder:text-zinc-400 focus:border-blue-600 focus:outline-none dark:border-zinc-800 dark:bg-black dark:text-zinc-100"
          />
        </div>
      </search>

      {/* Category Filter */}
      {categories.length > 0 && (
        <div className="space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500">
            Filter Berdasarkan Kategori
          </h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedCatId("all")}
              className={cn(
                "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                selectedCatId === "all"
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 dark:border-zinc-800 dark:bg-black dark:text-zinc-300"
              )}
            >
              Semua Kategori
            </button>
            {categories.map((cat) => {
              const active = selectedCatId === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSelectedCatId(active ? "all" : cat.id)}
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                    active
                      ? "border-blue-600 bg-blue-600 text-white"
                      : "border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 dark:border-zinc-800 dark:bg-black dark:text-zinc-300"
                  )}
                >
                  {cat.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Articles List */}
      <div className="rounded-xl border border-zinc-200 bg-white shadow-xs overflow-hidden dark:border-zinc-800 dark:bg-black">
        <div className="border-b border-zinc-200 px-4 py-3 bg-zinc-50/50 dark:border-zinc-800 dark:bg-zinc-950/50 flex items-center justify-between">
          <h2 className="text-xs font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
            Daftar Panduan ({filtered.length})
          </h2>
        </div>

        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-zinc-400 dark:text-zinc-500">
            {articles.length === 0
              ? "Belum ada artikel panduan yang diterbitkan."
              : "Tidak ada panduan yang cocok dengan filter pencarian."}
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
            {filtered.map((art) => (
              <button
                key={art.id}
                type="button"
                onClick={() => void openArticle(art)}
                className="w-full text-left flex items-center justify-between p-4 hover:bg-zinc-50/80 dark:hover:bg-zinc-900/50 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <FileText className="h-4 w-4 text-zinc-400 mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{art.title}</h3>
                    <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 line-clamp-1">
                      {art.excerpt || art.content.slice(0, 120)}
                    </p>
                    <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[10px] text-zinc-400 font-mono">
                      {art.category && <Badge variant="default" className="text-[9px]">{art.category.name}</Badge>}
                      <span className="flex items-center gap-1">
                        <Eye className="h-3 w-3" /> {art.views} dilihat
                      </span>
                      <span className="flex items-center gap-1">
                        <ThumbsUp className="h-3 w-3" /> {art.helpfulCount} terbantu
                      </span>
                    </div>
                  </div>
                </div>
                <ChevronRight className="h-3.5 w-3.5 text-zinc-400 shrink-0 ml-3" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Article Reader Modal */}
      <Modal
        open={Boolean(activeArticle)}
        onOpenChange={(open) => {
          if (!open) setActiveArticle(null);
        }}
        title={activeArticle?.title || "Panduan"}
        description={activeArticle?.category?.name || "Dokumentasi Operasional"}
      >
        {activeArticle && (
          <div className="space-y-4 pt-2">
            <div className="max-h-[60vh] overflow-y-auto rounded-lg border border-zinc-100 bg-zinc-50/60 p-4 text-xs leading-relaxed whitespace-pre-wrap text-zinc-800 dark:border-zinc-800 dark:bg-zinc-900/50 dark:text-zinc-200">
              {activeArticle.content}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void markHelpful(activeArticle.id)}
                leftIcon={<ThumbsUp className="h-3.5 w-3.5" />}
              >
                Panduan Ini Membantu ({activeArticle.helpfulCount})
              </Button>
              <div className="flex items-center gap-2">
                {canManage && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => void handleDelete(activeArticle.id)}
                    className="text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                    leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                  >
                    Hapus
                  </Button>
                )}
                <Button type="button" size="sm" onClick={() => setActiveArticle(null)}>
                  Tutup
                </Button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Create Article Modal */}
      <Modal
        open={createOpen}
        onOpenChange={setCreateOpen}
        title="Tulis Panduan / SOP Baru"
        description="Terbitkan panduan teknis untuk tim lapangan maupun pengguna internal"
      >
        <form onSubmit={handleCreate} className="space-y-3.5 pt-2">
          <Input
            label="Judul Panduan"
            value={form.title}
            onChange={(e) => setForm({ ...form, title: e.target.value })}
            placeholder="Contoh: Standar Redaman FTTH & Prosedur Penanganan LOS"
            required
          />
          <Select
            label="Kategori"
            value={form.categoryId}
            onValueChange={(val) => setForm({ ...form, categoryId: val })}
            options={[
              { value: "none", label: "Umum / Tanpa Kategori" },
              ...categories.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
          <Input
            label="Ringkasan Singkat (Opsional)"
            value={form.excerpt}
            onChange={(e) => setForm({ ...form, excerpt: e.target.value })}
            placeholder="Ringkasan 1 kalimat untuk daftar panduan"
          />
          <div>
            <label htmlFor="kb-content-textarea" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Isi Panduan Lengkap
            </label>
            <textarea
              id="kb-content-textarea"
              rows={7}
              required
              minLength={10}
              value={form.content}
              onChange={(e) => setForm({ ...form, content: e.target.value })}
              placeholder="Tuliskan langkah-langkah SOP secara jelas..."
              className="w-full rounded-lg border border-zinc-200 bg-white p-3 text-xs text-zinc-900 focus:border-blue-600 focus:outline-none dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
            <Button type="button" variant="outline" size="sm" onClick={() => setCreateOpen(false)}>
              Batal
            </Button>
            <Button type="submit" size="sm" isLoading={saving}>
              Terbitkan Panduan
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
