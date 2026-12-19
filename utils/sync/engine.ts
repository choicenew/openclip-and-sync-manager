/**
 * utils/sync/engine.ts — v2.7.0 分模态独立文件 Sync Engine
 * 包含: 剪贴板 (clipboard.json)、书签 (bookmarks.json)、历史 (history.json)、
 *       会话 (sessions.json)、扩展 (extensions.json)、主控规则 (master_config.json)
 */

import { getSettings } from "~storage/settings";
import { getSyncedSessions, setSyncedSessions } from "~storage/syncedSessions";
import { getSyncSettings, setSyncStatus } from "~storage/syncSettings";
import { getLocalAsCloudData, saveCloudDataToLocal } from "~utils/db/core";

import {
  exportBookmarksTree,
  syncRemoteBookmarksToLocal,
  type SyncBookmark,
} from "./handlers/bookmarks";
import { exportCookies, importCookies, mergeCookies, type SyncCookie } from "./handlers/cookies";
import { exportExtensions, type SyncExtension } from "./handlers/extensions";
import { exportHistory, importHistory, type SyncHistoryItem } from "./handlers/history";
import { exportSession, type SyncSession } from "./handlers/sessions";
import { attachMasterLockToPushData, processMasterSlaveRulesOnPull } from "./masterSlave";
import { getActiveProvider, type CloudData } from "./provider";

export interface MultiModalSyncPayload extends CloudData {
  bookmarks?: SyncBookmark[];
  history?: SyncHistoryItem[];
  sessions?: SyncSession[];
  extensions?: SyncExtension[];
  cookies?: SyncCookie[];
  masterLock?: any;
}

/** 参考 SessionMesh (ref/screenshots)：防止本地变动写入触发 onChanged 回音循环的 Echo 抑制器 */
export class EchoSuppressor {
  private suppressedKeys = new Map<string, number>();

  /** 注册写入抑制 (在写入本地 Cookie/Storage/Tab 前调用) */
  suppress(key: string, ttlMs = 5000): void {
    this.suppressedKeys.set(key, Date.now() + ttlMs);
  }

  /** 判断该变动事件是否为本地写操作引发的回音，若是则过滤抑制 */
  shouldSuppress(key: string): boolean {
    const exp = this.suppressedKeys.get(key);
    if (!exp) return false;
    if (Date.now() > exp) {
      this.suppressedKeys.delete(key);
      return false;
    }
    return true;
  }
}

export const globalEchoSuppressor = new EchoSuppressor();

/** 多设备会话 Section 去重合并 (最长保留 30 天/1 个月历史，并按标签页内容指纹自动合并完全相同的历史快照) */
export function mergeSessions(
  localSessions: SyncSession[] = [],
  remoteSessions: SyncSession[] = [],
): SyncSession[] {
  const ONE_MONTH_MS = 30 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  const allSessions = [...remoteSessions, ...localSessions];

  // 用于按内容指纹去重（如果内容一模一样，保留最新时间戳的会话）
  const fingerprintMap = new Map<string, SyncSession>();

  for (const s of allSessions) {
    if (!s || !s.id || !Array.isArray(s.tabs) || s.tabs.length === 0) continue;

    // 检查保留时间，超过 30 天 (1 个月) 的历史会话自动清理淘汰
    if (s.savedAt) {
      const time = new Date(s.savedAt).getTime();
      if (!isNaN(time) && now - time > ONE_MONTH_MS) {
        continue;
      }
    }

    // 提取标签页 URL 签名生成独一无二的内容指纹
    const urls = s.tabs
      .map((t) => (t && t.url ? t.url.trim() : ""))
      .filter(Boolean)
      .sort()
      .join("|");
    const key = urls || s.id;

    const existing = fingerprintMap.get(key);
    if (!existing) {
      fingerprintMap.set(key, { ...s });
    } else {
      const existingTime = existing.savedAt ? new Date(existing.savedAt).getTime() : 0;
      const currentTime = s.savedAt ? new Date(s.savedAt).getTime() : 0;
      if (currentTime > existingTime) {
        fingerprintMap.set(key, { ...s });
      }
    }
  }

  const merged = Array.from(fingerprintMap.values());
  merged.sort((a, b) => new Date(b.savedAt || 0).getTime() - new Date(a.savedAt || 0).getTime());
  return merged.slice(0, 100);
}

