import { useMemo, useState } from "react";
import { BriefcaseBusiness, BadgeCheck, LogOut, ShieldCheck, UserRound } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { logout } from "../../services/authService";
import { getStoredUser } from "../../utils/authStorage";
import ChangePasswordCard from "../../components/system/ChangePasswordCard";

const roleLabels: Record<string, string> = {
  admin: "Quản trị viên",
  admin_ops: "Quản trị vận hành",
  manager: "Quản lý",
  lead: "Tổ trưởng",
};

export default function ManagementProfile() {
  const navigate = useNavigate();
  const user = useMemo(() => getStoredUser(), []);
  const [loggingOut, setLoggingOut] = useState(false);
  const role = String(user?.role || "").toLowerCase();
  const roleLabel = roleLabels[role] || user?.role || "—";
  const displayName = user?.full_name || user?.username || "Người dùng";
  const initial = displayName.trim().charAt(0).toUpperCase() || "K";

  const fields = [
    { label: "Mã tài khoản", value: user?.id ? String(user.id) : "—", icon: UserRound },
    { label: "Tên đăng nhập", value: user?.username || "—", icon: ShieldCheck },
    { label: "Vai trò", value: roleLabel, icon: BriefcaseBusiness },
    { label: "Mã nhân viên", value: user?.worker_code || "—", icon: UserRound },
    { label: "Trạng thái", value: "Đang hoạt động", icon: BadgeCheck },
  ];

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
    } finally {
      navigate("/login", { replace: true });
    }
  };

  return (
    <section className="ktc-page">
      <header className="mb-3 sm:mb-4">
        <div className="text-[length:calc(var(--ktc-font-size,13px)_-_2px)] font-medium uppercase tracking-[0.08em] text-muted-foreground sm:text-xs">Tài khoản</div>
        <h1 className="my-1 text-[length:calc(var(--ktc-font-size,13px)_+_7px)] font-semibold leading-tight text-foreground sm:text-[length:calc(var(--ktc-font-size,13px)_+_9px)]">Hồ sơ cá nhân</h1>
        <p className="max-w-[34rem] text-[length:calc(var(--ktc-font-size,13px)_-_2px)] leading-[1.4] text-muted-foreground sm:text-[length:calc(var(--ktc-font-size,13px)_+_0px)]">Thông tin tài khoản và vai trò đang được sử dụng trong hệ thống KTC.</p>
      </header>

      <div className="overflow-hidden rounded-lg border border-border/70 bg-card shadow-sm">
        <div className="flex items-center gap-3 border-b border-border/60 bg-muted/20 px-3 py-3 sm:gap-4 sm:px-5 sm:py-4">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary sm:size-11">
            <span className="text-sm font-bold sm:text-base">{initial}</span>
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-[length:calc(var(--ktc-font-size,13px)_+_1px)] font-semibold leading-tight sm:text-base">{displayName}</h2>
            <p className="mt-0.5 text-[length:calc(var(--ktc-font-size,13px)_-_2px)] text-muted-foreground">{roleLabel}</p>
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-2 p-2.5 sm:grid-cols-2 sm:gap-3 sm:p-4">
          {fields.map(({ label, value, icon: Icon }) => (
            <div key={label} className="min-w-0 rounded-xl border border-border/60 bg-background/70 p-2.5 sm:p-3">
              <div className="flex min-w-0 items-start gap-2">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-muted/70 text-muted-foreground">
                  <Icon className="size-[13px]" />
                </span>
                <div className="min-w-0 flex-1">
                  <dt className="text-[length:calc(var(--ktc-font-size,13px)_-_2px)] font-medium leading-tight text-muted-foreground sm:text-[length:calc(var(--ktc-font-size,13px)_-_2px)]">{label}</dt>
                  <dd className="mt-1 break-words text-[length:calc(var(--ktc-font-size,13px)_-_2px)] font-semibold leading-tight text-foreground sm:text-xs">{value}</dd>
                </div>
              </div>
            </div>
          ))}
        </dl>
      </div>

      <ChangePasswordCard role={role} />

      <button
        type="button"
        onClick={() => void handleLogout()}
        disabled={loggingOut}
        className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-red-200 bg-white px-3 text-[length:calc(var(--ktc-font-size,13px)_-_2px)] font-semibold text-red-600 shadow-sm transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-60 sm:mt-4 sm:h-10"
      >
        <LogOut className="size-3.5" />
        <span>{loggingOut ? "Đang đăng xuất…" : "Đăng xuất"}</span>
      </button>
    </section>
  );
}
