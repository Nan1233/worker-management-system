import DisplayPreferences, { useDisplaySidebar } from "../components/system/DisplayPreferences";
import { useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { Bell, ClipboardPenLine, History, Home, LogOut, UserRound, Menu } from "lucide-react";
import { logout } from "../services/authService";
import { usePermissions } from "../hooks/usePermissions";
import { useNotificationBadge } from "../hooks/useNotificationBadge";
import { getStoredUser } from "../utils/authStorage";
import type { PermissionCode } from "../security/permissions";

type Item = {
  label: string;
  path: string;
  icon: typeof Bell;
  permission?: PermissionCode;
};

const navigationItems: Item[] = [
  { label: "Tổng quan", path: "/worker", icon: Home },
  { label: "Sản xuất", path: "/worker/process/select", icon: ClipboardPenLine, permission: "WORKER_ENTRY" },
  { label: "Lịch sử", path: "/worker/history", icon: History, permission: "WORKER_HISTORY" },
  { label: "Thông báo", path: "/worker/notifications", icon: Bell, permission: "NOTIFICATION_VIEW" },
  { label: "Cá nhân", path: "/worker/profile", icon: UserRound, permission: "PROFILE_VIEW" },
];

export default function WorkerLayout() {
  const navigate = useNavigate();
  const [sidebarCollapsed,setSidebarCollapsed]=useDisplaySidebar();
  const location = useLocation();
  const { can } = usePermissions();
  const { unreadCount } = useNotificationBadge(can("NOTIFICATION_VIEW"));
  const visibleItems = navigationItems.filter((item) => !item.permission || can(item.permission));
  const user = getStoredUser();
  const displayName = user?.full_name || "Công nhân";
  const initials = displayName.trim().split(/\s+/).slice(-2).map((part) => part[0]).join("").toUpperCase().slice(0, 2) || "KT";

  const active = (item: Item) => {
    if (item.path === "/worker") return location.pathname === "/worker";
    if (item.label === "Sản xuất") return location.pathname.startsWith("/worker/process/");
    return location.pathname === item.path || location.pathname.startsWith(`${item.path}/`);
  };

  const handleLogout = () => {
    void logout();
    navigate("/login", { replace: true });
  };

  return (
    <div className="worker-layout" data-sidebar-collapsed={sidebarCollapsed}>
      <aside className="worker-sidebar">
        <button className="worker-brand" type="button" onClick={() => navigate("/worker")}>
          <img src="/ktc-hanoi-logo.png" alt="KTC HANOI" className="worker-brand-logo" />
          <span>
            <strong>KTC HANOI</strong>
            <small>Công nhân</small>
          </span>
        </button>

        <nav className="worker-nav" aria-label="Điều hướng công nhân">
          {visibleItems.map((item) => {
            const Icon = item.icon;
            return (
              <button key={`${item.path}-${item.label}`} title={item.label} aria-label={item.label} type="button" className={active(item) ? "active" : ""} onClick={() => navigate(item.path)}>
                <Icon size={18} />
                <span>{item.label}</span>
                {item.icon === Bell && unreadCount > 0 && <b className="worker-badge">{unreadCount > 99 ? "99+" : unreadCount}</b>}
              </button>
            );
          })}
        </nav>

        <button className="worker-logout" aria-label="Đăng xuất" title="Đăng xuất" type="button" onClick={() => void handleLogout()}>
          <LogOut size={18} />
          <span>Đăng xuất</span>
        </button>
      </aside>

      <section className="worker-main">
        <header className="worker-header">
          <button type="button" className="worker-sidebar-toggle" aria-label={sidebarCollapsed?"Mở rộng sidebar":"Thu gọn sidebar"} aria-expanded={!sidebarCollapsed} onClick={()=>setSidebarCollapsed(v=>!v)}><Menu size={18}/></button>
          <button className="worker-header-brand" type="button" onClick={() => navigate("/worker")} aria-label="Về trang chủ"><img src="/ktc-hanoi-logo.png" alt="KTC HANOI" /></button>
          <div className="worker-header-spacer" /><DisplayPreferences />
          {can("NOTIFICATION_VIEW")&&<button type="button" className="worker-header-notification" onClick={() => navigate("/worker/notifications")} aria-label="Thông báo">
            <Bell size={20} />
            {unreadCount > 0 && <b className="worker-badge">{unreadCount > 99 ? "99+" : unreadCount}</b>}
          </button>}
          <button type="button" className="worker-header-user" onClick={() => navigate("/worker/profile")} aria-label={`Trang cá nhân của ${displayName}`}>
            <span className="worker-header-avatar">{initials}</span>
          </button>
        </header>
        <main className="worker-content"><Outlet /></main>
      </section>

      <nav className="worker-mobile-nav" aria-label="Điều hướng trên điện thoại">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          return (
            <button key={`mobile-${item.label}`} type="button" className={active(item) ? "active" : ""} onClick={() => navigate(item.path)}>
              <Icon size={19} />
              <span>{item.label}</span>
              {item.icon === Bell && unreadCount > 0 && <b className="worker-badge">{unreadCount > 99 ? "99+" : unreadCount}</b>}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