/** 多设备书签树去重合并 (多设备 ID 数组累加，防止筛选丢项) */
export function mergeBookmarks(localBookmarks: any[] = [], remoteBookmarks: any[] = []): any[] {
  const map = new Map<string, any>();
  const getDevIds = (item: any): string[] => {
    if (Array.isArray(item.deviceIds) && item.deviceIds.length > 0) return item.deviceIds;
    if (item.deviceId) return [item.deviceId];
    return [];
  };

  for (const b of remoteBookmarks) {
    if (b && b.url) map.set(b.url, { ...b, deviceIds: getDevIds(b) });
  }
  for (const b of localBookmarks) {
    if (b && b.url) {
      const existing = map.get(b.url);
      const localDevs = getDevIds(b);
      const combinedDevs = existing
        ? Array.from(new Set([...getDevIds(existing), ...localDevs]))
        : localDevs;
      map.set(
        b.url,
        existing
          ? {
              ...existing,
              ...b,
              deviceId: existing.deviceId || b.deviceId,
              deviceName: existing.deviceName || b.deviceName,
              deviceIds: combinedDevs,
            }
          : { ...b, deviceIds: localDevs },
      );
    }
  }
  return Array.from(map.values());
}

/** 多设备浏览历史合并 (多设备 ID 数组累加，保证切到任一设备都能查看到) */
export function mergeHistory(
  localHistory: (SyncHistoryItem & {
    deviceId?: string;
    deviceName?: string;
    deviceIds?: string[];
  })[] = [],
  remoteHistory: (SyncHistoryItem & {
    deviceId?: string;
    deviceName?: string;
    deviceIds?: string[];
  })[] = [],
): (SyncHistoryItem & { deviceId?: string; deviceName?: string; deviceIds?: string[] })[] {
  const map = new Map<
    string,
    SyncHistoryItem & { deviceId?: string; deviceName?: string; deviceIds?: string[] }
  >();
  const getDevIds = (item: any): string[] => {
    if (Array.isArray(item.deviceIds) && item.deviceIds.length > 0) return item.deviceIds;
    if (item.deviceId) return [item.deviceId];
    return [];
  };

  for (const h of remoteHistory) {
    if (h && h.url) map.set(h.url, { ...h, deviceIds: getDevIds(h) });
  }
  for (const h of localHistory) {
    if (h && h.url) {
      const existing = map.get(h.url);
      const localDevs = getDevIds(h);
      if (existing) {
        const combinedDevs = Array.from(new Set([...getDevIds(existing), ...localDevs]));
        map.set(h.url, {
          ...existing,
          title: h.title || existing.title,
          lastVisitTime: Math.max(existing.lastVisitTime || 0, h.lastVisitTime || 0),
          visitCount: (existing.visitCount || 1) + (h.visitCount || 1),
          deviceId: existing.deviceId || h.deviceId,
          deviceName: existing.deviceName || h.deviceName,
          deviceIds: combinedDevs,
        });
      } else {
        map.set(h.url, { ...h, deviceIds: localDevs });
      }
    }
  }
  const merged = Array.from(map.values());
  merged.sort((a, b) => (b.lastVisitTime || 0) - (a.lastVisitTime || 0));
  return merged;
}

/** 多设备扩展列表合并 (多设备 ID 数组累加) */
export function mergeExtensions(
  localExts: SyncExtension[] = [],
  remoteExts: SyncExtension[] = [],
): SyncExtension[] {
  const map = new Map<string, any>();
  const getDevIds = (item: any): string[] => {
    if (Array.isArray(item.deviceIds) && item.deviceIds.length > 0) return item.deviceIds;
    if (item.deviceId) return [item.deviceId];
    return [];
  };

  for (const e of remoteExts) {
    if (e && e.id) map.set(e.id, { ...e, deviceIds: getDevIds(e) });
  }
  for (const e of localExts) {
    if (e && e.id) {
      const existing = map.get(e.id);
      const localDevs = getDevIds(e);
      const combinedDevs = existing
        ? Array.from(new Set([...getDevIds(existing), ...localDevs]))
        : localDevs;
      map.set(
        e.id,
        existing
          ? {
              ...existing,
              ...e,
              deviceId: existing.deviceId || (e as any).deviceId,
              deviceName: existing.deviceName || (e as any).deviceName,
              deviceIds: combinedDevs,
            }
          : { ...e, deviceIds: localDevs },
      );
    }
  }
  return Array.from(map.values()) as SyncExtension[];
}

