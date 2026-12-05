import type { SnmpVarBind } from "./snmp-udp";
import type { OltCustomOids, OltVendorProfile, OnuOperationalStatus } from "./types";

export const STANDARD_OIDS = {
  sysDescr: "1.3.6.1.2.1.1.1.0",
  sysUpTime: "1.3.6.1.2.1.1.3.0",
  sysName: "1.3.6.1.2.1.1.5.0",
  ifDescr: "1.3.6.1.2.1.2.2.1.2",
} as const;

export interface VendorOidMap {
  profile: OltVendorProfile;
  onuNameOid?: string;
  onuSnOid?: string;
  onuMacOid?: string;
  onuStatusOid?: string;
  onuRxPowerOid?: string;
  onuTxPowerOid?: string;
  oltRxPowerOid?: string;
  onuDistanceOid?: string;
  onuLastDownCauseOid?: string;
}

export const VENDOR_OID_PRESETS: Record<Exclude<OltVendorProfile, "auto" | "custom">, VendorOidMap> = {
  zte_gpon: {
    profile: "zte_gpon",
    onuNameOid: "1.3.6.1.4.1.3902.1012.3.28.1.1.2",
    onuSnOid: "1.3.6.1.4.1.3902.1012.3.28.1.1.5",
    onuStatusOid: "1.3.6.1.4.1.3902.1012.3.28.2.1.4",
    onuRxPowerOid: "1.3.6.1.4.1.3902.1012.3.50.12.1.1.10",
    onuTxPowerOid: "1.3.6.1.4.1.3902.1012.3.50.12.1.1.18",
    oltRxPowerOid: "1.3.6.1.4.1.3902.1012.3.50.12.1.1.14",
    onuDistanceOid: "1.3.6.1.4.1.3902.1012.3.28.2.1.11",
    onuLastDownCauseOid: "1.3.6.1.4.1.3902.1012.3.28.2.1.7",
  },
  huawei_gpon: {
    profile: "huawei_gpon",
    onuNameOid: "1.3.6.1.4.1.2011.6.128.1.1.2.43.1.9",
    onuSnOid: "1.3.6.1.4.1.2011.6.128.1.1.2.43.1.3",
    onuStatusOid: "1.3.6.1.4.1.2011.6.128.1.1.2.46.1.15",
    onuRxPowerOid: "1.3.6.1.4.1.2011.6.128.1.1.2.51.1.4",
    onuTxPowerOid: "1.3.6.1.4.1.2011.6.128.1.1.2.51.1.3",
    oltRxPowerOid: "1.3.6.1.4.1.2011.6.128.1.1.2.51.1.6",
    onuDistanceOid: "1.3.6.1.4.1.2011.6.128.1.1.2.46.1.20",
    onuLastDownCauseOid: "1.3.6.1.4.1.2011.6.128.1.1.2.46.1.24",
  },
  // CTC / IEEE 802.3ah EPON MIB (used by C-Data, Hioso, HSGQ, BDCOM, FiberHome EPON)
  ctc_epon: {
    profile: "ctc_epon",
    onuNameOid: "1.3.6.1.4.1.17409.2.3.4.1.1.2",
    onuMacOid: "1.3.6.1.4.1.17409.2.3.4.1.1.7",
    onuStatusOid: "1.3.6.1.4.1.17409.2.3.4.1.1.8",
    onuRxPowerOid: "1.3.6.1.4.1.17409.2.3.4.2.1.4",
    onuTxPowerOid: "1.3.6.1.4.1.17409.2.3.4.2.1.5",
    onuDistanceOid: "1.3.6.1.4.1.17409.2.3.4.1.1.24",
  },
  vsol_epon: {
    profile: "vsol_epon",
    onuNameOid: "1.3.6.1.4.1.37950.1.1.5.12.1.25.1.9",
    onuMacOid: "1.3.6.1.4.1.37950.1.1.5.12.1.25.1.5",
    onuStatusOid: "1.3.6.1.4.1.37950.1.1.5.12.1.25.1.4",
    onuRxPowerOid: "1.3.6.1.4.1.37950.1.1.5.12.2.1.8.1.7",
    onuTxPowerOid: "1.3.6.1.4.1.37950.1.1.5.12.2.1.8.1.6",
    onuDistanceOid: "1.3.6.1.4.1.37950.1.1.5.12.1.25.1.11",
  },
  vsol_gpon: {
    profile: "vsol_gpon",
    onuNameOid: "1.3.6.1.4.1.37950.1.1.6.1.1.4.1.2",
    onuSnOid: "1.3.6.1.4.1.37950.1.1.6.1.1.4.1.5",
    onuStatusOid: "1.3.6.1.4.1.37950.1.1.6.1.1.4.1.12",
    onuRxPowerOid: "1.3.6.1.4.1.37950.1.1.6.1.1.3.1.7",
    onuTxPowerOid: "1.3.6.1.4.1.37950.1.1.6.1.1.3.1.6",
  },
};

