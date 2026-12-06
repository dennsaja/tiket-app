"use client";

import { apiFetch } from "@/lib/network/client";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { AccountAndroidStatus, TeamUpdateSummary } from "@/lib/mobile-console/account-status";
import {
  Download,
  Send,
  AlertCircle,
  CheckCircle2,
  Clock,
  Smartphone,
  ShieldCheck,
} from "lucide-react";
import toast from "react-hot-toast";

type AccountFilter = "all" | "outdated" | "updated";

const ROLE_LABELS: Record<string, string> = {
  agent: "Teknisi",
  noc: "NOC",
  admin: "Admin",
  owner: "Owner",
};

function stateBadge(row: AccountAndroidStatus) {
  switch (row.state) {
    case "updated":
      return { variant: "success" as const, label: "Sudah Update" };
    case "in_progress":
      return { variant: "info" as const, label: "Sedang Diproses" };
    case "postponed":
      return { variant: "warning" as const, label: "Ditunda (-> Pengaturan)" };
    case "failed":
      return { variant: "error" as const, label: "Gagal Install" };
    case "outdated":
      return { variant: "warning" as const, label: "Belum Update" };
    default:
      return { variant: "default" as const, label: "Belum Terhubung" };
  }
}

export function ApkPublisher() {
  const [data, setData] = useState<{
    available?: { versionCode: number; versionName: string; releaseNotes?: string } | null;
    published?: { revision: string; versionCode: number; versionName: string; publishedAt?: string } | null;
    teamStatus?: TeamUpdateSummary;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<AccountFilter>("all");

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/admin/mobile-console/apk", { cache: "no-store" });
      if (!res.ok) throw new Error("Status APK belum dapat dimuat");
      setData(await res.json());
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 15000);
    return () => clearInterval(timer);
  }, [load]);

  async function publish() {
    setBusy(true);
    try {
      const res = await apiFetch("/api/admin/mobile-console/apk", { method: "POST" });
      const release = await res.json();
      if (!res.ok) throw new Error(release.error || "Update belum dapat dikirim");
      toast.success(
        `Update APK v${release.versionName} berhasil dipush ke seluruh HP yang terhubung.`
      );
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const available = data?.available;
  const published = data?.published;
  const team = data?.teamStatus;
  const accounts = team?.accounts ?? [];
  const filteredAccounts = accounts.filter((acc) => {
    if (filter === "updated") return acc.isUpToDate;
    if (filter === "outdated") return !acc.isUpToDate;
    return true;
  });

  const needsPush =
    Boolean(available) &&
    (!published || (available?.versionCode ?? 0) > published.versionCode);

  return (
    <section className="rounded-[28px] border border-blue-500/30 bg-[#17171c] p-6 space-y-5">
      {/* Header Step 2 */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2">
            <span className="rounded-full bg-blue-500/20 border border-blue-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-blue-300">
              LANGKAH 2 · PUSH UPDATE APLIKASI ANDROID (OTA)
            </span>
            {needsPush && (
              <span className="rounded-full bg-amber-500/20 border border-amber-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                APK Baru Siap Dipush
              </span>
            )}
          </div>
          <h2 className="text-xl font-semibold text-white">
            Push Update APK &amp; Pantau Status Akun Tim
          </h2>
          <p className="text-sm text-zinc-400 max-w-3xl">
            Teknisi, Admin, NOC, dan Owner yang sudah memasang HelpDesk Android akan langsung menerima popup update dan memproses pemasangan di tempat{" "}
            <strong className="text-zinc-200">tanpa uninstall atau install ulang manual</strong>{" "}
            (login dan laporan offline tetap tersimpan).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Button
            disabled={busy || !data}
            isLoading={busy}
            onClick={() => void publish()}
            className="bg-blue-600 hover:bg-blue-500 text-white font-semibold"
            leftIcon={<Send className="h-4 w-4" />}
          >
            {busy
              ? "Mempublikasikan..."
              : needsPush && available
                ? `Push Update v${available.versionName} ke Tim`
                : `Kirim Ulang Sinyal Update${available ? ` v${available.versionName}` : ""}`}
          </Button>
          <a
            href="/download"
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10"
          >
            <Download className="h-3.5 w-3.5" />
            Link Unduh Pertama Kali
          </a>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-sm text-red-400 flex items-center gap-2">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </p>
      )}

      {/* Version Status Strip */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-2xl border border-white/10 bg-[#0c0c0f] p-4">
          <p className="text-xs text-zinc-400 flex items-center gap-1.5">
            <Smartphone className="h-3.5 w-3.5 text-blue-400" />
            APK Tersedia di Server
          </p>
          <p className="mt-1 font-mono text-lg font-bold text-white">
            {available ? `v${available.versionName} (Build ${available.versionCode})` : "Memuat..."}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            Sertifikat sama · Mendukung upgrade langsung
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0c0c0f] p-4">
          <p className="text-xs text-zinc-400 flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Status Push Aktif ke HP
          </p>
          <p className="mt-1 font-mono text-lg font-bold text-white">
            {published ? `v${published.versionName} (Build ${published.versionCode})` : "Belum Dipush"}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-500">
            {needsPush
              ? "Klik tombol Push Update agar perangkat menerima popup"
              : published?.publishedAt
                ? `Terakhir dipush ${new Date(published.publishedAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB`
                : "Sinkron dengan server"}
          </p>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#0c0c0f] p-4">
          <p className="text-xs text-zinc-400 flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            Kepatuhan Update Tim
          </p>
          <p className="mt-1 text-lg font-bold text-white">
            {team ? (
              <>
                <span className="font-mono text-emerald-400">{team.updatedCount}</span>
                <span className="text-zinc-500 font-normal"> / {team.totalAccounts} akun</span>
              </>
            ) : (
              "—"
            )}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            {team ? `${team.outdatedCount} akun belum update ke v${team.targetVersionName || "-"}` : "Memuat data akun..."}
          </p>
        </div>
      </div>

      {/* Filter Pills for Account Tracking */}
      <div className="space-y-3 pt-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Status Update Per Akun (Teknisi, Admin, NOC, Owner)
            </h3>
            <p className="text-xs text-zinc-400">
              Menampilkan akun mana yang sudah menggunakan APK target dan siapa yang masih versi lama / menunda popup.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter status akun Android">
            {(
              [
                { id: "all", label: `Semua (${accounts.length})` },
                { id: "outdated", label: `Belum Update (${team?.outdatedCount ?? 0})` },
                { id: "updated", label: `Sudah Update (${team?.updatedCount ?? 0})` },
              ] as const
            ).map((opt) => {
              const active = filter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    active
                      ? "border-blue-500 bg-blue-600 text-white"
                      : "border-white/10 bg-white/5 text-zinc-300 hover:bg-white/10"
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Accessible Responsive Table */}
        <div
          tabIndex={0}
          role="region"
          aria-label="Tabel status update APK per akun"
          className="overflow-x-auto rounded-2xl border border-white/10 bg-[#0c0c0f]"
        >
          <table className="w-full text-left text-xs border-collapse">
            <thead className="border-b border-white/10 bg-white/[0.03] text-zinc-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Akun &amp; Role</th>
                <th className="px-4 py-3 font-semibold">Versi APK Terpasang</th>
                <th className="px-4 py-3 font-semibold">Status Update</th>
                <th className="px-4 py-3 font-semibold">Aktivitas / Keterangan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {filteredAccounts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-zinc-500">
                    Tidak ada akun pada filter ini.
                  </td>
                </tr>
              ) : (
                filteredAccounts.map((acc) => {
                  const badge = stateBadge(acc);
                  return (
                    <tr key={acc.userId} className="hover:bg-white/[0.02]">
                      <th scope="row" className="px-4 py-3 font-medium text-white whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <span>{acc.name}</span>
                          <span className="rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300">
                            {ROLE_LABELS[acc.role] || acc.role}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] font-normal text-zinc-500 font-mono">
                          {acc.username || acc.email}
                        </p>
                      </th>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        {acc.installedVersionCode !== null ? (
                          <span className={acc.isUpToDate ? "text-emerald-300 font-semibold" : "text-amber-300 font-semibold"}>
                            v{acc.installedVersionName || "?"} (Build {acc.installedVersionCode})
                          </span>
                        ) : (
                          <span className="text-zinc-500">Belum terdeteksi</span>
                        )}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge variant={badge.variant} dot className="text-[10px]">
                          {badge.label}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-zinc-400">
                        <p className="text-zinc-300">{acc.message || acc.phaseLabel}</p>
                        {acc.lastSeenAt && (
                          <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] text-zinc-500">
                            <Clock className="h-3 w-3" />
                            {new Date(acc.lastSeenAt).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB
                          </p>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
