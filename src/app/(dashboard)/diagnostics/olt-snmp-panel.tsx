"use client";

import * as React from "react";
import { apiFetch } from "@/lib/network/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";
import type {
  OltLookupResponse,
  OltOnuEntry,
  OltPublicInfo,
  OltVendorProfile,
  SnmpVersion,
} from "@/lib/olt-snmp/types";
import {
  Network,
  Search,
  RefreshCw,
  Plus,
  Settings,
  Trash2,
  Edit3,
  Copy,
  CheckCircle2,
  AlertTriangle,
  Server,
} from "lucide-react";
import toast from "react-hot-toast";

const VENDOR_OPTIONS: Array<{ value: OltVendorProfile; label: string }> = [
  { value: "auto", label: "Auto-Detect dari sysDescr OLT" },
  { value: "zte_gpon", label: "ZTE GPON (C300 / C320 / C600)" },
  { value: "huawei_gpon", label: "Huawei GPON (MA5600 / MA5800)" },
  { value: "ctc_epon", label: "CTC EPON (Hioso / C-Data / HSGQ / BDCOM)" },
  { value: "vsol_epon", label: "VSOL EPON (V1600D / Series)" },
  { value: "vsol_gpon", label: "VSOL GPON (V1600G / Series)" },
  { value: "custom", label: "Custom MIB OID Manual" },
];

function onuStatusBadge(status: OltOnuEntry["status"]) {
  if (status === "online") return { variant: "success" as const, label: "Online" };
  if (status === "los") return { variant: "error" as const, label: "LOS / Putus Kabel" };
  if (status === "dying_gasp") return { variant: "warning" as const, label: "Dying Gasp (Mati Listrik)" };
  if (status === "offline") return { variant: "default" as const, label: "Offline" };
  return { variant: "default" as const, label: "Tidak Diketahui" };
}

function opticalBadgeVariant(health: OltOnuEntry["health"]) {
  if (health === "good") return "success" as const;
  if (health === "warning") return "warning" as const;
  if (health === "critical") return "error" as const;
  return "default" as const;
}

function formatUptime(sec: number | null): string {
  if (sec === null || sec < 0) return "—";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}h ${h}j ${m}m`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m} menit`;
}

