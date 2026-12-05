"use client";

import * as React from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/network/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Spinner } from "@/components/ui/spinner";
import type { ProductionAuditSummary } from "@/lib/production/production-mode";
import {
  Settings,
  Save,
  Server,
  Database,
  Shield,
  HardDrive,
  Activity,
  CheckCircle2,
  Trash2,
  RefreshCw,
} from "lucide-react";
import toast from "react-hot-toast";

export default function AdminSettingsPage() {
  const [loading, setLoading] = React.useState(true);
  const [appName, setAppName] = React.useState("HelpDesk");
  const [timezone, setTimezone] = React.useState("Asia/Jakarta");
  const [allowRegistration, setAllowRegistration] = React.useState(false);
  const [autoAssign, setAutoAssign] = React.useState(false);

  // GenieACS NBI Integration Settings
  const [genieacsUrl, setGenieacsUrl] = React.useState("");
  const [genieacsUsername, setGenieacsUsername] = React.useState("");
  const [genieacsPassword, setGenieacsPassword] = React.useState("");
  const [genieacsPasswordConfigured, setGenieacsPasswordConfigured] = React.useState(false);
  const [genieacsTimeoutMs, setGenieacsTimeoutMs] = React.useState(8000);
  const [isTestingGenie, setIsTestingGenie] = React.useState(false);

  // Environment Status
  const [envInfo, setEnvInfo] = React.useState<{
    nodeEnv: string;
    platform: string;
    nodeVersion: string;
    databaseHealthy: boolean;
    storageRoot: string;
    buildCommit: string;
  } | null>(null);

  // Production Audit & Demo Data Cleanup
  const [prodAudit, setProdAudit] = React.useState<ProductionAuditSummary | null>(null);
  const [isCleaningDemo, setIsCleaningDemo] = React.useState(false);
  const [isSaving, setIsSaving] = React.useState(false);

  const loadSettings = React.useCallback(async () => {
    setLoading(true);
    try {
      const [settingsRes, auditRes] = await Promise.all([
        apiFetch("/api/admin/settings"),
        apiFetch("/api/admin/production-cleanup"),
      ]);
      if (settingsRes.ok) {
        const data = await settingsRes.json();
        setAppName(data.settings.appName || "HelpDesk");
        setTimezone(data.settings.timezone || "Asia/Jakarta");
        setAllowRegistration(Boolean(data.settings.allowRegistration));
        setAutoAssign(Boolean(data.settings.autoAssign));
        setGenieacsUrl(data.settings.genieacsUrl || "");
        setGenieacsUsername(data.settings.genieacsUsername || "");
        setGenieacsPasswordConfigured(Boolean(data.settings.genieacsPasswordConfigured));
        setGenieacsTimeoutMs(Number(data.settings.genieacsTimeoutMs) || 8000);
        setGenieacsPassword("");
        setEnvInfo(data.environment || null);
      }
      if (auditRes.ok) {
        setProdAudit(await auditRes.json());
      }
    } catch {
      toast.error("Gagal memuat pengaturan sistem");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const res = await apiFetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          appName,
          timezone,
          allowRegistration,
          autoAssign,
          genieacsUrl,
          genieacsUsername,
          ...(genieacsPassword ? { genieacsPassword } : {}),
          genieacsTimeoutMs: Number(genieacsTimeoutMs) || 8000,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan pengaturan");
      toast.success("Pengaturan sistem berhasil disimpan ke database");
      await loadSettings();
    } catch (err: any) {
      toast.error(err.message || "Gagal menyimpan pengaturan");
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestGenieAcs = async () => {
    setIsTestingGenie(true);
    try {
      const res = await apiFetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          genieacsUrl,
          genieacsUsername,
          genieacsPassword: genieacsPassword || undefined,
          genieacsTimeoutMs: Number(genieacsTimeoutMs) || 8000,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menguji koneksi GenieACS");
      if (data.ok) {
        toast.success(data.status?.message || "GenieACS terhubung!");
      } else {
        toast.error(data.status?.message || "GenieACS belum terjangkau");
      }
    } catch (err: any) {
      toast.error(err.message || "Gagal menguji koneksi GenieACS");
    } finally {
      setIsTestingGenie(false);
    }
  };

  const handleCleanDemoData = async () => {
    if (
      !window.confirm(
        "Bersihkan seluruh sisa data demo/dummy (tiket demo bawaan, akun demo yang tidak terpakai, kategori contoh bahasa Inggris) dan aktifkan pengamanan pendaftaran publik? Akun dan tiket nyata tidak akan disentuh."
      )
    ) {
      return;
    }
    setIsCleaningDemo(true);
    try {
      const res = await apiFetch("/api/admin/production-cleanup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ disableRegistration: true }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal membersihkan data demo");
      toast.success(
        `Mode Produksi bersih: ${data.removed?.tickets || 0} tiket demo, ${data.removed?.accounts || 0} akun demo, dan ${data.removed?.categories || 0} kategori contoh dihapus.`
      );
      await loadSettings();
    } catch (err: any) {
      toast.error(err.message || "Gagal menjalankan pembersihan produksi");
    } finally {
      setIsCleaningDemo(false);
    }
  };

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Spinner />
      </div>
    );
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div className="border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
          <Settings className="h-5 w-5 text-zinc-900 dark:text-zinc-100" /> Pengaturan Sistem Produksi
        </h1>
        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
          Konfigurasi parameter global aplikasi, integrasi GenieACS TR-069, mode produksi, dan kebijakan akses
        </p>
      </div>

      {/* Production Mode & Demo Cleanup Audit Card */}
      <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-black space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800 pb-2.5">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-900 dark:text-zinc-100">
              Status Mode Produksi &amp; Kebersihan Data
            </h2>
          </div>
          <Badge variant={prodAudit?.isClean ? "success" : "warning"} dot className="text-[10px]">
            {prodAudit?.isClean ? "Mode Produksi Bersih" : "Perlu Pembersihan Demo"}
          </Badge>
        </div>

        <p className="text-xs text-zinc-600 dark:text-zinc-400">
          Memastikan database bebas dari data dummy bawaan tanpa menyentuh tiket operasional nyata maupun akun teknisi/manajemen aktif.
        </p>

        {prodAudit && (
          <div className="grid grid-cols-3 gap-2.5 text-xs">
            <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-900/40">
              <span className="text-[11px] text-zinc-500 block">Tiket Demo Tersisa</span>
              <span className="font-mono font-bold text-sm text-zinc-900 dark:text-zinc-100">
                {prodAudit.demoTicketsCount}
              </span>
            </div>
            <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-900/40">
              <span className="text-[11px] text-zinc-500 block">Akun Demo Kosong</span>
              <span className="font-mono font-bold text-sm text-zinc-900 dark:text-zinc-100">
                {prodAudit.demoAccountsRemovable.length}
              </span>
            </div>
            <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-2.5 dark:border-zinc-800 dark:bg-zinc-900/40">
              <span className="text-[11px] text-zinc-500 block">Kategori Dummy</span>
              <span className="font-mono font-bold text-sm text-zinc-900 dark:text-zinc-100">
                {prodAudit.demoCategoriesRemovable.length}
              </span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadSettings()}
            leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          >
            Audit Ulang
          </Button>
          <Button
            type="button"
            size="sm"
            isLoading={isCleaningDemo}
            onClick={handleCleanDemoData}
            leftIcon={<Trash2 className="h-3.5 w-3.5" />}
          >
            Bersihkan Data Demo &amp; Kunci Produksi
          </Button>
        </div>
      </div>

      <form onSubmit={handleSave} className="space-y-5">
        {/* GenieACS TR-069 / NBI Integration */}
        <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-black space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800 pb-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              Integrasi GenieACS (Cek Redaman, SSID, Perangkat &amp; WAN)
            </h2>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/diagnostics?source=olt"
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Kelola OLT SNMP &rarr;
              </Link>
              <Link
                href="/diagnostics"
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Buka Tab Cek Redaman &rarr;
              </Link>
            </div>
          </div>

          <Input
            label="URL Server GenieACS NBI"
            placeholder="http://10.10.10.5:7557 atau https://acs.infinityteknik.net"
            value={genieacsUrl}
            onChange={(e) => setGenieacsUrl(e.target.value)}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input
              label="Username Basic Auth NBI (Opsional)"
              placeholder="Kosongkan bila tanpa auth"
              value={genieacsUsername}
              onChange={(e) => setGenieacsUsername(e.target.value)}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
            />
            <Input
              label={
                genieacsPasswordConfigured
                  ? "Password NBI (Tersimpan — isi untuk memperbarui)"
                  : "Password Basic Auth NBI (Opsional)"
              }
              type="password"
              placeholder={genieacsPasswordConfigured ? "••••••••" : "Password NBI"}
              value={genieacsPassword}
              onChange={(e) => setGenieacsPassword(e.target.value)}
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <p className="text-[11px] text-zinc-500">
              Kredensial GenieACS disimpan di server dan tidak pernah diekspos ke perangkat publik atau APK.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              isLoading={isTestingGenie}
              onClick={handleTestGenieAcs}
            >
              Tes Koneksi GenieACS
            </Button>
          </div>
        </div>

        {/* General Settings */}
        <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-black space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 border-b border-zinc-100 dark:border-zinc-800 pb-2">
            Konfigurasi Umum
          </h2>

          <Input
            label="Nama Aplikasi"
            value={appName}
            onChange={(e) => setAppName(e.target.value)}
            required
          />

          <Select
            label="Zona Waktu Sistem"
            value={timezone}
            onValueChange={setTimezone}
            options={[
              { value: "Asia/Jakarta", label: "Asia/Jakarta (WIB - UTC+7)" },
              { value: "Asia/Makassar", label: "Asia/Makassar (WITA - UTC+8)" },
              { value: "Asia/Jayapura", label: "Asia/Jayapura (WIT - UTC+9)" },
              { value: "UTC", label: "UTC (Coordinated Universal Time)" },
            ]}
          />
        </div>

        {/* Security & Access */}
        <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-black space-y-4">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 border-b border-zinc-100 dark:border-zinc-800 pb-2">
            Kontrol Akses
          </h2>

          <div className="flex items-center justify-between py-1">
            <div>
              <label htmlFor="allow-reg-toggle" className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer">
                Izinkan Pendaftaran Publik Mandiri
              </label>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Disarankan nonaktif di mode produksi agar pembuatan akun hanya melalui Manajemen Pengguna
              </p>
            </div>
            <input
              id="allow-reg-toggle"
              type="checkbox"
              checked={allowRegistration}
              onChange={(e) => setAllowRegistration(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300 text-black focus:ring-black dark:border-zinc-700 dark:bg-black"
            />
          </div>

          <div className="flex items-center justify-between py-1 border-t border-zinc-100 dark:border-zinc-800 pt-3">
            <div>
              <label htmlFor="auto-assign-toggle" className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 cursor-pointer">
                Penugasan Agen Otomatis (Load-Balancing)
              </label>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                Otomatis menugaskan tiket baru ke teknisi dengan beban kerja aktif terendah
              </p>
            </div>
            <input
              id="auto-assign-toggle"
              type="checkbox"
              checked={autoAssign}
              onChange={(e) => setAutoAssign(e.target.checked)}
              className="h-4 w-4 rounded border-zinc-300 text-black focus:ring-black dark:border-zinc-700 dark:bg-black"
            />
          </div>
        </div>

        {/* Live Environment Status */}
        <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-black space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 border-b border-zinc-100 dark:border-zinc-800 pb-2">
            Status Lingkungan &amp; Infrastruktur Aktif
          </h2>

          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/40">
              <dt className="text-zinc-500 flex items-center gap-1.5 font-medium dark:text-zinc-400">
                <Server className="h-3.5 w-3.5 text-zinc-900 dark:text-zinc-100" /> Runtime &amp; Build
              </dt>
              <dd className="mt-1 font-semibold font-mono text-zinc-900 dark:text-zinc-100 truncate">
                Node {envInfo?.nodeVersion || "—"} · #{envInfo?.buildCommit || "—"} ({envInfo?.nodeEnv || "production"})
              </dd>
            </div>

            <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/40">
              <dt className="text-zinc-500 flex items-center gap-1.5 font-medium dark:text-zinc-400">
                <Database className="h-3.5 w-3.5 text-zinc-900 dark:text-zinc-100" /> Mesin Database
              </dt>
              <dd className="mt-1 font-semibold font-mono text-zinc-900 dark:text-zinc-100">
                PostgreSQL · {envInfo?.databaseHealthy ? "Terhubung (Healthy)" : "Gangguan Koneksi"}
              </dd>
            </div>

            <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/40">
              <dt className="text-zinc-500 flex items-center gap-1.5 font-medium dark:text-zinc-400">
                <Shield className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" /> Sistem Operasi
              </dt>
              <dd className="mt-1 font-semibold font-mono text-zinc-900 dark:text-zinc-100 truncate">
                {envInfo?.platform || "—"}
              </dd>
            </div>

            <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/40">
              <dt className="text-zinc-500 flex items-center gap-1.5 font-medium dark:text-zinc-400">
                <HardDrive className="h-3.5 w-3.5 text-zinc-900 dark:text-zinc-100" /> Direktori Aplikasi
              </dt>
              <dd className="mt-1 font-semibold font-mono text-zinc-900 dark:text-zinc-100 truncate">
                {envInfo?.storageRoot || "—"}
              </dd>
            </div>
          </dl>
        </div>

        {/* Application Updates & Backup Shortcuts */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/40 p-4 shadow-xs space-y-2 dark:border-zinc-800 dark:bg-zinc-950">
            <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Pembaruan Sistem (GitHub)
            </h2>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Sinkronkan commit dan rilis terbaru dari repositori GitHub resmi.
            </p>
            <Link
              href="/admin/updates"
              className="inline-flex items-center gap-1.5 rounded-md bg-black text-white px-3 py-1.5 text-xs font-medium hover:bg-zinc-800 transition-colors dark:bg-white dark:text-black dark:hover:bg-zinc-200"
            >
              Buka Pembaruan Sistem &rarr;
            </Link>
          </div>

          <div className="rounded-xl border border-zinc-200 bg-zinc-50/40 p-4 shadow-xs space-y-2 dark:border-zinc-800 dark:bg-zinc-950">
            <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Backup &amp; Restore Data
            </h2>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              Cadangkan data tiket, akun, chat, serta foto dokumentasi kerja.
            </p>
            <Link
              href="/admin/backup"
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0066FF] text-white px-3 py-1.5 text-xs font-medium hover:bg-blue-700 transition-colors"
            >
              Buka Pusat Backup &rarr;
            </Link>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <Button
            type="submit"
            size="md"
            isLoading={isSaving}
            leftIcon={<Save className="h-4 w-4" />}
          >
            Simpan Pengaturan
          </Button>
        </div>
      </form>
    </div>
  );
}
