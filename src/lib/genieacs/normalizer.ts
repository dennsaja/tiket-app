import type {
  CpeConnectedDevice,
  CpeDiagnosticDevice,
  CpeOpticalInfo,
  CpeSsidInfo,
  CpeWanInfo,
  CpeWanInterface,
  OpticalHealth,
} from "./types";

const ONLINE_THRESHOLD_MS = 15 * 60 * 1000; // 15 minutes since last TR-069 inform

/**
 * Unwraps GenieACS parameter node (`{ _value: ... }` or primitive) safely.
 */
export function unwrapValue(node: unknown): unknown {
  if (node === null || node === undefined) return null;
  if (typeof node === "object") {
    const record = node as Record<string, unknown>;
    if ("_value" in record) return record._value;
  }
  return node;
}

export function getParam(root: Record<string, unknown>, path: string): unknown {
  const parts = path.split(".");
  let cursor: unknown = root;
  for (const part of parts) {
    if (!cursor || typeof cursor !== "object") return null;
    cursor = (cursor as Record<string, unknown>)[part];
  }
  return unwrapValue(cursor);
}

export function firstString(root: Record<string, unknown>, paths: string[]): string | null {
  for (const p of paths) {
    const val = getParam(root, p);
    if (val !== null && val !== undefined) {
      const str = String(val).trim();
      if (str.length > 0 && str !== "null" && str !== "undefined" && str !== "N/A") {
        return str;
      }
    }
  }
  return null;
}

