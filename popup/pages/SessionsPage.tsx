import React, { useEffect, useState } from "react";

import { getSettings, setSettings } from "~storage/settings";
import {
  autoSaveSessionSnapshot,
  getSyncedSessions,
  setSyncedSessions as saveSyncedSessions,
  updateSessionLabel,
} from "~storage/syncedSessions";
import { getSyncSettings, setSyncSettings } from "~storage/syncSettings";
import { runFullSync } from "~utils/sync/engine";
import {
  exportCurrentTabs,
  openSessionTabs,
  type SyncSession,
  type SyncTab,
} from "~utils/sync/handlers/sessions";

interface Props {
  searchQuery?: string;
}

export const SessionsPage: React.FC<Props> = ({ searchQuery = "" }) => {
  const [syncedSessions, setSyncedSessionsState] = useState<SyncSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>("local_current");
  const [selectedTabUrls, setSelectedTabUrls] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [toastMsg, setToastMsg] = useState("");

  // 新建/手动重命名状态
  const [manualTitle, setManualTitle] = useState("");
  const [editingTitle, setEditTitle] = useState("");
  const [isEditingTitle, setIsEditingTitle] = useState(false);

  // 自动保存规则配置状态
  const [autoSaveIntervalMinutes, setAutoSaveIntervalMinutes] = useState(30);
  const [autoSaveOnStartup, setAutoSaveOnStartup] = useState(true);
  const [autoSaveOnShutdown, setAutoSaveOnShutdown] = useState(true);
  const [lazyLoading, setLazyLoading] = useState(true);

  // 数据模态通道许可：Tab Sessions 允许走哪些云节点
  const [allowedProviders, setAllowedProviders] = useState({
    chrome: true,
    webdav: true,
    onedrive: true,
    googledrive: true,
    gist: true,
    s3: true,
    customRest: true,
  });

  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(""), 3000);
  };

  const loadData = async () => {
    setLoading(true);
    const [tabs, syncSet, remoteSessions, appSettings] = await Promise.all([
      exportCurrentTabs(),
      getSyncSettings(),
      getSyncedSessions(),
      getSettings(),
    ]);

    const localSession: SyncSession = {
      id: "local_current",
      deviceId: syncSet.deviceId || "local",
      deviceName: `${syncSet.deviceName || "此电脑"} (本机当前视窗)`,
      savedAt: new Date().toISOString(),
      label: "当前活跃网页标签页",
      tabs,
    };

    const sessionMap = new Map<string, SyncSession>();
    sessionMap.set(localSession.id, localSession);
    for (const s of remoteSessions) {
      if (s && s.id && s.id !== "local_current" && s.tabs?.length > 0) {
        sessionMap.set(s.id, s);
      }
    }

    const sessionsList = Array.from(sessionMap.values());
    setSyncedSessionsState(sessionsList);

    setAutoSaveIntervalMinutes(appSettings.sessionAutoSaveIntervalMinutes ?? 30);
    setAutoSaveOnStartup(appSettings.sessionAutoSaveOnStartup ?? true);
    setAutoSaveOnShutdown(appSettings.sessionAutoSaveOnShutdown ?? true);

    const currentMods = syncSet.providerModalities || {};
    setAllowedProviders({
      chrome: currentMods.chrome?.sessions ?? true,
      webdav: currentMods.webdav?.sessions ?? true,
      onedrive: currentMods.onedrive?.sessions ?? true,
      googledrive: currentMods.googledrive?.sessions ?? true,
      gist: currentMods.gist?.sessions ?? true,
      s3: currentMods.s3?.sessions ?? true,
      customRest: currentMods.customRest?.sessions ?? true,
    });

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
  };

  const handleManualSaveSession = async () => {
    const title = manualTitle.trim() || "手动保存会话快照";
    await autoSaveSessionSnapshot(title);
    setManualTitle("");
    showToast(`已成功保存会话 Section 快照：「${title}」`);
    await loadData();
  };

  const handleDeleteSession = async (sessionId: string) => {
    if (sessionId === "local_current") return;
    const remaining = syncedSessions.filter((s) => s.id !== sessionId);
    setSyncedSessionsState(remaining);
    await saveSyncedSessions(remaining.filter((s) => s.id !== "local_current"));
    if (selectedSessionId === sessionId) {
      setSelectedSessionId("local_current");
    }
  };

  const handleSaveTitleEdit = async (sessionId: string) => {
    if (!editingTitle.trim()) return;
    await updateSessionLabel(sessionId, editingTitle.trim());
    setIsEditingTitle(false);
    await loadData();
  };

  const handleSaveTabGroupFromSession = async (
    groupTitle: string,
    groupColor: string,
    tabs: SyncTab[],
  ) => {
    if (typeof chrome === "undefined") return;
    try {
      const existing = await new Promise<any[]>((resolve) => {
        chrome.storage.local.get("openclip_permanently_saved_groups", (res) =>
          resolve(res.openclip_permanently_saved_groups || []),
        );
      });

      const newAsset = {
        id: `saved_asset_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: groupTitle,
        color: groupColor || "blue",
        collapsed: true,
        isClosed: true,
        sourceLabel: "从会话单独提取",
        tabs: tabs.map((t) => ({
          title: t.title || t.url || "",
          url: t.url || "",
          favIconUrl: t.favIconUrl,
        })),
      };

      await chrome.storage.local.set({
        openclip_permanently_saved_groups: [newAsset, ...existing],
      });
      showToast(`已将标签组「${groupTitle}」单独保存到 Tab Groups 资产库！`);
    } catch (e) {
      console.warn("[SessionsPage] Save tab group from session error:", e);
    }
  };

  const handleToggleAutoSaveRule = async (key: "interval" | "startup" | "shutdown", value: any) => {
    const current = await getSettings();
    const updated = { ...current };
    if (key === "interval") {
      updated.sessionAutoSaveIntervalMinutes = Number(value);
      setAutoSaveIntervalMinutes(Number(value));
    } else if (key === "startup") {
      updated.sessionAutoSaveOnStartup = Boolean(value);
      setAutoSaveOnStartup(Boolean(value));
    } else if (key === "shutdown") {
      updated.sessionAutoSaveOnShutdown = Boolean(value);
      setAutoSaveOnShutdown(Boolean(value));
    }
    await setSettings(updated);
  };

  const handleToggleProvider = async (providerKey: string, allowed: boolean) => {
    const s = await getSyncSettings();
    const updatedMods = { ...s.providerModalities };
    if (updatedMods[providerKey as keyof typeof updatedMods]) {
      updatedMods[providerKey as keyof typeof updatedMods] = {
        ...updatedMods[providerKey as keyof typeof updatedMods],
        sessions: allowed,
      };
    }
    await setSyncSettings({ providerModalities: updatedMods });
    setAllowedProviders((prev) => ({ ...prev, [providerKey]: allowed }));
  };

  const handleRestoreSession = async (tabs: SyncTab[], inNewWindow = true) => {
    await openSessionTabs(tabs, inNewWindow, lazyLoading);
  };

  const toggleSelectTabUrl = (url: string) => {
    setSelectedTabUrls((prev) => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  const toggleSelectAllTabs = (allTabs: SyncTab[]) => {
    if (selectedTabUrls.size === allTabs.length && allTabs.length > 0) {
      setSelectedTabUrls(new Set());
    } else {
      setSelectedTabUrls(new Set(allTabs.map((t) => t.url)));
    }
  };

  const handleBatchCopyTabUrls = () => {
    if (selectedTabUrls.size === 0) return;
    const text = Array.from(selectedTabUrls).join("\n");
    navigator.clipboard.writeText(text);
    showToast(`已批量复制 ${selectedTabUrls.size} 条标签页链接！`);
  };

  const handleBatchCopyTabTitlesAndUrls = (allTabs: SyncTab[]) => {
    if (selectedTabUrls.size === 0) return;
    const selectedList = allTabs.filter((t) => selectedTabUrls.has(t.url));
    const text = selectedList.map((t) => `${t.title || t.url}: ${t.url}`).join("\n");
    navigator.clipboard.writeText(text);
    showToast(`已批量复制 ${selectedList.length} 条标题与链接！`);
  };

  const handleBatchOpenSelectedTabs = () => {
    if (selectedTabUrls.size === 0) return;
    let opened = 0;
    selectedTabUrls.forEach((url) => {
      if (url && (url.startsWith("http://") || url.startsWith("https://"))) {
        chrome.tabs?.create({ url, active: false });
        opened++;
      }
    });
    showToast(`已批量在后台打开 ${opened} 个标签页！`);
  };

  const groupTabsByGroup = (tabs: SyncTab[]) => {
    const groupsMap = new Map<
      string,
      { title: string; color: string; collapsed: boolean; tabs: SyncTab[] }
    >();
    const ungroupedTabs: SyncTab[] = [];

    for (const t of tabs) {
      if (t.groupTitle) {
        const groupKey = `${t.groupTitle}_${t.groupColor || "blue"}`;
        const existing = groupsMap.get(groupKey) || {
          title: t.groupTitle,
          color: t.groupColor || "blue",
          collapsed: !!t.groupCollapsed,
          tabs: [],
        };
        existing.tabs.push(t);
        groupsMap.set(groupKey, existing);
      } else {
        ungroupedTabs.push(t);
      }
    }
    return { groupsMap: Array.from(groupsMap.values()), ungroupedTabs };
  };

  const groupTabsByWindowAndGroup = (tabs: SyncTab[]) => {
    const safeTabs = Array.isArray(tabs) ? tabs : [];
    const windowMap = new Map<number, SyncTab[]>();
    for (const t of safeTabs) {
      const wId = t.windowId || 1;
      const list = windowMap.get(wId) || [];
      list.push(t);
      windowMap.set(wId, list);
    }
    const result: {
      windowId: number;
      winTabs: SyncTab[];
      groupsMap: { title: string; color: string; collapsed: boolean; tabs: SyncTab[] }[];
      ungroupedTabs: SyncTab[];
    }[] = [];

    const sortedWindowIds = Array.from(windowMap.keys()).sort((a, b) => a - b);
    for (const wId of sortedWindowIds) {
      const winTabs = windowMap.get(wId)!;
      const { groupsMap, ungroupedTabs } = groupTabsByGroup(winTabs);
      result.push({ windowId: wId, winTabs, groupsMap, ungroupedTabs });
    }

    return result;
  };

  const filterSessions = (sessions: SyncSession[]) => {
    if (!searchQuery.trim()) return sessions;
    const q = searchQuery.toLowerCase();
    return sessions.filter((s) => {
      const sTabs = Array.isArray(s?.tabs) ? s.tabs : [];
      return (
        s.deviceName?.toLowerCase().includes(q) ||
        (s.label && s.label.toLowerCase().includes(q)) ||
        sTabs.some((t) => t.title?.toLowerCase().includes(q) || t.url?.toLowerCase().includes(q))
      );
    });
  };

  const visibleSessions = filterSessions(syncedSessions);
  const selectedSession =
    syncedSessions.find((s) => s.id === selectedSessionId) || syncedSessions[0];
  const selectedTabs = Array.isArray(selectedSession?.tabs) ? selectedSession.tabs : [];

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

      {/* 控流面板 B: 【数据视角】会话标签组允许同步走哪些云节点 */}
      <div
        className="native-card"
        style={{ borderColor: "var(--primary-color)", backgroundColor: "rgba(79, 70, 229, 0.02)" }}
      >
        <div style={{ fontWeight: 600, fontSize: "12px", marginBottom: "4px" }}>
          📡 【数据选途径】会话 Section 允许同步到的云端 Backend 节点：
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: "10px", fontSize: "11px" }}>
          {Object.entries(allowedProviders).map(([providerKey, allowed]) => (
            <label
              key={providerKey}
              style={{ display: "flex", alignItems: "center", gap: "4px", cursor: "pointer" }}
            >
              <input
                type="checkbox"
                checked={allowed}
                onChange={(e) => handleToggleProvider(providerKey, e.target.checked)}
              />
              <span style={{ textTransform: "capitalize" }}>{providerKey}</span>
            </label>
          ))}
        </div>
      </div>

      {/* 自动保存规则与快捷设置 Bar */}
      <div
        className="native-card flex-between"
        style={{ fontSize: "11px", gap: "10px", flexWrap: "wrap" }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ fontWeight: 600 }}>⏰ 自动保存规则：</span>
          <label style={{ display: "flex", alignItems: "center", gap: "3px", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={autoSaveOnStartup}
              onChange={(e) => handleToggleAutoSaveRule("startup", e.target.checked)}
            />
            <span>启动备份</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: "3px", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={autoSaveOnShutdown}
              onChange={(e) => handleToggleAutoSaveRule("shutdown", e.target.checked)}
            />
            <span>关闭备份</span>
          </label>
          <div style={{ display: "flex", alignItems: "center", gap: "3px" }}>
            <span>定时:</span>
            <select
              className="native-select"
              style={{ padding: "2px 4px", fontSize: "11px" }}
              value={autoSaveIntervalMinutes}
              onChange={(e) => handleToggleAutoSaveRule("interval", e.target.value)}
            >
              <option value={0}>关</option>
              <option value={15}>15 分钟</option>
              <option value={30}>30 分钟</option>
              <option value={60}>60 分钟</option>
            </select>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <label style={{ display: "flex", alignItems: "center", gap: "3px", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={lazyLoading}
              onChange={(e) => setLazyLoading(e.target.checked)}
            />
            <span>⚡ 标签页惰性挂起 (Tab Lazy Loading)</span>
          </label>
          <button className="native-btn native-btn-sm" disabled={syncing} onClick={handleRunSync}>
            {syncing ? "同步中..." : "🔄 云端同步"}
          </button>
        </div>
      </div>

      {/* TSM 左右双栏工作台布局 (Left: Timeline List, Right: Session Detail) */}
      <div style={{ display: "flex", gap: "12px", flex: 1, minHeight: 0, overflow: "hidden" }}>
        {/* 左侧：时间轴 Section 列表 */}
        <div
          className="native-card"
          style={{
            width: "260px",
            minWidth: "260px",
            flexShrink: 0,
            display: "flex",
            flexDirection: "column",
            gap: "8px",
            overflow: "hidden",
          }}
        >
          <div className="flex-between">
            <span style={{ fontWeight: 600, fontSize: "12px" }}>
              时间轴区段 ({visibleSessions.length})
            </span>
            <button className="native-btn native-btn-sm native-btn-subtle" onClick={loadData}>
              刷新
            </button>
          </div>

          <div style={{ display: "flex", gap: "4px" }}>
            <input
              type="text"
              className="native-input flex-1"
              style={{ fontSize: "11px", padding: "3px 6px" }}
              placeholder="命名新会话快照..."
              value={manualTitle}
              onChange={(e) => setManualTitle(e.target.value)}
            />
            <button className="native-btn native-btn-sm" onClick={handleManualSaveSession}>
              💾 保存
            </button>
          </div>

          <div
            style={{
              overflowY: "auto",
              flex: 1,
              display: "flex",
              flexDirection: "column",
              gap: "6px",
            }}
          >
            {visibleSessions.map((session) => {
              const isSelected = session.id === selectedSessionId;
              const isLocal = session.id === "local_current";
              const sTabs = Array.isArray(session?.tabs) ? session.tabs : [];
              const groupCount = new Set(sTabs.map((t) => t.groupTitle).filter(Boolean)).size;
              const winCount =
                session.windowsNumber || new Set(sTabs.map((t) => t.windowId || 1)).size;

              return (
                <div
                  key={session.id}
                  className="native-card-subtle"
                  style={{
                    cursor: "pointer",
                    borderLeft: isSelected
                      ? "4px solid var(--primary-color)"
                      : "1px solid var(--border-color)",
                    backgroundColor: isSelected ? "rgba(79, 70, 229, 0.08)" : undefined,
                  }}
                  onClick={() => setSelectedSessionId(session.id)}
                >
                  <div className="flex-between" style={{ marginBottom: "2px" }}>
                    <span
                      style={{
                        fontWeight: 600,
                        fontSize: "12px",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {session.label || session.deviceName}
                    </span>
                    {isLocal && <span className="native-badge native-badge-cyan">本机</span>}
                  </div>
                  <div
                    className="flex-between"
                    style={{ fontSize: "10px", color: "var(--text-dimmed)" }}
                  >
                    <span>
                      🪟 {winCount} 窗口 · {sTabs.length} 标签{" "}
                      {groupCount > 0 ? `(${groupCount}组)` : ""}
                    </span>
                    <span>
                      {session.savedAt
                        ? new Date(session.savedAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })
                        : "刚刚"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 右侧：选中会话的树形明细面板 (按窗口与标签组清晰层级展开) */}
        <div
          className="native-card"
          style={{
            flex: 1,
            minWidth: 0,
            display: "flex",
            flexDirection: "column",
            gap: "10px",
            overflow: "hidden",
          }}
        >
          {selectedSession ? (
            <>
              <div
                className="flex-between"
                style={{ borderBottom: "1px solid var(--border-color)", paddingBottom: "8px" }}
              >
                <div
                  style={{ display: "flex", alignItems: "center", gap: "8px", overflow: "hidden" }}
                >
                  {isEditingTitle ? (
                    <div style={{ display: "flex", gap: "4px" }}>
                      <input
                        type="text"
                        className="native-input"
                        value={editingTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                      />
                      <button
                        className="native-btn native-btn-sm"
                        onClick={() => handleSaveTitleEdit(selectedSession.id)}
                      >
                        保存
                      </button>
                    </div>
                  ) : (
                    <>
                      <span style={{ fontWeight: 700, fontSize: "14px" }}>
                        {selectedSession.label || selectedSession.deviceName}
                      </span>
                      <button
                        className="native-btn native-btn-sm native-btn-subtle"
                        style={{ padding: "2px 4px" }}
                        onClick={() => {
                          setIsEditingTitle(true);
                          setEditTitle(selectedSession.label || selectedSession.deviceName);
                        }}
                      >
                        ✏️ 重命名
                      </button>
                    </>
                  )}
                  <span className="native-badge native-badge-blue">
                    🏷️ {selectedSession.deviceName}
                  </span>
                </div>

                <div style={{ display: "flex", gap: "6px" }}>
                  <button
                    className="native-btn native-btn-sm"
                    onClick={() => handleRestoreSession(selectedTabs, true)}
                  >
                    □ 还原所有窗口 ({selectedTabs.length} 标签)
                  </button>
                  <button
                    className="native-btn native-btn-sm native-btn-subtle"
                    onClick={() => handleRestoreSession(selectedTabs, false)}
                  >
                    ➕ 追加当前窗口
                  </button>
                  {selectedSession.id !== "local_current" && (
                    <button
                      className="native-btn native-btn-sm"
                      style={{ backgroundColor: "#ef4444" }}
                      onClick={() => handleDeleteSession(selectedSession.id)}
                    >
                      🗑️ 删除
                    </button>
                  )}
                </div>
              </div>

              {/* 标签页多选与批量复制 Bar */}
              <div className="native-card-subtle flex-between" style={{ padding: "4px 8px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <label
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                      cursor: "pointer",
                      fontSize: "11px",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={
                        selectedTabs.length > 0 && selectedTabUrls.size === selectedTabs.length
                      }
                      onChange={() => toggleSelectAllTabs(selectedTabs)}
                      style={{
                        width: "16px",
                        height: "16px",
                        cursor: "pointer",
                        accentColor: "var(--primary-color)",
                      }}
                    />
                    <span>全选标签页</span>
                  </label>

                  <button
                    className="native-btn native-btn-sm native-btn-subtle"
                    disabled={selectedTabUrls.size === 0}
                    onClick={handleBatchCopyTabUrls}
                  >
                    📋 批量复制 URL
                  </button>
                  <button
                    className="native-btn native-btn-sm native-btn-subtle"
                    disabled={selectedTabUrls.size === 0}
                    onClick={() => handleBatchCopyTabTitlesAndUrls(selectedTabs)}
                  >
                    📄 复制标题+链接
                  </button>
                  <button
                    className="native-btn native-btn-sm native-btn-subtle"
                    disabled={selectedTabUrls.size === 0}
                    onClick={handleBatchOpenSelectedTabs}
                  >
                    🔗 批量打开 ({selectedTabUrls.size})
                  </button>
                </div>
                <div style={{ fontSize: "10px", color: "var(--text-dimmed)" }}>
                  已选 {selectedTabUrls.size} / 共 {selectedTabs.length} 标签
                </div>
              </div>

              <div
                style={{
                  overflowY: "auto",
                  flex: 1,
                  display: "flex",
                  flexDirection: "column",
                  gap: "10px",
                }}
              >
                {(() => {
                  const windowStructure = groupTabsByWindowAndGroup(selectedTabs);

                  return windowStructure.map((win) => (
                    <div
                      key={`win_${win.windowId}`}
                      className="native-card"
                      style={{
                        padding: "8px",
                        borderColor: "var(--primary-color)",
                        backgroundColor: "rgba(79, 70, 229, 0.02)",
                        display: "flex",
                        flexDirection: "column",
                        gap: "6px",
                      }}
                    >
                      <div
                        className="flex-between"
                        style={{
                          borderBottom: "1px dashed var(--border-color)",
                          paddingBottom: "4px",
                        }}
                      >
                        <span
                          style={{
                            fontWeight: 600,
                            fontSize: "12px",
                            color: "var(--primary-color)",
                          }}
                        >
                          🖥️ 窗口 #{win.windowId} ({win.winTabs.length} 个标签页)
                        </span>
                        <button
                          className="native-btn native-btn-sm native-btn-subtle"
                          style={{ fontSize: "11px", padding: "2px 6px" }}
                          onClick={() => handleRestoreSession(win.winTabs, true)}
                        >
                          🪟 仅恢复此窗口
                        </button>
                      </div>

                      {/* 嵌套编组的 Tab Group 块容器 */}
                      {win.groupsMap.map((g, gIdx) => (
                        <div
                          key={`win_${win.windowId}_group_${gIdx}`}
                          className="tab-group-container"
                          style={{
                            borderColor: `var(--native-badge-${g.color}, var(--primary-color))`,
                          }}
                        >
                          <div className="flex-between" style={{ marginBottom: "6px" }}>
                            <span className={`native-badge native-badge-${g.color}`}>
                              📁 {g.title} ({g.tabs.length} 标签)
                            </span>
                            <button
                              className="native-btn native-btn-sm"
                              onClick={() =>
                                handleSaveTabGroupFromSession(g.title, g.color, g.tabs)
                              }
                            >
                              💾 保存此 Tab Group 到资产库
                            </button>
                          </div>
                          <div
                            style={{
                              display: "flex",
                              flexDirection: "column",
                              gap: "4px",
                              paddingLeft: "8px",
                            }}
                          >
                            {g.tabs.map((t, tIdx) => {
                              const isSelected = selectedTabUrls.has(t.url);
                              return (
                                <div
                                  key={`g_tab_${tIdx}`}
                                  className="native-card-subtle flex-between"
                                  style={{
                                    padding: "4px 8px",
                                    backgroundColor: isSelected
                                      ? "rgba(79, 70, 229, 0.08)"
                                      : undefined,
                                  }}
                                >
                                  <div
                                    style={{
                                      display: "flex",
                                      alignItems: "center",
                                      gap: "6px",
                                      overflow: "hidden",
                                    }}
                                  >
                                    <input
                                      type="checkbox"
                                      checked={isSelected}
                                      onClick={(e) => e.stopPropagation()}
                                      onChange={() => toggleSelectTabUrl(t.url)}
                                      style={{
                                        width: "16px",
                                        height: "16px",
                                        cursor: "pointer",
                                        accentColor: "var(--primary-color)",
                                      }}
                                    />
                                    {t.favIconUrl ? (
                                      <img
                                        src={t.favIconUrl}
                                        alt=""
                                        style={{ width: "14px", height: "14px" }}
                                      />
                                    ) : (
                                      <span>🌐</span>
                                    )}
                                    <span
                                      style={{
                                        fontSize: "11px",
                                        whiteSpace: "nowrap",
                                        overflow: "hidden",
                                        textOverflow: "ellipsis",
                                      }}
                                    >
                                      {t.title}
                                    </span>
                                  </div>
                                  <span
                                    style={{
                                      fontSize: "10px",
                                      color: "var(--text-dimmed)",
                                      marginLeft: "8px",
                                    }}
                                  >
                                    {t.url.slice(0, 35)}...
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ))}

                      {/* 未编组普通 Tab 列表 */}
                      {win.ungroupedTabs.map((t, uIdx) => {
                        const isSelected = selectedTabUrls.has(t.url);
                        return (
                          <div
                            key={`win_${win.windowId}_ungrouped_${uIdx}`}
                            className="native-card-subtle flex-between"
                            style={{
                              padding: "4px 8px",
                              backgroundColor: isSelected ? "rgba(79, 70, 229, 0.08)" : undefined,
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "6px",
                                overflow: "hidden",
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={isSelected}
                                onClick={(e) => e.stopPropagation()}
                                onChange={() => toggleSelectTabUrl(t.url)}
                                style={{
                                  width: "16px",
                                  height: "16px",
                                  cursor: "pointer",
                                  accentColor: "var(--primary-color)",
                                }}
                              />
                              {t.favIconUrl ? (
                                <img
                                  src={t.favIconUrl}
                                  alt=""
                                  style={{ width: "14px", height: "14px" }}
                                />
                              ) : (
                                <span>🌐</span>
                              )}
                              <span
                                style={{
                                  fontSize: "11px",
                                  whiteSpace: "nowrap",
                                  overflow: "hidden",
                                  textOverflow: "ellipsis",
                                }}
                              >
                                {t.title}
                              </span>
                            </div>
                            <span
                              style={{
                                fontSize: "10px",
                                color: "var(--text-dimmed)",
                                marginLeft: "8px",
                              }}
                            >
                              {t.url.slice(0, 35)}...
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ));
                })()}
              </div>
            </>
          ) : (
            <div style={{ textAlign: "center", color: "var(--text-dimmed)", padding: "40px" }}>
              请在左侧选择要查看的会话 Section
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