/** 打包本地全模态同步数据 */
export async function getLocalMultiModalPayload(): Promise<MultiModalSyncPayload> {
  const [baseCloudData, syncSet, sysSettings, savedSessions] = await Promise.all([
    getLocalAsCloudData(),
    getSyncSettings(),
    getSettings(),
    getSyncedSessions(),
  ]);

  const deviceId = syncSet.deviceId || "local_device";
  const deviceName = syncSet.deviceName || "此设备";
  const modalities = sysSettings.syncModalities || {
    clipboard: true,
    bookmarks: true,
    sessions: true,
    history: true,
    extensions: true,
  };

  const [rawBookmarks, rawHistory, currentSession, rawExtensions, rawCookies] = await Promise.all([
    modalities.bookmarks ? exportBookmarksTree() : Promise.resolve([]),
    modalities.history ? exportHistory(30, 1000) : Promise.resolve([]),
    modalities.sessions
      ? exportSession(deviceId, deviceName)
      : Promise.resolve({ id: "", deviceId, deviceName, savedAt: "", tabs: [] }),
    modalities.extensions ? exportExtensions() : Promise.resolve([]),
    exportCookies(),
  ]);

  const bookmarks = rawBookmarks.map((b: any) => ({
    ...b,
    deviceId: b.deviceId || deviceId,
    deviceName: b.deviceName || deviceName,
  }));

  const history = rawHistory.map((h: any) => ({
    ...h,
    deviceId: (h as any).deviceId || deviceId,
    deviceName: (h as any).deviceName || deviceName,
  }));

  const extensions = rawExtensions.map((e: any) => ({
    ...e,
    deviceId: (e as any).deviceId || deviceId,
    deviceName: (e as any).deviceName || deviceName,
  }));

  const allLocalSessions =
    currentSession.tabs?.length > 0
      ? [currentSession, ...savedSessions.filter((s) => s.id !== "local_current")]
      : savedSessions.filter((s) => s.id !== "local_current");

  return {
    ...baseCloudData,
    entries: modalities.clipboard ? baseCloudData.entries : [],
    bookmarks,
    history,
    sessions: allLocalSessions,
    extensions,
  };
}

/** 根据具体 Provider 节点的许可开关与全局模态开关，进行严格的双向双重门控过滤 */
export function filterPayloadForProvider(
  payload: MultiModalSyncPayload,
  providerKey: "chrome" | "webdav" | "onedrive" | "googledrive" | "gist" | "s3" | "customRest",
  syncSettingsVal: any,
  globalModalities: {
    clipboard: boolean;
    bookmarks: boolean;
    sessions: boolean;
    history: boolean;
    extensions: boolean;
    cookies?: boolean;
  },
): MultiModalSyncPayload {
  const pMods = syncSettingsVal?.providerModalities?.[providerKey] || {
    clipboard: true,
    bookmarks: true,
    sessions: true,
    history: true,
    extensions: true,
    cookies: true,
  };

  const allowClipboard = globalModalities.clipboard && pMods.clipboard;
  const allowBookmarks = globalModalities.bookmarks && pMods.bookmarks;
  const allowSessions = globalModalities.sessions && pMods.sessions;
  const allowHistory = globalModalities.history && pMods.history;
  const allowExtensions = globalModalities.extensions && pMods.extensions;
  const allowCookies = globalModalities.cookies !== false && pMods.cookies !== false;

  return {
    ...payload,
    entries: allowClipboard ? payload.entries : [],
    bookmarks: allowBookmarks ? payload.bookmarks : [],
    sessions: allowSessions ? payload.sessions : [],
    history: allowHistory ? payload.history : [],
    extensions: allowExtensions ? payload.extensions : [],
    cookies: allowCookies ? payload.cookies : [],
  };
}