export function detectVendorFromSysDescr(sysDescr: string | null): OltVendorProfile {
  const lower = (sysDescr || "").toLowerCase();
  if (!lower) return "ctc_epon";
  if (lower.includes("zte") || lower.includes("c300") || lower.includes("c320") || lower.includes("c600") || lower.includes("zxa10")) {
    return "zte_gpon";
  }
  if (lower.includes("huawei") || lower.includes("ma56") || lower.includes("ma58") || lower.includes("smartax")) {
    return "huawei_gpon";
  }
  if (lower.includes("vsol") || lower.includes("v1600g")) {
    return lower.includes("gpon") || lower.includes("1600g") ? "vsol_gpon" : "vsol_epon";
  }
  if (lower.includes("hioso") || lower.includes("c-data") || lower.includes("cdata") || lower.includes("hsgq") || lower.includes("bdcom") || lower.includes("epon")) {
    return "ctc_epon";
  }
  return "ctc_epon";
}

export function resolveVendorOids(vendor: OltVendorProfile, sysDescr: string | null, customOids?: OltCustomOids): VendorOidMap {
  if (vendor === "custom" && customOids) {
    return {
      profile: "custom",
      onuNameOid: customOids.onuNameOid,
      onuSnOid: customOids.onuSnOid,
      onuStatusOid: customOids.onuStatusOid,
      onuRxPowerOid: customOids.onuRxPowerOid,
      onuTxPowerOid: customOids.onuTxPowerOid,
      oltRxPowerOid: customOids.oltRxPowerOid,
      onuDistanceOid: customOids.onuDistanceOid,
    };
  }
  const effective = vendor === "auto" ? detectVendorFromSysDescr(sysDescr) : vendor;
  if (effective === "auto" || effective === "custom") {
    return VENDOR_OID_PRESETS.ctc_epon;
  }
  const preset = VENDOR_OID_PRESETS[effective];
  return {
    ...preset,
    ...(customOids?.onuNameOid ? { onuNameOid: customOids.onuNameOid } : {}),
    ...(customOids?.onuSnOid ? { onuSnOid: customOids.onuSnOid } : {}),
    ...(customOids?.onuStatusOid ? { onuStatusOid: customOids.onuStatusOid } : {}),
    ...(customOids?.onuRxPowerOid ? { onuRxPowerOid: customOids.onuRxPowerOid } : {}),
    ...(customOids?.onuTxPowerOid ? { onuTxPowerOid: customOids.onuTxPowerOid } : {}),
    ...(customOids?.oltRxPowerOid ? { oltRxPowerOid: customOids.oltRxPowerOid } : {}),
    ...(customOids?.onuDistanceOid ? { onuDistanceOid: customOids.onuDistanceOid } : {}),
  };
}

export function formatVarBindText(vb: SnmpVarBind): string | null {
  if (vb.value === null || vb.value === undefined) return null;
  if (typeof vb.value === "number") return String(vb.value);
  if (Buffer.isBuffer(vb.rawBuffer) && vb.rawBuffer.length > 0) {
    // Check if printable ASCII string
    const isAscii = vb.rawBuffer.every((b) => (b >= 0x20 && b <= 0x7e) || b === 0x09 || b === 0x0a || b === 0x0d);
    if (isAscii) {
      const s = vb.rawBuffer.toString("utf8").replace(/\0/g, "").trim();
      return s || null;
    }
    return vb.rawBuffer.toString("hex").toUpperCase();
  }
  const str = String(vb.value).replace(/\0/g, "").trim();
  return str || null;
}

