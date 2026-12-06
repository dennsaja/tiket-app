"use client";
import { apiFetch } from "@/lib/network/client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/spinner";
import {
  ArrowUpCircle,
  RefreshCw,
  GitBranch,
  GitCommit,
  CheckCircle2,
  AlertCircle,
  Clock,
  ExternalLink,
  ShieldCheck,
  Terminal,
  Zap,
  RotateCcw,
  Database,
  XCircle,
} from "lucide-react";
import toast from "react-hot-toast";
import { formatDateTime } from "@/lib/utils";

interface UpdateInfo {
  currentCommit: string;
  currentCommitFull?: string;
  currentBranch: string;
  latestCommit?: string;
  latestCommitFull?: string;
  hasUpdate: boolean | null;
  commitMessage?: string;
  commitAuthor?: string;
  commitDate?: string;
  commitUrl?: string;
  repository: string;
  checkedAt: string;
  note?: string;
}

export default function AdminUpdatesPage() {
  const [info, setInfo] = React.useState<UpdateInfo | null>(null);
  const [isChecking, setIsChecking] = React.useState(false);
  const [checkError, setCheckError] = React.useState("");
  const [isUpdating, setIsUpdating] = React.useState(false);
  const [updateModalOpen, setUpdateModalOpen] = React.useState(false);
  const [updateLogs, setUpdateLogs] = React.useState<string[]>([]);
  const [currentStatus, setCurrentStatus] = React.useState<string>("Menyiapkan...");
  const [isRestarting, setIsRestarting] = React.useState(false);
  const [countdown, setCountdown] = React.useState<number | null>(null);
  const [updateResult, setUpdateResult] = React.useState<{
    success?: boolean;
    message?: string;
    newCommit?: string;
  } | null>(null);

  // Migration state
  const [migrateStatus, setMigrateStatus] = React.useState<null | {
    needsMigration: boolean;
    statuses: { label: string; exists: boolean; error?: string }[];
  }>(null);
  const [isMigrateChecking, setIsMigrateChecking] = React.useState(false);
  const [isMigrateRunning, setIsMigrateRunning] = React.useState(false);
  const [migrateResult, setMigrateResult] = React.useState<null | {
    success: boolean;
    message: string;
    steps?: { step: string; status: string; detail?: string }[];
  }>(null);


  const terminalEndRef = React.useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    if (terminalEndRef.current) {
      terminalEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  };

  React.useEffect(() => {
    scrollToBottom();
  }, [updateLogs]);

  const checkUpdates = React.useCallback(async (silent = false) => {
    setIsChecking(true);
    setCheckError("");
    try {
      const res = await apiFetch("/api/admin/system/update", { cache: "no-store" });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || "Gagal memeriksa pembaruan");
      }
      const data = await res.json();
      setInfo(data);
      if (!silent) {
        if (data.hasUpdate) {
          toast.success("Pembaruan baru tersedia dari GitHub!");
        } else if (data.hasUpdate === false) {
          toast.success("Aplikasi Anda sudah dalam versi terbaru.");
        } else {
          toast.error(data.note || "Status versi belum terverifikasi.");
        }
      }
    } catch (err: any) {
      setInfo(null);
      setCheckError(err.message || "Gagal memeriksa pembaruan");
      if (!silent) toast.error(err.message || "Gagal menghubungi server");
    } finally {
      setIsChecking(false);
    }
  }, []);

  React.useEffect(() => {
    checkUpdates(true);
  }, [checkUpdates]);

  const checkMigration = React.useCallback(async () => {
    setIsMigrateChecking(true);
    try {
      const res = await apiFetch("/api/admin/system/migrate");
      const data = await res.json().catch(() => null);
      if (res.ok && data && Array.isArray(data.statuses)) {
        setMigrateStatus(data);
      } else {
        setMigrateStatus(null);
      }
    } catch (err: any) {
      setMigrateStatus(null);
    } finally {
      setIsMigrateChecking(false);
    }
  }, []);

  React.useEffect(() => {
    checkMigration();
  }, [checkMigration]);

  const handleRunMigration = async () => {
    setIsMigrateRunning(true);
    setMigrateResult(null);
    try {
      const res = await apiFetch("/api/admin/system/migrate", { method: "POST" });
      const data = await res.json();
      setMigrateResult(data);
      if (data.success) {
        toast.success("Migrasi database berhasil!");
        await checkMigration();
      } else {
        toast.error(data.message || "Migrasi gagal");
      }
    } catch (err: any) {
      toast.error("Gagal menjalankan migrasi: " + err.message);
      setMigrateResult({ success: false, message: err.message });
    } finally {
      setIsMigrateRunning(false);
    }
  };

  // Real-time Streaming Update
  const handleStartUpdate = async () => {
    setIsUpdating(true);
    setIsRestarting(false);
    setCountdown(null);
    setUpdateLogs([]);
    setUpdateResult(null);
    setCurrentStatus("Menghubungi server...");

    try {
      const res = await apiFetch("/api/admin/system/update", {
        method: "POST",
      });

      if (!res.ok) {
        throw new Error((await res.json().catch(() => ({}))).error || `Gagal memulai pembaruan: HTTP ${res.status}`);
      }

      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error("Browser tidak mendukung streaming respon.");
      }

      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.trim()) continue;
          try {
            const data = JSON.parse(line);

            if (data.type === "log") {
              const formatted = data.prefix ? `[${data.prefix}] ${data.message}` : data.message;
              setUpdateLogs((prev) => [...prev, formatted]);
            } else if (data.type === "status") {
              setCurrentStatus(data.message || "Memproses...");
            } else if (data.type === "restart") {
              setIsRestarting(true);
              setCurrentStatus("Me-restart service aplikasi...");
              setCountdown(9);
            } else if (data.type === "complete") {
              setUpdateResult({
                success: true,
                message: data.message || "Pembaruan berhasil diterapkan!",
                newCommit: data.newCommit,
              });
              toast.success("Pembaruan berhasil diselesaikan!");
              checkUpdates(true);
            } else if (data.type === "error") {
              setUpdateResult({
                success: false,
                message: data.error || "Gagal memperbarui aplikasi",
              });
              toast.error(data.error || "Pembaruan gagal");
            }
          } catch {
            // Raw text fallback
            setUpdateLogs((prev) => [...prev, line]);
          }
        }
      }
    } catch (err: any) {
      const errorMsg = err.message || "Terjadi kesalahan koneksi";
      setUpdateLogs((prev) => [...prev, `[ERROR] ${errorMsg}`]);
      setUpdateResult({
        success: false,
        message: errorMsg,
      });
      toast.error(errorMsg);
    } finally {
      setIsUpdating(false);
    }
  };

  // Countdown timer for restart with health verification
  React.useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      fetch("/api/health", { cache: "no-store" })
        .then((res) => {
          if (res.ok) window.location.reload();
          else setCountdown(2);
        })
        .catch(() => setCountdown(2));
      return;
    }
    const timer = setTimeout(() => {
      setCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [countdown]);

  const handleCopyLogs = () => {
    const text = updateLogs.join("\n");
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      toast.success("Log eksekusi berhasil disalin!");
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 flex items-center gap-2 dark:text-zinc-50">
            <ArrowUpCircle className="h-5 w-5 text-zinc-900 dark:text-zinc-100" />
            Pembaruan Sistem (System Updates)
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">
            Periksa dan terapkan pembaruan kode aplikasi langsung dari repositori GitHub resmi secara otomatis dan realtime.
          </p>
        </div>

        <Button
          variant="outline"
          size="sm"
          onClick={() => checkUpdates(false)}
          isLoading={isChecking}
          leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
          className="text-xs self-start sm:self-auto border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          Periksa Pembaruan
        </Button>
      </div>

      {/* Current Version & Repository Status */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-black">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <GitCommit className="h-3.5 w-3.5 text-zinc-700 dark:text-zinc-300" />
            Commit Terpasang
          </p>
          <p className="mt-1 font-mono text-base font-bold text-zinc-900 dark:text-zinc-50">
            {info?.currentCommit || (isChecking ? "Memuat..." : "Belum terverifikasi")}
          </p>
          <p className="mt-0.5 text-[11px] text-zinc-400">
            Branch: <span className="font-mono text-zinc-600 dark:text-zinc-300">{info?.currentBranch || "main"}</span>
          </p>
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-black">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <GitBranch className="h-3.5 w-3.5 text-zinc-700 dark:text-zinc-300" />
            Repositori GitHub
          </p>
          <p className="mt-1 truncate font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-50">
            {info?.repository?.replace("https://github.com/", "") || "dennsaja/tiket-app"}
          </p>
          {info?.repository && (
            <a
              href={info.repository}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-[11px] text-zinc-900 hover:underline dark:text-zinc-200 font-medium"
            >
              Lihat di GitHub <ExternalLink className="h-2.5 w-2.5" />
            </a>
          )}
        </div>

        <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-black">
          <p className="text-xs font-medium text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-zinc-700 dark:text-zinc-300" />
            Terakhir Diperiksa
          </p>
          <p className="mt-1 text-xs font-medium text-zinc-900 dark:text-zinc-50">
            {info?.checkedAt ? formatDateTime(info.checkedAt) : "Belum diperiksa"}
          </p>
          <p className="mt-0.5 text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
            <ShieldCheck className="h-3 w-3" /> Auto-sync enabled
          </p>
        </div>
      </div>

      {/* Main Status Panel */}
      {info?.hasUpdate ? (
        /* Update Available Card */
        <div className="rounded-xl border border-zinc-900 bg-zinc-950 p-5 sm:p-6 text-white dark:border-zinc-700 dark:bg-zinc-900 shadow-sm">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-black dark:bg-white dark:text-black">
                <Zap className="h-3 w-3" /> Pembaruan Baru Tersedia!
              </div>

              <h2 className="text-base font-bold text-white tracking-tight">
                Versi Baru ({info.latestCommit || "Terbaru"}) Tersedia di GitHub
              </h2>

              <div className="rounded-lg border border-zinc-800 bg-black/60 p-3 text-xs text-zinc-300 space-y-1.5">
                <p className="font-medium text-white">
                  {info.commitMessage || "Pembaruan kode sumber & skema"}
                </p>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
                  <span>Author: <strong className="text-zinc-200">{info.commitAuthor || "Developer"}</strong></span>
                  {info.commitDate && (
                    <span>Tanggal: {formatDateTime(info.commitDate)}</span>
                  )}
                  {info.commitUrl && (
                    <a
                      href={info.commitUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-white hover:underline inline-flex items-center gap-1 font-medium"
                    >
                      Detail Commit <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  )}
                </div>
              </div>
            </div>

            <Button
              size="md"
              onClick={() => {
                setUpdateModalOpen(true);
                handleStartUpdate();
              }}
              leftIcon={<ArrowUpCircle className="h-4 w-4" />}
              className="bg-white text-black hover:bg-zinc-200 dark:bg-white dark:text-black dark:hover:bg-zinc-200 shrink-0 font-medium w-full sm:w-auto"
            >
              Perbarui Sekarang
            </Button>
          </div>
        </div>
      ) : info?.hasUpdate === false ? (
        /* Up to date Card */
        <div className="rounded-xl border border-zinc-200 bg-zinc-50/50 p-6 text-center dark:border-zinc-800 dark:bg-zinc-950/40 space-y-2">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800">
            <CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            Aplikasi Anda Sudah Menggunakan Versi Terbaru
          </h2>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 max-w-md mx-auto">
            Versi yang sedang berjalan cocok dengan commit terbaru di GitHub.
          </p>
          <Button size="sm" variant="outline" disabled={isUpdating || isChecking} onClick={() => { setUpdateModalOpen(true); void handleStartUpdate(); }}>Tarik Ulang / Update Kode</Button>
        </div>
      ) : (
        <div role="status" className="rounded-xl border p-5 space-y-3">
          <p>{isChecking ? "Memeriksa versi aktif dan GitHub…" : checkError || info?.note || "Status versi belum terverifikasi."}</p>
          {!isChecking && <Button size="sm" disabled={isUpdating} onClick={() => { setUpdateModalOpen(true); void handleStartUpdate(); }}>Tarik Ulang / Update Kode</Button>}
        </div>
      )}

      {/* Link ke Push Update APK & Pantau Akun Android */}
      <div className="rounded-xl border border-blue-200 bg-blue-50/70 p-4 dark:border-blue-900/50 dark:bg-blue-950/20 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-sm font-semibold text-blue-950 dark:text-blue-200">
            Update Aplikasi Android Tim (Push OTA Tanpa Install Ulang)
          </p>
          <p className="text-xs text-blue-900/80 dark:text-blue-300/80 mt-0.5">
            Setelah memperbarui kode server, buka Console Android untuk mengirim popup update APK ke seluruh HP teknisi/admin/owner dan memantau akun mana yang sudah atau belum update.
          </p>
        </div>
        <a
          href="/admin/mobile-console"
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 shrink-0"
        >
          Buka Console Android
          <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>

      {/* DB Migration Section */}
      <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-black space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <Database className="h-4 w-4 text-zinc-700 dark:text-zinc-300" />
              Sinkronisasi Skema Database
            </p>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
              Jalankan migrasi DDL untuk kolom &amp; tabel baru (ticket_type, spec_data, ticket_assignees, ticket_work_reports).
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <Button
              variant="outline"
              size="sm"
              onClick={checkMigration}
              isLoading={isMigrateChecking}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              className="text-xs border-zinc-200 dark:border-zinc-800"
            >
              Cek Status
            </Button>
            {migrateStatus?.needsMigration && (
              <Button
                size="sm"
                onClick={handleRunMigration}
                isLoading={isMigrateRunning}
                leftIcon={<Database className="h-3.5 w-3.5" />}
                className="text-xs bg-zinc-900 hover:bg-zinc-700 text-white dark:bg-white dark:text-black dark:hover:bg-zinc-200"
              >
                {isMigrateRunning ? "Menjalankan..." : "Jalankan Migrasi"}
              </Button>
            )}
          </div>
        </div>

        {/* Migration Status Grid */}
        {migrateStatus && Array.isArray(migrateStatus.statuses) && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {migrateStatus.statuses.map((s) => (
              <div
                key={s.label}
                className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs border ${
                  s.exists
                    ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900 dark:text-emerald-300"
                    : "bg-red-50 border-red-200 text-red-800 dark:bg-red-950/30 dark:border-red-900 dark:text-red-300"
                }`}
              >
                {s.exists ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0 text-red-500" />
                )}
                <span className="font-mono truncate">{s.label}</span>
                {!s.exists && <span className="ml-auto font-semibold text-red-600 dark:text-red-400 shrink-0">PERLU MIGRASI</span>}
              </div>
            ))}
          </div>
        )}

        {/* Migration Result */}
        {migrateResult && (
          <div
            className={`rounded-lg p-3 text-xs space-y-1.5 border ${
              migrateResult.success
                ? "bg-emerald-50 border-emerald-200 dark:bg-emerald-950/20 dark:border-emerald-900"
                : "bg-red-50 border-red-200 dark:bg-red-950/20 dark:border-red-900"
            }`}
          >
            <p className={`font-semibold ${migrateResult.success ? "text-emerald-800 dark:text-emerald-300" : "text-red-800 dark:text-red-300"}`}>
              {migrateResult.message}
            </p>
            {migrateResult.steps && (
              <div className="space-y-0.5 font-mono">
                {migrateResult.steps.map((step, i) => (
                  <div key={i} className="flex items-start gap-2 text-[11px]">
                    {step.status === "ok" ? (
                      <CheckCircle2 className="h-3 w-3 shrink-0 text-emerald-600 mt-0.5" />
                    ) : (
                      <AlertCircle className="h-3 w-3 shrink-0 text-amber-500 mt-0.5" />
                    )}
                    <span className="text-zinc-700 dark:text-zinc-300">{step.step}</span>
                    {step.detail && <span className="text-zinc-500 truncate ml-auto">{step.detail}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!migrateStatus && !isMigrateChecking && (
          <p className="text-xs text-zinc-400 italic">Klik &quot;Cek Status&quot; untuk memeriksa status migrasi database.</p>
        )}
      </div>

      {/* Manual CLI Fallback Helper */}
      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-4 text-xs dark:border-zinc-800 dark:bg-zinc-950 space-y-2">
        <p className="font-medium text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
          <Terminal className="h-3.5 w-3.5 text-zinc-500" /> Alternatif Manual via Terminal Server:
        </p>
        <div className="space-y-1.5">
          <p className="text-zinc-500 dark:text-zinc-400">Update sistem + build:</p>
          <div className="rounded-lg bg-black border border-zinc-800 p-3 font-mono text-[11px] text-zinc-200 select-all overflow-x-auto">
            cd /opt/helpdesk/app &amp;&amp; git pull origin main &amp;&amp; npm run build &amp;&amp; systemctl restart helpdesk
          </div>
          <p className="text-zinc-500 dark:text-zinc-400 pt-1">Migrasi database saja (tanpa build ulang):</p>
          <div className="rounded-lg bg-black border border-zinc-800 p-3 font-mono text-[11px] text-zinc-200 select-all overflow-x-auto">
            cd /opt/helpdesk/app &amp;&amp; bash scripts/migrate.sh
          </div>
        </div>
      </div>

      {/* Update Process Modal with Real-time Terminal */}
      <Modal
        open={updateModalOpen}
        onOpenChange={(open) => {
          if (!isUpdating && !isRestarting) setUpdateModalOpen(open);
        }}
        title="Proses Pembaruan Sistem (Live)"
        description="Aplikasi sedang mengunduh pembaruan dari GitHub, mengeksekusi custom hooks, migrasi DB, dan mengompilasi file."
      >
        <div className="space-y-4 pt-2">
          {/* Status Header */}
          {isUpdating ? (
            <div className="flex items-center gap-3 p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
              <Spinner size="sm" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                  {currentStatus}
                </p>
                <p className="text-[10px] text-zinc-500">
                  Streaming output terminal dari server secara langsung...
                </p>
              </div>
            </div>
          ) : isRestarting || countdown !== null ? (
            <div className="flex items-center gap-3 p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200">
              <RotateCcw className="h-4 w-4 animate-spin shrink-0 text-amber-600" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold">
                  Memuat Ulang Aplikasi dalam {countdown ?? 0} detik...
                </p>
                <p className="text-[10px] text-amber-700 dark:text-amber-300">
                  Service helpdesk sedang di-restart untuk memuat perubahan terbaru.
                </p>
              </div>
            </div>
          ) : updateResult?.success ? (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-center dark:border-emerald-900/60 dark:bg-emerald-950/20 space-y-1.5">
              <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400 mx-auto" />
              <p className="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                {updateResult.message}
              </p>
              {updateResult.newCommit && (
                <p className="text-xs text-emerald-700 dark:text-emerald-400 font-mono">
                  Versi aktif: #{updateResult.newCommit}
                </p>
              )}
            </div>
          ) : updateResult && !updateResult.success ? (
            <div className="rounded-xl border border-red-200 bg-red-50/50 p-4 text-center dark:border-red-900/60 dark:bg-red-950/20 space-y-1.5">
              <AlertCircle className="h-6 w-6 text-red-600 dark:text-red-400 mx-auto" />
              <p className="text-sm font-semibold text-red-900 dark:text-red-200">
                Gagal Memperbarui Aplikasi
              </p>
              <p className="text-xs text-red-700 dark:text-red-400">
                {updateResult.message}
              </p>
            </div>
          ) : null}

          {/* Real-time Streaming Logs Output */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider flex items-center gap-1.5">
                <Terminal className="h-3.5 w-3.5 text-zinc-600 dark:text-zinc-400" />
                Live Terminal Stream:
              </p>
              {updateLogs.length > 0 && (
                <button
                  type="button"
                  onClick={handleCopyLogs}
                  className="text-[10px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100 font-medium underline"
                >
                  Salin Log
                </button>
              )}
            </div>
            <div className="h-64 overflow-y-auto rounded-lg bg-black border border-zinc-800 p-3 font-mono text-[11px] text-zinc-300 space-y-1 shadow-inner select-text">
              {updateLogs.length === 0 ? (
                <div className="text-zinc-500 flex items-center gap-2 py-4 justify-center">
                  <Spinner size="sm" />
                  <span>Menghubungi server dan membuka terminal stream...</span>
                </div>
              ) : (
                updateLogs.map((log, i) => (
                  <div key={i} className="leading-tight break-all font-mono">
                    <span className="text-zinc-600 select-none">&gt;</span>{" "}
                    <span
                      className={
                        log.includes("ERROR") || log.includes("ERR") || log.includes("FAILED")
                          ? "text-red-400 font-semibold"
                          : log.includes("SUCCESS")
                          ? "text-emerald-400 font-semibold"
                          : log.includes("WARN")
                          ? "text-amber-400"
                          : log.includes("HOOK")
                          ? "text-purple-400"
                          : log.includes("INIT")
                          ? "text-blue-400"
                          : "text-zinc-300"
                      }
                    >
                      {log}
                    </span>
                  </div>
                ))
              )}
              <div ref={terminalEndRef} />
            </div>
          </div>

          {/* Modal Actions */}
          <div className="flex justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
            {updateResult?.success || countdown !== null ? (
              <Button
                size="sm"
                onClick={() => {
                  window.location.reload();
                }}
                className="bg-black hover:bg-zinc-800 text-white dark:bg-white dark:text-black dark:hover:bg-zinc-200 font-medium"
              >
                Muat Ulang Sekarang
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setUpdateModalOpen(false)}
                disabled={isUpdating}
                className="border-zinc-200 dark:border-zinc-800"
              >
                Tutup
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}