export function firstNumber(root: Record<string, unknown>, paths: string[]): number | null {
  for (const p of paths) {
    const val = getParam(root, p);
    if (val === null || val === undefined || val === "") continue;
    if (typeof val === "number" && Number.isFinite(val)) return val;
    const cleaned = String(val).replace(/,/g, ".").replace(/[^\d.+-]/g, "");
    if (!cleaned) continue;
    const parsed = Number(cleaned);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function firstBoolean(root: Record<string, unknown>, paths: string[]): boolean | null {
  for (const p of paths) {
    const val = getParam(root, p);
    if (typeof val === "boolean") return val;
    if (typeof val === "number") return val !== 0;
    if (typeof val === "string") {
      const lower = val.trim().toLowerCase();
      if (["true", "1", "yes", "up", "enabled", "on"].includes(lower)) return true;
      if (["false", "0", "no", "down", "disabled", "off"].includes(lower)) return false;
    }
  }
  return null;
}

/**
 * Normalizes multi-vendor optical readings (ZTE, Huawei, FiberHome, Nokia, TR-181) into dBm.
 * Handles:
 *  - Direct dBm values (-45 to +10), e.g., "-19.45" or "-19.45 dBm"
 *  - Scaled dBm * 100 or dBm * 1000 integers, e.g., -1945 -> -19.45 dBm
 *  - Raw 0.1 uW positive integers (common Huawei/ZTE PON MIB), e.g., 113 -> 11.3 uW -> -19.47 dBm
 */
export function normalizeOpticalDbm(raw: unknown, kind: "rx" | "tx" = "rx"): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const text = String(raw).trim();
  if (!text || /^(-?inf|nan|n\/a|--|null)$/i.test(text)) return null;

  const match = text.replace(",", ".").match(/[+-]?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  if (!Number.isFinite(num)) return null;

  // Treat 0, -100, -32768, 65535, or extremely small numbers on RX as LOS / no signal
  if (kind === "rx" && (num === 0 || num === -100 || num === -32768 || num === 65535 || num < -60000)) {
    return null;
  }

  let dbm = num;
  if (kind === "rx") {
    if (num < -100 && num >= -6000) {
      // Scaled dBm * 100 (e.g. -1945 => -19.45 dBm)
      dbm = num / 100;
    } else if (num < -6000 && num >= -60000) {
      // Scaled dBm * 1000 (e.g. -19450 => -19.45 dBm)
      dbm = num / 1000;
    } else if (num > 10 && num < 65535) {
      // Raw 0.1 uW (e.g. 113 => 11.3 uW => 0.0113 mW => -19.47 dBm)
      const mw = (num * 0.1) / 1000;
      if (mw <= 0) return null;
      dbm = 10 * Math.log10(mw);
    } else if (num > 0 && num <= 1 && !text.toLowerCase().includes("dbm")) {
      // Raw mW float (e.g. 0.0126 mW => -19.0 dBm)
      dbm = 10 * Math.log10(num);
    }
  } else {
    // TX power is typically +0.5 to +5.0 dBm
    if (num > 50 && num < 1000) {
      dbm = num / 100;
    } else if (num >= 1000 && num < 65535) {
      const mw = (num * 0.1) / 1000;
      if (mw <= 0) return null;
      dbm = 10 * Math.log10(mw);
    }
  }

  if (dbm < -55 || dbm > 15) return null;
  return Math.round(dbm * 100) / 100;
}

export function classifyOpticalHealth(rxPowerDbm: number | null): {
  health: OpticalHealth;
  healthLabel: string;
} {
  if (rxPowerDbm === null || !Number.isFinite(rxPowerDbm)) {
    return { health: "unknown", healthLabel: "Belum Terbaca" };
  }
  if (rxPowerDbm >= -25.0 && rxPowerDbm <= -8.0) {
    return { health: "good", healthLabel: "Normal / Optimal" };
  }
  if (rxPowerDbm >= -27.9 && rxPowerDbm < -25.0) {
    return { health: "warning", healthLabel: "Redaman Tinggi (Waspada)" };
  }
  return { health: "critical", healthLabel: "Kritis / Potensi LOS" };
}

function numericObjectEntries(obj: unknown): Array<[string, Record<string, unknown>]> {
  if (!obj || typeof obj !== "object") return [];
  return Object.entries(obj as Record<string, unknown>)
    .filter(([key, val]) => /^\d+$/.test(key) && Boolean(val) && typeof val === "object")
    .sort((a, b) => Number(a[0]) - Number(b[0])) as Array<[string, Record<string, unknown>]>;
}

function extractOptical(doc: Record<string, unknown>): CpeOpticalInfo {
  const rxRaw =
    getParam(doc, "VirtualParameters.RXPower") ??
    getParam(doc, "VirtualParameters.rxPower") ??
    getParam(doc, "VirtualParameters.OpticalRXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.RXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_GponInterfaceConfig.RXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_HW_GponInterfaceConfig.RXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.RXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig.RXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_FH_GponInterfaceConfig.RXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_CU_GponInterfaceConfig.RXPower") ??
    getParam(doc, "Device.Optical.Interface.1.OpticalSignalLevel");

  const txRaw =
    getParam(doc, "VirtualParameters.TXPower") ??
    getParam(doc, "VirtualParameters.txPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.TXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_GponInterfaceConfig.TXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_HW_GponInterfaceConfig.TXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.TXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig.TXPower") ??
    getParam(doc, "InternetGatewayDevice.WANDevice.1.X_FH_GponInterfaceConfig.TXPower") ??
    getParam(doc, "Device.Optical.Interface.1.TransmitOpticalLevel");

  const oltRxRaw =
    getParam(doc, "VirtualParameters.OLTRXPower") ??
    getParam(doc, "VirtualParameters.oltRxPower");

  const rxPowerDbm = normalizeOpticalDbm(rxRaw, "rx");
  const txPowerDbm = normalizeOpticalDbm(txRaw, "tx");
  const oltRxPowerDbm = normalizeOpticalDbm(oltRxRaw, "rx");

  let temperatureC = firstNumber(doc, [
    "VirtualParameters.ponTemperature",
    "VirtualParameters.temperature",
    "InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.TransceiverTemperature",
    "InternetGatewayDevice.WANDevice.1.X_HW_GponInterfaceConfig.TransceiverTemperature",
    "InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.TransceiverTemperature",
    "InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig.TransceiverTemperature",
  ]);
  if (temperatureC !== null && temperatureC > 200) {
    temperatureC = Math.round((temperatureC / 256) * 10) / 10;
  }

  let voltageV = firstNumber(doc, [
    "VirtualParameters.ponVoltage",
    "InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.SupplyVoltage",
    "InternetGatewayDevice.WANDevice.1.X_HW_GponInterfaceConfig.SupplyVoltage",
    "InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.SupplyVoltage",
    "InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig.SupplyVoltage",
  ]);
  if (voltageV !== null && voltageV > 100) {
    // mV or 100 uV units -> V
    voltageV = voltageV > 10000 ? Math.round((voltageV / 10000) * 100) / 100 : Math.round((voltageV / 1000) * 100) / 100;
  }

  let biasCurrentMa = firstNumber(doc, [
    "InternetGatewayDevice.WANDevice.1.X_GponInterafceConfig.BiasCurrent",
    "InternetGatewayDevice.WANDevice.1.X_HW_GponInterfaceConfig.BiasCurrent",
    "InternetGatewayDevice.WANDevice.1.X_ZTE-COM_WANPONInterfaceConfig.BiasCurrent",
    "InternetGatewayDevice.WANDevice.1.X_CT-COM_GponInterfaceConfig.BiasCurrent",
  ]);
  if (biasCurrentMa !== null && biasCurrentMa > 500) {
    biasCurrentMa = Math.round((biasCurrentMa / 500) * 100) / 100;
  }

  const { health, healthLabel } = classifyOpticalHealth(rxPowerDbm);
  return {
    rxPowerDbm,
    txPowerDbm,
    oltRxPowerDbm,
    temperatureC,
    voltageV,
    biasCurrentMa,
    health,
    healthLabel,
  };
}

function extractWan(doc: Record<string, unknown>): CpeWanInfo {
  const interfaces: CpeWanInterface[] = [];

  // TR-098 WANConnectionDevice enumeration
  const wanConnContainer = getParam(doc, "InternetGatewayDevice.WANDevice.1.WANConnectionDevice") ??
    ((doc.InternetGatewayDevice as any)?.WANDevice?.["1"]?.WANConnectionDevice);

  for (const [connIdx, connObj] of numericObjectEntries(wanConnContainer)) {
    for (const [pppIdx, pppObj] of numericObjectEntries(connObj.WANPPPConnection)) {
      const name =
        firstString(pppObj, ["Name", "X_HW_SERVICELIST", "ConnectionType"]) ||
        `WAN${connIdx}_PPP${pppIdx}`;
      const pppoeUsername = firstString(pppObj, ["Username"]);
      const ipv4 = firstString(pppObj, ["ExternalIPAddress"]);
      const ipv6 = firstString(pppObj, ["X_HW_IPv6.IPv6Address.1.IPAddress", "X_ZTE-COM_IPv6Address"]);
      const status = firstString(pppObj, ["ConnectionStatus"]) || "Unknown";
      const macAddress = firstString(pppObj, ["MACAddress"]);
      const vlanId = firstNumber(pppObj, [
        "X_HW_VLAN",
        "X_ZTE-COM_VLANID",
        "X_CT-COM_WANGponLinkConfig.VLANIDMark",
        "VLANID",
      ]);
      const uptimeSeconds = firstNumber(pppObj, ["Uptime"]);
      interfaces.push({
        name,
        connectionType: "PPPoE",
        status,
        pppoeUsername,
        ipv4: ipv4 === "0.0.0.0" ? null : ipv4,
        ipv6,
        macAddress,
        vlanId,
        uptimeSeconds,
      });
    }

    for (const [ipIdx, ipObj] of numericObjectEntries(connObj.WANIPConnection)) {
      const name =
        firstString(ipObj, ["Name", "X_HW_SERVICELIST", "ConnectionType"]) ||
        `WAN${connIdx}_IP${ipIdx}`;
      const ipv4 = firstString(ipObj, ["ExternalIPAddress"]);
      const status = firstString(ipObj, ["ConnectionStatus"]) || "Unknown";
      const macAddress = firstString(ipObj, ["MACAddress"]);
      const vlanId = firstNumber(ipObj, [
        "X_HW_VLAN",
        "X_ZTE-COM_VLANID",
        "VLANID",
      ]);
      const uptimeSeconds = firstNumber(ipObj, ["Uptime"]);
      interfaces.push({
        name,
        connectionType: firstString(ipObj, ["AddressingType"]) || "IPoE/DHCP",
        status,
        pppoeUsername: null,
        ipv4: ipv4 === "0.0.0.0" ? null : ipv4,
        ipv6: null,
        macAddress,
        vlanId,
        uptimeSeconds,
      });
    }
  }

  // TR-181 PPP.Interface fallback
  if (interfaces.length === 0) {
    const pppContainer = (doc.Device as any)?.PPP?.Interface;
    for (const [idx, pppObj] of numericObjectEntries(pppContainer)) {
      const username = firstString(pppObj, ["Username"]);
      const status = firstString(pppObj, ["Status"]) || "Unknown";
      const ipv4 = firstString(doc, [`Device.IP.Interface.${idx}.IPv4Address.1.IPAddress`]);
      interfaces.push({
        name: firstString(pppObj, ["Name", "Alias"]) || `PPP_${idx}`,
        connectionType: "PPPoE",
        status,
        pppoeUsername: username,
        ipv4: ipv4 === "0.0.0.0" ? null : ipv4,
        ipv6: null,
        macAddress: null,
        vlanId: null,
        uptimeSeconds: null,
      });
    }
  }

  // Prefer Internet/PPPoE interface with username or connected IP as primary WAN
  const primary =
    interfaces.find((item) => item.pppoeUsername && /connected|up/i.test(item.status)) ||
    interfaces.find((item) => item.pppoeUsername) ||
    interfaces.find((item) => /internet/i.test(item.name) && item.ipv4) ||
    interfaces.find((item) => item.ipv4) ||
    interfaces[0] ||
    null;

  const vpPppoe = firstString(doc, [
    "VirtualParameters.pppoeUsername",
    "VirtualParameters.PPPoEUsername",
    "VirtualParameters.pppoe_username",
  ]);
  const vpWanIp = firstString(doc, [
    "VirtualParameters.wanIp",
    "VirtualParameters.ExternalIPAddress",
    "VirtualParameters.pppoeIp",
  ]);
  const vpMac = firstString(doc, [
    "VirtualParameters.wanMac",
    "VirtualParameters.pppoeMac",
  ]);

  const gateway = firstString(doc, [
    "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.DefaultGateway",
    "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANPPPConnection.1.DefaultGateway",
    "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.DefaultGateway",
    "InternetGatewayDevice.Layer3Forwarding.DefaultConnectionService",
  ]);

  const dnsServers = firstString(doc, [
    "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANPPPConnection.1.DNSServers",
    "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.2.WANPPPConnection.1.DNSServers",
    "InternetGatewayDevice.WANDevice.1.WANConnectionDevice.1.WANIPConnection.1.DNSServers",
  ]);

  return {
    pppoeUsername: vpPppoe || primary?.pppoeUsername || null,
    connectionType: primary?.connectionType || (vpPppoe ? "PPPoE" : null),
    status: primary?.status || (vpWanIp ? "Connected" : null),
    ipv4: (vpWanIp && vpWanIp !== "0.0.0.0" ? vpWanIp : null) || primary?.ipv4 || null,
    ipv6: primary?.ipv6 || null,
    macAddress: vpMac || primary?.macAddress || null,
    vlanId: primary?.vlanId ?? null,
    gateway,
    dnsServers,
    uptimeSeconds: primary?.uptimeSeconds ?? null,
    interfaces,
  };
}

function inferBand(index: number, channelNum: number | null, standard: string | null, ssid: string): "2.4GHz" | "5GHz" | "WiFi" {
  if (channelNum !== null) {
    if (channelNum >= 36) return "5GHz";
    if (channelNum >= 1 && channelNum <= 14) return "2.4GHz";
  }
  if (standard && /ac|ax|a|5g/i.test(standard) && !/b|g/i.test(standard)) return "5GHz";
  if (/5g/i.test(ssid)) return "5GHz";
  if (index >= 5) return "5GHz";
  if (index >= 1 && index <= 4) return "2.4GHz";
  return "WiFi";
}

function extractSsids(doc: Record<string, unknown>): {
  ssids: CpeSsidInfo[];
  macSignalMap: Map<string, { band: "2.4GHz" | "5GHz" | "WiFi"; rssi: number | null }>;
} {
  const ssids: CpeSsidInfo[] = [];
  const macSignalMap = new Map<string, { band: "2.4GHz" | "5GHz" | "WiFi"; rssi: number | null }>();

  const wlanContainer = (doc.InternetGatewayDevice as any)?.LANDevice?.["1"]?.WLANConfiguration;
  for (const [idxStr, wlanObj] of numericObjectEntries(wlanContainer)) {
    const idx = Number(idxStr);
    const ssid = firstString(wlanObj, ["SSID"]);
    const enabled = firstBoolean(wlanObj, ["Enable", "Status"]) ?? false;
    if (!ssid && !enabled) continue;

    const channelNum = firstNumber(wlanObj, ["Channel"]);
    const autoChannel = firstBoolean(wlanObj, ["AutoChannelEnable"]);
    const standard = firstString(wlanObj, ["Standard", "OperatingFrequencyBand"]);
    const band = inferBand(idx, channelNum, standard, ssid || "");

    const assocEntries = numericObjectEntries(wlanObj.AssociatedDevice);
    for (const [, assocObj] of assocEntries) {
      const mac = firstString(assocObj, [
        "AssociatedDeviceMACAddress",
        "X_HW_MACAddress",
      ])?.toUpperCase();
      const rssi = firstNumber(assocObj, [
        "X_HW_RSSI",
        "X_ZTE-COM_RSSI",
        "X_CISCO_COM_RSSI",
        "X_CT-COM_RSSI",
        "SignalStrength",
      ]);
      if (mac) {
        macSignalMap.set(mac, { band, rssi });
      }
    }

    const totalAssoc = firstNumber(wlanObj, ["TotalAssociations"]) ?? assocEntries.length;
    const securityMode = firstString(wlanObj, [
      "BeaconType",
      "WPAEncryptionModes",
      "IEEE11iAuthenticationMode",
    ]);

    ssids.push({
      index: idx,
      band,
      ssid: ssid || `SSID-${idx}`,
      enabled,
      channel: channelNum !== null ? (autoChannel ? `Auto (${channelNum})` : String(channelNum)) : autoChannel ? "Auto" : null,
      standard,
      securityMode,
      associatedCount: Math.max(0, totalAssoc),
      bssid: firstString(wlanObj, ["BSSID"]),
    });
  }

  // TR-181 Device.WiFi.SSID fallback
  if (ssids.length === 0) {
    const wifiSsidContainer = (doc.Device as any)?.WiFi?.SSID;
    for (const [idxStr, ssidObj] of numericObjectEntries(wifiSsidContainer)) {
      const idx = Number(idxStr);
      const ssid = firstString(ssidObj, ["SSID"]);
      const enabled = firstBoolean(ssidObj, ["Enable", "Status"]) ?? false;
      if (!ssid && !enabled) continue;
      const band: "2.4GHz" | "5GHz" | "WiFi" = /5g/i.test(ssid || "") || idx > 1 ? "5GHz" : "2.4GHz";
      ssids.push({
        index: idx,
        band,
        ssid: ssid || `SSID-${idx}`,
        enabled,
        channel: firstString(doc, [`Device.WiFi.Radio.${idx}.Channel`]),
        standard: firstString(doc, [`Device.WiFi.Radio.${idx}.OperatingStandards`]),
        securityMode: firstString(doc, [`Device.WiFi.AccessPoint.${idx}.Security.ModeEnabled`]),
        associatedCount: firstNumber(doc, [`Device.WiFi.AccessPoint.${idx}.AssociatedDeviceNumberOfEntries`]) ?? 0,
        bssid: firstString(ssidObj, ["BSSID", "MACAddress"]),
      });
    }
  }

  return { ssids, macSignalMap };
}

function mapHostInterface(
  rawInterface: string | null,
  layer2: string | null,
  macSignal?: { band: "2.4GHz" | "5GHz" | "WiFi"; rssi: number | null }
): "WiFi 2.4GHz" | "WiFi 5GHz" | "WiFi" | "LAN" | "Lainnya" {
  if (macSignal) {
    if (macSignal.band === "5GHz") return "WiFi 5GHz";
    if (macSignal.band === "2.4GHz") return "WiFi 2.4GHz";
    return "WiFi";
  }
  const combined = `${rawInterface || ""} ${layer2 || ""}`.toLowerCase();
  if (combined.includes("wlanconfiguration.5") || combined.includes("wlan5") || combined.includes("5g")) {
    return "WiFi 5GHz";
  }
  if (combined.includes("wlanconfiguration.1") || combined.includes("wlan1") || combined.includes("2.4g")) {
    return "WiFi 2.4GHz";
  }
  if (combined.includes("802.11") || combined.includes("wifi") || combined.includes("wireless") || combined.includes("wlan")) {
    return "WiFi";
  }
  if (combined.includes("ethernet") || combined.includes("lan") || combined.includes("eth")) {
    return "LAN";
  }
  return "Lainnya";
}

function extractConnectedDevices(
  doc: Record<string, unknown>,
  macSignalMap: Map<string, { band: "2.4GHz" | "5GHz" | "WiFi"; rssi: number | null }>
): CpeConnectedDevice[] {
  const devices: CpeConnectedDevice[] = [];
  const seenMacs = new Set<string>();

  const hostsContainer =
    (doc.InternetGatewayDevice as any)?.LANDevice?.["1"]?.Hosts?.Host ??
    (doc.Device as any)?.Hosts?.Host;

  for (const [idxStr, hostObj] of numericObjectEntries(hostsContainer)) {
    const mac = firstString(hostObj, ["MACAddress", "PhysAddress"])?.toUpperCase() || null;
    const ip = firstString(hostObj, ["IPAddress"]) || null;
    if (!mac && !ip) continue;

    const active = firstBoolean(hostObj, ["Active"]) ?? true;
    const hostName =
      firstString(hostObj, ["HostName", "X_HW_HostName"]) ||
      (mac ? `Perangkat-${mac.slice(-5).replace(/:/g, "")}` : `Perangkat-${idxStr}`);

    const signalInfo = mac ? macSignalMap.get(mac) : undefined;
    const rssi =
      signalInfo?.rssi ??
      firstNumber(hostObj, ["X_HW_RSSI", "X_ZTE-COM_RSSI", "SignalStrength"]);

    const ifaceType = mapHostInterface(
      firstString(hostObj, ["InterfaceType"]),
      firstString(hostObj, ["Layer2Interface", "Layer1Interface"]),
      signalInfo
    );

    if (mac) seenMacs.add(mac);

    devices.push({
      hostName,
      ipAddress: ip,
      macAddress: mac,
      interfaceType: ifaceType,
      rssiDbm: rssi,
      active,
      leaseTimeRemaining: firstNumber(hostObj, ["LeaseTimeRemaining"]),
    });
  }

  // Include WiFi associated devices not listed in DHCP Hosts table (e.g. static IP / bridged AP)
  for (const [mac, info] of macSignalMap.entries()) {
    if (seenMacs.has(mac)) continue;
    devices.push({
      hostName: `Klien-WiFi-${mac.slice(-5).replace(/:/g, "")}`,
      ipAddress: null,
      macAddress: mac,
      interfaceType: info.band === "5GHz" ? "WiFi 5GHz" : info.band === "2.4GHz" ? "WiFi 2.4GHz" : "WiFi",
      rssiDbm: info.rssi,
      active: true,
      leaseTimeRemaining: null,
    });
  }

  // Sort active devices first, then WiFi/LAN
  return devices.sort((a, b) => Number(b.active) - Number(a.active));
}

export function normalizeGenieAcsDevice(rawDoc: Record<string, unknown>, nowMs = Date.now()): CpeDiagnosticDevice {
  const deviceIdObj = (rawDoc._deviceId && typeof rawDoc._deviceId === "object"
    ? (rawDoc._deviceId as Record<string, unknown>)
    : {}) as Record<string, unknown>;

  const deviceId = String(rawDoc._id || "");
  const serialNumber =
    firstString(rawDoc, [
      "_deviceId._SerialNumber",
      "InternetGatewayDevice.DeviceInfo.SerialNumber",
      "Device.DeviceInfo.SerialNumber",
    ]) || (typeof deviceIdObj._SerialNumber === "string" ? deviceIdObj._SerialNumber : null);

  const manufacturer =
    firstString(rawDoc, [
      "_deviceId._Manufacturer",
      "InternetGatewayDevice.DeviceInfo.Manufacturer",
      "Device.DeviceInfo.Manufacturer",
    ]) || (typeof deviceIdObj._Manufacturer === "string" ? deviceIdObj._Manufacturer : null);

  const productClass =
    firstString(rawDoc, [
      "_deviceId._ProductClass",
      "InternetGatewayDevice.DeviceInfo.ProductClass",
      "Device.DeviceInfo.ProductClass",
    ]) || (typeof deviceIdObj._ProductClass === "string" ? deviceIdObj._ProductClass : null);

  const model =
    firstString(rawDoc, [
      "InternetGatewayDevice.DeviceInfo.ModelName",
      "Device.DeviceInfo.ModelName",
    ]) || productClass;

  const softwareVersion = firstString(rawDoc, [
    "InternetGatewayDevice.DeviceInfo.SoftwareVersion",
    "Device.DeviceInfo.SoftwareVersion",
  ]);

  const hardwareVersion = firstString(rawDoc, [
    "InternetGatewayDevice.DeviceInfo.HardwareVersion",
    "Device.DeviceInfo.HardwareVersion",
  ]);

  const uptimeSeconds = firstNumber(rawDoc, [
    "InternetGatewayDevice.DeviceInfo.UpTime",
    "Device.DeviceInfo.UpTime",
  ]);

  const lastInformRaw = rawDoc._lastInform ? String(rawDoc._lastInform) : null;
  const lastInformMs = lastInformRaw ? Date.parse(lastInformRaw) : NaN;
  const lastInformAt = Number.isFinite(lastInformMs) ? new Date(lastInformMs).toISOString() : null;
  const online = Number.isFinite(lastInformMs) && nowMs - lastInformMs <= ONLINE_THRESHOLD_MS;

  const tags = Array.isArray(rawDoc._tags)
    ? rawDoc._tags.filter((t): t is string => typeof t === "string")
    : [];

  const optical = extractOptical(rawDoc);
  const wan = extractWan(rawDoc);
  const { ssids, macSignalMap } = extractSsids(rawDoc);
  const connectedDevices = extractConnectedDevices(rawDoc, macSignalMap);

  return {
    deviceId,
    serialNumber,
    manufacturer,
    model,
    productClass,
    softwareVersion,
    hardwareVersion,
    online,
    lastInformAt,
    uptimeSeconds,
    tags,
    optical,
    wan,
    ssids,
    connectedDevices,
    linkedTicket: null,
  };
}
