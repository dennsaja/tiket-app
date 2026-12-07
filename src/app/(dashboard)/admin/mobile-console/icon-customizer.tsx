"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "@/lib/network/client";
import { Button } from "@/components/ui/button";
import type { AppIconPreset } from "@/lib/mobile-console/config";
import { ImagePlus, RotateCcw, Sparkles, Check } from "lucide-react";
import toast from "react-hot-toast";

const PRESETS: Array<{
  id: AppIconPreset;
  label: string;
  desc: string;
  bg: string;
  fg: string;
}> = [
  { id: "default", label: "HelpDesk Blue", desc: "Bawaan biru modern", bg: "#2563EB", fg: "#FFFFFF" },
  { id: "emerald", label: "Fiber Emerald", desc: "Hijau jaringan FTTH", bg: "#059669", fg: "#FFFFFF" },
  { id: "onyx", label: "Onyx Dark", desc: "Hitam elegan NOC", bg: "#18181B", fg: "#60A5FA" },
  { id: "sunset", label: "Sunset Amber", desc: "Oranye lapangan cerah", bg: "#EA580C", fg: "#FFFFFF" },
  { id: "mono", label: "Clean Light", desc: "Putih minimalis bersih", bg: "#F4F4F5", fg: "#18181B" },
];

export function IconCustomizer({ onUpdated }: { onUpdated?: () => void }) {
  const [preset, setPreset] = useState<AppIconPreset>("default");
  const [customIconUrl, setCustomIconUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/admin/mobile-console/icon", { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json();
      setPreset(json.appIconPreset || "default");
      setCustomIconUrl(json.customIconUrl || null);
    } catch {
      // ignore initial load error
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function selectPreset(nextPreset: AppIconPreset) {
    setBusy(true);
    try {
      const res = await apiFetch("/api/admin/mobile-console/icon", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appIconPreset: nextPreset }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Gagal mengganti icon preset");
      setPreset(nextPreset);
      toast.success(`Icon launcher Android diubah ke "${nextPreset}" dan dikirim ke perangkat.`);
      onUpdated?.();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleUpload(file: File) {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("appIconPreset", preset);
      const res = await apiFetch("/api/admin/mobile-console/icon", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Gagal mengunggah icon kustom");
      setCustomIconUrl(json.customIconUrl || null);
      toast.success("Logo / icon kustom berhasil disimpan dan disinkronkan ke HP tim.");
      onUpdated?.();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function resetDefault() {
    setBusy(true);
    try {
      const res = await apiFetch("/api/admin/mobile-console/icon", { method: "DELETE" });
      if (!res.ok) throw new Error("Gagal mereset icon");
      setPreset("default");
      setCustomIconUrl(null);
      toast.success("Icon aplikasi Android dikembalikan ke bawaan HelpDesk.");
      onUpdated?.();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-[28px] border border-white/10 bg-[#17171c] p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <span className="rounded-full bg-blue-500/20 border border-blue-500/30 px-2.5 py-0.5 text-[11px] font-semibold text-blue-300">
            KUSTOMISASI ICON APLIKASI ANDROID (NOC)
          </span>
          <h2 className="mt-1.5 text-lg font-semibold text-white flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-blue-400" />
            Ubah Icon Launcher &amp; Logo Brand Aplikasi
          </h2>
          <p className="text-xs text-zinc-400 max-w-2xl">
            Pilih tema icon launcher home screen HP teknisi (langsung berganti di Android v3.11.0+ tanpa install ulang) atau unggah gambar icon/logo PNG/JPG/WebP perusahaan Anda untuk header aplikasi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleUpload(f);
            }}
          />
          <Button
            type="button"
            size="sm"
            disabled={busy}
            onClick={() => fileRef.current?.click()}
            className="bg-blue-600 hover:bg-blue-500 text-white"
            leftIcon={<ImagePlus className="h-4 w-4" />}
          >
            Upload Icon Kustom
          </Button>
          {(customIconUrl || preset !== "default") && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void resetDefault()}
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            >
              Reset Default
            </Button>
          )}
        </div>
      </div>

      {/* Preview + Presets */}
      <div className="grid gap-4 lg:grid-cols-[240px_1fr] items-center">
        <div className="rounded-2xl border border-white/10 bg-[#0c0c0f] p-4 flex items-center gap-3.5">
          {customIconUrl ? (
            <img
              src={customIconUrl}
              alt="Custom app brand icon"
              className="h-14 w-14 rounded-2xl object-cover border border-white/15 bg-white"
            />
          ) : (
            <div
              className="h-14 w-14 rounded-2xl flex items-center justify-center font-bold text-lg shadow-sm border border-white/15"
              style={{
                backgroundColor: PRESETS.find((p) => p.id === preset)?.bg || "#2563EB",
                color: PRESETS.find((p) => p.id === preset)?.fg || "#FFFFFF",
              }}
            >
              HD
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white">Pratinjau Aktif</p>
            <p className="text-[11px] text-zinc-400 truncate">
              Preset: <span className="text-zinc-200">{PRESETS.find((p) => p.id === preset)?.label}</span>
            </p>
            <p className="text-[10px] text-zinc-500 truncate">
              {customIconUrl ? "Logo kustom diunggah" : "Menggunakan icon vector"}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
          {PRESETS.map((item) => {
            const active = preset === item.id;
            return (
              <button
                key={item.id}
                type="button"
                disabled={busy}
                onClick={() => void selectPreset(item.id)}
                className={`relative text-left rounded-2xl border p-3 transition-all ${
                  active
                    ? "border-blue-500 bg-blue-500/15"
                    : "border-white/10 bg-[#0c0c0f] hover:border-white/25"
                }`}
              >
                <div className="flex items-center justify-between mb-2">
                  <span
                    className="h-8 w-8 rounded-xl inline-flex items-center justify-center text-xs font-bold border border-black/10"
                    style={{ backgroundColor: item.bg, color: item.fg }}
                  >
                    HD
                  </span>
                  {active && <Check className="h-4 w-4 text-blue-400" />}
                </div>
                <p className="text-xs font-semibold text-white">{item.label}</p>
                <p className="text-[10px] text-zinc-400 truncate">{item.desc}</p>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
