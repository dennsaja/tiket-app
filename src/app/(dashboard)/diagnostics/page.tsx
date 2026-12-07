"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { apiFetch } from "@/lib/network/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/spinner";
import { formatRelativeTime, cn } from "@/lib/utils";
import type {
  CpeDiagnosticDevice,
  CpeLookupResponse,
  CpeSearchMode,
  GenieAcsConnectionStatus,
} from "@/lib/genieacs/types";
import {
  Activity,
  Search,
  RefreshCw,
  Wifi,
  Globe,
  MonitorSmartphone,
  Server,
  Settings,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ExternalLink,
  Copy,
  Router,
  Ticket as TicketIcon,
  Network,
  Power,
  Plus,
  Pencil,
} from "lucide-react";
import { OltSnmpPanel } from "./olt-snmp-panel";
import toast from "react-hot-toast";

type DetailSection = "optical" | "wan" | "ssid" | "devices";
type DiagnosticSource = "cpe" | "olt";
type OntStatusFilter = "all" | "online" | "offline";

function formatDuration(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) {
    return "—";
  }
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}h ${h}j ${m}m`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m} menit`;
}

function opticalBadgeVariant(health: CpeDiagnosticDevice["optical"]["health"]) {
  if (health === "good") return "success" as const;
  if (health === "warning") return "warning" as const;
  if (health === "critical") return "error" as const;
  return "default" as const;
}

function opticalGaugePercent(rxDbm: number | null): number {
  if (rxDbm === null || !Number.isFinite(rxDbm)) return 0;
  // Map -32 dBm (0%) up to -8 dBm (100%)
  const pct = ((rxDbm - -32) / (-8 - -32)) * 100;
  return Math.max(4, Math.min(100, Math.round(pct)));
}

function CpeDiagnosticsContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { data: session } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role || "agent";
  const isManager = role === "noc" || role === "owner";

  const initialQuery = searchParams.get("q") || "";
  const initialSource: DiagnosticSource = searchParams.get("source") === "olt" ? "olt" : "cpe";
  const [sourceTab, setSourceTab] = React.useState<DiagnosticSource>(initialSource);
  const [oltPresetQuery, setOltPresetQuery] = React.useState(initialQuery);
  const [query, setQuery] = React.useState(initialQuery);
  const [mode, setMode] = React.useState<CpeSearchMode>("all");
  const [statusFilter, setStatusFilter] = React.useState<OntStatusFilter>("all");
  const [loading, setLoading] = React.useState(true);
  const [refreshingId, setRefreshingId] = React.useState<string | null>(null);
  const [connection, setConnection] = React.useState<GenieAcsConnectionStatus | null>(null);
  const [devices, setDevices] = React.useState<CpeDiagnosticDevice[]>([]);
  const [matchedTickets, setMatchedTickets] = React.useState<CpeLookupResponse["matchedTickets"]>([]);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [activeSection, setActiveSection] = React.useState<DetailSection>("optical");
  const [statusMessage, setStatusMessage] = React.useState("");

  // Quick GenieACS connection modal for NOC/Owner
  const [configOpen, setConfigOpen] = React.useState(false);
  const [genieUrl, setGenieUrl] = React.useState("");
  const [genieUser, setGenieUser] = React.useState("");
  const [geniePass, setGeniePass] = React.useState("");
  const [genieHasPass, setGenieHasPass] = React.useState(false);
  const [testingConn, setTestingConn] = React.useState(false);
  const [savingConn, setSavingConn] = React.useState(false);

  // ONT Action state: Reboot, Edit/Add WAN, Edit/Add SSID
  const [actionBusy, setActionBusy] = React.useState(false);
  const [rebootConfirmOpen, setRebootConfirmOpen] = React.useState(false);
  const [wanModalOpen, setWanModalOpen] = React.useState(false);
  const [wanActionMode, setWanActionMode] = React.useState<"edit_wan" | "add_wan">("edit_wan");
  const [wanPath, setWanPath] = React.useState("");
  const [wanType, setWanType] = React.useState<"PPPoE" | "IPoE" | "Bridge">("PPPoE");
  const [wanUser, setWanUser] = React.useState("");
  const [wanPass, setWanPass] = React.useState("");
  const [wanVlan, setWanVlan] = React.useState("");
  const [wanEnabled, setWanEnabled] = React.useState(true);
  const [wanNat, setWanNat] = React.useState(true);

  const [ssidModalOpen, setSsidModalOpen] = React.useState(false);
  const [ssidActionMode, setSsidActionMode] = React.useState<"edit_ssid" | "add_ssid">("edit_ssid");
  const [ssidSlot, setSsidSlot] = React.useState("1");
  const [ssidName, setSsidName] = React.useState("");
  const [ssidPass, setSsidPass] = React.useState("");
  const [ssidEnabled, setSsidEnabled] = React.useState(true);
  const [ssidBand, setSsidBand] = React.useState<"2.4GHz" | "5GHz">("2.4GHz");
  const [ssidChannel, setSsidChannel] = React.useState("Auto");

  const searchInputId = React.useId();

  const runLookup = React.useCallback(
    async (qValue: string, modeValue: CpeSearchMode, silent = false) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (qValue.trim()) params.set("q", qValue.trim());
        params.set("mode", modeValue);
        const res = await apiFetch(`/api/diagnostics/cpe?${params.toString()}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Gagal memeriksa data perangkat client");

        const payload = data as CpeLookupResponse;
        setConnection(payload.connection);
        setDevices(payload.devices || []);
        setMatchedTickets(payload.matchedTickets || []);

        if (payload.devices?.length) {
          setSelectedId((prev) =>
            prev && payload.devices.some((d) => d.deviceId === prev)
              ? prev
              : payload.devices[0].deviceId
          );
          setStatusMessage(`${payload.devices.length} perangkat ditemukan.`);
        } else {
          setSelectedId(null);
          setStatusMessage(
            !payload.connection.configured
              ? "Server GenieACS belum dihubungkan."
              : qValue.trim()
                ? `Tidak ada perangkat yang cocok dengan "${qValue.trim()}".`
                : "Belum ada perangkat yang ditampilkan."
          );
        }
      } catch (err: any) {
        if (!silent) toast.error(err.message || "Gagal memuat diagnostik CPE");
        setStatusMessage(err.message || "Terjadi kesalahan saat mencari perangkat.");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  React.useEffect(() => {
    void runLookup(initialQuery, "all", true);
  }, [initialQuery, runLookup]);

  const openConfigModal = async () => {
    setConfigOpen(true);
    try {
      const res = await apiFetch("/api/admin/settings");
      if (res.ok) {
        const data = await res.json();
        setGenieUrl(data.settings?.genieacsUrl || "");
        setGenieUser(data.settings?.genieacsUsername || "");
        setGenieHasPass(Boolean(data.settings?.genieacsPasswordConfigured));
        setGeniePass("");
      }
    } catch {}
  };

  const handleTestGenieAcs = async () => {
    setTestingConn(true);
    try {
      const res = await apiFetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          genieacsUrl: genieUrl,
          genieacsUsername: genieUser,
          genieacsPassword: geniePass || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menguji koneksi");
      if (data.ok) {
        toast.success(data.status?.message || "Koneksi GenieACS berhasil!");
      } else {
        toast.error(data.status?.message || "GenieACS belum terjangkau");
      }
    } catch (err: any) {
      toast.error(err.message || "Gagal menguji koneksi GenieACS");
    } finally {
      setTestingConn(false);
    }
  };

  const handleSaveGenieAcs = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConn(true);
    try {
      const res = await apiFetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          genieacsUrl: genieUrl,
          genieacsUsername: genieUser,
          ...(geniePass ? { genieacsPassword: geniePass } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menyimpan konfigurasi GenieACS");
      toast.success("Konfigurasi GenieACS berhasil disimpan");
      setConfigOpen(false);
      await runLookup(query, mode);
    } catch (err: any) {
      toast.error(err.message || "Gagal menyimpan konfigurasi");
    } finally {
      setSavingConn(false);
    }
  };

  const handleSummonDevice = async (deviceId: string) => {
    setRefreshingId(deviceId);
    try {
      const res = await apiFetch("/api/diagnostics/cpe/refresh", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menyegarkan data ONT");
      if (data.device) {
        setDevices((prev) =>
          prev.map((d) => (d.deviceId === deviceId ? data.device : d))
        );
      }
      toast.success(data.message || "Data perangkat diperbarui");
    } catch (err: any) {
      toast.error(err.message || "Gagal menyegarkan parameter ONT");
    } finally {
      setRefreshingId(null);
    }
  };

  const copyValue = (text: string, labelName: string) => {
    if (!text) return;
    navigator.clipboard?.writeText(text);
    toast.success(`${labelName} disalin`);
  };

  const openEditWanModal = (iface?: {
    path?: string;
    connectionType?: string;
    pppoeUsername?: string | null;
    vlanId?: number | null;
    status?: string;
  }) => {
    setWanActionMode("edit_wan");
    setWanPath(iface?.path || "");
    const t = iface?.connectionType || "";
    setWanType(/bridge/i.test(t) ? "Bridge" : /pppoe/i.test(t) ? "PPPoE" : "IPoE");
    setWanUser(iface?.pppoeUsername || selectedDevice?.wan.pppoeUsername || "");
    setWanPass("");
    setWanVlan(iface?.vlanId ? String(iface.vlanId) : "");
    setWanEnabled(true);
    setWanNat(true);
    setWanModalOpen(true);
  };

  const openAddWanModal = () => {
    setWanActionMode("add_wan");
    setWanPath("");
    setWanType("PPPoE");
    setWanUser("");
    setWanPass("");
    setWanVlan("");
    setWanEnabled(true);
    setWanNat(true);
    setWanModalOpen(true);
  };

  const openEditSsidModal = (wlan: {
    index: number;
    ssid: string;
    enabled: boolean;
    band: "2.4GHz" | "5GHz" | "WiFi";
    channel: string | null;
  }) => {
    setSsidActionMode("edit_ssid");
    setSsidSlot(String(wlan.index));
    setSsidName(wlan.ssid);
    setSsidPass("");
    setSsidEnabled(wlan.enabled);
    setSsidBand(wlan.band === "5GHz" ? "5GHz" : "2.4GHz");
    const rawCh = wlan.channel?.match(/\d+/)?.[0];
    setSsidChannel(wlan.channel && !/auto/i.test(wlan.channel) && rawCh ? rawCh : "Auto");
    setSsidModalOpen(true);
  };

  const openAddSsidModal = () => {
    setSsidActionMode("add_ssid");
    setSsidSlot("");
    setSsidName("");
    setSsidPass("");
    setSsidEnabled(true);
    setSsidBand("2.4GHz");
    setSsidChannel("Auto");
    setSsidModalOpen(true);
  };

  const runCpeAction = async (
    action: "reboot" | "edit_wan" | "add_wan" | "edit_ssid" | "add_ssid",
    payload: Record<string, unknown> = {}
  ) => {
    if (!selectedDevice) return false;
    setActionBusy(true);
    try {
      const res = await apiFetch("/api/diagnostics/cpe/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: selectedDevice.deviceId,
          action,
          payload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Gagal menjalankan perintah ke ONT");
      if (data.device) {
        setDevices((prev) =>
          prev.map((d) => (d.deviceId === data.device.deviceId ? data.device : d))
        );
      }
      toast.success(data.message || "Perintah berhasil dikirim ke ONT");
      return true;
    } catch (err: any) {
      toast.error(err.message || "Gagal mengirim perintah ONT");
      return false;
    } finally {
      setActionBusy(false);
    }
  };

  const filteredDevices = React.useMemo(() => {
    if (statusFilter === "online") return devices.filter((d) => d.online);
    if (statusFilter === "offline") return devices.filter((d) => !d.online);
    return devices;
  }, [devices, statusFilter]);

  const onlineDevicesCount = React.useMemo(() => devices.filter((d) => d.online).length, [devices]);
  const offlineDevicesCount = devices.length - onlineDevicesCount;

  const selectedDevice =
    filteredDevices.find((d) => d.deviceId === selectedId) || filteredDevices[0] || null;

  const modeOptions: Array<{ value: CpeSearchMode; label: string }> = [
    { value: "all", label: "Semua (PPPoE / WAN / SN)" },
    { value: "pppoe", label: "PPPoE Client" },
    { value: "wan", label: "IP WAN" },
    { value: "serial", label: "Serial Number ONT" },
  ];

  const detailTabs: Array<{ id: DetailSection; label: string; count?: number }> = [
    { id: "optical", label: "Redaman Optik" },
    { id: "wan", label: "WAN & PPPoE", count: selectedDevice?.wan.interfaces.length },
    { id: "ssid", label: "WiFi & SSID", count: selectedDevice?.ssids.length },
    {
      id: "devices",
      label: "Perangkat Terhubung",
      count:
        selectedDevice?.connectedDevices.length ||
        selectedDevice?.activeDevicesCount ||
        0,
    },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-zinc-200 pb-4 dark:border-zinc-800">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
            <Activity className="h-5 w-5 text-blue-600 dark:text-blue-400" />
            Cek Redaman &amp; Diagnostik Client
          </h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
            Periksa redaman optik, WAN/PPPoE, WiFi SSID, perangkat terhubung (GenieACS TR-069), serta status ONU langsung dari OLT (SNMP)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {sourceTab === "cpe" && connection && (
            <Badge
              variant={
                connection.configured && connection.reachable
                  ? "success"
                  : connection.configured
                    ? "error"
                    : "warning"
              }
              dot
              className="text-[11px] py-1 px-2.5"
            >
              {connection.configured && connection.reachable
                ? `GenieACS Aktif${connection.endpointMasked ? ` · ${connection.endpointMasked}` : ""}`
                : connection.configured
                  ? "GenieACS Tidak Terjangkau"
                  : "Siap Hubungkan GenieACS"}
            </Badge>
          )}
          {sourceTab === "cpe" && isManager && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openConfigModal}
              leftIcon={<Settings className="h-3.5 w-3.5" />}
            >
              Koneksi GenieACS
            </Button>
          )}
        </div>
      </div>

      {/* Primary Source Switcher (CPE GenieACS vs OLT SNMP) */}
      <div
        role="tablist"
        aria-label="Sumber pemeriksaan redaman client"
        className="flex items-center gap-2 border-b border-zinc-200 dark:border-zinc-800 pb-0"
      >
        <button
          type="button"
          role="tab"
          aria-selected={sourceTab === "cpe"}
          onClick={() => setSourceTab("cpe")}
          className={cn(
            "relative flex items-center gap-2 px-4 py-2.5 text-xs font-semibold transition-colors",
            sourceTab === "cpe"
              ? "text-blue-600 dark:text-blue-400 after:content-[''] after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-blue-600 dark:after:border-blue-400"
              : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
          )}
        >
          <Router className="h-3.5 w-3.5" />
          CPE / GenieACS (PPPoE · SSID · Host)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={sourceTab === "olt"}
          onClick={() => {
            if (query.trim()) setOltPresetQuery(query.trim());
            setSourceTab("olt");
          }}
          className={cn(
            "relative flex items-center gap-2 px-4 py-2.5 text-xs font-semibold transition-colors",
            sourceTab === "olt"
              ? "text-blue-600 dark:text-blue-400 after:content-[''] after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-blue-600 dark:after:border-blue-400"
              : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
          )}
        >
          <Network className="h-3.5 w-3.5" />
          OLT SNMP (ONU · Redaman OLT · Jarak)
        </button>
      </div>

      {sourceTab === "olt" ? (
        <OltSnmpPanel isManager={isManager} initialQuery={oltPresetQuery} />
      ) : (
      <>
      {/* Search Bar (<search> semantic landmark per Modern Web Guidance) */}
      <search className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-black">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const trimmed = query.trim();
            const nextUrl = trimmed
              ? `/diagnostics?q=${encodeURIComponent(trimmed)}`
              : "/diagnostics";
            router.replace(nextUrl, { scroll: false });
            void runLookup(trimmed, mode);
          }}
          className="space-y-3"
        >
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
            <div className="flex-1">
              <label
                htmlFor={searchInputId}
                className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200 mb-1.5"
              >
                Cari Client berdasarkan Akun PPPoE, IP WAN, atau Serial Number ONT
              </label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
                <input
                  id={searchInputId}
                  name="q"
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Contoh: budi.pppoe@isp.id, 103.x.x.x, atau ZTEGC1234567..."
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="search"
                  className="w-full h-11 rounded-lg border border-zinc-300 bg-white pl-9 pr-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="submit"
                size="md"
                isLoading={loading}
                leftIcon={<Search className="h-4 w-4" />}
                className="h-11 px-5"
              >
                Cek Client
              </Button>
              {query && (
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  className="h-11"
                  onClick={() => {
                    setQuery("");
                    router.replace("/diagnostics", { scroll: false });
                    void runLookup("", mode);
                  }}
                >
                  Reset
                </Button>
              )}
            </div>
          </div>

          {/* Search Scope + ONT Online/Offline Status Filter */}
          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between pt-1">
            <fieldset className="flex flex-wrap items-center gap-2">
              <legend className="sr-only">Filter mode pencarian</legend>
              <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mr-1">
                Filter Pencarian:
              </span>
              {modeOptions.map((opt) => {
                const checked = mode === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium cursor-pointer transition-colors",
                      checked
                        ? "border-blue-600 bg-blue-600 text-white"
                        : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                    )}
                  >
                    <input
                      type="radio"
                      name="mode"
                      value={opt.value}
                      checked={checked}
                      onChange={() => setMode(opt.value)}
                      className="sr-only"
                    />
                    {opt.label}
                  </label>
                );
              })}
            </fieldset>

            <fieldset className="flex flex-wrap items-center gap-1.5">
              <legend className="sr-only">Filter status online offline ONT</legend>
              <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mr-1">
                Status ONT:
              </span>
              {(
                [
                  { value: "all", label: `Semua (${devices.length})` },
                  { value: "online", label: `Online (${onlineDevicesCount})` },
                  { value: "offline", label: `Offline (${offlineDevicesCount})` },
                ] as Array<{ value: OntStatusFilter; label: string }>
              ).map((opt) => {
                const checked = statusFilter === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium cursor-pointer transition-colors",
                      checked
                        ? opt.value === "online"
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : opt.value === "offline"
                            ? "border-red-600 bg-red-600 text-white"
                            : "border-blue-600 bg-blue-600 text-white"
                        : "border-zinc-200 bg-zinc-50 text-zinc-700 hover:border-zinc-300 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                    )}
                  >
                    <input
                      type="radio"
                      name="ontStatusFilter"
                      value={opt.value}
                      checked={checked}
                      onChange={() => setStatusFilter(opt.value)}
                      className="sr-only"
                    />
                    {opt.label}
                  </label>
                );
              })}
            </fieldset>
          </div>
        </form>
      </search>

      {/* Accessible Live Status Region */}
      <div role="status" aria-live="polite" className="sr-only">
        {statusMessage}
      </div>

      {/* GenieACS Readiness / Connection Notice when not yet connected */}
      {connection && !connection.configured && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 dark:border-amber-900/60 dark:bg-amber-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Server className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                Modul Diagnostik Client Siap Dihubungkan ke GenieACS
              </p>
              <p className="text-xs text-amber-800/90 dark:text-amber-300/80">
                Seluruh panel pembacaan <strong>Redaman Optik (RX/TX)</strong>, <strong>WAN / PPPoE</strong>,{" "}
                <strong>WiFi / SSID</strong>, dan <strong>Perangkat Terhubung</strong> sudah aktif. Hubungkan URL
                GenieACS NBI (biasanya port <code>7557</code>) kapan saja melalui Pengaturan tanpa perlu mengubah kode.
              </p>
            </div>
          </div>
          {isManager && (
            <Button
              type="button"
              size="sm"
              onClick={openConfigModal}
              leftIcon={<Settings className="h-3.5 w-3.5" />}
              className="shrink-0"
            >
              Hubungkan GenieACS
            </Button>
          )}
        </div>
      )}

      {connection && connection.configured && !connection.reachable && (
        <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 dark:border-red-900/60 dark:bg-red-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-semibold text-red-900 dark:text-red-200">
                Server GenieACS Tidak Dapat Dihubungi
              </p>
              <p className="text-xs text-red-800 dark:text-red-300 mt-0.5">
                {connection.message}
              </p>
            </div>
          </div>
          {isManager && (
            <Button type="button" variant="outline" size="sm" onClick={openConfigModal}>
              Periksa Konfigurasi
            </Button>
          )}
        </div>
      )}

      {/* Matched HelpDesk Tickets Reference (even when GenieACS is offline/unconfigured) */}
      {matchedTickets.length > 0 && (
        <div className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-black space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <TicketIcon className="h-3.5 w-3.5 text-blue-500" />
              Tiket HelpDesk Terkait Pencarian ({matchedTickets.length})
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {matchedTickets.map((t) => (
              <Link
                key={t.id}
                href={`/tickets/${t.id}`}
                className="flex items-center justify-between rounded-lg border border-zinc-200 p-3 hover:border-blue-500 transition-colors dark:border-zinc-800 dark:hover:border-blue-500"
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    #{t.ticketNumber} · {t.title}
                  </p>
                  <p className="text-[11px] text-zinc-500 truncate mt-0.5">
                    {t.reporterName || "Pelanggan"}
                    {t.pppoeAccount ? ` · PPPoE: ${t.pppoeAccount}` : ""}
                    {t.ontSerialNumber ? ` · SN: ${t.ontSerialNumber}` : ""}
                  </p>
                </div>
                <ExternalLink className="h-3.5 w-3.5 text-zinc-400 shrink-0 ml-2" />
              </Link>
            ))}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {loading ? (
        <div className="rounded-xl border border-zinc-200 bg-white py-16 flex flex-col items-center justify-center gap-3 dark:border-zinc-800 dark:bg-black">
          <Spinner />
          <p className="text-xs text-zinc-500">Memeriksa data perangkat client...</p>
        </div>
      ) : selectedDevice ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left Device Selector List (when multiple devices returned) */}
          <div className="lg:col-span-4 space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                Daftar Perangkat ONT ({filteredDevices.length})
              </h2>
            </div>
            <div className="space-y-2 max-h-[620px] overflow-y-auto pr-1">
              {filteredDevices.map((dev) => {
                const active = dev.deviceId === selectedDevice.deviceId;
                return (
                  <button
                    key={dev.deviceId}
                    type="button"
                    onClick={() => setSelectedId(dev.deviceId)}
                    className={cn(
                      "w-full text-left rounded-xl border p-3.5 transition-all",
                      active
                        ? "border-blue-600 bg-blue-50/50 dark:border-blue-500 dark:bg-blue-950/20"
                        : "border-zinc-200 bg-white hover:border-zinc-300 dark:border-zinc-800 dark:bg-black dark:hover:border-zinc-700"
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                        {dev.wan.pppoeUsername || dev.serialNumber || dev.deviceId}
                      </span>
                      <Badge variant={dev.online ? "success" : "default"} dot className="text-[10px]">
                        {dev.online ? "Online" : "Offline"}
                      </Badge>
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400 truncate">
                      {[dev.manufacturer, dev.model, dev.serialNumber ? `SN: ${dev.serialNumber}` : null]
                        .filter(Boolean)
                        .join(" · ") || dev.deviceId}
                    </p>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className="font-mono text-zinc-600 dark:text-zinc-300">
                        WAN: {dev.wan.ipv4 || "—"}
                      </span>
                      <Badge variant={opticalBadgeVariant(dev.optical.health)} className="text-[10px]">
                        RX: {dev.optical.rxPowerDbm !== null ? `${dev.optical.rxPowerDbm} dBm` : "—"}
                      </Badge>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Device Diagnostic Details */}
          <div className="lg:col-span-8 space-y-4">
            {/* Top Summary Banner */}
            <div className="rounded-xl border border-zinc-200 bg-white p-5 shadow-xs dark:border-zinc-800 dark:bg-black space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100 font-mono">
                      {selectedDevice.wan.pppoeUsername ||
                        selectedDevice.serialNumber ||
                        selectedDevice.deviceId}
                    </h2>
                    <Badge variant={selectedDevice.online ? "success" : "default"} dot>
                      {selectedDevice.online ? "ONT Online" : "ONT Offline"}
                    </Badge>
                    <Badge variant={opticalBadgeVariant(selectedDevice.optical.health)}>
                      {selectedDevice.optical.healthLabel}
                    </Badge>
                  </div>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                    {[
                      selectedDevice.manufacturer,
                      selectedDevice.model,
                      selectedDevice.ponMode ? `Mode: ${selectedDevice.ponMode}` : null,
                      selectedDevice.serialNumber ? `SN: ${selectedDevice.serialNumber}` : null,
                      selectedDevice.lastInformAt
                        ? `Inform ${formatRelativeTime(selectedDevice.lastInformAt)}`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {(selectedDevice.serialNumber || selectedDevice.wan.pppoeUsername) && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setOltPresetQuery(
                          selectedDevice.serialNumber || selectedDevice.wan.pppoeUsername || ""
                        );
                        setSourceTab("olt");
                      }}
                      leftIcon={<Network className="h-3.5 w-3.5" />}
                    >
                      Cek via OLT SNMP
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    isLoading={refreshingId === selectedDevice.deviceId}
                    onClick={() => handleSummonDevice(selectedDevice.deviceId)}
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                  >
                    Refresh Live ONT
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={actionBusy}
                    onClick={() => setRebootConfirmOpen(true)}
                    leftIcon={<Power className="h-3.5 w-3.5" />}
                  >
                    Reboot ONU
                  </Button>
                </div>
              </div>

              {/* 4 Key KPI Summary Tiles */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
                <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
                  <p className="text-[11px] text-zinc-500">Redaman RX ONT</p>
                  <p
                    className={cn(
                      "mt-1 text-lg font-bold font-mono",
                      selectedDevice.optical.health === "good"
                        ? "text-emerald-600 dark:text-emerald-400"
                        : selectedDevice.optical.health === "warning"
                          ? "text-amber-600 dark:text-amber-400"
                          : selectedDevice.optical.health === "critical"
                            ? "text-red-600 dark:text-red-400"
                            : "text-zinc-900 dark:text-zinc-100"
                    )}
                  >
                    {selectedDevice.optical.rxPowerDbm !== null
                      ? `${selectedDevice.optical.rxPowerDbm} dBm`
                      : "—"}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
                  <p className="text-[11px] text-zinc-500">IP WAN Aktif</p>
                  <p className="mt-1 text-sm font-semibold font-mono text-zinc-900 dark:text-zinc-100 truncate">
                    {selectedDevice.wan.ipv4 || "—"}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
                  <p className="text-[11px] text-zinc-500">SSID Aktif</p>
                  <p className="mt-1 text-sm font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                    {selectedDevice.ssids.filter((s) => s.enabled).map((s) => s.ssid).join(", ") || "—"}
                  </p>
                </div>

                <div className="rounded-lg border border-zinc-100 bg-zinc-50/70 p-3 dark:border-zinc-800 dark:bg-zinc-900/50">
                  <p className="text-[11px] text-zinc-500">Perangkat Terhubung</p>
                  <p className="mt-1 text-lg font-bold text-zinc-900 dark:text-zinc-100">
                    {selectedDevice.connectedDevices.filter((c) => c.active).length ||
                      selectedDevice.activeDevicesCount ||
                      0}
                    <span className="text-xs font-normal text-zinc-500 ml-1">aktif</span>
                  </p>
                </div>
              </div>
            </div>

            {/* Accessible In-Page Tablist (non-color underline indicator + single-row scroll) */}
            <div className="rounded-xl border border-zinc-200 bg-white shadow-xs dark:border-zinc-800 dark:bg-black overflow-hidden">
              <div
                role="tablist"
                aria-label="Detail parameter perangkat client"
                className="flex overflow-x-auto border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/50"
              >
                {detailTabs.map((tab) => {
                  const selected = activeSection === tab.id;
                  return (
                    <button
                      key={tab.id}
                      id={`cpe-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveSection(tab.id)}
                      className={cn(
                        "relative flex-none px-4 py-3 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600",
                        selected
                          ? "text-blue-600 dark:text-blue-400 after:content-[''] after:absolute after:inset-x-0 after:bottom-0 after:border-b-2 after:border-blue-600 dark:after:border-blue-400"
                          : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-200"
                      )}
                    >
                      {tab.label}
                      {typeof tab.count === "number" && (
                        <span className="ml-1.5 rounded-full bg-zinc-200/80 px-1.5 py-0.5 text-[10px] font-mono dark:bg-zinc-800">
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Tab 1: Redaman Optik */}
              <div
                role="tabpanel"
                aria-labelledby="cpe-tab-optical"
                hidden={activeSection !== "optical"}
              >
                <div className="p-5 space-y-5">
                  <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800 space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                          Indikator Sinyal Optik (RX Power ONT)
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          Standar normal FTTH: -8.0 dBm s/d -25.0 dBm · Batas waspada: -25.1 s/d -27.9 dBm
                        </p>
                      </div>
                      <Badge variant={opticalBadgeVariant(selectedDevice.optical.health)}>
                        {selectedDevice.optical.healthLabel}
                      </Badge>
                    </div>

                    <div className="h-3 w-full rounded-full bg-zinc-100 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className={cn(
                          "h-full rounded-full transition-all",
                          selectedDevice.optical.health === "good"
                            ? "bg-emerald-500"
                            : selectedDevice.optical.health === "warning"
                              ? "bg-amber-500"
                              : selectedDevice.optical.health === "critical"
                                ? "bg-red-500"
                                : "bg-zinc-400"
                        )}
                        style={{ width: `${opticalGaugePercent(selectedDevice.optical.rxPowerDbm)}%` }}
                      />
                    </div>
                  </div>

                  <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">RX Power (ONT)</dt>
                      <dd className="mt-1 text-base font-bold font-mono text-zinc-900 dark:text-zinc-100">
                        {selectedDevice.optical.rxPowerDbm !== null
                          ? `${selectedDevice.optical.rxPowerDbm} dBm`
                          : "Belum tersedia"}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">TX Power (ONT)</dt>
                      <dd className="mt-1 text-base font-bold font-mono text-zinc-900 dark:text-zinc-100">
                        {selectedDevice.optical.txPowerDbm !== null
                          ? `${selectedDevice.optical.txPowerDbm} dBm`
                          : "—"}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">OLT RX Power</dt>
                      <dd className="mt-1 text-base font-bold font-mono text-zinc-900 dark:text-zinc-100">
                        {selectedDevice.optical.oltRxPowerDbm !== null
                          ? `${selectedDevice.optical.oltRxPowerDbm} dBm`
                          : "—"}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">Suhu Transceiver</dt>
                      <dd className="mt-1 font-semibold font-mono text-zinc-900 dark:text-zinc-100">
                        {selectedDevice.optical.temperatureC !== null
                          ? `${selectedDevice.optical.temperatureC} °C`
                          : "—"}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">Tegangan Optik</dt>
                      <dd className="mt-1 font-semibold font-mono text-zinc-900 dark:text-zinc-100">
                        {selectedDevice.optical.voltageV !== null
                          ? `${selectedDevice.optical.voltageV} V`
                          : "—"}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">Uptime Perangkat</dt>
                      <dd className="mt-1 font-semibold font-mono text-zinc-900 dark:text-zinc-100">
                        {formatDuration(selectedDevice.uptimeSeconds)}
                      </dd>
                    </div>
                  </dl>
                </div>
              </div>

              {/* Tab 2: WAN & PPPoE */}
              <div
                role="tabpanel"
                aria-labelledby="cpe-tab-wan"
                hidden={activeSection !== "wan"}
              >
                <div className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-100 dark:border-zinc-800">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Konfigurasi WAN &amp; PPPoE ONT
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        Edit akun PPPoE/VLAN atau buat interface WAN baru via TR-069.
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {selectedDevice.wan.interfaces.length === 0 && (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => openEditWanModal()}
                          leftIcon={<Pencil className="h-3.5 w-3.5" />}
                        >
                          Edit WAN
                        </Button>
                      )}
                      <Button
                        type="button"
                        size="sm"
                        onClick={openAddWanModal}
                        leftIcon={<Plus className="h-3.5 w-3.5" />}
                      >
                        Tambah WAN
                      </Button>
                    </div>
                  </div>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800 flex items-center justify-between">
                      <div>
                        <dt className="text-zinc-500">Username PPPoE</dt>
                        <dd className="mt-1 font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {selectedDevice.wan.pppoeUsername || "—"}
                        </dd>
                      </div>
                      {selectedDevice.wan.pppoeUsername && (
                        <button
                          type="button"
                          onClick={() => copyValue(selectedDevice.wan.pppoeUsername!, "PPPoE")}
                          className="p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                          aria-label="Salin PPPoE username"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800 flex items-center justify-between">
                      <div>
                        <dt className="text-zinc-500">Alamat IPv4 WAN</dt>
                        <dd className="mt-1 font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                          {selectedDevice.wan.ipv4 || "—"}
                        </dd>
                      </div>
                      {selectedDevice.wan.ipv4 && (
                        <button
                          type="button"
                          onClick={() => copyValue(selectedDevice.wan.ipv4!, "IP WAN")}
                          className="p-1.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                          aria-label="Salin alamat IP WAN"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">Status &amp; Mode WAN</dt>
                      <dd className="mt-1 font-semibold text-zinc-900 dark:text-zinc-100">
                        {[selectedDevice.wan.connectionType, selectedDevice.wan.status]
                          .filter(Boolean)
                          .join(" · ") || "—"}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">VLAN ID / MAC WAN</dt>
                      <dd className="mt-1 font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                        {selectedDevice.wan.vlanId !== null ? `VLAN ${selectedDevice.wan.vlanId}` : "—"}
                        {selectedDevice.wan.macAddress ? ` · ${selectedDevice.wan.macAddress}` : ""}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">Default Gateway &amp; DNS</dt>
                      <dd className="mt-1 font-mono text-zinc-900 dark:text-zinc-100">
                        GW: {selectedDevice.wan.gateway || "—"} · DNS: {selectedDevice.wan.dnsServers || "—"}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-zinc-200 p-3.5 dark:border-zinc-800">
                      <dt className="text-zinc-500">Uptime Sesi WAN</dt>
                      <dd className="mt-1 font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                        {formatDuration(selectedDevice.wan.uptimeSeconds)}
                      </dd>
                    </div>
                  </dl>

                  {selectedDevice.wan.interfaces.length > 0 && (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="Daftar interface WAN ONT"
                      className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800"
                    >
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800">
                          <tr>
                            <th className="px-3 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">Interface</th>
                            <th className="px-3 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">Tipe</th>
                            <th className="px-3 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">PPPoE User</th>
                            <th className="px-3 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">IPv4</th>
                            <th className="px-3 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">VLAN</th>
                            <th className="px-3 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">Status</th>
                            <th className="px-3 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300 text-right">Aksi</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                          {selectedDevice.wan.interfaces.map((iface, idx) => (
                            <tr key={`${iface.name}-${idx}`}>
                              <th scope="row" className="px-3 py-2.5 font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                                {iface.name}
                              </th>
                              <td className="px-3 py-2.5 text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                {iface.connectionType}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                                {iface.pppoeUsername || "—"}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                                {iface.ipv4 || "—"}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                {iface.vlanId ?? "—"}
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap">
                                <Badge
                                  variant={/connected|up/i.test(iface.status) ? "success" : "default"}
                                  className="text-[10px]"
                                >
                                  {iface.status}
                                </Badge>
                              </td>
                              <td className="px-3 py-2.5 whitespace-nowrap text-right">
                                <button
                                  type="button"
                                  onClick={() => openEditWanModal(iface)}
                                  className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                                >
                                  <Pencil className="h-3 w-3" />
                                  Edit
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Tab 3: WiFi & SSID */}
              <div
                role="tabpanel"
                aria-labelledby="cpe-tab-ssid"
                hidden={activeSection !== "ssid"}
              >
                <div className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-zinc-100 dark:border-zinc-800">
                    <div>
                      <p className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Pengaturan WiFi &amp; SSID Pelanggan
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        Ubah nama SSID / kata sandi WiFi atau aktifkan slot SSID tambahan.
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      onClick={openAddSsidModal}
                      leftIcon={<Plus className="h-3.5 w-3.5" />}
                    >
                      Tambah SSID
                    </Button>
                  </div>
                  {selectedDevice.ssids.length === 0 ? (
                    <p className="py-8 text-center text-xs text-zinc-500">
                      Data SSID / WLAN belum dilaporkan oleh perangkat ini. Klik &ldquo;Refresh Live ONT&rdquo; untuk menarik parameter terbaru.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      {selectedDevice.ssids.map((wlan) => (
                        <div
                          key={wlan.index}
                          className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800 space-y-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <Wifi className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                              <span className="font-semibold text-sm text-zinc-900 dark:text-zinc-100 truncate">
                                {wlan.ssid}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <Badge variant="info" className="text-[10px]">
                                {wlan.band}
                              </Badge>
                              <Badge variant={wlan.enabled ? "success" : "default"} className="text-[10px]">
                                {wlan.enabled ? "Aktif" : "Nonaktif"}
                              </Badge>
                              <button
                                type="button"
                                onClick={() => openEditSsidModal(wlan)}
                                className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2 py-0.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-200 dark:hover:bg-zinc-800"
                              >
                                <Pencil className="h-3 w-3" />
                                Edit
                              </button>
                            </div>
                          </div>

                          <dl className="grid grid-cols-2 gap-2 text-xs pt-1 border-t border-zinc-100 dark:border-zinc-800">
                            <div>
                              <dt className="text-zinc-500">Klien Terhubung</dt>
                              <dd className="font-semibold text-zinc-900 dark:text-zinc-100">
                                {wlan.associatedCount} perangkat
                              </dd>
                            </div>
                            <div>
                              <dt className="text-zinc-500">Channel</dt>
                              <dd className="font-mono text-zinc-900 dark:text-zinc-100">
                                {wlan.channel || "Auto"}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-zinc-500">Keamanan</dt>
                              <dd className="text-zinc-900 dark:text-zinc-100 truncate">
                                {wlan.securityMode || "WPA2-PSK"}
                              </dd>
                            </div>
                            <div>
                              <dt className="text-zinc-500">BSSID</dt>
                              <dd className="font-mono text-zinc-900 dark:text-zinc-100 truncate">
                                {wlan.bssid || "—"}
                              </dd>
                            </div>
                          </dl>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              {/* Tab 4: Perangkat Terhubung */}
              <div
                role="tabpanel"
                aria-labelledby="cpe-tab-devices"
                hidden={activeSection !== "devices"}
              >
                <div className="p-5">
                  {selectedDevice.connectedDevices.length === 0 ? (
                    <p className="py-8 text-center text-xs text-zinc-500">
                      {selectedDevice.activeDevicesCount
                        ? `Terdeteksi ${selectedDevice.activeDevicesCount} klien WiFi aktif dari penghitung SSID/VirtualParameters, namun tabel detail MAC/IP Host belum terisi di ONT ini. Klik "Refresh Live ONT" untuk menarik ulang tabel host.`
                        : 'Belum ada daftar perangkat LAN/WiFi yang terbaca. Klik "Refresh Live ONT" untuk menyegarkan tabel host.'}
                    </p>
                  ) : (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-label="Daftar perangkat yang terhubung ke modem client"
                      className="overflow-x-auto rounded-lg border border-zinc-200 dark:border-zinc-800"
                    >
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800">
                          <tr>
                            <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">
                              Nama Perangkat
                            </th>
                            <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">
                              IP Lokal
                            </th>
                            <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">
                              MAC Address
                            </th>
                            <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">
                              Antarmuka
                            </th>
                            <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">
                              Sinyal (RSSI)
                            </th>
                            <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">
                              Status
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                          {selectedDevice.connectedDevices.map((host, idx) => (
                            <tr key={`${host.macAddress || host.ipAddress || idx}`}>
                              <th
                                scope="row"
                                className="px-3.5 py-2.5 font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap"
                              >
                                {host.hostName}
                              </th>
                              <td className="px-3.5 py-2.5 font-mono text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                                {host.ipAddress || "—"}
                              </td>
                              <td className="px-3.5 py-2.5 font-mono text-zinc-600 dark:text-zinc-400 whitespace-nowrap">
                                {host.macAddress || "—"}
                              </td>
                              <td className="px-3.5 py-2.5 whitespace-nowrap">
                                <Badge variant="info" className="text-[10px]">
                                  {host.interfaceType}
                                </Badge>
                              </td>
                              <td className="px-3.5 py-2.5 font-mono text-zinc-700 dark:text-zinc-300 whitespace-nowrap">
                                {host.rssiDbm !== null ? `${host.rssiDbm} dBm` : "—"}
                              </td>
                              <td className="px-3.5 py-2.5 whitespace-nowrap">
                                <Badge variant={host.active ? "success" : "default"} dot className="text-[10px]">
                                  {host.active ? "Aktif" : "Tidak Aktif"}
                                </Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Clean Empty / Standby Architecture Preview Cards (No fake/dummy data!) */
        <div className="space-y-4">
          <div className="rounded-xl border border-zinc-200 bg-white p-8 text-center dark:border-zinc-800 dark:bg-black space-y-2">
            <Router className="h-8 w-8 mx-auto text-zinc-400" />
            <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
              {statusFilter !== "all" && devices.length > 0
                ? `Tidak ada ONT berstatus ${statusFilter === "online" ? "Online" : "Offline"} (${devices.length} total)`
                : query.trim()
                  ? `Tidak ditemukan perangkat ONT untuk "${query.trim()}"`
                  : "Cari Akun PPPoE atau IP WAN Pelanggan"}
            </h2>
            <p className="text-xs text-zinc-500 max-w-lg mx-auto">
              {statusFilter !== "all" && devices.length > 0
                ? "Ubah filter status ke Semua ONT untuk melihat seluruh perangkat yang terbaca."
                : connection?.configured
                  ? "Masukkan username PPPoE, alamat IP WAN, atau Serial Number ONT di kolom pencarian di atas untuk menampilkan telemetri perangkat secara real-time."
                  : "Masukkan username PPPoE atau IP WAN untuk mencari tiket terkait. Setelah server GenieACS NBI dihubungkan, parameter optik dan jaringan client otomatis ditampilkan pada 4 modul di bawah ini."}
            </p>
            {statusFilter !== "all" && devices.length > 0 && (
              <div className="pt-2">
                <Button type="button" size="sm" variant="outline" onClick={() => setStatusFilter("all")}>
                  Tampilkan Semua ONT
                </Button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-black space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <Activity className="h-4 w-4 text-emerald-500" />
                1. Redaman Optik Client
              </div>
              <p className="text-[11px] text-zinc-500">
                Pembacaan RX Power &amp; TX Power ONT (dBm), OLT RX, suhu modul PON, voltase, serta klasifikasi redaman normal/LOS.
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-black space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <Globe className="h-4 w-4 text-blue-500" />
                2. WAN &amp; Akun PPPoE
              </div>
              <p className="text-[11px] text-zinc-500">
                Pencarian &amp; inspeksi sesi PPPoE/IPoE, alamat IPv4/IPv6 WAN, VLAN ID, MAC WAN, gateway, DNS, dan durasi uptime.
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-black space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <Wifi className="h-4 w-4 text-indigo-500" />
                3. WiFi &amp; Nama SSID
              </div>
              <p className="text-[11px] text-zinc-500">
                Status radio WLAN 2.4 GHz &amp; 5 GHz, nama SSID aktif, channel interferensi, mode keamanan WPA, dan jumlah asosiasi.
              </p>
            </div>

            <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-black space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                <MonitorSmartphone className="h-4 w-4 text-amber-500" />
                4. Perangkat Terhubung
              </div>
              <p className="text-[11px] text-zinc-500">
                Daftar HP/laptop/perangkat rumah pelanggan yang sedang terhubung via WiFi maupun kabel LAN beserta IP, MAC, dan sinyal RSSI.
              </p>
            </div>
          </div>
        </div>
      )}
      </>
      )}

      {/* GenieACS Quick Setup Modal (NOC / Owner) */}
      <Modal
        open={configOpen}
        onOpenChange={setConfigOpen}
        title="Konfigurasi Koneksi GenieACS (NBI)"
        description="Hubungkan HelpDesk ke server GenieACS TR-069 untuk mengaktifkan pembacaan redaman, SSID, perangkat terhubung, dan WAN"
      >
        <form onSubmit={handleSaveGenieAcs} className="space-y-4 pt-2">
          <Input
            label="URL GenieACS NBI"
            placeholder="http://10.10.10.5:7557 atau https://acs.infinityteknik.net"
            value={genieUrl}
            onChange={(e) => setGenieUrl(e.target.value)}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <Input
            label="Username NBI (Opsional)"
            placeholder="Kosongkan jika NBI tidak memakai autentikasi Basic"
            value={genieUser}
            onChange={(e) => setGenieUser(e.target.value)}
            autoCorrect="off"
            autoCapitalize="none"
            spellCheck={false}
          />
          <Input
            label={genieHasPass ? "Password NBI (Tersimpan — isi untuk mengganti)" : "Password NBI (Opsional)"}
            type="password"
            placeholder={genieHasPass ? "••••••••" : "Password Basic Auth NBI"}
            value={geniePass}
            onChange={(e) => setGeniePass(e.target.value)}
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-100 dark:border-zinc-800">
            <Button
              type="button"
              variant="outline"
              size="sm"
              isLoading={testingConn}
              onClick={handleTestGenieAcs}
            >
              Tes Koneksi
            </Button>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfigOpen(false)}
              >
                Batal
              </Button>
              <Button type="submit" size="sm" isLoading={savingConn}>
                Simpan Koneksi
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      {/* Modal: Konfirmasi Reboot ONU */}
      <Modal
        open={rebootConfirmOpen}
        onOpenChange={setRebootConfirmOpen}
        title="Konfirmasi Reboot ONU / ONT"
        description={
          selectedDevice
            ? `Kirim perintah restart jarak jauh ke perangkat ${selectedDevice.wan.pppoeUsername || selectedDevice.serialNumber || selectedDevice.deviceId}. Koneksi pelanggan akan terputus ±1–2 menit.`
            : undefined
        }
      >
        <div className="flex justify-end gap-2 pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={actionBusy}
            onClick={() => setRebootConfirmOpen(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="destructive"
            size="sm"
            isLoading={actionBusy}
            leftIcon={<Power className="h-3.5 w-3.5" />}
            onClick={async () => {
              const ok = await runCpeAction("reboot");
              if (ok) setRebootConfirmOpen(false);
            }}
          >
            Ya, Reboot ONU Sekarang
          </Button>
        </div>
      </Modal>

      {/* Modal: Edit / Tambah WAN */}
      <Modal
        open={wanModalOpen}
        onOpenChange={setWanModalOpen}
        title={wanActionMode === "edit_wan" ? "Edit Parameter WAN ONT" : "Tambah Interface WAN Baru"}
        description="Perubahan dikirim ke ONT melalui GenieACS TR-069 (setParameterValues / addObject)."
      >
        <form
          className="space-y-3.5 pt-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const vlanNum = wanVlan.trim() ? Number(wanVlan.trim()) : null;
            const ok = await runCpeAction(wanActionMode, {
              ...(wanPath ? { interfacePath: wanPath } : {}),
              wanMode: wanType,
              ...(wanType === "PPPoE"
                ? {
                    pppoeUsername: wanUser.trim(),
                    ...(wanPass.trim() ? { pppoePassword: wanPass.trim() } : {}),
                  }
                : {}),
              ...(vlanNum && Number.isFinite(vlanNum) ? { vlanId: vlanNum } : {}),
              enabled: wanEnabled,
              natEnabled: wanNat,
            });
            if (ok) setWanModalOpen(false);
          }}
        >
          <div className="grid grid-cols-3 gap-2">
            {(["PPPoE", "IPoE", "Bridge"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setWanType(m)}
                className={cn(
                  "rounded-lg border py-2 text-xs font-semibold transition-colors",
                  wanType === m
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-zinc-200 bg-zinc-50 text-zinc-700 dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-300"
                )}
              >
                {m}
              </button>
            ))}
          </div>

          {wanType === "PPPoE" && (
            <>
              <Input
                label="Username PPPoE"
                required={wanActionMode === "add_wan"}
                placeholder="contoh: budi@infinity"
                value={wanUser}
                onChange={(e) => setWanUser(e.target.value)}
                autoCorrect="off"
                autoCapitalize="none"
              />
              <Input
                label={
                  wanActionMode === "edit_wan"
                    ? "Password PPPoE Baru (Opsional — kosongkan jika tidak diubah)"
                    : "Password PPPoE"
                }
                type="password"
                placeholder="••••••••"
                value={wanPass}
                onChange={(e) => setWanPass(e.target.value)}
              />
            </>
          )}

          <Input
            label="VLAN ID (Opsional, 1–4094)"
            type="number"
            min={1}
            max={4094}
            placeholder="Contoh: 100"
            value={wanVlan}
            onChange={(e) => setWanVlan(e.target.value)}
          />

          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={wanEnabled}
                onChange={(e) => setWanEnabled(e.target.checked)}
                className="h-4 w-4 accent-blue-600"
              />
              Interface Aktif (Enable)
            </label>
            {wanType !== "Bridge" && (
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={wanNat}
                  onChange={(e) => setWanNat(e.target.checked)}
                  className="h-4 w-4 accent-blue-600"
                />
                Aktifkan NAT
              </label>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-zinc-100 dark:border-zinc-800">
            <Button type="button" variant="ghost" size="sm" onClick={() => setWanModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" size="sm" isLoading={actionBusy}>
              {wanActionMode === "edit_wan" ? "Simpan Perubahan WAN" : "Tambah Interface WAN"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Edit / Tambah SSID */}
      <Modal
        open={ssidModalOpen}
        onOpenChange={setSsidModalOpen}
        title={ssidActionMode === "edit_ssid" ? `Edit SSID (Slot ${ssidSlot})` : "Tambah / Aktifkan SSID Baru"}
        description="Ubah nama WiFi, sandi (WPA PreSharedKey), band, dan channel ONT pelanggan."
      >
        <form
          className="space-y-3.5 pt-2"
          onSubmit={async (e) => {
            e.preventDefault();
            const slotNum = ssidSlot.trim() ? Number(ssidSlot.trim()) : undefined;
            const ok = await runCpeAction(ssidActionMode, {
              ...(slotNum && Number.isFinite(slotNum) ? { ssidIndex: slotNum } : {}),
              ssid: ssidName.trim(),
              ...(ssidPass.trim() ? { wlanPassword: ssidPass.trim() } : {}),
              enabled: ssidEnabled,
              band: ssidBand,
              channel: ssidChannel.trim() || "Auto",
            });
            if (ok) setSsidModalOpen(false);
          }}
        >
          <Input
            label="Nama SSID WiFi"
            required
            maxLength={32}
            placeholder="Contoh: Infinity_Pelanggan"
            value={ssidName}
            onChange={(e) => setSsidName(e.target.value)}
          />
          <Input
            label={
              ssidActionMode === "edit_ssid"
                ? "Password WiFi Baru (Min. 8 karakter, kosongkan jika tetap)"
                : "Password WiFi (Min. 8 karakter)"
            }
            type="text"
            minLength={ssidPass.trim() ? 8 : undefined}
            maxLength={63}
            placeholder="Minimal 8 karakter"
            value={ssidPass}
            onChange={(e) => setSsidPass(e.target.value)}
            autoCorrect="off"
            autoCapitalize="none"
          />

          <div className="grid grid-cols-2 gap-3">
            {ssidActionMode === "add_ssid" ? (
              <div>
                <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">Band Prioritas</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {(["2.4GHz", "5GHz"] as const).map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() => setSsidBand(b)}
                      className={cn(
                        "rounded-lg border py-2 text-xs font-semibold",
                        ssidBand === b
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "border-zinc-200 dark:border-zinc-800"
                      )}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <Input
                label="Slot WLAN Index (1–8)"
                type="number"
                min={1}
                max={8}
                value={ssidSlot}
                onChange={(e) => setSsidSlot(e.target.value)}
              />
            )}

            <Input
              label="Channel (Auto atau angka)"
              placeholder="Auto, 1, 6, 11, 149"
              value={ssidChannel}
              onChange={(e) => setSsidChannel(e.target.value)}
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={ssidEnabled}
              onChange={(e) => setSsidEnabled(e.target.checked)}
              className="h-4 w-4 accent-blue-600"
            />
            SSID Aktif (Broadcast)
          </label>

          <div className="flex justify-end gap-2 pt-3 border-t border-zinc-100 dark:border-zinc-800">
            <Button type="button" variant="ghost" size="sm" onClick={() => setSsidModalOpen(false)}>
              Batal
            </Button>
            <Button type="submit" size="sm" isLoading={actionBusy}>
              {ssidActionMode === "edit_ssid" ? "Simpan SSID" : "Tambah & Aktifkan SSID"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function CpeDiagnosticsPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex h-64 items-center justify-center">
          <Spinner />
        </div>
      }
    >
      <CpeDiagnosticsContent />
    </React.Suspense>
  );
}
