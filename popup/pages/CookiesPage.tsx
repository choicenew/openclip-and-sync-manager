import React, { useEffect, useState } from "react";

import { CookieImportDiffModal } from "~popup/components/CookieImportDiffModal";
import { getSettings, setSettings } from "~storage/settings";
import { runFullSync } from "~utils/sync/engine";
import {
  exportCookies,
  importCookies,
  mergeCookies,
  type SyncCookie,
} from "~utils/sync/handlers/cookies";

export const CookiesPage: React.FC = () => {
  const [cookiesList, setCookiesList] = useState<SyncCookie[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [toastMsg, setToastMsg] = useState("");
  const [maskedMap, setMaskedMap] = useState<Record<string, boolean>>({});

  // Diff 暂存对比 Modal 状态
  const [isDiffModalOpen, setIsDiffModalOpen] = useState(false);
  const [pendingImportedCookies, setPendingImportedCookies] = useState<SyncCookie[]>([]);

  // Cookie 配置与账号快照状态
  const [enableCookieSync, setEnableCookieSync] = useState(true);
  const [syncCookieDomains, setSyncCookieDomains] = useState("");
  const [filterAnalyticsCookies, setFilterAnalyticsCookies] = useState(true);

  interface CookieProfile {
    id: string;
    name: string;
    createdAt: string;
    cookies: SyncCookie[];
  }

  const [profiles, setProfiles] = useState<CookieProfile[]>([]);
  const [newProfileName, setNewProfileName] = useState("");

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 3000);
  };

  const loadData = async () => {
    setLoading(true);
    try {
      const [allCookies, appSettings] = await Promise.all([exportCookies(), getSettings()]);

      setCookiesList(allCookies);
      setEnableCookieSync(appSettings.enableCookieSync ?? true);
      setSyncCookieDomains(appSettings.syncCookieDomains || "");
      setFilterAnalyticsCookies(appSettings.filterAnalyticsCookies ?? true);

      if (typeof chrome !== "undefined" && chrome.storage?.local) {
        chrome.storage.local.get("openclip_cookie_profiles", (res) => {
          setProfiles(res.openclip_cookie_profiles || []);
        });
      }
    } catch (e) {
      console.warn("[CookiesPage] Failed to load cookies data:", e);
    }
    setLoading(false);
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleRunSync = async () => {
    setSyncing(true);
    await runFullSync();
    await loadData();
    setSyncing(false);
    showToast("已成功完成多端 Cookie 环境全量同步！");
  };

  const handleUpdateSettings = async (key: string, value: any) => {
    const current = await getSettings();
    const updated = { ...current, [key]: value };
    await setSettings(updated);
    if (key === "enableCookieSync") setEnableCookieSync(Boolean(value));
    if (key === "syncCookieDomains") setSyncCookieDomains(String(value));
    if (key === "filterAnalyticsCookies") setFilterAnalyticsCookies(Boolean(value));
    showToast("Cookie 同步配置已成功更新！");
  };

  const toggleMaskValue = (key: string) => {
    setMaskedMap((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleDeleteCookie = async (domain: string, name: string, path = "/") => {
    if (typeof chrome === "undefined" || !chrome.cookies) return;
    try {
      const scheme = domain.startsWith(".") ? "https" : "http";
      const host = domain.startsWith(".") ? domain.slice(1) : domain;
      const url = `${scheme}://${host}${path}`;

      await chrome.cookies.remove({ url, name });
      showToast(`已从浏览器删除 Cookie: ${name}`);
      await loadData();
    } catch (e) {
      console.warn("[CookiesPage] Delete cookie error:", e);
    }
  };

  const handleCopyDomainCookieHeader = (domainCookies: SyncCookie[]) => {
    const headerStr = domainCookies.map((c) => `${c.name}=${c.value}`).join("; ");
    navigator.clipboard.writeText(headerStr);
    showToast(`已复制该域名的 Request Cookie Header 字符串！`);
  };

  const handlePurgeAnalyticsCookies = async () => {
    if (typeof chrome === "undefined" || !chrome.cookies) return;
    const analyticsNames = ["_ga", "_gid", "_clck", "_gat", "_clsk", "hm_lvt", "hm_lpvt"];
    let purged = 0;

    for (const c of cookiesList) {
      if (analyticsNames.some((an) => c.name.toLowerCase().startsWith(an))) {
        try {
          const scheme = c.secure ? "https" : "http";
          const host = c.domain.startsWith(".") ? c.domain.slice(1) : c.domain;
          const url = `${scheme}://${host}${c.path || "/"}`;
          await chrome.cookies.remove({ url, name: c.name });
          purged++;
        } catch (e) {}
      }
    }

    showToast(`已自动清理 ${purged} 个无用分析跟踪类 Cookie (如 _ga, _gid)！`);
    await loadData();
  };

  const handleExportCookiesJson = () => {
    const jsonStr = JSON.stringify(cookiesList, null, 2);
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cookies-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`已成功导出 ${cookiesList.length} 条 Cookie 备份文件！`);
  };

  const handleImportCookiesJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      if (Array.isArray(json) && json.length > 0) {
        setPendingImportedCookies(json);
        setIsDiffModalOpen(true);
        showToast("已成功解析 Cookie 文件，请在对比面板中选择操作！");
      } else {
        showToast("Cookie 备份文件解析失败：文件需为标准 JSON 数组");
      }
    } catch (err) {
      console.warn("[CookiesPage] Import cookies error:", err);
      showToast("解析 Cookie 导入文件失败");
    }
  };

  const handleModalApplySelected = async (selectedCookies: SyncCookie[]) => {
    const count = await importCookies(selectedCookies);
    showToast(`已成功将 ${count} 条选中的 Cookie 融合注入至浏览器 Jar 库！`);
    await loadData();
  };

  const handleModalSaveAsProfile = async (profileName: string, cookies: SyncCookie[]) => {
    const newProfile: CookieProfile = {
      id: `profile_${Date.now()}`,
      name: profileName,
      createdAt: new Date().toISOString(),
      cookies,
    };
    const updated = [newProfile, ...profiles];
    setProfiles(updated);
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      await chrome.storage.local.set({ openclip_cookie_profiles: updated });
    }
    showToast(`已将 ${cookies.length} 条 Cookie 独立保存为全新账号快照：「${profileName}」！`);
  };

  const handleSaveCookieProfile = async () => {
    const name =
      newProfileName.trim() ||
      `账号环境快照 ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    const newProfile: CookieProfile = {
      id: `profile_${Date.now()}`,
      name,
      createdAt: new Date().toISOString(),
      cookies: cookiesList,
    };
    const updated = [newProfile, ...profiles];
    setProfiles(updated);
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      await chrome.storage.local.set({ openclip_cookie_profiles: updated });
    }
    setNewProfileName("");
    showToast(`已将当前 ${cookiesList.length} 条 Cookie 保存为账号环境快照：「${name}」！`);
  };

  const handleApplyProfile = async (profile: CookieProfile) => {
    const count = await importCookies(profile.cookies);
    showToast(`已成功一键无感切换至账号环境「${profile.name}」（注入了 ${count} 条 Cookie）！`);
    await loadData();
  };

  const handleDeleteProfile = async (id: string) => {
    const remaining = profiles.filter((p) => p.id !== id);
    setProfiles(remaining);
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      await chrome.storage.local.set({ openclip_cookie_profiles: remaining });
    }
    showToast("已成功删除账号快照");
  };

  // 按搜索词与域名过滤 Cookie 列表
  const filteredCookies = cookiesList.filter((c) => {
    if (filterAnalyticsCookies) {
      const isNoise = ["_ga", "_gid", "_clck"].some((an) => c.name.toLowerCase().startsWith(an));
      if (isNoise) return false;
    }

    if (syncCookieDomains.trim()) {
      const allowedDomains = syncCookieDomains
        .split(",")
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      const isAllowed = allowedDomains.some((ad) => c.domain.toLowerCase().includes(ad));
      if (!isAllowed) return false;
    }

    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      c.domain.toLowerCase().includes(q) ||
      c.name.toLowerCase().includes(q) ||
      c.value.toLowerCase().includes(q)
    );
  });

  // 按域名分组渲染卡片
  const groupCookiesByDomain = (list: SyncCookie[]) => {
    const map = new Map<string, SyncCookie[]>();
    for (const c of list) {
      const d = c.domain.trim();
      const existing = map.get(d) || [];
      existing.push(c);
      map.set(d, existing);
    }
    return Array.from(map.entries()).sort((a, b) => b[1].length - a[1].length);
  };

  const domainGroups = groupCookiesByDomain(filteredCookies);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        padding: "12px",
        height: "100%",
        overflow: "hidden",
        minHeight: 0,
      }}
    >
      {toastMsg && (
        <div
          className="native-card"
          style={{
            backgroundColor: "var(--primary-color)",
            color: "#fff",
            padding: "6px 12px",
            fontSize: "11px",
          }}
        >
          🔔 {toastMsg}
        </div>
      )}

      {/* 控制配置 Bar */}
      <div
        className="native-card flex-between"
        style={{ fontSize: "11px", gap: "10px", flexWrap: "wrap" }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <label
            style={{
              display: "flex",
              alignItems: "center",
              gap: "4px",
              cursor: "pointer",
              fontWeight: 600,
            }}
          >
            <input
              type="checkbox"
              checked={enableCookieSync}
              onChange={(e) => handleUpdateSettings("enableCookieSync", e.target.checked)}
            />
            <span>🌐 开启跨端 Cookie 环境无感同步</span>
          </label>

          <label style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={filterAnalyticsCookies}
              onChange={(e) => handleUpdateSettings("filterAnalyticsCookies", e.target.checked)}
            />
            <span>🧹 自动清洗分析跟踪 Cookie (_ga/_gid)</span>
          </label>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <label
            className="native-btn native-btn-sm native-btn-subtle"
            style={{ cursor: "pointer", display: "inline-flex", alignItems: "center" }}
          >
            📥 导入 Cookie 文件
            <input
              type="file"
              accept=".json"
              style={{ display: "none" }}
              onChange={handleImportCookiesJson}
            />
          </label>
          <button
            className="native-btn native-btn-sm native-btn-subtle"
            onClick={handleExportCookiesJson}
          >
            📄 导出备份
          </button>
          <button className="native-btn native-btn-sm" onClick={handlePurgeAnalyticsCookies}>
            🧼 清理垃圾
          </button>
          <button className="native-btn native-btn-sm" disabled={syncing} onClick={handleRunSync}>
            {syncing ? "同步中..." : "🔄 立即云同步"}
          </button>
        </div>
      </div>

      {/* 多账号环境切片与快照切换器 (解决账户A被账户B踢走/多账号覆盖冲突问题) */}
      <div
        className="native-card"
        style={{
          display: "flex",
          flexDirection: "column",
          gap: "6px",
          fontSize: "11px",
          backgroundColor: "rgba(79, 70, 229, 0.02)",
        }}
      >
        <div className="flex-between">
          <span style={{ fontWeight: 600, color: "var(--primary-color)" }}>
            🎭 账号多环境快照管理 (避免账户 A 与账户 B 登录态互相覆盖踢走)：
          </span>
          <div style={{ display: "flex", gap: "4px" }}>
            <input
              type="text"
              className="native-input"
              style={{ fontSize: "11px", padding: "2px 6px", width: "160px" }}
              placeholder="命名当前账号环境 (如 工作A/个人B)..."
              value={newProfileName}
              onChange={(e) => setNewProfileName(e.target.value)}
            />
            <button className="native-btn native-btn-sm" onClick={handleSaveCookieProfile}>
              💾 保存当前为环境快照
            </button>
          </div>
        </div>

        {profiles.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", marginTop: "2px" }}>
            {profiles.map((p) => (
              <div
                key={p.id}
                className="native-card-subtle flex-between"
                style={{ padding: "3px 8px", gap: "8px", border: "1px solid var(--primary-color)" }}
              >
                <span style={{ fontWeight: 600, color: "var(--text-main)" }}>
                  💼 {p.name} ({p.cookies.length} 条)
                </span>
                <div style={{ display: "flex", gap: "4px" }}>
                  <button
                    className="native-btn native-btn-sm"
                    style={{ padding: "1px 5px", fontSize: "10px" }}
                    onClick={() => handleApplyProfile(p)}
                  >
                    ⚡ 切换到此账号环境
                  </button>
                  <button
                    className="native-btn native-btn-sm"
                    style={{ backgroundColor: "#ef4444", padding: "1px 4px", fontSize: "10px" }}
                    onClick={() => handleDeleteProfile(p.id)}
                  >
                    🗑️
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 搜索与过滤列 Bar */}
      <div className="native-card flex-between" style={{ padding: "6px 10px", gap: "10px" }}>
        <input
          type="text"
          className="native-input flex-1"
          style={{ fontSize: "11px" }}
          placeholder="搜索 Cookie 域名、键名 (Name) 或内容..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div style={{ fontSize: "11px", color: "var(--text-dimmed)" }}>
          共有 <strong style={{ color: "var(--primary-color)" }}>{filteredCookies.length}</strong>{" "}
          条 Cookie ({domainGroups.length} 个域名)
        </div>
      </div>

      {/* 按域名展开的 Cookie 树形列表 */}
      <div
        style={{
          overflowY: "auto",
          flex: 1,
          display: "flex",
          flexDirection: "column",
          gap: "10px",
        }}
      >
        {domainGroups.map(([domain, cookies]) => (
          <div
            key={domain}
            className="native-card"
            style={{ padding: "8px 12px", display: "flex", flexDirection: "column", gap: "6px" }}
          >
            <div
              className="flex-between"
              style={{ borderBottom: "1px dashed var(--border-color)", paddingBottom: "4px" }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span className="native-badge native-badge-blue" style={{ fontSize: "11px" }}>
                  🌐 {domain}
                </span>
                <span style={{ fontSize: "11px", color: "var(--text-dimmed)" }}>
                  ({cookies.length} 个键值对)
                </span>
              </div>
              <div style={{ display: "flex", gap: "6px" }}>
                <button
                  className="native-btn native-btn-sm native-btn-subtle"
                  style={{ fontSize: "10px" }}
                  onClick={() => handleCopyDomainCookieHeader(cookies)}
                >
                  📋 复制 Header 字符串
                </button>
              </div>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              {cookies.map((c, idx) => {
                const cKey = `${c.domain}_${c.name}_${idx}`;
                const isMasked = maskedMap[cKey] !== true;

                return (
                  <div
                    key={cKey}
                    className="native-card-subtle flex-between"
                    style={{ padding: "4px 8px", fontSize: "11px", flexWrap: "wrap", gap: "6px" }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                        minWidth: "200px",
                      }}
                    >
                      <span style={{ fontWeight: 600, color: "var(--primary-color)" }}>
                        {c.name}
                      </span>
                      {c.secure && (
                        <span
                          className="native-badge native-badge-green"
                          style={{ fontSize: "9px" }}
                        >
                          🔒 HTTPS
                        </span>
                      )}
                      {c.httpOnly && (
                        <span
                          className="native-badge native-badge-purple"
                          style={{ fontSize: "9px" }}
                        >
                          🛡️ HttpOnly
                        </span>
                      )}
                    </div>

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "6px",
                        flex: 1,
                        overflow: "hidden",
                      }}
                    >
                      <span
                        style={{
                          fontFamily: "monospace",
                          fontSize: "10px",
                          color: "var(--text-main)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {isMasked ? "••••••••••••••••" : c.value}
                      </span>
                      <button
                        className="native-btn native-btn-sm native-btn-subtle"
                        style={{ padding: "1px 4px", fontSize: "10px" }}
                        onClick={() => toggleMaskValue(cKey)}
                      >
                        {isMasked ? "👁️ 显示" : "🙈 遮罩"}
                      </button>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                      <span style={{ fontSize: "10px", color: "var(--text-dimmed)" }}>
                        {c.expirationDate
                          ? `到期: ${new Date(c.expirationDate * 1000).toLocaleDateString()}`
                          : "会话级 (Session)"}
                      </span>
                      <button
                        className="native-btn native-btn-sm"
                        style={{ backgroundColor: "#ef4444", padding: "1px 4px", fontSize: "10px" }}
                        onClick={() => handleDeleteCookie(c.domain, c.name, c.path)}
                      >
                        🗑️
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Cookie 导入左右差异对比与手动融合 Modal */}
      <CookieImportDiffModal
        isOpen={isDiffModalOpen}
        onClose={() => setIsDiffModalOpen(false)}
        currentCookies={cookiesList}
        importedCookies={pendingImportedCookies}
        onApplySelected={handleModalApplySelected}
        onSaveAsProfile={handleModalSaveAsProfile}
      />
    </div>
  );
};
