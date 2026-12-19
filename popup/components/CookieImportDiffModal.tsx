import React, { useMemo, useState } from "react";

import type { SyncCookie } from "~utils/sync/handlers/cookies";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  currentCookies: SyncCookie[];
  importedCookies: SyncCookie[];
  onApplySelected: (cookies: SyncCookie[]) => Promise<void>;
  onSaveAsProfile: (profileName: string, cookies: SyncCookie[]) => Promise<void>;
}

export const CookieImportDiffModal: React.FC<Props> = ({
  isOpen,
  onClose,
  currentCookies,
  importedCookies,
  onApplySelected,
  onSaveAsProfile,
}) => {
  if (!isOpen) return null;

  const [profileName, setProfileName] = useState("");
  const [saving, setSaving] = useState(false);
  const [applying, setApplying] = useState(false);
  const [filterType, setFilterType] = useState<"all" | "diff" | "changed">("all");

  const getCookieKey = (c: SyncCookie) =>
    `${c.domain.trim().toLowerCase()}|${c.path || "/"}|${c.name.trim()}`;

  const currentMap = useMemo(() => {
    const map = new Map<string, SyncCookie>();
    for (const c of currentCookies) {
      map.set(getCookieKey(c), c);
    }
    return map;
  }, [currentCookies]);

  // 计算每一个导入 Cookie 与本地当前 Cookie 的差异 Diff 状态
  const diffItems = useMemo(() => {
    return importedCookies.map((c) => {
      const key = getCookieKey(c);
      const existing = currentMap.get(key);

      let status: "new" | "changed" | "identical" = "new";
      if (existing) {
        status = existing.value === c.value ? "identical" : "changed";
      }

      return {
        key,
        cookie: c,
        existing,
        status,
      };
    });
  }, [importedCookies, currentMap]);

  // 预勾选所有冲突/变更和新增项
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => {
    const set = new Set<string>();
    for (const item of diffItems) {
      if (item.status !== "identical") {
        set.add(item.key);
      }
    }
    return set.size > 0 ? set : new Set(diffItems.map((d) => d.key));
  });

  const toggleSelectKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedKeys.size === diffItems.length) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(diffItems.map((d) => d.key)));
    }
  };

  const handleSaveAsProfile = async () => {
    setSaving(true);
    const name =
      profileName.trim() ||
      `导入环境快照 (${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`;
    await onSaveAsProfile(name, importedCookies);
    setSaving(false);
    onClose();
  };

  const handleApplySelected = async () => {
    setApplying(true);
    const selectedCookies = diffItems
      .filter((item) => selectedKeys.has(item.key))
      .map((item) => item.cookie);

    await onApplySelected(selectedCookies);
    setApplying(false);
    onClose();
  };

  const filteredDiffItems = diffItems.filter((item) => {
    if (filterType === "changed") return item.status === "changed";
    if (filterType === "diff") return item.status !== "identical";
    return true;
  });

  const changedCount = diffItems.filter((d) => d.status === "changed").length;
  const newCount = diffItems.filter((d) => d.status === "new").length;

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        backgroundColor: "rgba(0, 0, 0, 0.55)",
        backdropFilter: "blur(4px)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 9999,
        padding: "16px",
      }}
      onClick={onClose}
    >
      <div
        className="native-card"
        style={{
          width: "660px",
          maxWidth: "100%",
          maxHeight: "90vh",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
          backgroundColor: "var(--bg-main)",
          boxShadow: "0 20px 25px -5px rgba(0, 0, 0, 0.3)",
          border: "1px solid var(--primary-color)",
          padding: "14px",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* 标题头部与警告提醒 */}
        <div
          className="flex-between"
          style={{ borderBottom: "1px solid var(--border-color)", paddingBottom: "8px" }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: "14px", color: "var(--primary-color)" }}>
              🔍 Cookie 导入差异对比与账号隔离工作台 (Diff Staging)
            </div>
            <div style={{ fontSize: "10px", color: "var(--text-dimmed)", marginTop: "2px" }}>
              导入包含 {importedCookies.length} 条 Cookie：新增{" "}
              <strong style={{ color: "#10b981" }}>{newCount}</strong> 项，变更冲突{" "}
              <strong style={{ color: "#f59e0b" }}>{changedCount}</strong> 项
            </div>
          </div>
          <button className="native-btn native-btn-sm native-btn-subtle" onClick={onClose}>
            ✕ 关闭
          </button>
        </div>

        {/* 分支选择栏 A：直接存为新账号环境快照 (不修改当前浏览器 Cookie) */}
        <div
          className="native-card-subtle"
          style={{
            padding: "8px 10px",
            backgroundColor: "rgba(79, 70, 229, 0.04)",
            border: "1px solid var(--primary-color)",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "10px",
          }}
        >
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 600, fontSize: "11px", color: "var(--primary-color)" }}>
              💾 选项 A：存为全新账号环境快照 (零冲刷风险，保持当前账号不被覆盖)
            </div>
            <div style={{ fontSize: "10px", color: "var(--text-dimmed)" }}>
              将导入文件独立保存为环境快照，需要时一键切换，绝不冲刷当前已登录的账号 A。
            </div>
          </div>
          <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
            <input
              type="text"
              className="native-input"
              style={{ fontSize: "11px", width: "160px", padding: "3px 6px" }}
              placeholder="指定快照名称 (如 工作A)..."
              value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
            />
            <button
              className="native-btn native-btn-sm"
              disabled={saving}
              onClick={handleSaveAsProfile}
            >
              {saving ? "保存中..." : "💾 存为快照"}
            </button>
          </div>
        </div>

        {/* 差异过滤器与选择控制 Bar */}
        <div className="flex-between" style={{ fontSize: "11px" }}>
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
                checked={selectedKeys.size === diffItems.length && diffItems.length > 0}
                onChange={toggleSelectAll}
                style={{ accentColor: "var(--primary-color)" }}
              />
              <span>
                全选对比项 ({selectedKeys.size}/{diffItems.length})
              </span>
            </label>

            <div style={{ display: "flex", gap: "4px", fontSize: "10px" }}>
              <button
                className={`native-btn native-btn-sm ${filterType === "all" ? "" : "native-btn-subtle"}`}
                style={{ padding: "2px 6px" }}
                onClick={() => setFilterType("all")}
              >
                全部 ({diffItems.length})
              </button>
              <button
                className={`native-btn native-btn-sm ${filterType === "diff" ? "" : "native-btn-subtle"}`}
                style={{ padding: "2px 6px" }}
                onClick={() => setFilterType("diff")}
              >
                仅看差异 ({newCount + changedCount})
              </button>
              <button
                className={`native-btn native-btn-sm ${filterType === "changed" ? "" : "native-btn-subtle"}`}
                style={{ padding: "2px 6px" }}
                onClick={() => setFilterType("changed")}
              >
                仅看冲突 ({changedCount})
              </button>
            </div>
          </div>

          <button
            className="native-btn native-btn-sm"
            style={{ backgroundColor: "#10b981" }}
            disabled={applying || selectedKeys.size === 0}
            onClick={handleApplySelected}
          >
            {applying ? "应用中..." : `⚡ 融合应用选中的 ${selectedKeys.size} 条 Cookie`}
          </button>
        </div>

        {/* 左右双栏对比与状态列表 (Left: 本地当前 Cookie, Right: 待导入 Cookie) */}
        <div
          style={{
            flex: 1,
            overflowY: "auto",
            display: "flex",
            flexDirection: "column",
            gap: "6px",
            minHeight: "180px",
          }}
        >
          {filteredDiffItems.map((item) => {
            const isChecked = selectedKeys.has(item.key);

            return (
              <div
                key={item.key}
                className="native-card-subtle"
                style={{
                  padding: "6px 10px",
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                  backgroundColor: isChecked ? "rgba(79, 70, 229, 0.04)" : undefined,
                  borderLeft:
                    item.status === "new"
                      ? "3px solid #10b981"
                      : item.status === "changed"
                        ? "3px solid #f59e0b"
                        : "3px solid var(--border-color)",
                }}
              >
                {/* 第一行：域名、名称、状态 Badge 与勾选框 */}
                <div className="flex-between">
                  <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onChange={() => toggleSelectKey(item.key)}
                      style={{ accentColor: "var(--primary-color)", cursor: "pointer" }}
                    />
                    <span className="native-badge native-badge-blue" style={{ fontSize: "10px" }}>
                      {item.cookie.domain}
                    </span>
                    <span
                      style={{ fontWeight: 600, fontSize: "11px", color: "var(--primary-color)" }}
                    >
                      {item.cookie.name}
                    </span>
                  </div>

                  <div>
                    {item.status === "new" && (
                      <span className="native-badge native-badge-green" style={{ fontSize: "9px" }}>
                        🟢 拟新增
                      </span>
                    )}
                    {item.status === "changed" && (
                      <span
                        className="native-badge native-badge-orange"
                        style={{ fontSize: "9px" }}
                      >
                        🟡 冲突/变更
                      </span>
                    )}
                    {item.status === "identical" && (
                      <span
                        className="native-badge"
                        style={{ fontSize: "9px", backgroundColor: "#e5e7eb" }}
                      >
                        ⚪ 完全一致
                      </span>
                    )}
                  </div>
                </div>

                {/* 第二行：左右值对比 (Left: 本地当前值, Right: 导入拟覆盖值) */}
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    gap: "8px",
                    fontSize: "10px",
                    fontFamily: "monospace",
                  }}
                >
                  <div
                    style={{
                      backgroundColor: "rgba(0,0,0,0.03)",
                      padding: "3px 6px",
                      borderRadius: "4px",
                    }}
                  >
                    <span style={{ color: "var(--text-dimmed)", display: "block" }}>
                      本端当前存储:
                    </span>
                    <span
                      style={{ color: item.existing ? "var(--text-main)" : "var(--text-dimmed)" }}
                    >
                      {item.existing ? item.existing.value.slice(0, 35) + "..." : "(无)"}
                    </span>
                  </div>

                  <div
                    style={{
                      backgroundColor:
                        item.status === "changed"
                          ? "rgba(245, 158, 11, 0.08)"
                          : "rgba(16, 185, 129, 0.08)",
                      padding: "3px 6px",
                      borderRadius: "4px",
                    }}
                  >
                    <span style={{ color: "var(--text-dimmed)", display: "block" }}>
                      导入拟应用:
                    </span>
                    <span
                      style={{
                        color: "var(--text-main)",
                        fontWeight: item.status !== "identical" ? 600 : 400,
                      }}
                    >
                      {item.cookie.value.slice(0, 35)}...
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