export function OltSnmpPanel({
  isManager,
  initialQuery = "",
}: {
  isManager: boolean;
  initialQuery?: string;
}) {
  const [query, setQuery] = React.useState(initialQuery);
  const [selectedOltId, setSelectedOltId] = React.useState("all");
  const [statusFilter, setStatusFilter] = React.useState<"all" | "online" | "offline">("all");
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [data, setData] = React.useState<OltLookupResponse | null>(null);

  // Manage OLT modal state
  const [manageOpen, setManageOpen] = React.useState(false);
  const [editingOlt, setEditingOlt] = React.useState<OltPublicInfo | null>(null);
  const [oltName, setOltName] = React.useState("");
  const [oltHost, setOltHost] = React.useState("");
  const [oltPort, setOltPort] = React.useState("161");
  const [snmpVersion, setSnmpVersion] = React.useState<SnmpVersion>("2c");
  const [community, setCommunity] = React.useState("public");
  const [vendor, setVendor] = React.useState<OltVendorProfile>("auto");
  const [timeoutMs, setTimeoutMs] = React.useState("3000");
  const [showCustomOids, setShowCustomOids] = React.useState(false);
  const [customOids, setCustomOids] = React.useState({
    onuNameOid: "",
    onuSnOid: "",
    onuStatusOid: "",
    onuRxPowerOid: "",
    onuTxPowerOid: "",
    oltRxPowerOid: "",
    onuDistanceOid: "",
  });
  const [testingOlt, setTestingOlt] = React.useState(false);
  const [savingOlt, setSavingOlt] = React.useState(false);

  const searchInputId = React.useId();

  const runOltLookup = React.useCallback(
    async (qValue: string, oltFilter: string, forceRefresh = false, silent = false) => {
      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const params = new URLSearchParams();
        if (qValue.trim()) params.set("q", qValue.trim());
        if (oltFilter && oltFilter !== "all") params.set("oltId", oltFilter);
        if (forceRefresh) params.set("refresh", "1");

        const res = await apiFetch(`/api/diagnostics/olt?${params.toString()}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Gagal membaca data OLT SNMP");
        setData(json as OltLookupResponse);
      } catch (err: any) {
        if (!silent) toast.error(err.message || "Gagal memuat data OLT SNMP");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  React.useEffect(() => {
    setQuery(initialQuery);
  }, [initialQuery]);

  React.useEffect(() => {
    void runOltLookup(initialQuery, "all", false, true);
  }, [initialQuery, runOltLookup]);

  const resetFormForCreate = () => {
    setEditingOlt(null);
    setOltName("");
    setOltHost("");
    setOltPort("161");
    setSnmpVersion("2c");
    setCommunity("public");
    setVendor("auto");
    setTimeoutMs("3000");
    setShowCustomOids(false);
    setCustomOids({
      onuNameOid: "",
      onuSnOid: "",
      onuStatusOid: "",
      onuRxPowerOid: "",
      onuTxPowerOid: "",
      oltRxPowerOid: "",
      onuDistanceOid: "",
    });
  };

  const startEditOlt = (olt: OltPublicInfo) => {
    setEditingOlt(olt);
    setOltName(olt.name);
    setOltHost(olt.host);
    setOltPort(String(olt.port));
    setSnmpVersion(olt.snmpVersion);
    setCommunity("");
    setVendor(olt.vendor);
    setTimeoutMs(String(olt.timeoutMs));
    const hasCustom = Boolean(olt.customOids && Object.keys(olt.customOids).length > 0);
    setShowCustomOids(hasCustom || olt.vendor === "custom");
    setCustomOids({
      onuNameOid: olt.customOids?.onuNameOid || "",
      onuSnOid: olt.customOids?.onuSnOid || "",
      onuStatusOid: olt.customOids?.onuStatusOid || "",
      onuRxPowerOid: olt.customOids?.onuRxPowerOid || "",
      onuTxPowerOid: olt.customOids?.onuTxPowerOid || "",
      oltRxPowerOid: olt.customOids?.oltRxPowerOid || "",
      onuDistanceOid: olt.customOids?.onuDistanceOid || "",
    });
  };

  const handleTestConnection = async () => {
    setTestingOlt(true);
    try {
      const res = await apiFetch("/api/admin/olt", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: editingOlt?.id,
          name: oltName || oltHost,
          host: oltHost,
          port: Number(oltPort) || 161,
          snmpVersion,
          community: community || undefined,
          vendor,
          timeoutMs: Number(timeoutMs) || 3000,
        }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Gagal menguji koneksi SNMP");
      if (result.reachable) {
        toast.success(result.message || "SNMP OLT merespons!");
        if (vendor === "auto" && result.detectedVendor && result.detectedVendor !== "auto") {
          toast.success(`Vendor terdeteksi: ${result.detectedVendor}`);
        }
      } else {
        toast.error(result.message || "OLT tidak merespons SNMP");
      }
    } catch (err: any) {
      toast.error(err.message || "Gagal menguji koneksi OLT");
    } finally {
      setTestingOlt(false);
    }
  };

  const handleSaveOlt = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingOlt(true);
    try {
      const payload: any = {
        ...(editingOlt ? { id: editingOlt.id } : {}),
        name: oltName,
        host: oltHost,
        port: Number(oltPort) || 161,
        snmpVersion,
        ...(community.trim() ? { community: community.trim() } : {}),
        vendor,
        timeoutMs: Number(timeoutMs) || 3000,
        enabled: true,
        customOids: showCustomOids ? customOids : undefined,
      };
      const res = await apiFetch("/api/admin/olt", {
        method: editingOlt ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Gagal menyimpan OLT SNMP");
      toast.success(editingOlt ? "Data OLT SNMP diperbarui" : "OLT SNMP berhasil ditambahkan");
      resetFormForCreate();
      await runOltLookup(query, selectedOltId, true);
    } catch (err: any) {
      toast.error(err.message || "Gagal menyimpan OLT");
    } finally {
      setSavingOlt(false);
    }
  };

  const handleDeleteOlt = async (olt: OltPublicInfo) => {
    if (!window.confirm(`Hapus konfigurasi OLT "${olt.name}" (${olt.host})?`)) return;
    try {
      const res = await apiFetch(`/api/admin/olt?id=${encodeURIComponent(olt.id)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Gagal menghapus OLT");
      toast.success("OLT dihapus");
      if (editingOlt?.id === olt.id) resetFormForCreate();
      await runOltLookup(query, "all", false);
    } catch (err: any) {
      toast.error(err.message || "Gagal menghapus OLT");
    }
  };

  const copyText = (val: string, label: string) => {
    navigator.clipboard?.writeText(val);
    toast.success(`${label} disalin`);
  };

  return (
    <div className="space-y-4">
      {/* Search & OLT Controls */}
      <search className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs dark:border-zinc-800 dark:bg-black space-y-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runOltLookup(query, selectedOltId, false);
          }}
          className="flex flex-col gap-3 lg:flex-row lg:items-end"
        >
          <div className="flex-1">
            <label
              htmlFor={searchInputId}
              className="block text-xs font-semibold text-zinc-800 dark:text-zinc-200 mb-1.5"
            >
              Cari ONU di OLT (SN ONT, MAC, Nama ONU, Port PON, atau PPPoE Tiket)
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-400" />
              <input
                id={searchInputId}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Contoh: ZTEGC123456, HWTC..., budi, atau GPON 0/1/1"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                className="w-full h-11 rounded-lg border border-zinc-300 bg-white pl-9 pr-3 text-sm text-zinc-900 placeholder:text-zinc-400 focus:border-blue-600 focus:outline-none dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100"
              />
            </div>
          </div>

          {data && data.olts.length > 0 && (
            <div className="w-full lg:w-52">
              <Select
                label="Target OLT"
                value={selectedOltId}
                onValueChange={(val) => {
                  setSelectedOltId(val);
                  void runOltLookup(query, val, false);
                }}
                options={[
                  { value: "all", label: "Semua OLT Aktif" },
                  ...data.olts.map((o) => ({ value: o.id, label: `${o.name} (${o.host})` })),
                ]}
              />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="md" isLoading={loading} className="h-11 px-4" leftIcon={<Search className="h-4 w-4" />}>
              Cek ONU
            </Button>
            <Button
              type="button"
              variant="outline"
              size="md"
              className="h-11"
              isLoading={refreshing}
              onClick={() => void runOltLookup(query, selectedOltId, true)}
              leftIcon={<RefreshCw className="h-4 w-4" />}
            >
              Walk OLT
            </Button>
            {isManager && (
              <Button
                type="button"
                variant="outline"
                size="md"
                className="h-11"
                onClick={() => {
                  resetFormForCreate();
                  setManageOpen(true);
                }}
                leftIcon={<Settings className="h-4 w-4" />}
              >
                Kelola OLT SNMP
              </Button>
            )}
          </div>
        </form>

        {data?.matchedHint && (
          <p className="text-[11px] font-medium text-blue-600 dark:text-blue-400">
            {data.matchedHint}
          </p>
        )}

        {data && data.configured && (
          <fieldset className="flex flex-wrap items-center gap-1.5 pt-1">
            <legend className="sr-only">Filter status online offline ONU</legend>
            <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400 mr-1">
              Filter Status ONU:
            </span>
            {(
              [
                { value: "all", label: `Semua (${data.onus.length})` },
                {
                  value: "online",
                  label: `Online (${data.onus.filter((o) => o.status === "online").length})`,
                },
                {
                  value: "offline",
                  label: `Offline / LOS (${data.onus.filter((o) => o.status !== "online").length})`,
                },
              ] as const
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
                    name="oltOnuStatusFilter"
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
        )}
      </search>

      {/* OLT System Status Cards */}
      {data && data.systemStatuses.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {data.systemStatuses.map((st) => (
            <div
              key={st.oltId}
              className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-black space-y-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
                    {st.oltName}
                  </p>
                  <p className="font-mono text-[11px] text-zinc-500">{st.host}</p>
                </div>
                <Badge variant={st.reachable ? "success" : "error"} dot className="text-[10px]">
                  {st.reachable ? "SNMP Aktif" : "Timeout"}
                </Badge>
              </div>
              <p className="text-[11px] text-zinc-600 dark:text-zinc-400 truncate">
                {st.sysDescr || st.message}
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-zinc-100 dark:border-zinc-800 text-[10px] font-mono text-zinc-500">
                <span>Uptime: {formatUptime(st.uptimeSeconds)}</span>
                <span>{st.onuCount} ONU · {st.latencyMs} ms</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Unconfigured Notice */}
      {!loading && data && !data.configured && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-5 dark:border-blue-900/50 dark:bg-blue-950/20 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Network className="h-5 w-5 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs font-semibold text-blue-950 dark:text-blue-200">
                Modul OLT SNMP Siap Digunakan (Zero-Dependency UDP SNMP v1/v2c)
              </p>
              <p className="text-xs text-blue-900/80 dark:text-blue-300/80">
                Mendukung <strong>ZTE GPON (C300/C320)</strong>, <strong>Huawei GPON (MA5600/5800)</strong>,{" "}
                <strong>CTC EPON (Hioso, C-Data, HSGQ, BDCOM)</strong>, <strong>VSOL EPON/GPON</strong>, serta{" "}
                <strong>Custom OID</strong>. Tambahkan IP &amp; Community SNMP OLT untuk menarik status ONU, redaman OLT/ONT, dan jarak kabel.
              </p>
            </div>
          </div>
          {isManager && (
            <Button
              type="button"
              size="sm"
              className="shrink-0"
              onClick={() => {
                resetFormForCreate();
                setManageOpen(true);
              }}
              leftIcon={<Plus className="h-3.5 w-3.5" />}
            >
              Tambah OLT SNMP
            </Button>
          )}
        </div>
      )}

      {/* ONU Results Table */}
      {loading ? (
        <div className="rounded-xl border border-zinc-200 bg-white py-14 flex flex-col items-center justify-center gap-2 dark:border-zinc-800 dark:bg-black">
          <Spinner />
          <p className="text-xs text-zinc-500">Melakukan SNMP walk ke OLT...</p>
        </div>
      ) : data && data.configured ? (
        (() => {
          const filteredOnus = data.onus.filter((onu) => {
            if (statusFilter === "online") return onu.status === "online";
            if (statusFilter === "offline") return onu.status !== "online";
            return true;
          });
          return (
        <div className="rounded-xl border border-zinc-200 bg-white shadow-xs overflow-hidden dark:border-zinc-800 dark:bg-black">
          <div className="border-b border-zinc-200 px-4 py-3 bg-zinc-50/50 dark:border-zinc-800 dark:bg-zinc-950/50 flex items-center justify-between">
            <h2 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
              Daftar ONU / ONT Terbaca via SNMP ({filteredOnus.length})
            </h2>
          </div>

          {filteredOnus.length === 0 ? (
            <div className="py-10 text-center text-xs text-zinc-500">
              {statusFilter !== "all" && data.onus.length > 0
                ? `Tidak ada ONU berstatus ${statusFilter === "online" ? "Online" : "Offline / LOS"} pada hasil ini.`
                : query.trim()
                ? `Tidak ada ONU pada OLT yang cocok dengan "${query.trim()}".`
                : "Belum ada tabel ONU yang terbaca. Periksa IP OLT, community SNMP read-only, atau profil vendor."}
            </div>
          ) : (
            <div tabIndex={0} role="region" aria-label="Tabel ONU OLT SNMP" className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800">
                  <tr>
                    <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">OLT &amp; Port PON</th>
                    <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">Nama / SN / MAC ONU</th>
                    <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">Status</th>
                    <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">RX ONT (dBm)</th>
                    <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">OLT RX / TX</th>
                    <th className="px-3.5 py-2.5 font-semibold text-zinc-600 dark:text-zinc-300">Jarak &amp; Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
                  {filteredOnus.map((onu) => {
                    const stBadge = onuStatusBadge(onu.status);
                    const idCode = onu.serialNumber || onu.macAddress;
                    return (
                      <tr key={`${onu.oltId}-${onu.index}`} className="hover:bg-zinc-50/70 dark:hover:bg-zinc-900/40">
                        <th scope="row" className="px-3.5 py-3 font-medium text-zinc-900 dark:text-zinc-100 whitespace-nowrap">
                          <span className="block text-xs">{onu.ponPort} · ONU {onu.onuId}</span>
                          <span className="text-[10px] font-normal text-zinc-500">{onu.oltName}</span>
                        </th>
                        <td className="px-3.5 py-3">
                          <p className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {onu.name || `ONU-${onu.onuId}`}
                          </p>
                          {idCode && (
                            <button
                              type="button"
                              onClick={() => copyText(idCode, "SN/MAC")}
                              className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] text-zinc-500 hover:text-blue-600"
                            >
                              {idCode}
                              <Copy className="h-3 w-3" />
                            </button>
                          )}
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <Badge variant={stBadge.variant} dot className="text-[10px]">
                            {stBadge.label}
                          </Badge>
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          {onu.rxPowerDbm !== null ? (
                            <Badge variant={opticalBadgeVariant(onu.health)} className="font-mono text-[11px]">
                              {onu.rxPowerDbm} dBm
                            </Badge>
                          ) : (
                            <span className="text-zinc-400 font-mono">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 font-mono text-[11px] text-zinc-600 dark:text-zinc-300 whitespace-nowrap">
                          <span>OLT RX: {onu.oltRxPowerDbm !== null ? `${onu.oltRxPowerDbm} dBm` : "—"}</span>
                          <span className="block text-zinc-400">
                            ONT TX: {onu.txPowerDbm !== null ? `${onu.txPowerDbm} dBm` : "—"}
                          </span>
                        </td>
                        <td className="px-3.5 py-3 text-[11px] text-zinc-600 dark:text-zinc-400">
                          <span className="font-mono block">
                            {onu.distanceMeters !== null ? `${onu.distanceMeters} m` : "—"}
                          </span>
                          {onu.lastDownCause && (
                            <span className="text-[10px] text-zinc-500 line-clamp-1">{onu.lastDownCause}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
          );
        })()
      ) : null}

      {/* Modal: Kelola OLT SNMP */}
      <Modal
        open={manageOpen}
        onOpenChange={setManageOpen}
        title="Manajemen Perangkat OLT SNMP"
        description="Tambahkan IP OLT & community SNMP read-only. Pastikan port UDP 161 dari server HelpDesk ke OLT terbuka."
      >
        <div className="space-y-4 pt-2 max-h-[75vh] overflow-y-auto pr-1">
          {data && data.olts.length > 0 && (
            <div className="space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                OLT Terdaftar ({data.olts.length})
              </p>
              <div className="space-y-1.5">
                {data.olts.map((o) => (
                  <div
                    key={o.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-zinc-200 p-2.5 text-xs dark:border-zinc-800"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-zinc-900 dark:text-zinc-100 truncate">{o.name}</p>
                      <p className="font-mono text-[11px] text-zinc-500">
                        {o.host}:{o.port} · SNMPv{o.snmpVersion} · {o.vendor}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Button type="button" variant="ghost" size="sm" onClick={() => startEditOlt(o)}>
                        <Edit3 className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-red-600"
                        onClick={() => void handleDeleteOlt(o)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleSaveOlt} className="space-y-3 border-t border-zinc-100 dark:border-zinc-800 pt-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                {editingOlt ? `Edit OLT: ${editingOlt.name}` : "Tambah OLT Baru"}
              </h3>
              {editingOlt && (
                <button
                  type="button"
                  onClick={resetFormForCreate}
                  className="text-[11px] text-blue-600 hover:underline"
                >
                  + Mode Tambah Baru
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Nama OLT"
                value={oltName}
                onChange={(e) => setOltName(e.target.value)}
                placeholder="Contoh: OLT Pusat ZTE C320"
                required
              />
              <Input
                label="IP / Hostname OLT"
                value={oltHost}
                onChange={(e) => setOltHost(e.target.value)}
                placeholder="Contoh: 10.10.10.2"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <Input
                label="Port UDP"
                type="number"
                value={oltPort}
                onChange={(e) => setOltPort(e.target.value)}
                min={1}
                max={65535}
                required
              />
              <Select
                label="Versi SNMP"
                value={snmpVersion}
                onValueChange={(v) => setSnmpVersion(v as SnmpVersion)}
                options={[
                  { value: "2c", label: "SNMP v2c (Disarankan)" },
                  { value: "1", label: "SNMP v1 (Legacy)" },
                ]}
              />
              <Input
                label={editingOlt ? "Community Read (Isi untuk ubah)" : "Community Read"}
                value={community}
                onChange={(e) => setCommunity(e.target.value)}
                placeholder={editingOlt ? "Tersimpan" : "public"}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
              />
            </div>

            <Select
              label="Profil Vendor / MIB OLT"
              value={vendor}
              onValueChange={(v) => {
                const prof = v as OltVendorProfile;
                setVendor(prof);
                if (prof === "custom") setShowCustomOids(true);
              }}
              options={VENDOR_OPTIONS}
            />

            <div>
              <button
                type="button"
                onClick={() => setShowCustomOids((s) => !s)}
                className="text-[11px] font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {showCustomOids ? "Sembunyikan Custom OID" : "Atur Custom MIB OID (Opsional)"}
              </button>
              {showCustomOids && (
                <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                  <Input
                    label="OID Nama ONU"
                    value={customOids.onuNameOid}
                    onChange={(e) => setCustomOids({ ...customOids, onuNameOid: e.target.value })}
                    placeholder="1.3.6.1.4.1...."
                  />
                  <Input
                    label="OID SN / MAC ONU"
                    value={customOids.onuSnOid}
                    onChange={(e) => setCustomOids({ ...customOids, onuSnOid: e.target.value })}
                    placeholder="1.3.6.1.4.1...."
                  />
                  <Input
                    label="OID Status ONU"
                    value={customOids.onuStatusOid}
                    onChange={(e) => setCustomOids({ ...customOids, onuStatusOid: e.target.value })}
                    placeholder="1.3.6.1.4.1...."
                  />
                  <Input
                    label="OID RX Power ONT"
                    value={customOids.onuRxPowerOid}
                    onChange={(e) => setCustomOids({ ...customOids, onuRxPowerOid: e.target.value })}
                    placeholder="1.3.6.1.4.1...."
                  />
                  <Input
                    label="OID OLT RX Power"
                    value={customOids.oltRxPowerOid}
                    onChange={(e) => setCustomOids({ ...customOids, oltRxPowerOid: e.target.value })}
                    placeholder="1.3.6.1.4.1...."
                  />
                  <Input
                    label="OID Jarak (Meter)"
                    value={customOids.onuDistanceOid}
                    onChange={(e) => setCustomOids({ ...customOids, onuDistanceOid: e.target.value })}
                    placeholder="1.3.6.1.4.1...."
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-zinc-100 dark:border-zinc-800">
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={testingOlt}
                onClick={handleTestConnection}
              >
                Tes SNMP Get
              </Button>
              <div className="flex items-center gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setManageOpen(false)}>
                  Tutup
                </Button>
                <Button type="submit" size="sm" isLoading={savingOlt}>
                  {editingOlt ? "Simpan Perubahan" : "Simpan OLT"}
                </Button>
              </div>
            </div>
          </form>
        </div>
      </Modal>
    </div>
  );
}
