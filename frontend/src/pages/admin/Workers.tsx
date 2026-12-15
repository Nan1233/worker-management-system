import { statusText, processIds } from "../../utils/personnelDisplay";
import { PersonnelSearch, PersonnelLoadState, PersonnelDialog } from "../../components/common/PersonnelLayout";
import { PersonnelInput, PersonnelStatus } from "../../components/common/PersonnelFields";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Download, FileSpreadsheet, History, Pencil, Plus, ShieldCheck, Trash2, Upload, UserRound, Users } from "lucide-react";
import api from "../../services/api";
import { getActivities, type ActivityItem } from "../../services/systemService";
import { useToast } from "../../components/feedback/toastContext";
import { usePermissions } from "../../hooks/usePermissions";
import { getStoredUser } from "../../utils/authStorage";
import "./Workers.css";

type Role = "manager" | "lead" | "worker";
type Tab = "overview" | Role | "activity";
type Person = { id:number; username:string; full_name:string; role:Role; status:string; worker_code?:string|null; phone?:string|null; department?:string|null; position?:string|null; training_percent?:number; process_ids?:string|number[]|null; process_names?:string|null; created_at?:string };
type Process = { id:number; process_name:string; process_code?:string };
type ProcessCapacity = Process & { managers:Person[]; leads:Person[]; managerCount:number; leadCount:number };
type FormState = { id?:number; role:Role; username:string; password:string; full_name:string; worker_code:string; phone:string; department:string; position:string; training_percent:string; process_ids:number[]; status:"active"|"inactive" };

const emptyForm: FormState = { role:"worker", username:"", password:"", full_name:"", worker_code:"", phone:"", department:"Sản xuất", position:"Công nhân", training_percent:"100", process_ids:[], status:"active" };
const roleText = (role:string) => role === "manager" ? "Quản lý" : role === "lead" ? "Tổ trưởng" : "Công nhân";

const normalizeProcessName = (value:string) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const resolveProcessIds = (ids:string|number[]|null|undefined, names:string|null|undefined, options:Process[]) => {
  const optionIds = new Set(options.map(process => Number(process.id)));
  const selected = processIds(ids).filter(id => optionIds.has(id));
  const normalizedNames = String(names || "").split(",").map(normalizeProcessName).filter(Boolean);
  if (normalizedNames.length) {
    for (const process of options) {
      if (normalizedNames.includes(normalizeProcessName(process.process_name))) selected.push(Number(process.id));
    }
  }
  return [...new Set(selected)];
};

// Form policy stays independent of React render/state analysis.
function validatePersonnelForm(modal:FormState,processes:Process[]):string|null{
  const fail=(message:string)=>message;
    if(!modal.full_name.trim() || !modal.username.trim()) return fail("Vui lòng nhập họ tên và tên đăng nhập.");
    if(!modal.id && modal.password.trim().length < 6) return fail("Tài khoản mới cần mật khẩu tối thiểu 6 ký tự.");
    if(modal.password && modal.password.length < 6) return fail("Mật khẩu mới cần ít nhất 6 ký tự.");
    if(!modal.process_ids.length || modal.process_ids.some(id=>!processes.some(p=>Number(p.id)===Number(id)))) return fail("Vui lòng chọn công đoạn hợp lệ.");
    if(modal.role === "worker"){
      if(!modal.worker_code.trim()) return fail("Vui lòng nhập mã công nhân.");
      const percentage=Number(modal.training_percent);
      if(!modal.training_percent.trim() || !Number.isFinite(percentage) || percentage<0 || percentage>100) return fail("% học việc phải từ 0 đến 100.");
    }

  return null;
}
function buildPersonnelBody(modal:FormState):Record<string,unknown>{
      const body:any = {
        username: modal.username.trim(),
        full_name: modal.full_name.trim(),
        status: modal.status,
        process_ids: modal.process_ids,
        processes: modal.process_ids,
        processIds: modal.process_ids,
        role: modal.role,
        department: modal.department,
        position: modal.position
      };
      if (modal.password) body.password = modal.password;
      if (modal.role === "worker") {
        body.training_percent = Number(modal.training_percent);
        body.worker_code = modal.worker_code.trim();
        body.phone = modal.phone.trim();
      }

  return body;
}
function buildPersonnelDetail(detail:Person,person:Person,processes:Process[]):FormState{
      const selected = resolveProcessIds(detail.process_ids, detail.process_names, processes);
      const fallbackSelected = selected.length ? selected : resolveProcessIds(person.process_ids, person.process_names, processes);

      return {
        id: detail.id ?? person.id,
        role: detail.role ?? person.role,
        username: detail.username || person.username || "",
        password: "",
        full_name: detail.full_name || person.full_name || "",
        worker_code: detail.worker_code || person.worker_code || "",
        phone: detail.phone || person.phone || "",
        department: detail.department || person.department || "Sản xuất",
        position: detail.position || person.position || roleText(detail.role ?? person.role),
        training_percent: String(detail.training_percent ?? person.training_percent ?? 100),
        process_ids: fallbackSelected,
        status: detail.status === "inactive" || person.status === "inactive" ? "inactive" : "active"
      };
}
function buildPersonnelFallback(person:Person,processes:Process[]):FormState{
      return {
        id: person.id,
        role: person.role,
        username: person.username || "",
        password: "",
        full_name: person.full_name || "",
        worker_code: person.worker_code || "",
        phone: person.phone || "",
        department: person.department || "Sản xuất",
        position: person.position || roleText(person.role),
        training_percent: String(person.training_percent ?? 100),
        process_ids: resolveProcessIds(person.process_ids, person.process_names, processes),
        status: person.status === "inactive" ? "inactive" : "active"
      };
}