export function formatSerialOrMac(vb: SnmpVarBind, kind: "sn" | "mac"): string | null {
  if (Buffer.isBuffer(vb.rawBuffer) && vb.rawBuffer.length > 0) {
    if (kind === "mac" && vb.rawBuffer.length === 6) {
      return Array.from(vb.rawBuffer)
        .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
        .join(":");
    }
    // GPON 8-byte binary serial (4-byte ASCII vendor prefix + 4-byte hex serial, e.g. HWTC1234ABCD)
    if (kind === "sn" && vb.rawBuffer.length === 8) {
      const prefixBytes = vb.rawBuffer.subarray(0, 4);
      const isAsciiPrefix = prefixBytes.every((b) => b >= 0x41 && b <= 0x5a);
      if (isAsciiPrefix) {
        const prefix = prefixBytes.toString("ascii");
        const tail = vb.rawBuffer.subarray(4).toString("hex").toUpperCase();
        return `${prefix}${tail}`;
      }
      return vb.rawBuffer.toString("hex").toUpperCase();
    }
  }
  const text = formatVarBindText(vb);
  if (!text) return null;
  return text.replace(/[:-]/g, kind === "mac" ? ":" : "").toUpperCase();
}

/**
 * Normalizes optical power returned via OLT SNMP tables across ZTE, Huawei, CTC EPON, VSOL.
 */
export function normalizeOltOpticalDbm(
  vb: SnmpVarBind,
  vendor: OltVendorProfile,
  metric: "ont_rx" | "ont_tx" | "olt_rx"
): number | null {
  if (vb.value === null || vb.value === undefined) return null;

  if (typeof vb.value === "string" || Buffer.isBuffer(vb.rawBuffer)) {
    const text = formatVarBindText(vb);
    if (!text) return null;
    if (/^(-?inf|nan|n\/a|--|null|los|offline)$/i.test(text)) return null;
    const match = text.replace(",", ".").match(/[+-]?\d+(?:\.\d+)?/);
    if (!match) return null;
    const parsed = Number(match[0]);
    if (!Number.isFinite(parsed)) return null;
    return scaleVendorOpticalNumber(parsed, vendor, metric);
  }

  if (typeof vb.value === "number" && Number.isFinite(vb.value)) {
    return scaleVendorOpticalNumber(vb.value, vendor, metric);
  }

  return null;
}

function scaleVendorOpticalNumber(
  num: number,
  vendor: OltVendorProfile,
  metric: "ont_rx" | "ont_tx" | "olt_rx"
): number | null {
  // Invalid / unavailable sentinels common across ZTE, Huawei, CTC
  if (
    num === 2147483647 ||
    num === -2147483648 ||
    num === 65535 ||
    num === -32768 ||
    num === -10000 ||
    num === 0
  ) {
    return null;
  }

  let dbm = num;

  if (vendor === "zte_gpon") {
    // ZTE C300/C320: raw * 0.002 - 30 for unsigned 0..30000, or direct mBm (e.g. -19500 -> -19.50)
    if (num > 100 && num < 65535) {
      dbm = num * 0.002 - 30;
    } else if (num <= -100 && num >= -6000) {
      dbm = num / 100;
    } else if (num < -6000 && num >= -60000) {
      dbm = num / 1000;
    }
  } else if (vendor === "huawei_gpon") {
    // Huawei MA56xx/MA58xx: hwGponOltOpticsDdmRxPower is 0.01 dBm with +100dBm offset (e.g. 8050 -> -19.50 dBm),
    // while hwGponOntOpticalDdmRxPower is 0.01 dBm signed (e.g. -1950 -> -19.50 dBm)
    if (metric === "olt_rx" && num >= 4000 && num <= 12000) {
      dbm = num / 100 - 100;
    } else if (num <= -100 && num >= -6000) {
      dbm = num / 100;
    } else if (num > 50 && num <= 1500) {
      dbm = num / 100;
    } else if (num < -6000 && num >= -60000) {
      dbm = num / 1000;
    }
  } else {
    // CTC EPON / VSOL / Hioso / Generic
    if (num <= -100 && num >= -600) {
      // 0.1 dBm integer (e.g. -215 -> -21.5 dBm)
      dbm = num / 10;
    } else if (num < -600 && num >= -6000) {
      // 0.01 dBm integer (e.g. -1945 -> -19.45 dBm)
      dbm = num / 100;
    } else if (num < -6000 && num >= -60000) {
      dbm = num / 1000;
    } else if (num > 10 && num < 65535 && metric !== "ont_tx") {
      // 0.1 uW unsigned optical power
      const mw = (num * 0.1) / 1000;
      if (mw <= 0) return null;
      dbm = 10 * Math.log10(mw);
    } else if (metric === "ont_tx" && num > 10 && num <= 1000) {
      dbm = num / 100;
    }
  }

  if (!Number.isFinite(dbm) || dbm < -55 || dbm > 15) return null;
  return Math.round(dbm * 100) / 100;
}