/** 执行 v2.7.0 分模态双向精细交错门控同步任务 */
export async function runFullSync(): Promise<{ success: boolean; message: string }> {
  const provider = await getActiveProvider();
  if (!provider || !(await provider.isAvailable())) {
    await setSyncStatus({ status: "idle", message: "未配置或未启用同步后端" });
    return { success: false, message: "未配置或未启用同步后端" };
  }

  await setSyncStatus({ status: "syncing", message: "全模态分文件双向门控同步中..." });

  try {
    const localPayload = await getLocalMultiModalPayload();
    const [sysSettings, syncSet] = await Promise.all([getSettings(), getSyncSettings()]);
    const modalities = sysSettings.syncModalities || {
      clipboard: true,
      bookmarks: true,
      sessions: true,
      history: true,
      extensions: true,
    };

    // 1. 拉取远程数据并应用主辅设备规则
    let remoteRaw: any = { entries: [], settings: [], devices: [] };
    try {
      remoteRaw = await provider.pull();
    } catch (e: any) {
      console.warn("[SyncEngine] Pull remote warning:", e);
    }

    const { processedEntries, masterState } = await processMasterSlaveRulesOnPull(remoteRaw);

    // 2. 多模态全局分类合并 (包含 Cookie 去重合并)
    const mergedSessions = mergeSessions(localPayload.sessions, remoteRaw.sessions);
    const mergedBookmarks = mergeBookmarks(localPayload.bookmarks, remoteRaw.bookmarks);
    const mergedHistory = mergeHistory(localPayload.history, remoteRaw.history);
    const mergedExtensions = mergeExtensions(localPayload.extensions, remoteRaw.extensions);
    const mergedCookies = mergeCookies(localPayload.cookies, remoteRaw.cookies);

    const mergedBase = {
      entries: [...processedEntries, ...(localPayload.entries || [])],
      settings: localPayload.settings || [],
      devices: localPayload.devices || [],
    };

    // 3. 构建全量多模态推送 payload，如果当前为主设备则附加主设备控制锁数据
    const rawPushPayload = await attachMasterLockToPushData({
      ...mergedBase,
      bookmarks: mergedBookmarks,
      history: mergedHistory,
      sessions: mergedSessions,
      extensions: mergedExtensions,
    });

    // 严格经过双向过滤网格：每个 Provider 独立的模态许可规则
    const pName = provider.name.toLowerCase();
    const providerKey = (
      pName.includes("chrome")
        ? "chrome"
        : pName.includes("webdav")
          ? "webdav"
          : pName.includes("onedrive")
            ? "onedrive"
            : pName.includes("google")
              ? "googledrive"
              : pName.includes("s3")
                ? "s3"
                : pName.includes("gist")
                  ? "gist"
                  : "customRest"
    ) as any;

    const pushPayload = filterPayloadForProvider(rawPushPayload, providerKey, syncSet, modalities);

    await provider.push(pushPayload);
    await saveCloudDataToLocal(mergedBase);

    // 4. 后台同步写回书签、会话、历史记录与 Cookie 到本机持久化存储区 (默认多账号隔离归档为设备 Profile)
    if (remoteRaw.cookies && remoteRaw.cookies.length > 0) {
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.get("openclip_cookie_profiles", async (res) => {
          const existingProfiles: any[] = res.openclip_cookie_profiles || [];
          const remoteDevName = remoteRaw.deviceName || "远端设备";
          const profileId = `profile_remote_${remoteRaw.deviceId || "peer"}`;

          const newProfile = {
            id: profileId,
            name: `💻 ${remoteDevName} 账号环境`,
            createdAt: new Date().toISOString(),
            cookies: remoteRaw.cookies,
          };

          const filtered = existingProfiles.filter((p) => p.id !== profileId);
          await chrome.storage.local.set({
            openclip_cookie_profiles: [newProfile, ...filtered],
          });
        });
      }
    }

    // 仅当用户主动开启“自动融合覆盖相同账号”时，才将合并后的 Cookie 写入本地浏览器 Jar 库
    if (mergedCookies.length > 0 && sysSettings.autoMergeCookies) {
      await importCookies(mergedCookies);
    }
    if (mergedSessions.length > 0 && modalities.sessions !== false) {
      await setSyncedSessions(mergedSessions);
    }
    if (mergedBookmarks.length > 0 && modalities.bookmarks !== false) {
      await syncRemoteBookmarksToLocal(mergedBookmarks);
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        await chrome.storage.local.set({ openclip_synced_bookmarks: mergedBookmarks });
      }
    }
    if (mergedHistory.length > 0 && modalities.history !== false) {
      // 仅当用户主动开启“写入 Chrome 原生历史”时才调用 importHistory(防污染 Chrome 当天历史)
      if (syncSet.importToBrowserHistory) {
        await importHistory(mergedHistory);
      }
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        await chrome.storage.local.set({ openclip_synced_history: mergedHistory });
      }
    }
    if (mergedExtensions.length > 0 && modalities.extensions !== false) {
      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        await chrome.storage.local.set({ openclip_synced_extensions: mergedExtensions });
      }
    }

    const statusMsg = masterState.isForcedAuxiliary
      ? "分模态同步完成 (受云端主设备规则约束)"
      : "v2.7.0 分模态 WebDAV 独立文件同步完成";

    await setSyncStatus({
      status: "success",
      lastSyncTime: Date.now(),
      message: statusMsg,
      itemCount: mergedBase.entries.length,
    });

    return { success: true, message: statusMsg };
  } catch (err: any) {
    const errorMsg = err?.message || "同步出现异常";
    await setSyncStatus({ status: "error", message: errorMsg });
    return { success: false, message: errorMsg };
  }
}
