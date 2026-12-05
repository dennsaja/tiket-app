import type { OpticalHealth } from "@/lib/genieacs/types";

export type OltVendorProfile =
  | "auto"
  | "zte_gpon"
  | "huawei_gpon"
  | "ctc_epon"
  | "vsol_epon"
  | "vsol_gpon"
  | "custom";

export type SnmpVersion = "2c" | "1";

export interface OltCustomOids {
  onuNameOid?: string;
  onuSnOid?: string;
  onuStatusOid?: string;
  onuRxPowerOid?: string;
  onuTxPowerOid?: string;
  oltRxPowerOid?: string;
  onuDistanceOid?: string;
}

export interface OltDeviceConfig {
  id: string;
  name: string;
  host: string;
  port: number;
  snmpVersion: SnmpVersion;
  community: string;
  vendor: OltVendorProfile;
  timeoutMs: number;
  enabled: boolean;
  customOids?: OltCustomOids;
  createdAt?: string;
  updatedAt?: string;
}

export interface OltPublicInfo {
  id: string;
  name: string;
  host: string;
  port: number;
  snmpVersion: SnmpVersion;
  vendor: OltVendorProfile;
  timeoutMs: number;
  enabled: boolean;
  communityConfigured: boolean;
  customOids?: OltCustomOids;
}

export interface OltSystemStatus {
  oltId: string;
  oltName: string;
  host: string;
  reachable: boolean;
  latencyMs: number;
  sysName: string | null;
  sysDescr: string | null;
  uptimeSeconds: number | null;
  detectedVendor: OltVendorProfile;
  onuCount: number;
  message: string;
}

export type OnuOperationalStatus = "online" | "los" | "dying_gasp" | "offline" | "unknown";

export interface OltOnuEntry {
  index: string;
  oltId: string;
  oltName: string;
  ponPort: string;
  onuId: string;
  name: string | null;
  serialNumber: string | null;
  macAddress: string | null;
  status: OnuOperationalStatus;
  statusRaw: string | null;
  rxPowerDbm: number | null;
  txPowerDbm: number | null;
  oltRxPowerDbm: number | null;
  distanceMeters: number | null;
  lastDownCause: string | null;
  health: OpticalHealth;
  healthLabel: string;
}

export interface OltLookupResponse {
  query: string;
  oltId: string;
  configured: boolean;
  olts: OltPublicInfo[];
  systemStatuses: OltSystemStatus[];
  onus: OltOnuEntry[];
  matchedHint?: string | null;
  checkedAt: string;
}
