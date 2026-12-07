export type CpeSearchMode = "all" | "pppoe" | "wan" | "serial";

export type OpticalHealth = "good" | "warning" | "critical" | "unknown";

export interface CpeOpticalInfo {
  rxPowerDbm: number | null;
  txPowerDbm: number | null;
  oltRxPowerDbm: number | null;
  temperatureC: number | null;
  voltageV: number | null;
  biasCurrentMa: number | null;
  health: OpticalHealth;
  healthLabel: string;
}

export interface CpeWanInterface {
  path?: string;
  name: string;
  connectionType: string;
  status: string;
  pppoeUsername: string | null;
  ipv4: string | null;
  ipv6: string | null;
  macAddress: string | null;
  vlanId: number | null;
  uptimeSeconds: number | null;
}

export interface CpeWanInfo {
  pppoeUsername: string | null;
  connectionType: string | null;
  status: string | null;
  ipv4: string | null;
  ipv6: string | null;
  macAddress: string | null;
  vlanId: number | null;
  gateway: string | null;
  dnsServers: string | null;
  uptimeSeconds: number | null;
  interfaces: CpeWanInterface[];
}

export interface CpeSsidInfo {
  path?: string;
  index: number;
  band: "2.4GHz" | "5GHz" | "WiFi";
  ssid: string;
  enabled: boolean;
  channel: string | null;
  standard: string | null;
  securityMode: string | null;
  associatedCount: number;
  bssid: string | null;
}

export interface CpeConnectedDevice {
  hostName: string;
  ipAddress: string | null;
  macAddress: string | null;
  interfaceType: "WiFi 2.4GHz" | "WiFi 5GHz" | "WiFi" | "LAN" | "Lainnya";
  rssiDbm: number | null;
  active: boolean;
  leaseTimeRemaining: number | null;
}

export interface LinkedTicketSummary {
  id: string;
  ticketNumber: number;
  title: string;
  status: string;
  reporterName: string | null;
  reporterAddress: string | null;
  pppoeAccount: string | null;
  ontSerialNumber: string | null;
}

export interface CpeDiagnosticDevice {
  deviceId: string;
  serialNumber: string | null;
  manufacturer: string | null;
  model: string | null;
  productClass: string | null;
  softwareVersion: string | null;
  hardwareVersion: string | null;
  online: boolean;
  lastInformAt: string | null;
  uptimeSeconds: number | null;
  ponMode?: string | null;
  activeDevicesCount?: number | null;
  tags: string[];
  optical: CpeOpticalInfo;
  wan: CpeWanInfo;
  ssids: CpeSsidInfo[];
  connectedDevices: CpeConnectedDevice[];
  linkedTicket?: LinkedTicketSummary | null;
}

export interface GenieAcsConnectionStatus {
  configured: boolean;
  reachable: boolean;
  source: "genieacs" | "unconfigured";
  endpointMasked: string | null;
  message: string;
  checkedAt: string;
}

export interface CpeLookupResponse {
  query: string;
  mode: CpeSearchMode;
  connection: GenieAcsConnectionStatus;
  devices: CpeDiagnosticDevice[];
  matchedTickets: LinkedTicketSummary[];
}
