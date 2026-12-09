import { statusText, processIds } from "../../utils/personnelDisplay";
import { PersonnelSearch, PersonnelLoadState, PersonnelDialog } from "../../components/common/PersonnelLayout";
import { PersonnelInput, PersonnelStatus } from "../../components/common/PersonnelFields";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Download,
  FileSpreadsheet,
  LogIn,
  LogOut,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import api from "../../services/api";
import { getActivities, type ActivityItem } from "../../services/systemService";
import { useToast } from "../../components/feedback/toastContext";
import { usePermissions } from "../../hooks/usePermissions";
import { getStoredUser } from "../../utils/authStorage";
import "./Workers.css";

type Person = {
  id: number;
  username: string;
  full_name: string;
  role: "manager" | "lead" | "worker";
  status: string;
  worker_code?: string | null;
  phone?: string | null;
  department?: string | null;
  position?: string | null;
  training_percent?: number;
  process_ids?: string | null;
  process_names?: string | null;
};

type MonthlyTT = { percent: number | null; hours: number; processBreakdown?: string };

type Process = { id: number; process_name: string; process_code?: string };

type FormState = {
  id?: number;
  role: "lead" | "worker";
  username: string;
  password: string;
  full_name: string;
  worker_code: string;
  phone: string;
  department: string;
  position: string;
  training_percent: string;
  process_ids: number[];
  status: "active" | "inactive";
};

const emptyForm: FormState = {
  role: "lead",
  username: "",
  password: "",
  full_name: "",
  worker_code: "",
  phone: "",
  department: "Sản xuất",
  position: "Tổ trưởng",
  training_percent: "100",
  process_ids: [],
  status: "active",
};

const roleText = (role: string) =>
  role === "lead" ? "Tổ trưởng" : role === "worker" ? "Công nhân" : "Quản lý";



const activityAction = (action: string) =>
  String(action || "").toUpperCase() === "LOGOUT" ? "Đăng xuất" : "Đăng nhập";

