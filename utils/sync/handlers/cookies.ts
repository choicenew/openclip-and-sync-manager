/**
 * utils/sync/handlers/cookies.ts
 * 域名 Cookie 跨端备份、多环境部署与去中心化私有云同步模块
 * 参考 ref/screenshots (SessionMesh) 架构：支持 Cookie 安全提取、格式标准化与原子化平滑还原
 */

export interface SyncCookie {
  domain: string;
  name: string;
  value: string;
  path: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: "no_restriction" | "lax" | "strict" | "unspecified";
  expirationDate?: number;
  storeId?: string;
}

/** 导出当前浏览器存储的所有合法域名 Cookie（支持可配置的域名过滤与敏感数据过滤） */
export async function exportCookies(domainFilter?: string): Promise<SyncCookie[]> {
  if (typeof chrome === "undefined" || !chrome.cookies) return [];
  try {
    const searchDetails = domainFilter ? { domain: domainFilter } : {};
    const cookies = await chrome.cookies.getAll(searchDetails);

    return cookies
      .filter((c) => c.domain && c.name && !c.name.includes("session_id_temp"))
      .map((c) => ({
        domain: c.domain,
        name: c.name,
        value: c.value || "",
        path: c.path || "/",
        secure: !!c.secure,
        httpOnly: !!c.httpOnly,
        sameSite: c.sameSite as any,
        expirationDate: c.expirationDate,
        storeId: c.storeId,
      }));
  } catch (err) {
    console.warn("[CookiesHandler] Failed to export cookies:", err);
    return [];
  }
}

/** 批量安全还原并应用 Cookie 到浏览器 Jar 库 */
export async function importCookies(cookies: SyncCookie[]): Promise<number> {
  if (typeof chrome === "undefined" || !chrome.cookies) return 0;
  let count = 0;

  for (const c of cookies) {
    if (!c || !c.domain || !c.name) continue;
    try {
      const scheme = c.secure ? "https" : "http";
      const host = c.domain.startsWith(".") ? c.domain.slice(1) : c.domain;
      const url = `${scheme}://${host}${c.path || "/"}`;

      await chrome.cookies.set({
        url,
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path || "/",
        secure: c.secure,
        httpOnly: c.httpOnly,
        sameSite: c.sameSite,
        expirationDate: c.expirationDate,
      });
      count++;
    } catch (e) {
      console.warn("[CookiesHandler] Failed to apply cookie:", c.name, e);
    }
  }
  return count;
}

/** 跨设备多端 Cookie 去重合并 (保留过期时间更新或最新时间的值) */
export function mergeCookies(
  localCookies: SyncCookie[] = [],
  remoteCookies: SyncCookie[] = [],
): SyncCookie[] {
  const map = new Map<string, SyncCookie>();

  const getCookieKey = (c: SyncCookie) =>
    `${c.domain.trim().toLowerCase()}|${c.path || "/"}|${c.name.trim()}`;

  for (const c of remoteCookies) {
    if (c && c.domain && c.name) map.set(getCookieKey(c), c);
  }

  for (const c of localCookies) {
    if (c && c.domain && c.name) {
      const key = getCookieKey(c);
      const existing = map.get(key);

      if (!existing) {
        map.set(key, c);
      } else {
        // 保留到期时间较长的有效 Cookie
        const expA = existing.expirationDate || 0;
        const expB = c.expirationDate || 0;
        if (expB > expA) {
          map.set(key, c);
        }
      }
    }
  }

  return Array.from(map.values());
}