export function normalizeOnuStatus(
  vb: SnmpVarBind | undefined,
  vendor: OltVendorProfile
): { status: OnuOperationalStatus; raw: string | null } {
  if (!vb || vb.value === null || vb.value === undefined) {
    return { status: "unknown", raw: null };
  }
  const rawStr = formatVarBindText(vb);
  const num = typeof vb.value === "number" ? vb.value : Number(rawStr);

  if (Number.isFinite(num)) {
    if (vendor === "zte_gpon") {
      // zxGponOntPhaseState: 1=logging, 2=los, 3=syncMib/working, 4=dyingGasp, 5=authFailed, 6=offline
      if (num === 3) return { status: "online", raw: "Working (3)" };
      if (num === 2) return { status: "los", raw: "LOS (2)" };
      if (num === 4) return { status: "dying_gasp", raw: "DyingGasp (4)" };
      if (num === 5 || num === 6) return { status: "offline", raw: `Offline (${num})` };
    } else if (vendor === "huawei_gpon") {
      // hwGponDeviceOntControlRunStatus: 1=online, 2=offline
      if (num === 1) return { status: "online", raw: "Online (1)" };
      if (num === 2) return { status: "offline", raw: "Offline (2)" };
    } else {
      // CTC EPON / VSOL: 1=up/authenticated/online, 2 or 0=down/offline
      if (num === 1) return { status: "online", raw: "Online (1)" };
      if (num === 2 || num === 0) return { status: "offline", raw: `Offline (${num})` };
    }
  }

  const lower = (rawStr || "").toLowerCase();
  if (lower.includes("online") || lower.includes("up") || lower.includes("working") || lower.includes("auth")) {
    return { status: "online", raw: rawStr };
  }
  if (lower.includes("los")) return { status: "los", raw: rawStr };
  if (lower.includes("dying") || lower.includes("power")) return { status: "dying_gasp", raw: rawStr };
  if (lower.includes("offline") || lower.includes("down")) return { status: "offline", raw: rawStr };

  return { status: "unknown", raw: rawStr };
}

export function decodePonAndOnuIndex(
  suffix: string,
  ifDescrMap: Map<string, string>,
  vendor: OltVendorProfile
): { ponPort: string; onuId: string } {
  const parts = suffix.split(".").filter(Boolean);
  if (parts.length >= 2) {
    const ifIdx = parts[0];
    const onuIdx = parts.slice(1).join(".");
    const mapped = ifDescrMap.get(ifIdx);
    if (mapped) return { ponPort: mapped, onuId: onuIdx };
  }

  // Decode ZTE 32-bit GPON index (0x10010100 etc.) or generic slot/port if single/pair suffix
  const firstNum = Number(parts[0]);
  if (vendor === "zte_gpon" && parts.length >= 2 && Number.isInteger(firstNum) && firstNum > 65535) {
    const rack = (firstNum >> 24) & 0xff;
    const shelf = (firstNum >> 16) & 0xff;
    const slot = (firstNum >> 8) & 0xff;
    const port = firstNum & 0xff;
    return {
      ponPort: `gpon-olt_${rack}/${shelf || 1}/${slot}/${port}`,
      onuId: parts.slice(1).join("."),
    };
  }

  // Huawei 32-bit F/S/P ifIndex (0xFA000000 range)
  if (vendor === "huawei_gpon" && parts.length >= 2 && Number.isInteger(firstNum) && firstNum > 65535) {
    const frame = (firstNum >> 19) & 0x1f;
    const slot = (firstNum >> 13) & 0x3f;
    const port = (firstNum >> 8) & 0x1f;
    return {
      ponPort: `GPON ${frame}/${slot}/${port}`,
      onuId: parts.slice(1).join("."),
    };
  }

  // CTC EPON encoded ifIndex or VSOL dot notation (slot.port.onu)
  if (parts.length === 3) {
    return { ponPort: `PON ${parts[0]}/${parts[1]}`, onuId: parts[2] };
  }
  if (parts.length === 2) {
    return { ponPort: ifDescrMap.get(parts[0]) || `PON ${parts[0]}`, onuId: parts[1] };
  }
  return { ponPort: ifDescrMap.get(suffix) || "PON", onuId: suffix };
}