export default function AdminWorkers() {
  const { can } = usePermissions();
  const { showToast } = useToast();
  const canCreate = can("USER_CREATE");
  const canEdit = can("USER_EDIT");
  const currentUser = getStoredUser();
  const isAdmin = String(currentUser?.role || "").toLowerCase() === "admin";
  const [people, setPeople] = useState<Person[]>([]);
  const [processes, setProcesses] = useState<Process[]>([]);
  const processesRef = useRef(processes);
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activityLoading, setActivityLoading] = useState(false);
  const [tab, setTab] = useState<Tab>("overview");
  const [keyword, setKeyword] = useState("");
  const [modal, setModal] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [promotingId, setPromotingId] = useState<number | null>(null);
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferMessage, setTransferMessage] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const loadSeqRef = useRef(0);
  const editSeqRef = useRef(0);
  const [loadError, setLoadError] = useState("");
  const [activityError, setActivityError] = useState("");
  const [formError, setFormError] = useState("");
  const [deactivatingId, setDeactivatingId] = useState<number | null>(null);
  const [transferError, setTransferError] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const actionBusy = saving || transferBusy || promotingId !== null || deactivatingId !== null || editLoading;

  const load = useCallback(async (refreshProcesses = true, background = false) => {
    const seq = ++loadSeqRef.current;
    if (!background) setLoading(true);
    setLoadError("");
    try {
      const [usersResponse, processResponse] = await Promise.all([api.get("/users"), refreshProcesses || processesRef.current.length === 0 ? api.get("/users/options/processes") : Promise.resolve({ data: { data: processesRef.current } })]);
      if (seq !== loadSeqRef.current) return;
      if (!Array.isArray(usersResponse.data?.data) || !Array.isArray(processResponse.data?.data)) throw new Error("Dữ liệu tài khoản hoặc công đoạn không hợp lệ.");
      setPeople(usersResponse.data.data);
      const processOptions = processResponse.data.data
        .map((process:Process) => ({ ...process, id: Number(process.id) }))
        .filter((process:Process) => Number.isSafeInteger(process.id) && process.id > 0);
      setProcesses(processOptions);
      processesRef.current = processOptions;
    } catch(error:any) {
      if(seq === loadSeqRef.current) setLoadError(error?.response?.data?.message || error?.message || "Không thể tải dữ liệu tài khoản");
    } finally {
      if(seq === loadSeqRef.current) setLoading(false);
    }
  }, []);

  const loadActivities = async () => {
    setActivityLoading(true); setActivityError("");
    try { setActivities(await getActivities({ limit: 100 })); }
    catch (error:any) { setActivityError(error?.response?.data?.message || "Không thể tải nhật ký hoạt động"); }
    finally { setActivityLoading(false); }
  };

  useEffect(() => { void load(); return () => { loadSeqRef.current += 1; editSeqRef.current += 1; }; }, [load]);
  useEffect(() => { if (tab === "activity") void loadActivities(); }, [tab]);

  const managers = useMemo(() => people.filter(p => p.role === "manager"), [people]);
  const leads = useMemo(() => people.filter(p => p.role === "lead"), [people]);
  const workers = useMemo(() => people.filter(p => p.role === "worker"), [people]);
  const active = useMemo(() => people.filter(p => p.status === "active"), [people]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    const rows = tab === "manager" ? managers : tab === "lead" ? leads : tab === "worker" ? workers : people;
    if (!q) return rows;
    return rows.filter(p => [p.username, p.full_name, p.worker_code, p.phone, p.department, p.position, p.process_names].join(" ").toLowerCase().includes(q));
  }, [keyword, tab, people, managers, leads, workers]);

  const workerGroups = useMemo(() => processes.map(process => {
    const assigned = workers.filter(worker => processIds(worker.process_ids).includes(Number(process.id)));
    return { process, total: assigned.length, active: assigned.filter(worker => worker.status === "active").length };
  }), [processes, workers]);

  const processCapacity = useMemo<ProcessCapacity[]>(() => processes.map(process => {
    const processId = Number(process.id);
    const managersForProcess = managers.filter(person => processIds(person.process_ids).includes(processId));
    const leadsForProcess = leads.filter(person => processIds(person.process_ids).includes(processId));
    return { ...process, id: processId, managers: managersForProcess, leads: leadsForProcess, managerCount: managersForProcess.filter(person => person.status === "active").length, leadCount: leadsForProcess.filter(person => person.status === "active").length };
  }), [processes, managers, leads]);

  const create = (role:Role) => {
    if(actionBusy || loading) return;
    editSeqRef.current += 1; setFormError("");
    setModal({ ...emptyForm, role, position: role === "worker" ? "Công nhân" : role === "lead" ? "Tổ trưởng" : "Quản lý" });
  };

  const edit = async (person:Person) => {
    if(actionBusy || loading) return;
    const seq = ++editSeqRef.current;
    setEditLoading(true); setFormError("");
    try {
      const response = await api.get(`/users/${person.id}`);
      if(seq !== editSeqRef.current) return;
      const detail = response.data?.data || person;
      setModal(buildPersonnelDetail(detail, person, processes));
    } catch {
      if(seq !== editSeqRef.current) return;
      setModal(buildPersonnelFallback(person, processes));
    } finally { if(seq === editSeqRef.current) setEditLoading(false); }
  };

  const save = async () => {
    if (!modal || actionBusy) return;
    const validationError = validatePersonnelForm(modal, processes);
    if (validationError) { setFormError(validationError); return; }
    setFormError("");
    setSaving(true);
    try {
      const body = buildPersonnelBody(modal);
      if (modal.id) await api.put(`/users/${modal.id}`, body);
      else await api.post("/users", { ...body, password: modal.password });
      showToast(modal.id ? "Đã cập nhật tài khoản" : "Đã tạo tài khoản", "success");
      setModal(null);
      // Only release the create form after the server confirms the write.
      // Reconcile the list in the background; retain existing behavior for edits/other roles.
      if (!modal.id && modal.role === "worker") void load(false, true);
      else await load(false);
    } catch (error:any) {
      const message = error?.response?.data?.message || "Không thể lưu tài khoản";
      setFormError(message);
      showToast(message, "error");
    } finally { setSaving(false); }
  };

  const promoteWorkerToLead = async (person:Person) => {
    if (!canEdit || person.role !== "worker" || actionBusy) return;
    const processText = person.process_names || "công đoạn đã được phân công";
    const confirmed = window.confirm(`Nâng ${person.full_name || person.username} (${person.worker_code || person.username}) lên Tổ trưởng?\n\n• Giữ nguyên tài khoản và lịch sử dữ liệu\n• Chuyển công đoạn hiện tại sang phụ trách Tổ trưởng\n• Hệ thống tạo mật khẩu ngẫu nhiên, chỉ hiển thị một lần\n• Công đoạn: ${processText}\n\nTiếp tục?`);
    if (!confirmed) return;
    setPromotingId(person.id);
    try { const response = await api.post(`/users/${person.id}/promote-lead`); showToast(response.data?.message || `Đã nâng ${person.full_name || person.username} lên Tổ trưởng`, "success"); const initialPassword = String(response.data?.data?.initial_password || ""); if (initialPassword) window.alert(`Mật khẩu khởi tạo (chỉ hiển thị lần này):\\n\\n${initialPassword}\\n\\nHãy gửi mật khẩu cho người được nâng và yêu cầu đổi mật khẩu ngay sau khi đăng nhập.`); await load(); }
    catch (error:any) { showToast(error?.response?.data?.message || "Không thể nâng công nhân lên Tổ trưởng", "error"); }
    finally { setPromotingId(null); }
  };

  const promoteWorkerToManager = async (person:Person) => {
    if (!isAdmin || !canEdit || person.role !== "worker" || actionBusy) return;
    const processText = person.process_names || "công đoạn đã được phân công";
    const confirmed = window.confirm(`Nâng ${person.full_name || person.username} (${person.worker_code || person.username}) lên Quản lý?\n\n• Giữ nguyên tài khoản và lịch sử báo cáo\n• Chuyển toàn bộ công đoạn hiện tại sang Quản lý\n• Hệ thống tạo mật khẩu ngẫu nhiên, chỉ hiển thị một lần\n• Mỗi công đoạn chỉ có tối đa 1 Quản lý\n• Công đoạn: ${processText}\n\nChỉ Admin mới thực hiện được thao tác này. Tiếp tục?`);
    if (!confirmed) return;
    setPromotingId(person.id);
    try { const response = await api.post(`/users/${person.id}/promote-manager`); showToast(response.data?.message || `Đã nâng ${person.full_name || person.username} lên Quản lý`, "success"); const initialPassword = String(response.data?.data?.initial_password || ""); if (initialPassword) window.alert(`Mật khẩu khởi tạo (chỉ hiển thị lần này):\\n\\n${initialPassword}\\n\\nHãy gửi mật khẩu cho người được nâng và yêu cầu đổi mật khẩu ngay sau khi đăng nhập.`); await load(); }
    catch (error:any) { showToast(error?.response?.data?.message || "Không thể nâng công nhân lên Quản lý", "error"); }
    finally { setPromotingId(null); }
  };

  const remove = async (person:Person) => {
    if(!canEdit || actionBusy || person.status !== "active") return;
    if(!window.confirm(`Vô hiệu hóa tài khoản ${person.full_name}? Lịch sử dữ liệu sẽ được giữ nguyên.`)) return;
    setDeactivatingId(person.id);
    try { await api.put(`/users/${person.id}`, { status: "inactive" }); showToast("Đã vô hiệu hóa tài khoản", "success"); await load(); }
    catch (error:any) { showToast(error?.response?.data?.message || "Không thể cập nhật tài khoản", "error"); }
    finally { setDeactivatingId(null); }
  };

  const exportExcel = async () => {
    if(actionBusy) return;
    setTransferBusy(true); setTransferError(false); setTransferMessage("");
    try {
      const response = await api.get("/users/export/excel", { responseType: "blob" });
      const blob = new Blob([response.data], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      const url = URL.createObjectURL(blob); const anchor = document.createElement("a"); anchor.href = url; anchor.download = `KTC_TaiKhoanNhanSu_${new Date().toISOString().slice(0,10)}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setTransferMessage("Đã xuất danh sách tài khoản.");
    } catch (error:any) {
      let message = "Không thể xuất Excel nhân sự.";
      const data = error?.response?.data;
      if (data instanceof Blob) {
        try {
          const text = await data.text();
          const parsed = JSON.parse(text);
          message = parsed?.message || parsed?.error || message;
        } catch {
          if (data.size > 0) message = "Máy chủ trả về lỗi khi tạo file Excel. Vui lòng thử lại hoặc kiểm tra log backend.";
        }
      } else if (data?.message) {
        message = data.message;
      }
      setTransferError(true); setTransferMessage(message);
    }
    finally { setTransferBusy(false); }
  };

  const handleImport = async (file:File | null) => {
    if (!file || actionBusy) return;
    if (!/\.xlsx$/i.test(file.name)) { setTransferError(true); setTransferMessage("Chỉ hỗ trợ file Excel .xlsx."); if(fileInputRef.current)fileInputRef.current.value=""; return; }
    setTransferBusy(true); setTransferError(false); setTransferMessage("");
    try {
      const base64 = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result || "")); reader.onerror = () => reject(reader.error); reader.readAsDataURL(file); });
      const response = await api.post("/users/import/excel", { file_base64: base64 }); setTransferMessage(response.data?.message || "Đã nhập Excel."); await load();
    } catch (error:any) { setTransferError(true); setTransferMessage(error?.response?.data?.message || "Không thể nhập Excel."); }
    finally { setTransferBusy(false); if (fileInputRef.current) fileInputRef.current.value = ""; }
  };

  return <section className="admin-personnel-page">
    <header className="admin-personnel-header">
      <div><div className="admin-eyebrow">QUẢN TRỊ TÀI KHOẢN</div><h1>Tài khoản & nhân sự</h1><p>Admin quản lý toàn bộ quản lý, tổ trưởng và công nhân; giới hạn nhân sự được áp dụng theo từng công đoạn.</p></div>
      <div className="admin-personnel-actions">{canCreate && <><button className="admin-btn primary" onClick={() => create("manager")}><Plus size={16}/> Tạo quản lý</button><button className="admin-btn secondary" onClick={() => create("lead")}><Plus size={16}/> Tạo tổ trưởng</button><button className="admin-btn secondary" onClick={() => create("worker")}><Plus size={16}/> Tạo công nhân</button></>}</div>
    </header>
    <div className="admin-personnel-tabs" role="group" aria-label="Danh mục tài khoản">{[["overview","Tổng quan"],["manager","Quản lý"],["lead","Tổ trưởng"],["worker","Công nhân"],["activity","Nhật ký hoạt động"]].map(([key,label]) => <button key={key} className={tab === key ? "active" : ""} aria-pressed={tab === key} onClick={() => setTab(key as Tab)}>{label}</button>)}</div>
    <div className="admin-personnel-toolbar"><button className="admin-btn secondary" type="button" disabled={loading||actionBusy} onClick={() => void load()}>Làm mới</button><PersonnelSearch variant="admin" value={keyword} onChange={setKeyword} /><div className="admin-transfer"><button className="admin-btn secondary" disabled={transferBusy} onClick={() => void exportExcel()}><Download size={15}/> Xuất Excel</button><button className="admin-btn primary" disabled={transferBusy || !canCreate} onClick={() => fileInputRef.current?.click()}><Upload size={15}/> Nhập Excel</button><input ref={fileInputRef} type="file" accept=".xlsx" hidden onChange={event => void handleImport(event.target.files?.[0] || null)}/></div></div>
    {transferMessage && <div role={transferError ? "alert" : "status"} className={`admin-transfer-message ${transferError ? "error" : "success"}`}><FileSpreadsheet size={15}/>{transferMessage}</div>}
    {loading ? <PersonnelLoadState variant="admin" loading message="Đang tải dữ liệu tài khoản..." /> : loadError ? <PersonnelLoadState variant="admin" loading={false} message={loadError} onRetry={() => void load()} /> : tab === "overview" ? <Overview people={people} managers={managers} leads={leads} workers={workers} active={active} workerGroups={workerGroups} processCapacity={processCapacity} canEdit={canEdit} isAdmin={isAdmin} onEdit={edit} onDelete={remove} onPromote={promoteWorkerToLead} onPromoteManager={promoteWorkerToManager} promotingId={promotingId} onTab={setTab}/> : tab === "activity" ? <section className="admin-card"><CardTitle title="Nhật ký hoạt động tài khoản" sub="Theo dõi đăng nhập và đăng xuất của tài khoản nhân sự"/>{activityLoading ? <PersonnelLoadState variant="admin" compact loading message="Đang tải nhật ký..." /> : activityError ? <PersonnelLoadState variant="admin" compact loading={false} message={activityError} onRetry={() => void loadActivities()} /> : <Activity rows={activities}/>}</section> : <section className="admin-card"><CardTitle title={`${roleText(tab)} (${filtered.length})`} sub={`Danh sách toàn bộ tài khoản ${roleText(tab).toLowerCase()} trong hệ thống`}/><AccountTable rows={filtered} canEdit={canEdit} isAdmin={isAdmin} onEdit={edit} onDelete={remove} onPromote={promoteWorkerToLead} onPromoteManager={promoteWorkerToManager} promotingId={promotingId}/></section>}
    {editLoading && <div className="admin-personnel-edit-status" role="status">Đang tải thông tin tài khoản...</div>}
    {modal && <Modal form={modal} setForm={setModal} processes={processes} processCapacity={processCapacity} saving={saving} formError={formError} onClose={() => { if(!actionBusy){editSeqRef.current+=1;setModal(null);setFormError("");} }} onSave={() => void save()}/>} 
  </section>;
}

function Overview({ people, managers, leads, workers, active, workerGroups, processCapacity, canEdit, isAdmin, onEdit, onDelete, onPromote, onPromoteManager, promotingId, onTab }: { people:Person[]; managers:Person[]; leads:Person[]; workers:Person[]; active:Person[]; workerGroups:{process:Process;total:number;active:number}[]; processCapacity:ProcessCapacity[]; canEdit:boolean; isAdmin:boolean; onEdit:(p:Person)=>void; onDelete:(p:Person)=>void; onPromote:(p:Person)=>void; onPromoteManager:(p:Person)=>void; promotingId:number|null; onTab:(tab:Tab)=>void }) {
  const roleRows = [{ key:"manager" as const, label:"Quản lý", rows:managers }, { key:"lead" as const, label:"Tổ trưởng", rows:leads }, { key:"worker" as const, label:"Công nhân", rows:workers }];
  return <><section className="admin-kpis"><Kpi icon={<Users/>} label="Tổng tài khoản" value={people.length} note={`${active.length} đang hoạt động`}/><Kpi icon={<ShieldCheck/>} label="Quản lý" value={managers.length} note="Không giới hạn tổng số · 1/công đoạn"/><Kpi icon={<Users/>} label="Tổ trưởng" value={leads.length} note="Không giới hạn tổng số · tối đa 3/công đoạn"/><Kpi icon={<UserRound/>} label="Công nhân" value={workers.length} note={`${workers.filter(x => x.status === "active").length} đang hoạt động`}/><div className="admin-health"><div><span className="health-dot"/> Hệ thống nhân sự</div><strong>{active.length}/{people.length}</strong><small>tài khoản đang hoạt động</small></div></section>
    <div className="admin-overview-grid">
      <section className="admin-card"><CardTitle title="Phân bổ tài khoản" sub="Admin không bị giới hạn tổng số quản lý hoặc tổ trưởng"/><div className="role-overview">{roleRows.map(item => <button key={item.key} onClick={() => onTab(item.key)}><span className={`role-icon ${item.key}`}><UserRound size={17}/></span><div><b>{item.label}</b><small>{item.rows.filter(x => x.status === "active").length} hoạt động · {item.rows.length} tổng</small></div><strong>{item.rows.length}</strong></button>)}</div></section>
      <section className="admin-card"><CardTitle title="Công nhân theo công đoạn" sub="Phân bổ nhân sự đang được gán công đoạn"/><div className="process-list">{workerGroups.map(item => <div key={item.process.id}><div><b>{item.process.process_name}</b><span>{item.active}/{item.total} hoạt động</span></div><div className="bar"><i style={{ width: `${item.total ? Math.min(100, item.active / item.total * 100) : 0}%` }}/></div></div>)}{workerGroups.length === 0 && <div className="admin-empty">Chưa có dữ liệu công đoạn.</div>}</div></section>
      <section className="admin-card wide"><CardTitle title="Định biên quản lý theo công đoạn" sub="Mỗi công đoạn có tối đa 1 quản lý và 3 tổ trưởng"/><div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Công đoạn</th><th>Quản lý</th><th>Tổ trưởng</th><th>Trạng thái định biên</th></tr></thead><tbody>{processCapacity.length ? processCapacity.map(item => { const managerFull = item.managerCount >= 1; const leadFull = item.leadCount >= 3; return <tr key={item.id}><td><strong>{item.process_name}</strong>{item.process_code && <small>{item.process_code}</small>}</td><td><strong>{item.managerCount}/1</strong><small>{item.managers.filter(x => x.status === "active").map(x => x.full_name || x.username).join(", ") || "Chưa phân công"}</small></td><td><strong>{item.leadCount}/3</strong><small>{item.leads.filter(x => x.status === "active").map(x => x.full_name || x.username).join(", ") || "Chưa phân công"}</small></td><td><span className={`status-badge ${managerFull && leadFull ? "active" : "inactive"}`}>{managerFull && leadFull ? "Đã đủ định biên" : "Còn vị trí"}</span></td></tr>; }) : <tr><td colSpan={4} className="admin-empty">Chưa có dữ liệu công đoạn.</td></tr>}</tbody></table></div></section>
      <section className="admin-card wide"><CardTitle title="Tài khoản cập nhật gần đây" sub="Các tài khoản mới nhất trong hệ thống"/><AccountTable rows={[...people].sort((a,b) => String(b.created_at || "").localeCompare(String(a.created_at || ""))).slice(0,8)} canEdit={canEdit} isAdmin={isAdmin} onEdit={onEdit} onDelete={onDelete} onPromote={onPromote} onPromoteManager={onPromoteManager} promotingId={promotingId}/></section>
    </div>
  </>;
}

function Kpi({ icon, label, value, note }: { icon:ReactNode; label:string; value:number; note:string }) { return <div className="admin-kpi"><span>{icon}</span><small>{label}</small><strong>{value}</strong><em>{note}</em></div>; }
function CardTitle({ title, sub }: { title:string; sub:string }) { return <div className="admin-card-title"><div><h2>{title}</h2><p>{sub}</p></div></div>; }
function AccountTable({ rows, canEdit, isAdmin, onEdit, onDelete, onPromote, onPromoteManager, promotingId }: { rows:Person[]; canEdit:boolean; isAdmin:boolean; onEdit:(p:Person)=>void; onDelete:(p:Person)=>void; onPromote:(p:Person)=>void; onPromoteManager:(p:Person)=>void; promotingId:number|null }) {
  return <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Tài khoản</th><th>Họ và tên</th><th>Vai trò</th><th>Công đoạn / bộ phận</th><th>Trạng thái</th><th>Ngày tạo</th><th/></tr></thead><tbody>{rows.length ? rows.map(person => <tr key={person.id}><td><strong>{person.username}</strong>{person.worker_code && <small>{person.worker_code}</small>}</td><td>{person.full_name || "—"}</td><td><span className={`role-badge ${person.role}`}>{roleText(person.role)}</span></td><td><strong className="process-cell">{person.process_names || person.department || "Chưa gán"}</strong></td><td><span className={`status-badge ${person.status}`}>{statusText(person.status)}</span></td><td>{person.created_at ? new Date(person.created_at).toLocaleDateString("vi-VN") : "—"}</td><td>{canEdit && <div className="admin-row-actions"><button title="Sửa" onClick={() => void onEdit(person)}><Pencil size={14}/></button>{person.role === "worker" && <button title="Nâng lên Tổ trưởng" onClick={() => void onPromote(person)} disabled={promotingId !== null}><ShieldCheck size={14}/></button>}{isAdmin && person.role === "worker" && <button title="Nâng lên Quản lý" onClick={() => void onPromoteManager(person)} disabled={promotingId !== null}><Users size={14}/></button>}<button className="danger" title="Vô hiệu hóa" onClick={() => void onDelete(person)} disabled={person.status !== "active"}><Trash2 size={14}/></button></div>}</td></tr>) : <tr><td colSpan={7} className="admin-empty">Không có tài khoản phù hợp.</td></tr>}</tbody></table></div>;
}
function Activity({ rows }: { rows:ActivityItem[] }) { const filtered = rows.filter(row => ["LOGIN","LOGOUT"].includes(String(row.action || "").toUpperCase())); return <div className="admin-activity">{filtered.length ? filtered.map((row,index) => <div key={`${row.id || index}-${row.created_at}`}><span className={`activity-icon ${String(row.action).toUpperCase() === "LOGIN" ? "login" : "logout"}`}><History size={14}/></span><div><strong>{row.full_name || row.username || "Tài khoản"}</strong><p>{String(row.action).toUpperCase() === "LOGIN" ? "Đăng nhập hệ thống" : "Đăng xuất khỏi hệ thống"}</p></div><time>{row.created_at ? new Date(row.created_at).toLocaleString("vi-VN") : "—"}</time></div>) : <div className="admin-empty">Chưa có hoạt động đăng nhập/đăng xuất.</div>}</div>; }

function Modal({ form, setForm, processes, processCapacity, saving, formError, onClose, onSave }: { form:FormState; setForm:(f:FormState)=>void; processes:Process[]; processCapacity:ProcessCapacity[]; saving:boolean; formError:string; onClose:()=>void; onSave:()=>void }) {
  const isEditing = Boolean(form.id);
  const selectedIds = form.process_ids;
  const canAssignProcess = (process:Process) => {
    const processId = Number(process.id);
    if (form.role === "worker") return true;
    const capacity = processCapacity.find(item => Number(item.id) === processId);
    if (!capacity) return false;
    if (selectedIds.includes(processId)) return true;
    if (form.role === "manager") return capacity.managerCount < 1;
    return capacity.leadCount < 3;
  };
  const toggleProcess = (processId:number, checked:boolean) => setForm({ ...form, process_ids: checked ? [...new Set([...form.process_ids, Number(processId)])] : form.process_ids.filter(id => Number(id) !== Number(processId)) });
  return <PersonnelDialog variant="admin" heading={<><span>QUẢN TRỊ TÀI KHOẢN</span><h2 id="admin-account-dialog-title">{isEditing ? "Chỉnh sửa" : "Tạo"} {roleText(form.role)}</h2><p>{form.role === "manager" ? "Admin không giới hạn tổng số quản lý; mỗi công đoạn tối đa 1 quản lý." : form.role === "lead" ? "Admin không giới hạn tổng số tổ trưởng; mỗi công đoạn tối đa 3 tổ trưởng." : "Thông tin tài khoản được lưu trực tiếp vào hệ thống."}</p></>} busy={saving} onClose={onClose}><div className="admin-modal-grid"><label>Vai trò<select value={form.role} disabled={isEditing} onChange={event => { const role = event.target.value as Role; setForm({...form, role, position: role === "worker" ? "Công nhân" : role === "lead" ? "Tổ trưởng" : "Quản lý", process_ids:[]}); }}><option value="manager">Quản lý</option><option value="lead">Tổ trưởng</option><option value="worker">Công nhân</option></select></label><PersonnelStatus value={form.status} onChange={status => setForm({ ...form, status })} /><PersonnelInput label="Họ và tên" value={form.full_name} onChange={value => setForm({ ...form, full_name: value })} /><PersonnelInput label="Tên đăng nhập" value={form.username} onChange={value => setForm({ ...form, username: value })} /><PersonnelInput label={<>Mật khẩu{form.id && <small> (để trống nếu không đổi)</small>}</>} type="password" value={form.password} onChange={value => setForm({ ...form, password: value })} placeholder="Tối thiểu 6 ký tự" />{form.role === "worker" && <><PersonnelInput label="Mã công nhân" value={form.worker_code} onChange={value => setForm({ ...form, worker_code: value })} /><PersonnelInput label="Số điện thoại" value={form.phone} onChange={value => setForm({ ...form, phone: value })} /><PersonnelInput label="% học việc" value={form.training_percent} onChange={value => setForm({ ...form, training_percent: value })} type="number" min="0" max="100" /></>}<PersonnelInput label="Bộ phận / đơn vị" value={form.department} onChange={value => setForm({ ...form, department: value })} /><PersonnelInput label="Chức danh" value={form.position} onChange={value => setForm({ ...form, position: value })} /><div className="admin-process-select"><span>Công đoạn phụ trách</span><div>{processes.map(process => { const processId = Number(process.id); const capacity = processCapacity.find(item => Number(item.id) === processId); const selected = selectedIds.some(id => Number(id) === processId); const full = form.role === "manager" ? (capacity?.managerCount || 0) >= 1 : form.role === "lead" ? (capacity?.leadCount || 0) >= 3 : false; const disabled = !canAssignProcess(process); return <label key={processId} title={form.role === "manager" ? `Quản lý: ${capacity?.managerCount || 0}/1` : form.role === "lead" ? `Tổ trưởng: ${capacity?.leadCount || 0}/3` : "Không giới hạn"}><input type="checkbox" checked={selected} disabled={disabled} onChange={event => toggleProcess(processId, event.target.checked)}/><span>{process.process_name}{form.role !== "worker" && <small> ({form.role === "manager" ? `${capacity?.managerCount || 0}/1` : `${capacity?.leadCount || 0}/3`}{full && !selected ? " · đủ" : ""})</small>}</span></label>; })}</div></div></div>{formError && <div className="admin-form-error" role="alert">{formError}</div>}<div className="admin-modal-actions"><button type="button" disabled={saving} onClick={onClose}>Hủy</button><button type="button" className="admin-btn primary" disabled={saving} onClick={onSave}>{saving ? "Đang lưu..." : "Lưu tài khoản"}</button></div></PersonnelDialog>;
}
