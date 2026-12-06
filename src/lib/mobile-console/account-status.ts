import { desc, inArray, and, eq, isNull, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { systemSettings, users } from "@/lib/db/schema";
import { availableApk, publishedApk } from "./apk";

export type AccountUpdateState =
  | "updated"
  | "in_progress"
  | "postponed"
  | "failed"
  | "outdated"
  | "never_connected";

export interface AccountAndroidStatus {
  userId: string;
  name: string;
  username: string | null;
  email: string;
  role: string;
  installedVersionCode: number | null;
  installedVersionName: string | null;
  targetVersionCode: number;
  targetVersionName: string;
  isUpToDate: boolean;
  state: AccountUpdateState;
  phase: string | null;
  phaseLabel: string;
  message: string | null;
  configVersion: number | null;
  lastSeenAt: string | null;
}

export interface TeamUpdateSummary {
  totalAccounts: number;
  updatedCount: number;
  outdatedCount: number;
  neverConnectedCount: number;
  targetVersionCode: number;
  targetVersionName: string;
  accounts: AccountAndroidStatus[];
}

const PHASE_LABELS: Record<string, string> = {
  offered: "Popup update tampil di HP",
  downloading: "Sedang mengunduh APK",
  verified: "APK terverifikasi, siap pasang",
  installing: "Menunggu konfirmasi pasang Android",
  installed: "Sudah update",
  failed: "Pemasangan gagal",
  cancelled: "Update ditunda (diarahkan ke Pengaturan)",
};

export async function getTeamAndroidUpdateStatus(): Promise<TeamUpdateSummary> {
  const [published, available] = await Promise.all([
    publishedApk().catch(() => null),
    availableApk().catch(() => null),
  ]);

  const targetVersionCode = published?.versionCode ?? available?.versionCode ?? 0;
  const targetVersionName = published?.versionName ?? available?.versionName ?? "";

  if (typeof db?.select !== "function") {
    return {
      totalAccounts: 0,
      updatedCount: 0,
      outdatedCount: 0,
      neverConnectedCount: 0,
      targetVersionCode,
      targetVersionName,
      accounts: [],
    };
  }

  const [staffRows, configRows, apkRows] = await Promise.all([
    db
      .select({
        id: users.id,
        name: users.name,
        username: users.username,
        email: users.email,
        role: users.role,
        lastLoginAt: users.lastLoginAt,
      })
      .from(users)
      .where(
        and(
          eq(users.isActive, true),
          isNull(users.deletedAt),
          inArray(users.role, ["agent", "noc", "admin", "owner"])
        )
      ),
    db
      .select({ key: systemSettings.key, value: systemSettings.value, updatedAt: systemSettings.updatedAt })
      .from(systemSettings)
      .where(like(systemSettings.key, "android_config_receipt:%"))
      .orderBy(desc(systemSettings.updatedAt))
      .limit(250),
    db
      .select({ key: systemSettings.key, value: systemSettings.value, updatedAt: systemSettings.updatedAt })
      .from(systemSettings)
      .where(like(systemSettings.key, "android_apk_receipt:%"))
      .orderBy(desc(systemSettings.updatedAt))
      .limit(250),
  ]);

  const configByUser = new Map<string, any>();
  for (const row of configRows) {
    const uid = row.key.replace("android_config_receipt:", "");
    if (!configByUser.has(uid) && row.value) {
      try {
        configByUser.set(uid, JSON.parse(row.value));
      } catch {
        // ignore malformed receipt
      }
    }
  }

  const apkByUser = new Map<string, any>();
  for (const row of apkRows) {
    const uid = row.key.replace("android_apk_receipt:", "");
    if (!apkByUser.has(uid) && row.value) {
      try {
        apkByUser.set(uid, JSON.parse(row.value));
      } catch {
        // ignore malformed receipt
      }
    }
  }

  const accounts: AccountAndroidStatus[] = staffRows.map((u) => {
    const cfg = configByUser.get(u.id);
    const apk = apkByUser.get(u.id);

    const cfgCode = typeof cfg?.appVersionCode === "number" ? cfg.appVersionCode : null;
    const apkInstalledCode = typeof apk?.installedVersionCode === "number" ? apk.installedVersionCode : null;

    let installedVersionCode: number | null = null;
    if (cfgCode !== null && apkInstalledCode !== null) {
      installedVersionCode = Math.max(cfgCode, apkInstalledCode);
    } else {
      installedVersionCode = cfgCode ?? apkInstalledCode;
    }

    const installedVersionName =
      installedVersionCode !== null
        ? installedVersionCode === targetVersionCode && targetVersionName
          ? targetVersionName
          : cfg?.appVersion || (apk?.phase === "installed" && apk?.versionCode === installedVersionCode ? targetVersionName : null)
        : null;

    const cfgTime = cfg?.appliedAt ? Date.parse(cfg.appliedAt) : 0;
    const apkTime = apk?.updatedAt ? Date.parse(apk.updatedAt) : 0;
    const lastMs = Math.max(cfgTime || 0, apkTime || 0);
    const lastSeenAt = lastMs > 0 ? new Date(lastMs).toISOString() : null;

    const currentRevisionMatches = Boolean(published?.revision && apk?.revision === published.revision);
    const phase: string | null = currentRevisionMatches ? (apk?.phase ?? null) : null;

    const isUpToDate = targetVersionCode > 0 && installedVersionCode !== null && installedVersionCode >= targetVersionCode;

    let state: AccountUpdateState;
    let phaseLabel: string;

    if (isUpToDate) {
      state = "updated";
      phaseLabel = `Sudah update (v${installedVersionName || targetVersionName})`;
    } else if (installedVersionCode === null) {
      state = "never_connected";
      phaseLabel = "Belum pernah login / terhubung di APK terbaru";
    } else if (phase === "downloading" || phase === "verified" || phase === "installing") {
      state = "in_progress";
      phaseLabel = PHASE_LABELS[phase] || phase;
    } else if (phase === "cancelled") {
      state = "postponed";
      phaseLabel = PHASE_LABELS.cancelled;
    } else if (phase === "failed") {
      state = "failed";
      phaseLabel = PHASE_LABELS.failed;
    } else {
      state = "outdated";
      phaseLabel = phase ? PHASE_LABELS[phase] || "Belum update" : "Belum update (menunggu buka app)";
    }

    return {
      userId: u.id,
      name: u.name,
      username: u.username,
      email: u.email,
      role: u.role,
      installedVersionCode,
      installedVersionName,
      targetVersionCode,
      targetVersionName,
      isUpToDate,
      state,
      phase,
      phaseLabel,
      message: currentRevisionMatches ? (apk?.message || null) : null,
      configVersion: typeof cfg?.version === "number" ? cfg.version : null,
      lastSeenAt,
    };
  });

  // Sort: outdated / postponed / failed first, then never_connected, then updated
  const priority: Record<AccountUpdateState, number> = {
    failed: 0,
    postponed: 1,
    in_progress: 2,
    outdated: 3,
    never_connected: 4,
    updated: 5,
  };
  accounts.sort((a, b) => {
    const pDiff = priority[a.state] - priority[b.state];
    if (pDiff !== 0) return pDiff;
    return a.name.localeCompare(b.name, "id");
  });

  const updatedCount = accounts.filter((a) => a.isUpToDate).length;
  const neverConnectedCount = accounts.filter((a) => a.state === "never_connected").length;
  const outdatedCount = accounts.length - updatedCount;

  return {
    totalAccounts: accounts.length,
    updatedCount,
    outdatedCount,
    neverConnectedCount,
    targetVersionCode,
    targetVersionName,
    accounts,
  };
}