export default function Workers() {
  const { can } = usePermissions();
  const { showToast } = useToast();
  const canCreate = can("USER_CREATE");
  const canEdit = can("USER_EDIT");
  const isAdminOps = String(getStoredUser()?.role || "").toLowerCase() === "admin_ops";
  const isLead = String(getStoredUser()?.role || "").toLowerCase() === "lead";

  const [people, setPeople] = useState<Person[]>([]);
  const [monthlyTTByWorkerCode, setMonthlyTTByWorkerCode] = useState<Record<string, MonthlyTT>>({});
  const [processes, setProcesses] = useState<Process[]>([]);
  const processesRef = useRef(processes);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activityLoading, setActivityLoading] = useState(false);
  const [tab, setTab] = useState<"all" | "lead" | "worker" | "activity">("all");
  const [keyword, setKeyword] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "lead" | "worker">("all");
  const [processFilter, setProcessFilter] = useState("all");
  const [modal, setModal] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [promotingId, setPromotingId] = useState<number | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferMessage, setTransferMessage] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const personnelRequestSeqRef = useRef(0);
  const activityRequestSeqRef = useRef(0);
  const [loadError, setLoadError] = useState("");
  const [activityError, setActivityError] = useState("");
  const [formError, setFormError] = useState("");
  const [deactivatingId, setDeactivatingId] = useState<number | null>(null);
  const [transferError, setTransferError] = useState(false);
  const actionBusy = saving || transferBusy || promotingId !== null || deactivatingId !== null;

  const load = useCallback(async (refreshProcesses = true, background = false) => {
    const seq = ++personnelRequestSeqRef.current;
    if (!background) setLoading(true);
    setLoadError("");
    try {
      const [usersResponse, processesResponse] = await Promise.all([
        api.get("/users"), refreshProcesses || processesRef.current.length === 0 ? api.get("/users/options/processes") : Promise.resolve({ data: { data: processesRef.current } }),
      ]);
      if (seq !== personnelRequestSeqRef.current) return;
      if (!Array.isArray(usersResponse.data?.data) || !Array.isArray(processesResponse.data?.data)) throw new Error("Dữ liệu nhân sự hoặc công đoạn không hợp lệ.");
      setPeople(usersResponse.data.data);
      setProcesses(processesResponse.data.data);
      processesRef.current = processesResponse.data.data;
    } catch (e: any) {
      if (seq === personnelRequestSeqRef.current) setLoadError(e?.response?.data?.message || e?.message || "Không thể tải dữ liệu nhân sự");
    } finally {
      if (seq === personnelRequestSeqRef.current) setLoading(false);
    }
  }, []);

  const loadActivities = async () => {
    const seq = ++activityRequestSeqRef.current;
    setActivityLoading(true); setActivityError("");
    try {
      const rows = await getActivities({ limit: 100 });
      if (seq === activityRequestSeqRef.current) setActivities(rows.filter(row => ["LOGIN", "LOGOUT"].includes(String(row.action || "").toUpperCase())));
    } catch (e: any) {
      if (seq === activityRequestSeqRef.current) setActivityError(e?.response?.data?.message || "Không thể tải lịch sử đăng nhập/đăng xuất");
    } finally {
      if (seq === activityRequestSeqRef.current) setActivityLoading(false);
    }
  };

  useEffect(() => { void load(); return () => { personnelRequestSeqRef.current += 1; activityRequestSeqRef.current += 1; }; }, [load]);

  // Use process-scoped monthly ratios (total actual / total plan) where the
  // approved-report API provides them. Keep the legacy overall productivity
  // value only as a fallback for processes without an approved score policy.
  useEffect(() => {
    let alive = true;
    let monthlyRequestRunning = false;
    const loadMonthlyTT = async () => {
      if (!alive || monthlyRequestRunning || document.hidden) return;
      monthlyRequestRunning = true;
      const now = new Date();
      const dateTo = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
      const dateFrom = [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), "01"].join("-");
      try {
        const response = await api.get("/production/", {
          params: { date_from: dateFrom, date_to: dateTo, monthly_worker_summary: 1 },
        });
        if (!Array.isArray(response.data?.data)) throw new Error("Dữ liệu năng suất tháng không hợp lệ");
        const result: Record<string, MonthlyTT> = Object.create(null);
        for (const row of response.data.data) {
          const code = String(row.worker_code || "").trim();
          const hours = Number(row.hours);
          const percent = Number(row.percent);
          if (code && Number.isFinite(hours) && hours > 0 && Number.isFinite(percent) && percent >= 0) {
            result[code] = { percent, hours };
          }
        }
        const breakdowns = new Map<string, string[]>();
        const summaries = [
          ...(Array.isArray(response.data?.gc_monthly_summary) ? response.data.gc_monthly_summary : []),
          ...(Array.isArray(response.data?.mai_do_monthly_summary) ? response.data.mai_do_monthly_summary : []),
        ];
        const processNames: Record<string, string> = { GC: "GC", MAI: "Mài", DO: "Đo" };
        for (const row of summaries) {
          const code = String(row.worker_code || "").trim();
          const processCode = String(row.process_code || "").trim().toUpperCase();
          const percent = row.percent === null || row.percent === undefined || row.percent === "" ? Number.NaN : Number(row.percent);
          if (!code || !processNames[processCode] || !Number.isFinite(percent) || percent < 0) continue;
          const score = row.score === null || row.score === undefined || row.score === "" ? Number.NaN : Number(row.score);
          const suffix = Number.isFinite(score) ? ` (${score} điểm)` : "";
          const parts = breakdowns.get(code) || [];
          parts.push(`${processNames[processCode]} ${percent.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%${suffix}`);
          breakdowns.set(code, parts);
        }
        for (const [code, parts] of breakdowns) {
          result[code] = { percent: result[code]?.percent ?? null, hours: result[code]?.hours ?? 0, processBreakdown: parts.join(" · ") };
        }
        if (alive) setMonthlyTTByWorkerCode(result);
      } catch {
        // Preserve the last successful result on transient network failures.
      } finally {
        monthlyRequestRunning = false;
      }
    };
    const initialTimer = window.setTimeout(() => void loadMonthlyTT(), 1500);
    const timer = window.setInterval(() => void loadMonthlyTT(), 60_000);
    const onVisible = () => { if (!document.hidden) void loadMonthlyTT(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { alive = false; window.clearTimeout(initialTimer); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, []);
  useEffect(() => {
    if (tab === "activity") void loadActivities();
  }, [tab]);

  const leads = useMemo(() => people.filter((p) => p.role === "lead"), [people]);
  const workers = useMemo(() => people.filter((p) => p.role === "worker"), [people]);

  const filteredPeople = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    return people.filter((person) => {
      if (person.role === "manager") return false;
      if (tab === "lead" && person.role !== "lead") return false;
      if (tab === "worker" && person.role !== "worker") return false;
      if (roleFilter !== "all" && person.role !== roleFilter) return false;
      if (processFilter !== "all" && !processIds(person.process_ids).includes(Number(processFilter))) return false;
      if (!query) return true;
      return [
        person.username,
        person.full_name,
        person.worker_code,
        person.phone,
        person.process_names,
        person.department,
      ].join(" ").toLowerCase().includes(query);
    });
  }, [people, keyword, tab, roleFilter, processFilter]);

  const create = (role: "lead" | "worker") => {
    if (!canCreate || actionBusy || (isLead && role !== "worker")) return;
    setFormError("");
    setModal({ ...emptyForm, role, position: role === "worker" ? "Công nhân" : "Tổ trưởng" });
  };

  const edit = (person: Person) => {
    if (!canEdit || actionBusy || (isLead && person.role !== "worker")) return;
    setFormError("");
    setModal({
      id: person.id,
      role: person.role === "lead" ? "lead" : "worker",
      username: person.username || "",
      password: "",
      full_name: person.full_name || "",
      worker_code: person.worker_code || "",
      phone: person.phone || "",
      department: person.department || "Sản xuất",
      position: person.position || roleText(person.role),
      training_percent: String(person.training_percent ?? 100),
      process_ids: processIds(person.process_ids),
      status: person.status === "inactive" ? "inactive" : "active",
    });
  };

  const save = async () => {
    if (!modal || actionBusy) return;
    if (!modal.full_name.trim() || !modal.username.trim()) { setFormError("Vui lòng nhập họ tên và tên đăng nhập."); return; }
    if (modal.role === "lead" && !modal.id && !modal.password.trim()) { setFormError("Tổ trưởng mới cần mật khẩu."); return; }
    if (modal.role === "worker") {
      if (!modal.worker_code.trim()) { setFormError("Vui lòng nhập mã công nhân."); return; }
      const percentage = Number(modal.training_percent);
      if (!modal.training_percent.trim() || !Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
        setFormError("% học việc phải từ 0 đến 100."); return;
      }
    }
    if (!(isAdminOps && modal.id) && modal.process_ids.length === 0) { setFormError("Vui lòng chọn ít nhất một công đoạn."); return; }
    setFormError("");
    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        username: modal.username.trim(),
        full_name: modal.full_name.trim(),
        status: modal.status,
      };
      // Existing process assignments may include scopes this admin_ops account
      // does not manage. Do not submit a replacement list when editing users.
      if (!(isAdminOps && modal.id)) body.process_ids = modal.process_ids;
      if (modal.password) body.password = modal.password;
      if (modal.role === "worker") {
        Object.assign(body, {
          worker_code: modal.worker_code,
          phone: modal.phone,
          department: modal.department,
          position: modal.position,
          training_percent: Number(modal.training_percent),
        });
      }
      if (modal.id) await api.put(`/users/${modal.id}`, body);
      else {
        body.role = modal.role;
        body.password = modal.role === "worker" ? crypto.randomUUID() : modal.password;
        await api.post("/users", body);
      }
      showToast(modal.id ? "Đã cập nhật nhân sự" : "Đã thêm nhân sự", "success");
      setModal(null);
      // Only release the create form after the server confirms the write.
      // Reconcile the list in the background; retain existing behavior for edits/other roles.
      if (!modal.id && modal.role === "worker") void load(false, true);
      else await load(false);
    } catch (error: any) {
      const message = error?.response?.data?.message || "Không thể lưu nhân sự";
      setFormError(message);
      showToast(message, "error");
    } finally {
      setSaving(false);
    }
  };

  const promoteWorkerToLead = async (person: Person) => {
    if (!canEdit || isLead || person.role !== "worker" || actionBusy) return;
    if (!window.confirm(`Nâng ${person.full_name || person.username} lên Tổ trưởng?\n\nGiữ nguyên tài khoản, lịch sử báo cáo và toàn bộ công đoạn hiện tại.`)) return;
    setPromotingId(person.id);
    try {
      const response = await api.post(`/users/${person.id}/promote-lead`);
      const initialPassword = String(response.data?.data?.initial_password || "");
      showToast(response.data?.message || "Đã nâng lên Tổ trưởng", "success");
      if (initialPassword) window.alert(`Mật khẩu khởi tạo (chỉ hiển thị lần này):\\n\\n${initialPassword}\\n\\nHãy gửi mật khẩu này cho người được nâng và yêu cầu đổi mật khẩu ngay sau khi đăng nhập.`);
      setModal(null);
      await load();
    } catch (error: any) {
      showToast(error?.response?.data?.message || "Không thể nâng công nhân lên Tổ trưởng", "error");
    } finally {
      setPromotingId(null);
    }
  };

  const remove = async (person: Person) => {
    if (!canEdit || (isLead && person.role !== "worker") || actionBusy || !window.confirm(`Ngừng hoạt động tài khoản ${roleText(person.role)} ${person.full_name}? Tài khoản có thể được mở lại sau.`)) return;
    setDeactivatingId(person.id);
    try {
      await api.put(`/users/${person.id}`, { status: "inactive" });
      showToast("Đã chuyển nhân sự sang Ngừng hoạt động", "success");
      await load();
    } catch (error: any) {
      showToast(error?.response?.data?.message || "Không thể ngừng hoạt động tài khoản", "error");
    } finally { setDeactivatingId(null); }
  };

  const exportExcel = async () => {
    if (actionBusy) return;
    setTransferBusy(true); setTransferError(false);
    setTransferMessage("");
    try {
      const response = await api.get("/users/export/excel", { responseType: "blob" });
      const blob = new Blob([response.data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `KTC_NhanSu_${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setTransferMessage("Đã xuất dữ liệu nhân sự.");
    } catch (error: any) {
      let message = "Không thể xuất Excel nhân sự.";
      const data = error?.response?.data;
      if (data instanceof Blob) {
        try {
          const parsed = JSON.parse(await data.text());
          message = parsed?.message || parsed?.error || message;
        } catch {
          if (data.size > 0) message = "Máy chủ trả về lỗi khi tạo file Excel. Vui lòng thử lại hoặc kiểm tra log backend.";
        }
      } else if (data?.message) {
        message = data.message;
      }
      setTransferError(true);
      setTransferMessage(message);
    } finally {
      setTransferBusy(false);
    }
  };

  const handleImportFile = async (file: File | null) => {
    if (!file || actionBusy) return;
    if (!/\.xlsx$/i.test(file.name)) {
      setTransferError(true);
      setTransferMessage("Chỉ hỗ trợ file Excel .xlsx.");
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setTransferBusy(true); setTransferError(false);
    setTransferMessage("");
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error || new Error("Không đọc được file"));
        reader.readAsDataURL(file);
      });
      const response = await api.post("/users/import/excel", { file_base64: base64 });
      setTransferMessage(response.data?.message || "Đã nhập Excel nhân sự.");
      await load();
    } catch (error: any) {
      const data = error?.response?.data;
      setTransferError(true);
      setTransferMessage(data?.errors?.length ? `${data.message || "File không hợp lệ"} ${data.errors.slice(0, 2).join("; ")}` : data?.message || "Không thể nhập Excel nhân sự.");
    } finally {
      setTransferBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  return (
    <section className="personnel-page manager-page">
      <header className="personnel-header">
        <div>
          <h1>Nhân sự</h1>
          <p>Quản lý tổ trưởng, công nhân và phân công công đoạn</p>
        </div>
        {canCreate && (
          <div className="personnel-header-actions">
            {!isLead && <button className="personnel-primary" onClick={() => create("lead")}><Plus size={15} /> Tổ trưởng</button>}
            <button className="personnel-secondary" onClick={() => create("worker")}><Plus size={15} /> Công nhân</button>
          </div>
        )}
      </header>

      <nav className="personnel-tabs" aria-label="Danh mục nhân sự">
        <button className={tab === "all" ? "active" : ""} onClick={() => { setTab("all"); setRoleFilter("all"); }}>Tất cả ({leads.length + workers.length})</button>
        <button className={tab === "lead" ? "active" : ""} onClick={() => { setTab("lead"); setRoleFilter("lead"); }}>Tổ trưởng ({leads.length})</button>
        <button className={tab === "worker" ? "active" : ""} onClick={() => { setTab("worker"); setRoleFilter("worker"); }}>Công nhân ({workers.length})</button>
        <button className={tab === "activity" ? "active" : ""} onClick={() => setTab("activity")}>Lịch sử</button>
      </nav>

      {tab !== "activity" ? (
        <>
          <div className="personnel-summary">
            <span><Users size={15} /> <b>{leads.length + workers.length}</b> nhân sự</span>
            <i />
            <span>{workers.length} công nhân</span>
            <i />
            <span>{leads.length} tổ trưởng</span>
            <i />
            <span>{processes.length} công đoạn</span>
          </div>

          <div className="personnel-toolbar">
            <button type="button" className="personnel-secondary personnel-refresh" disabled={loading || actionBusy} onClick={() => void load()}>Làm mới</button>
            <PersonnelSearch variant="manager" value={keyword} onChange={setKeyword} />
            <select aria-label="Lọc vai trò" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value as "all" | "lead" | "worker")}>
              <option value="all">Tất cả vai trò</option>
              <option value="lead">Tổ trưởng</option>
              <option value="worker">Công nhân</option>
            </select>
            <select aria-label="Lọc công đoạn" value={processFilter} onChange={(e) => setProcessFilter(e.target.value)}>
              <option value="all">Tất cả công đoạn</option>
              {processes.map((process) => <option key={process.id} value={process.id}>{process.process_name}</option>)}
            </select>
            <button className="personnel-secondary" disabled={transferBusy} onClick={() => void exportExcel()}><Download size={15} /> Xuất Excel</button>
            {canCreate && !isAdminOps && !isLead && <button className="personnel-primary" disabled={transferBusy} onClick={() => fileInputRef.current?.click()}><Upload size={15} /> Nhập Excel</button>}
            <input ref={fileInputRef} type="file" accept=".xlsx" hidden onChange={(e) => void handleImportFile(e.target.files?.[0] || null)} />
          </div>

          {transferMessage && <div role={transferError ? "alert" : "status"} className={`personnel-transfer-message ${transferError ? "error" : "success"}`}><FileSpreadsheet size={14} /> {transferMessage}</div>}

          {loading ? <PersonnelLoadState variant="manager" loading message="Đang tải dữ liệu nhân sự..." /> : loadError ? <PersonnelLoadState variant="manager" loading={false} message={loadError} onRetry={() => void load()} /> : <section className="personnel-card personnel-directory-card">
            <div className="card-head"><div><h2>{tab === "lead" ? `Tổ trưởng (${filteredPeople.length})` : tab === "worker" ? `Công nhân (${filteredPeople.length})` : `Danh sách nhân sự (${filteredPeople.length})`}</h2><p>Danh sách được phân quyền theo các công đoạn quản lý phụ trách</p></div></div>
            <PersonTable rows={filteredPeople} monthlyTTByWorkerCode={monthlyTTByWorkerCode} canEdit={canEdit} canPromote={!isAdminOps && !isLead} onEdit={edit} onDelete={remove} onPromote={promoteWorkerToLead} promotingId={promotingId} />
          </section>}
        </>
      ) : (
        <section className="personnel-card personnel-directory-card">
          <div className="card-head"><div><h2>Lịch sử đăng nhập / đăng xuất</h2><p>Nhật ký phiên làm việc của tài khoản nhân sự</p></div></div>
          {activityLoading ? <PersonnelLoadState variant="manager" compact loading message="Đang tải lịch sử..." /> : activityError ? <PersonnelLoadState variant="manager" compact loading={false} message={activityError} onRetry={() => void loadActivities()} /> : <Activity rows={activities} />}
        </section>
      )}

      {modal && <PersonnelDialog variant="manager" heading={<><h2 id="personnel-dialog-title">{modal.id ? "Sửa" : "Thêm"} {roleText(modal.role)}</h2></>} busy={actionBusy} onClose={() => setModal(null)}>
        {formError && <div className="personnel-form-error" role="alert">{formError}</div>}
        <div className="modal-grid">
          <PersonnelInput label="Họ và tên" value={modal.full_name} onChange={value => setModal({ ...modal, full_name: value })} />
          <PersonnelInput label="Tên đăng nhập" value={modal.username} onChange={value => setModal({ ...modal, username: value })} />
          {modal.role === "lead" && <PersonnelInput label={<>Mật khẩu{modal.id && <small> (để trống nếu không đổi)</small>}</>} type="password" value={modal.password} onChange={value => setModal({ ...modal, password: value })} />}
          {modal.role === "worker" && <>
            <PersonnelInput label="Mã công nhân" value={modal.worker_code} onChange={value => setModal({ ...modal, worker_code: value })} />
            <PersonnelInput label="Số điện thoại" value={modal.phone} onChange={value => setModal({ ...modal, phone: value })} />
            <PersonnelInput label="Bộ phận" value={modal.department} onChange={value => setModal({ ...modal, department: value })} />
            <PersonnelInput label="Vị trí" value={modal.position} onChange={value => setModal({ ...modal, position: value })} />
            <PersonnelInput label="% học việc" value={modal.training_percent} onChange={value => setModal({ ...modal, training_percent: value })} type="number" min="0" max="100" />
          </>}
          <PersonnelStatus value={modal.status} onChange={status => setModal({ ...modal, status })} />
          {isAdminOps && modal.id ? (
            <div className="modal-processes">
              <span>Công đoạn phụ trách</span>
              <p>Admin vận hành không được thay đổi phân công công đoạn của tài khoản hiện có. Các phân công hiện tại sẽ được giữ nguyên.</p>
            </div>
          ) : (
            <div className="modal-processes"><span>Công đoạn phụ trách</span><div>{processes.map((process) => <label key={process.id}><input type="checkbox" checked={modal.process_ids.includes(process.id)} onChange={(e) => setModal({ ...modal, process_ids: e.target.checked ? [...modal.process_ids, process.id] : modal.process_ids.filter((id) => id !== process.id) })} />{process.process_name}</label>)}</div></div>
          )}
        </div>
        <div className="modal-actions">
          {modal.role === "worker" && modal.id && canEdit && !isAdminOps && !isLead && <button type="button" className="personnel-secondary" disabled={saving || promotingId !== null} onClick={() => { const person = people.find((p) => p.id === modal.id); if (person) void promoteWorkerToLead(person); }}><ShieldCheck size={15} /> {promotingId === modal.id ? "Đang nâng..." : "Nâng lên Tổ trưởng"}</button>}
          <button type="button" disabled={actionBusy} onClick={() => setModal(null)}>Hủy</button>
          <button type="button" className="personnel-primary" disabled={saving || promotingId !== null} onClick={() => void save()}>{saving ? "Đang lưu..." : "Lưu thay đổi"}</button>
        </div>
      </PersonnelDialog>}
    </section>
  );
}

function PersonTable({ rows, monthlyTTByWorkerCode, canEdit, canPromote, onEdit, onDelete, onPromote, promotingId }: { rows: Person[]; monthlyTTByWorkerCode: Record<string, MonthlyTT>; canEdit: boolean; canPromote: boolean; onEdit: (p: Person) => void; onDelete: (p: Person) => void; onPromote: (p: Person) => void; promotingId: number | null }) {
  return <div className="personnel-table-wrap"><table className="personnel-table"><thead><tr><th>#</th><th>Nhân sự</th><th>Mã</th><th>Vai trò</th><th>Công đoạn phụ trách</th><th>% học việc</th><th>% TT tháng</th><th>SĐT</th><th>Trạng thái</th><th>Thao tác</th></tr></thead><tbody>
    {rows.length ? rows.map((person, index) => <tr key={person.id}>
      <td>{index + 1}</td>
      <td><strong>{person.full_name || "—"}</strong><small>{person.username}</small></td>
      <td>{person.worker_code || "—"}</td>
      <td><span className={`role-pill ${person.role}`}>{roleText(person.role)}</span></td>
      <td className="process-cell">{person.process_names || "Chưa phân công"}</td>
      <td>{person.role === "worker" ? <span className={`training-pill ${Number(person.training_percent ?? 100) >= 100 ? "complete" : "learning"}`}>{Number(person.training_percent ?? 100)}%</span> : "—"}</td>
      <td>{person.role === "worker" ? (() => { const monthly = monthlyTTByWorkerCode[String(person.worker_code || "").trim()]; return monthly?.processBreakdown || (monthly?.percent == null ? "—" : `${monthly.percent.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`); })() : "—"}</td>
      <td>{person.phone || "—"}</td>
      <td><span className={`person-status ${person.status}`}>{statusText(person.status)}</span></td>
      <td><div className="row-actions">{canEdit && <><button type="button" title="Sửa" onClick={() => onEdit(person)} disabled={promotingId !== null}><Pencil size={14} /></button>{canPromote && person.role === "worker" && <button type="button" title="Nâng lên Tổ trưởng" onClick={() => void onPromote(person)} disabled={promotingId !== null}><ShieldCheck size={14} /></button>}<button type="button" className="danger" title="Xóa" onClick={() => void onDelete(person)} disabled={promotingId !== null}><Trash2 size={14} /></button></>}</div></td>
    </tr>) : <tr><td colSpan={10} className="empty">Không có dữ liệu</td></tr>}
  </tbody></table></div>;
}

function Activity({ rows }: { rows: ActivityItem[] }) {
  return <div className="activity-list">{rows.length ? rows.map((item, index) => { const logout = String(item.action || "").toUpperCase() === "LOGOUT"; return <div key={`${item.id}-${index}`}><span className={`activity-dot ${logout ? "logout" : "login"}`}>{logout ? <LogOut size={13} /> : <LogIn size={13} />}</span><div><strong>{item.full_name || item.username || "Tài khoản"}</strong><p>{activityAction(item.action)} · {roleText(item.role || "")}{item.ip_address ? ` · ${item.ip_address}` : ""}</p></div><time>{item.created_at ? new Date(item.created_at).toLocaleString("vi-VN") : "—"}</time></div>; }) : <div className="activity-empty">Chưa có lịch sử đăng nhập / đăng xuất</div>}</div>;
}
