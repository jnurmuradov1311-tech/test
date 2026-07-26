"use client";

import {
  Activity,
  Archive,
  BarChart3,
  Bell,
  Building2,
  CalendarClock,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  Clock3,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Home,
  Link2,
  LogOut,
  MapPin,
  Menu,
  Pencil,
  Paperclip,
  Pin,
  Plus,
  RefreshCw,
  Repeat2,
  Save,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UploadCloud,
  UserCog,
  UserPlus,
  Users,
  Video,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";

type Identity = { name: string; email: string };
type PermissionSet = {
  viewScope: "all" | "subtree" | "department" | "own";
  assignScope: "all" | "subtree" | "department" | "none";
  canCreateTask: boolean;
  canCreateMeeting: boolean;
  canExport: boolean;
  canManageOrganization: boolean;
  canManageRoles: boolean;
  canConfigure: boolean;
  canViewAudit: boolean;
  canUpdateAnyTask: boolean;
};
type Actor = {
  id: number;
  name: string;
  email: string;
  position: string;
  departmentId: number | null;
  department: string;
  managerId: number | null;
  roleId: number;
  roleCode: string;
  roleName: string;
  roleLevel: number;
  permissions: PermissionSet;
};
type Employee = {
  id: number;
  name: string;
  email: string;
  position: string;
  departmentId: number | null;
  department: string;
  managerId: number | null;
  roleId: number;
  roleCode: string;
  roleName: string;
  roleLevel: number;
  active: boolean;
  telegramLinked: boolean;
  telegramUsername: string | null;
};
type Role = {
  id: number;
  code: string;
  name: string;
  level: number;
  permissions: PermissionSet;
  isSystem: boolean;
  active: boolean;
};
type Department = { id: number; name: string; parentId: number | null; active: boolean };
type Assignment = {
  id: number;
  employeeId: number;
  name: string;
  position: string;
  role: string;
  department: string;
  status: string;
  progress: number;
};
type RouteStep = {
  id: number;
  parentRouteId: number | null;
  fromEmployeeId: number | null;
  fromName: string;
  fromRole: string;
  toEmployeeId: number;
  toName: string;
  toRole: string;
  action: string;
  note: string;
  createdAt: string;
};
type Attachment = { id: number; fileName: string; contentType: string | null; size: number; uploadedByEmployeeId: number; createdAt: string };
type Task = {
  id: number;
  title: string;
  description: string;
  deadlineIso: string | null;
  priority: string;
  status: string;
  progress: number;
  recurring: boolean;
  recurrence: string | null;
  notifyTelegram: boolean;
  pinned: boolean;
  creator: { id: number; name: string; position: string };
  assignments: Assignment[];
  routes: RouteStep[];
  attachments: Attachment[];
  createdAt: string;
  updatedAt: string;
};
type Meeting = {
  id: number;
  title: string;
  startsAt: string;
  endsAt: string | null;
  timezone: string;
  place: string;
  format: string;
  reminderMinutes: number;
  notifyTelegram: boolean;
  creator: string;
  participants: { employeeId: number; name: string; position: string; department: string; responseStatus: string }[];
  createdAt: string;
};
type AuditItem = { id: number; actorName: string; action: string; entityType: string; entityId: number | null; detail: unknown; createdAt: string };
type Bootstrap = {
  actor: Actor;
  tasks: Task[];
  meetings: Meeting[];
  employees: Employee[];
  assignableEmployeeIds: number[];
  roles: Role[];
  departments: Department[];
  telegram: { configured: boolean; botUsername: string | null; linkedEmployees: number; pendingJobs: number };
  audit: AuditItem[];
};
type ModalState =
  | { type: "task-new" }
  | { type: "task-edit"; task: Task }
  | { type: "meeting-new"; meeting?: Meeting; defaultDate?: string }
  | { type: "task-detail"; taskId: number }
  | { type: "employee"; employee?: Employee }
  | { type: "role"; role?: Role }
  | { type: "department"; department?: Department }
  | { type: "telegram-link"; employee: Employee; link?: { token: string; url: string | null; expiresAt: string } }
  | null;

type Alphabet = "lotin" | "kiril";

const protectedLatin = /(?:[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}|https?:\/\/\S+|\b(?:Excel[’'ʻ]?|Telegram|ChatGPT|BotFather|OpenAI|GitHub|OAuth|API|HTTPS?|URL|Node\.js|TypeScript|React|Cloudflare|D1|R2)\b)/gi;

function latinToCyrillic(value: string) {
  const protectedParts: string[] = [];
  let text = value.replace(protectedLatin, (match) => {
    protectedParts.push(match);
    return `\uE000${protectedParts.length - 1}\uE001`;
  });

  text = text
    .replace(/O[‘’'ʻ`]/g, "Ў").replace(/o[‘’'ʻ`]/g, "ў")
    .replace(/G[‘’'ʻ`]/g, "Ғ").replace(/g[‘’'ʻ`]/g, "ғ")
    .replace(/SH/g, "Ш").replace(/Sh/g, "Ш").replace(/sh/g, "ш")
    .replace(/CH/g, "Ч").replace(/Ch/g, "Ч").replace(/ch/g, "ч")
    .replace(/YO/g, "Ё").replace(/Yo/g, "Ё").replace(/yo/g, "ё")
    .replace(/YU/g, "Ю").replace(/Yu/g, "Ю").replace(/yu/g, "ю")
    .replace(/YA/g, "Я").replace(/Ya/g, "Я").replace(/ya/g, "я")
    .replace(/YE/g, "Е").replace(/Ye/g, "Е").replace(/ye/g, "е")
    .replace(/TS/g, "Ц").replace(/Ts/g, "Ц").replace(/ts/g, "ц");

  const map: Record<string, string> = {
    A: "А", a: "а", B: "Б", b: "б", D: "Д", d: "д", F: "Ф", f: "ф",
    G: "Г", g: "г", H: "Ҳ", h: "ҳ", I: "И", i: "и", J: "Ж", j: "ж",
    K: "К", k: "к", L: "Л", l: "л", M: "М", m: "м", N: "Н", n: "н",
    O: "О", o: "о", P: "П", p: "п", Q: "Қ", q: "қ", R: "Р", r: "р",
    S: "С", s: "с", T: "Т", t: "т", U: "У", u: "у", V: "В", v: "в",
    W: "В", w: "в", X: "Х", x: "х", Y: "Й", y: "й", Z: "З", z: "з",
    C: "С", c: "с",
  };
  let output = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "E" || character === "e") {
      const previous = text[index - 1] ?? "";
      const startsWord = index === 0 || /[\s([{"“”‘’—–-]/.test(previous);
      output += character === "E" ? (startsWord ? "Э" : "Е") : (startsWord ? "э" : "е");
    } else if (/[‘’'ʻ`]/.test(character)) {
      output += "ъ";
    } else {
      output += map[character] ?? character;
    }
  }

  return output.replace(/\uE000(\d+)\uE001/g, (_, index: string) => protectedParts[Number(index)] ?? "");
}

function alphabetText(value: string, alphabet: Alphabet) {
  return alphabet === "kiril" ? latinToCyrillic(value) : value;
}

function useAlphabetRenderer(alphabet: Alphabet, ready: boolean) {
  const rootRef = useRef<HTMLDivElement>(null);
  const textOriginals = useRef(new WeakMap<Text, string>());
  const attributeOriginals = useRef(new WeakMap<Element, Record<string, string>>());

  useEffect(() => {
    if (!ready || !rootRef.current) return;
    const root = rootRef.current;
    document.documentElement.lang = alphabet === "kiril" ? "uz-Cyrl" : "uz-Latn";

    const translateText = (node: Text) => {
      const parent = node.parentElement;
      if (!parent || parent.closest("[data-alphabet-static]") || ["SCRIPT", "STYLE", "CODE"].includes(parent.tagName)) return;
      const current = node.data;
      let original = textOriginals.current.get(node);
      if (original === undefined) {
        original = current;
        textOriginals.current.set(node, original);
      } else {
        const rendered = latinToCyrillic(original);
        if (current !== original && current !== rendered) {
          original = current;
          textOriginals.current.set(node, original);
        }
      }
      if (parent.tagName === "OPTION" && !parent.hasAttribute("value")) parent.setAttribute("value", original.trim());
      const desired = alphabetText(original, alphabet);
      if (node.data !== desired) node.data = desired;
    };

    const translateAttributes = (element: Element) => {
      if (element.closest("[data-alphabet-static]")) return;
      const stored = attributeOriginals.current.get(element) ?? {};
      for (const attribute of ["placeholder", "title", "aria-label"]) {
        const current = element.getAttribute(attribute);
        if (current === null) continue;
        const previous = stored[attribute];
        if (previous === undefined || (current !== previous && current !== latinToCyrillic(previous))) stored[attribute] = current;
        const desired = alphabetText(stored[attribute], alphabet);
        if (current !== desired) element.setAttribute(attribute, desired);
      }
      attributeOriginals.current.set(element, stored);
    };

    const translateTree = (target: Node) => {
      if (target.nodeType === Node.TEXT_NODE) translateText(target as Text);
      if (target.nodeType === Node.ELEMENT_NODE) {
        const element = target as Element;
        translateAttributes(element);
        element.querySelectorAll("*").forEach(translateAttributes);
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          translateText(node as Text);
          node = walker.nextNode();
        }
      }
    };

    translateTree(root);
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        if (mutation.type === "characterData") translateTree(mutation.target);
        mutation.addedNodes.forEach(translateTree);
        if (mutation.type === "attributes") translateAttributes(mutation.target as Element);
      }
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["placeholder", "title", "aria-label"] });
    return () => observer.disconnect();
  }, [alphabet, ready]);

  return rootRef;
}

const timeZone = "Asia/Tashkent";
const monthNames = ["yanvar", "fevral", "mart", "aprel", "may", "iyun", "iyul", "avgust", "sentabr", "oktabr", "noyabr", "dekabr"];
const weekdayNames = ["Yakshanba", "Dushanba", "Seshanba", "Chorshanba", "Payshanba", "Juma", "Shanba"];
const weekdayShort = ["Yak", "Du", "Se", "Ch", "Pa", "Ju", "Sha"];

function BrandMark() {
  return <div className="brand-mark" aria-hidden="true"><span className="brand-mark-ring" /><span className="brand-mark-core">IN</span></div>;
}

function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("") || "?";
}

function avatarColor(id: number) {
  return ["blue", "amber", "violet", "green", "red"][Math.abs(id) % 5];
}

function localDateKey(value: Date | string = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(toDate(value));
}

function dateFromKey(key: string) {
  return new Date(`${key}T12:00:00Z`);
}

function keyFromDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function addDays(key: string, amount: number) {
  const date = dateFromKey(key);
  date.setUTCDate(date.getUTCDate() + amount);
  return keyFromDate(date);
}

function startOfWeek(key: string) {
  const date = dateFromKey(key);
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 1);
  return keyFromDate(date);
}

function toDate(value: string | Date) {
  if (value instanceof Date) return value;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(" ", "T")}Z` : value;
  return new Date(normalized);
}

function formatDateTime(value: string | Date, dateOnly = false) {
  const key = localDateKey(value);
  const label = `${Number(key.slice(8, 10))}-${monthNames[Number(key.slice(5, 7)) - 1]}`;
  return dateOnly ? label : `${label}, ${formatTime(value)}`;
}

function formatFullDate(key: string) {
  const date = dateFromKey(key);
  return `${weekdayNames[date.getUTCDay()]}, ${Number(key.slice(8, 10))}-${monthNames[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}`;
}

function formatTime(value: string | Date) {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(toDate(value));
}

function localDateTimeParts(value: string | Date) {
  return { date: localDateKey(value), time: formatTime(value) };
}

function deadlineLabel(task: Task) {
  if (!task.deadlineIso) return task.recurring ? task.recurrence ?? "Davomiy" : "Muddat belgilanmagan";
  const key = localDateKey(task.deadlineIso);
  const today = localDateKey();
  const prefix = key === today ? "Bugun" : key === addDays(today, 1) ? "Ertaga" : formatDateTime(task.deadlineIso, true);
  return `${prefix}, ${formatTime(task.deadlineIso)}`;
}

function deadlineTone(task: Task) {
  if (task.status === "Bajarildi" || !task.deadlineIso) return "";
  if (new Date(task.deadlineIso) < new Date()) return "danger";
  if (localDateKey(task.deadlineIso) === localDateKey()) return "warning";
  return "";
}

function humanSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

async function readJson<T>(response: Response): Promise<T> {
  const payload = await response.json() as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || "Amal bajarilmadi");
  return payload;
}

export default function Dashboard({ identity }: { identity: Identity }) {
  const [data, setData] = useState<Bootstrap | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [activeNav, setActiveNav] = useState("Bosh sahifa");
  const [search, setSearch] = useState("");
  const [taskFilter, setTaskFilter] = useState("Barchasi");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [modal, setModal] = useState<ModalState>(null);
  const [toast, setToast] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const [alphabet, setAlphabet] = useState<Alphabet>("lotin");
  const alphabetRoot = useAlphabetRenderer(alphabet, !loading && Boolean(data) && !loadError);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const saved = window.localStorage.getItem("ijro-alphabet");
      if (saved === "lotin" || saved === "kiril") setAlphabet(saved);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function chooseAlphabet(value: Alphabet) {
    setAlphabet(value);
    window.localStorage.setItem("ijro-alphabet", value);
  }

  const refresh = useCallback(async () => {
    try {
      const payload = await readJson<Bootstrap>(await fetch("/api/bootstrap", { cache: "no-store" }));
      setData(payload);
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Tizim ma’lumotlarini yuklab bo‘lmadi");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void refresh(); }, 0);
    const interval = window.setInterval(() => { if (!document.hidden) void refresh(); }, 60_000);
    const onVisibility = () => { if (!document.hidden) void refresh(); };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  function notify(text: string, tone: "ok" | "error" = "ok") {
    setToast({ text, tone });
    window.setTimeout(() => setToast(null), 3800);
  }

  async function run(action: () => Promise<unknown>, success: string, close = true) {
    try {
      await action();
      if (close) setModal(null);
      await refresh();
      notify(success);
      return true;
    } catch (error) {
      notify(error instanceof Error ? error.message : "Amal bajarilmadi", "error");
      return false;
    }
  }

  if (loading) return <div className="auth-loading"><BrandMark /><span>Tizim va vakolatlar tekshirilmoqda...</span></div>;
  if (!data || loadError) {
    return (
      <main className="access-screen">
        <BrandMark />
        <span className="metric-icon red"><ShieldCheck size={26} /></span>
        <h1>Kirish cheklangan</h1>
        <p>{loadError || "Akkauntingiz tashkilot ro‘yxatida topilmadi."}</p>
        <small>{identity.email}</small>
        <div><button className="secondary-button" onClick={() => { setLoading(true); void refresh(); }}><RefreshCw size={17} /> Qayta tekshirish</button><a className="primary-button" href="/signout-with-chatgpt?return_to=/"><LogOut size={17} /> Boshqa akkaunt</a></div>
      </main>
    );
  }

  const { actor } = data;
  const assignableEmployees = data.employees.filter((employee) => data.assignableEmployeeIds.includes(employee.id) && employee.active);
  const navItems = [
    { label: "Bosh sahifa", icon: Home, show: true },
    { label: "Topshiriqlar", icon: ClipboardList, show: true, count: data.tasks.length },
    { label: "Davomiy vazifalar", icon: Repeat2, show: true, count: data.tasks.filter((task) => task.recurring).length },
    { label: "Yig‘ilishlar", icon: CalendarDays, show: true, count: data.meetings.filter((meeting) => new Date(meeting.startsAt) >= new Date()).length },
    { label: "Tashkilot tuzilmasi", icon: Building2, show: actor.roleCode !== "xodim" },
    { label: "Hisobotlar", icon: BarChart3, show: actor.permissions.canExport },
    { label: "Xodimlar", icon: UserCog, show: actor.permissions.canManageOrganization },
    { label: "Rollar", icon: ShieldCheck, show: actor.permissions.canManageRoles },
    { label: "Bo‘limlar", icon: Building2, show: actor.permissions.canManageOrganization },
    { label: "Telegram", icon: Send, show: actor.permissions.canConfigure },
    { label: "Audit jurnali", icon: Activity, show: actor.permissions.canViewAudit },
  ].filter((item) => item.show);
  const visibleTasks = data.tasks.filter((task) => {
    const query = search.trim().toLowerCase();
    const matchesSearch = !query || task.title.toLowerCase().includes(query) || task.assignments.some((assignment) => assignment.name.toLowerCase().includes(query));
    const matchesFilter = taskFilter === "Barchasi"
      || (taskFilter === "Bugun" && task.deadlineIso && localDateKey(task.deadlineIso) === localDateKey())
      || (taskFilter === "Kechikkan" && task.status !== "Bajarildi" && task.deadlineIso && new Date(task.deadlineIso) < new Date())
      || (taskFilter === "Davomiy" && task.recurring)
      || task.status === taskFilter;
    return matchesSearch && matchesFilter;
  });
  const completion = data.tasks.length ? Math.round(data.tasks.reduce((sum, task) => sum + task.progress, 0) / data.tasks.length) : 0;
  const overdue = data.tasks.filter((task) => task.status !== "Bajarildi" && task.deadlineIso && new Date(task.deadlineIso) < new Date()).length;
  const reportTasks = data.tasks;
  const reportMeetings = data.meetings;
  async function downloadExcel() {
    try {
      await exportExcel(reportTasks, reportMeetings, alphabet);
      notify("Excel hisoboti chiroyli shaklda tayyorlandi");
    } catch (error) {
      notify(error instanceof Error ? error.message : "Excel hisobotini tayyorlab bo‘lmadi", "error");
    }
  }

  return (
    <div ref={alphabetRoot} className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
        <div className="brand-row"><BrandMark /><div><strong>Ijro nazorati</strong><span>Boshqaruv portali</span></div><button className="icon-button sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Menyuni yopish"><X size={19} /></button></div>
        <nav className="main-nav" aria-label="Asosiy menyu">
          <p className="nav-label">Boshqaruv</p>
          {navItems.map((item, index) => {
            const Icon = item.icon;
            const adminStart = navItems.findIndex((nav) => nav.label === "Xodimlar");
            return <div key={item.label}>{index === adminStart ? <p className="nav-label secondary-label">Administrator</p> : null}<button className={`nav-item ${activeNav === item.label ? "active" : ""}`} onClick={() => { setActiveNav(item.label); setSidebarOpen(false); }}><Icon size={19} /><span>{item.label}</span>{item.count !== undefined ? <em>{item.count}</em> : null}</button></div>;
          })}
        </nav>
        <div className="alphabet-switcher" data-alphabet-static="true" role="group" aria-label="Alifbo / Алифбо">
          <span>Алифбо</span>
          <div>
            <button className={alphabet === "lotin" ? "active" : ""} onClick={() => chooseAlphabet("lotin")} aria-pressed={alphabet === "lotin"}>Lotin</button>
            <button className={alphabet === "kiril" ? "active" : ""} onClick={() => chooseAlphabet("kiril")} aria-pressed={alphabet === "kiril"}>Кирилл</button>
          </div>
        </div>
        <div className="role-access-card"><ShieldCheck size={17} /><div><strong>{actor.roleName}</strong><span>{actor.department}</span></div></div>
        <div className="profile-card"><span className="profile-avatar">{initials(actor.name)}</span><span className="profile-copy"><strong>{actor.name}</strong><small>{actor.email}</small></span><a className="profile-logout" href="/signout-with-chatgpt?return_to=/" aria-label="Tizimdan chiqish"><LogOut size={17} /></a></div>
      </aside>
      {sidebarOpen ? <button className="sidebar-scrim" onClick={() => setSidebarOpen(false)} aria-label="Menyuni yopish" /> : null}

      <main className="main-content">
        <header className="topbar">
          <div className="greeting-wrap"><button className="icon-button menu-button" onClick={() => setSidebarOpen(true)} aria-label="Menyuni ochish"><Menu size={21} /></button><div><p className="eyebrow">{formatFullDate(localDateKey())} · {activeNav}</p><h1>{activeNav === "Bosh sahifa" ? `Xayrli kun, ${actor.name.split(" ")[0]}` : activeNav}</h1></div></div>
          <div className="topbar-actions">
            {(activeNav === "Bosh sahifa" || activeNav.includes("Topshiriq") || activeNav === "Davomiy vazifalar") ? <label className="search-box"><Search size={19} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Topshiriq yoki ijrochini qidirish..." /></label> : null}
            {actor.permissions.canViewAudit ? <button className="icon-button notification-button" onClick={() => setActiveNav("Audit jurnali")} aria-label="Audit jurnalini ochish"><Bell size={20} />{data.audit.length ? <span /> : null}</button> : null}
            {activeNav === "Yig‘ilishlar" && actor.permissions.canCreateMeeting ? <button className="primary-button" onClick={() => setModal({ type: "meeting-new" })}><Plus size={18} /> Yangi yig‘ilish</button> : actor.permissions.canCreateTask && !["Xodimlar", "Rollar", "Bo‘limlar", "Telegram", "Audit jurnali"].includes(activeNav) ? <button className="primary-button" onClick={() => setModal({ type: "task-new" })}><Plus size={18} /> Yangi topshiriq</button> : null}
          </div>
        </header>

        <div className="page-content">
          {activeNav === "Bosh sahifa" ? <DashboardHome data={data} completion={completion} overdue={overdue} tasks={visibleTasks.slice(0, 8)} setFilter={setTaskFilter} filter={taskFilter} onOpenTask={(taskId) => setModal({ type: "task-detail", taskId })} onPin={(task) => void run(() => patchTask(task.id, { action: "pin", pinned: !task.pinned }), task.pinned ? "Topshiriq ish stolidan olindi" : "Topshiriq ish stoliga mahkamlandi", false)} onCalendar={() => setActiveNav("Yig‘ilishlar")} onExport={() => void downloadExcel()} /> : null}
          {activeNav === "Topshiriqlar" || activeNav === "Davomiy vazifalar" ? <TasksPage title={activeNav} tasks={visibleTasks.filter((task) => activeNav === "Topshiriqlar" || task.recurring)} permissions={actor.permissions} onNew={() => setModal({ type: "task-new" })} onExport={() => void downloadExcel()} onOpen={(taskId) => setModal({ type: "task-detail", taskId })} onPin={(task) => void run(() => patchTask(task.id, { action: "pin", pinned: !task.pinned }), task.pinned ? "Topshiriq ish stolidan olindi" : "Topshiriq ish stoliga mahkamlandi", false)} /> : null}
          {activeNav === "Yig‘ilishlar" ? <MeetingsPage meetings={data.meetings} canCreate={actor.permissions.canCreateMeeting} onNew={(date) => setModal({ type: "meeting-new", defaultDate: date })} onEdit={(meeting) => setModal({ type: "meeting-new", meeting })} onDelete={(meeting) => {
            if (!window.confirm(alphabetText(`“${meeting.title}” yig‘ilishini bekor qilasizmi?`, alphabet))) return;
            void run(async () => {
              await readJson(await fetch(`/api/meetings?id=${meeting.id}`, { method: "DELETE" }));
            }, "Yig‘ilish bekor qilindi", false);
          }} /> : null}
          {activeNav === "Tashkilot tuzilmasi" ? <OrganizationPage employees={data.employees.filter((employee) => employee.active)} departments={data.departments} /> : null}
          {activeNav === "Hisobotlar" ? <ReportsPage tasks={data.tasks} departments={data.departments} onExport={() => void downloadExcel()} /> : null}
          {activeNav === "Xodimlar" ? <EmployeesPage employees={data.employees} roles={data.roles} onAdd={() => setModal({ type: "employee" })} onEdit={(employee) => setModal({ type: "employee", employee })} onLink={(employee) => setModal({ type: "telegram-link", employee })} /> : null}
          {activeNav === "Rollar" ? <RolesPage roles={data.roles} employees={data.employees} onAdd={() => setModal({ type: "role" })} onEdit={(role) => setModal({ type: "role", role })} /> : null}
          {activeNav === "Bo‘limlar" ? <DepartmentsPage departments={data.departments} employees={data.employees} onAdd={() => setModal({ type: "department" })} onEdit={(department) => setModal({ type: "department", department })} /> : null}
          {activeNav === "Telegram" ? <TelegramPage status={data.telegram} employees={data.employees} onActivate={() => void run(async () => { await readJson(await fetch("/api/admin/telegram/setup", { method: "POST" })); }, "Telegram webhooki faollashtirildi", false)} onProcess={() => void run(async () => { await readJson(await fetch("/api/reminders/process", { method: "POST" })); }, "Eslatma navbati qayta ishlandi", false)} onLink={(employee) => setModal({ type: "telegram-link", employee })} /> : null}
          {activeNav === "Audit jurnali" ? <AuditPage items={data.audit} /> : null}
        </div>
      </main>

      {modal?.type === "task-new" ? <TaskModal employees={assignableEmployees} onClose={() => setModal(null)} onSubmit={async (form, files) => {
        try {
          const response = await readJson<{ task?: Task }>(await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(form) }));
          if (!response.task) throw new Error("Topshiriq saqlanganini tasdiqlab bo‘lmadi");
          const uploads = await Promise.allSettled(files.map(async (file) => {
            const upload = new FormData();
            upload.append("taskId", String(response.task!.id));
            upload.append("file", file);
            await readJson(await fetch("/api/files", { method: "POST", body: upload }));
          }));
          const failed = uploads.filter((item) => item.status === "rejected").length;
          setModal(null);
          await refresh();
          notify(failed ? `Topshiriq saqlandi, ${failed} ta fayl yuklanmadi` : "Topshiriq saqlandi va ijrochilarga yuborildi", failed ? "error" : "ok");
          return true;
        } catch (error) {
          notify(error instanceof Error ? error.message : "Topshiriq saqlanmadi", "error");
          return false;
        }
      }} /> : null}
      {modal?.type === "task-edit" ? <TaskEditModal task={modal.task} onClose={() => setModal(null)} onSubmit={(payload) => run(() => patchTask(modal.task.id, { action: "update", ...payload }), "Topshiriq ma’lumotlari yangilandi")} /> : null}
      {modal?.type === "meeting-new" ? <MeetingModal meeting={modal.meeting} defaultDate={modal.defaultDate} employees={data.employees.filter((employee) => employee.active)} onClose={() => setModal(null)} onSubmit={(form) => run(async () => {
        await readJson(await fetch("/api/meetings", { method: modal.meeting ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(modal.meeting ? { ...form, id: modal.meeting.id } : form) }));
      }, modal.meeting ? "Yig‘ilish ma’lumotlari yangilandi" : "Yig‘ilish taqvimga kiritildi")} /> : null}
      {modal?.type === "task-detail" ? (() => { const task = data.tasks.find((item) => item.id === modal.taskId); return task ? <TaskDetail key={`${task.id}-${task.progress}-${task.status}-${task.assignments.map((assignment) => `${assignment.id}:${assignment.progress}:${assignment.status}`).join(",")}`} task={task} actor={actor} alphabet={alphabet} assignableEmployees={assignableEmployees} onClose={() => setModal(null)} onEdit={() => setModal({ type: "task-edit", task })} onArchive={() => {
        if (!window.confirm(alphabetText(`“${task.title}” topshirig‘ini arxivlaysizmi?`, alphabet))) return;
        void run(() => patchTask(task.id, { action: "archive" }), "Topshiriq arxivlandi");
      }} onChanged={async (message) => { await refresh(); notify(message); }} onFailed={(message) => notify(message, "error")} /> : null; })() : null}
      {modal?.type === "employee" ? <EmployeeModal employee={modal.employee} roles={data.roles.filter((role) => role.active)} departments={data.departments.filter((department) => department.active)} employees={data.employees.filter((employee) => employee.active && employee.id !== modal.employee?.id)} onClose={() => setModal(null)} onSubmit={(payload) => void run(async () => { await readJson(await fetch("/api/admin/employees", { method: modal.employee ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(modal.employee ? { ...payload, id: modal.employee.id } : payload) })); }, modal.employee ? "Xodim ma’lumotlari yangilandi" : "Yangi xodim qo‘shildi")} /> : null}
      {modal?.type === "role" ? <RoleModal role={modal.role} onClose={() => setModal(null)} onSubmit={(payload) => void run(async () => { await readJson(await fetch("/api/admin/roles", { method: modal.role ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(modal.role ? { ...payload, id: modal.role.id } : payload) })); }, modal.role ? "Rol vakolatlari yangilandi" : "Yangi rol yaratildi")} /> : null}
      {modal?.type === "department" ? <DepartmentModal department={modal.department} departments={data.departments.filter((department) => department.active)} onClose={() => setModal(null)} onSubmit={(payload) => void run(async () => { await readJson(await fetch("/api/admin/departments", { method: modal.department ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(modal.department ? { ...payload, id: modal.department.id } : payload) })); }, modal.department ? "Bo‘lim ma’lumotlari yangilandi" : "Yangi bo‘lim yaratildi")} /> : null}
      {modal?.type === "telegram-link" ? <TelegramLinkModal state={modal} configured={data.telegram.configured} onClose={() => setModal(null)} onCreate={async () => {
        try {
          const payload = await readJson<{ link: { token: string; url: string | null; expiresAt: string } }>(await fetch("/api/telegram/link", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employeeId: modal.employee.id }) }));
          setModal({ ...modal, link: payload.link });
        } catch (error) {
          notify(error instanceof Error ? error.message : "Telegram ulash havolasi yaratilmadi", "error");
        }
      }} onTest={() => void run(async () => { await readJson(await fetch("/api/telegram/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ employeeId: modal.employee.id }) })); }, "Sinov xabari yuborildi", false)} /> : null}
      {toast ? <div className={`toast ${toast.tone === "error" ? "toast-error" : ""}`}>{toast.tone === "ok" ? <Check size={18} /> : <CircleAlert size={18} />}{toast.text}</div> : null}
    </div>
  );
}

async function patchTask(id: number, payload: Record<string, unknown>) {
  await readJson(await fetch("/api/tasks", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, ...payload }) }));
}

function reportDateTime(value: string | Date) {
  const key = localDateKey(value);
  return `${key.slice(8, 10)}.${key.slice(5, 7)}.${key.slice(0, 4)} ${formatTime(value)}`;
}

function styleTableSheet(
  XLSX: typeof import("xlsx-js-style"),
  sheet: import("xlsx-js-style").WorkSheet,
  rowCount: number,
  columnCount: number,
  statusColumn?: number,
  priorityColumn?: number,
) {
  const thinBorder = {
    top: { style: "thin", color: { rgb: "DCE4EF" } },
    bottom: { style: "thin", color: { rgb: "DCE4EF" } },
    left: { style: "thin", color: { rgb: "DCE4EF" } },
    right: { style: "thin", color: { rgb: "DCE4EF" } },
  };
  for (let row = 0; row < rowCount; row += 1) {
    for (let column = 0; column < columnCount; column += 1) {
      const address = XLSX.utils.encode_cell({ r: row, c: column });
      const cell = sheet[address];
      if (!cell) continue;
      if (row === 0) {
        cell.s = {
          font: { name: "Aptos", bold: true, color: { rgb: "FFFFFF" }, sz: 11 },
          fill: { patternType: "solid", fgColor: { rgb: "1957D2" } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
          border: thinBorder,
        };
      } else {
        cell.s = {
          font: { name: "Aptos", color: { rgb: "253047" }, sz: 10 },
          fill: { patternType: "solid", fgColor: { rgb: row % 2 === 0 ? "F7F9FC" : "FFFFFF" } },
          alignment: { vertical: "top", wrapText: true },
          border: thinBorder,
        };
      }
    }
  }

  const statusColors: Record<string, { background: string; text: string }> = {
    Bajarildi: { background: "E7F6EF", text: "087A4F" },
    [latinToCyrillic("Bajarildi")]: { background: "E7F6EF", text: "087A4F" },
    Kechikkan: { background: "FDECEB", text: "B42318" },
    [latinToCyrillic("Kechikkan")]: { background: "FDECEB", text: "B42318" },
    Jarayonda: { background: "EAF1FF", text: "1957D2" },
    [latinToCyrillic("Jarayonda")]: { background: "EAF1FF", text: "1957D2" },
    "Ko‘rib chiqilmoqda": { background: "F0EDFF", text: "5B4BB7" },
    [latinToCyrillic("Ko‘rib chiqilmoqda")]: { background: "F0EDFF", text: "5B4BB7" },
    Faol: { background: "FFF4E5", text: "B35F00" },
    [latinToCyrillic("Faol")]: { background: "FFF4E5", text: "B35F00" },
    Davomiy: { background: "F0EDFF", text: "5B4BB7" },
    [latinToCyrillic("Davomiy")]: { background: "F0EDFF", text: "5B4BB7" },
  };
  if (statusColumn !== undefined) {
    for (let row = 1; row < rowCount; row += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: statusColumn })];
      const colors = cell ? statusColors[String(cell.v)] : undefined;
      if (cell && colors) {
        cell.s = {
          ...cell.s,
          font: { name: "Aptos", bold: true, color: { rgb: colors.text }, sz: 10 },
          fill: { patternType: "solid", fgColor: { rgb: colors.background } },
          alignment: { horizontal: "center", vertical: "center", wrapText: true },
        };
      }
    }
  }

  const priorityColors: Record<string, { background: string; text: string }> = {
    Yuqori: { background: "FDECEB", text: "B42318" },
    [latinToCyrillic("Yuqori")]: { background: "FDECEB", text: "B42318" },
    "O‘rta": { background: "FFF4E5", text: "B35F00" },
    [latinToCyrillic("O‘rta")]: { background: "FFF4E5", text: "B35F00" },
    Oddiy: { background: "E7F6EF", text: "087A4F" },
    [latinToCyrillic("Oddiy")]: { background: "E7F6EF", text: "087A4F" },
  };
  if (priorityColumn !== undefined) {
    for (let row = 1; row < rowCount; row += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r: row, c: priorityColumn })];
      const colors = cell ? priorityColors[String(cell.v)] : undefined;
      if (cell && colors) {
        cell.s = {
          ...cell.s,
          font: { name: "Aptos", bold: true, color: { rgb: colors.text }, sz: 10 },
          fill: { patternType: "solid", fgColor: { rgb: colors.background } },
          alignment: { horizontal: "center", vertical: "center" },
        };
      }
    }
  }

  sheet["!rows"] = [{ hpt: 34 }, ...Array.from({ length: Math.max(0, rowCount - 1) }, () => ({ hpt: 31 }))];
  sheet["!autofilter"] = { ref: `A1:${XLSX.utils.encode_col(columnCount - 1)}${rowCount}` };
  sheet["!freeze"] = { xSplit: 0, ySplit: 1, topLeftCell: "A2", activePane: "bottomLeft", state: "frozen" };
  sheet["!sheetViews"] = [{ showGridLines: false }];
}

async function exportExcel(tasks: Task[], meetings: Meeting[], alphabet: Alphabet) {
  const XLSX = await import("xlsx-js-style");
  const tx = (value: string) => alphabetText(value, alphabet);
  const workbook = XLSX.utils.book_new();
  workbook.Props = {
    Title: tx("Ijro nazorati hisoboti"),
    Subject: tx("Topshiriqlar va yig‘ilishlar bo‘yicha jamlanma"),
    Author: "Ijro nazorati",
    Company: tx("Avtomobil yo‘llari qo‘mitasi"),
    CreatedDate: new Date(),
  };

  const completed = tasks.filter((task) => task.status === "Bajarildi").length;
  const overdue = tasks.filter((task) => task.status !== "Bajarildi" && task.deadlineIso && new Date(task.deadlineIso) < new Date()).length;
  const recurring = tasks.filter((task) => task.recurring).length;
  const averageProgress = tasks.length ? Math.round(tasks.reduce((sum, task) => sum + task.progress, 0) / tasks.length) : 0;
  const upcomingMeetings = meetings.filter((meeting) => new Date(meeting.startsAt) >= new Date()).length;
  const summaryRows = [
    [tx("IJRO NAZORATI — UMUMIY HISOBOT"), "", "", "", "", ""],
    [tx("Hisobot shakllantirilgan vaqt"), reportDateTime(new Date()), "", "", "", ""],
    [],
    [tx("ASOSIY KO‘RSATKICHLAR"), "", "", "", "", ""],
    [tx("Jami topshiriq"), tx("Bajarilgan"), tx("Kechikkan"), tx("Davomiy"), tx("O‘rtacha ijro"), tx("Kelgusi yig‘ilish")],
    [tasks.length, completed, overdue, recurring, averageProgress / 100, upcomingMeetings],
    [],
    [tx("HISOBOT TARKIBI"), "", "", "", "", ""],
    [tx("Topshiriqlar"), tx("Barcha ko‘rinadigan topshiriqlar, ijrochilar, muddatlar va fayllar")],
    [tx("Yig‘ilishlar"), tx("Sana, vaqt, joy, format va ishtirokchilar ro‘yxati")],
    [],
    [tx("Izoh"), tx("Hisobot foydalanuvchining tizimdagi vakolati doirasidagi ma’lumotlardan avtomatik shakllantirildi.")],
  ];
  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet["!merges"] = [
    XLSX.utils.decode_range("A1:F1"),
    XLSX.utils.decode_range("A4:F4"),
    XLSX.utils.decode_range("A8:F8"),
    XLSX.utils.decode_range("B9:F9"),
    XLSX.utils.decode_range("B10:F10"),
    XLSX.utils.decode_range("B12:F12"),
  ];
  summarySheet["!cols"] = [{ wch: 23 }, { wch: 23 }, { wch: 18 }, { wch: 18 }, { wch: 18 }, { wch: 22 }];
  summarySheet["!rows"] = [{ hpt: 38 }, { hpt: 24 }, { hpt: 10 }, { hpt: 27 }, { hpt: 32 }, { hpt: 42 }, { hpt: 10 }, { hpt: 27 }, { hpt: 30 }, { hpt: 30 }, { hpt: 10 }, { hpt: 38 }];
  summarySheet["!sheetViews"] = [{ showGridLines: false }];
  for (const range of ["A1", "A4", "A8"]) {
    summarySheet[range].s = {
      font: { name: "Aptos Display", bold: true, color: { rgb: "FFFFFF" }, sz: range === "A1" ? 18 : 11 },
      fill: { patternType: "solid", fgColor: { rgb: range === "A1" ? "123B84" : "1957D2" } },
      alignment: { horizontal: "left", vertical: "center" },
    };
  }
  for (let column = 0; column < 6; column += 1) {
    const header = summarySheet[XLSX.utils.encode_cell({ r: 4, c: column })];
    const value = summarySheet[XLSX.utils.encode_cell({ r: 5, c: column })];
    header.s = {
      font: { name: "Aptos", bold: true, color: { rgb: "334155" }, sz: 10 },
      fill: { patternType: "solid", fgColor: { rgb: "EAF1FF" } },
      alignment: { horizontal: "center", vertical: "center", wrapText: true },
      border: { bottom: { style: "thin", color: { rgb: "C7D7F4" } } },
    };
    value.s = {
      font: { name: "Aptos Display", bold: true, color: { rgb: column === 2 && overdue ? "B42318" : "123B84" }, sz: 20 },
      fill: { patternType: "solid", fgColor: { rgb: "F8FAFD" } },
      alignment: { horizontal: "center", vertical: "center" },
      border: { bottom: { style: "thin", color: { rgb: "DCE4EF" } } },
    };
  }
  summarySheet["E6"].z = "0%";
  for (const address of ["A2", "B2", "A9", "B9", "A10", "B10", "A12", "B12"]) {
    if (!summarySheet[address]) continue;
    summarySheet[address].s = {
      font: { name: "Aptos", bold: address.startsWith("A"), color: { rgb: address.startsWith("A") ? "334155" : "667085" }, sz: 10 },
      alignment: { vertical: "top", wrapText: true },
    };
  }
  XLSX.utils.book_append_sheet(workbook, summarySheet, tx("Qisqa hisobot"));

  const taskHeaders = [
    "№", "ID", "Topshiriq nomi", "Batafsil izoh", "Topshiriq beruvchi", "Ijrochilar",
    "Bo‘limlar", "Yaratilgan sana", "Muddat", "Holat", "Bajarilish (%)", "Ustuvorlik",
    "Davomiy", "Takrorlanish", "Fayllar soni", "Fayl nomlari", "Telegram",
  ].map(tx);
  const taskRows = tasks.map((task, index) => [
    index + 1,
    task.id,
    tx(task.title),
    tx(task.description || "—"),
    tx(task.creator.name),
    tx(task.assignments.map((item) => item.name).join(", ") || "Ijrochi biriktirilmagan"),
    tx([...new Set(task.assignments.map((item) => item.department).filter(Boolean))].join(", ") || "—"),
    reportDateTime(task.createdAt),
    task.deadlineIso ? reportDateTime(task.deadlineIso) : tx("Belgilanmagan"),
    tx(task.status),
    task.progress,
    tx(task.priority),
    tx(task.recurring ? "Ha" : "Yo‘q"),
    tx(task.recurrence || "—"),
    task.attachments.length,
    task.attachments.map((item) => item.fileName).join(", ") || "—",
    tx(task.notifyTelegram ? "Yoqilgan" : "O‘chirilgan"),
  ]);
  const taskSheet = XLSX.utils.aoa_to_sheet([taskHeaders, ...taskRows]);
  taskSheet["!cols"] = [
    { wch: 6 }, { wch: 7 }, { wch: 34 }, { wch: 42 }, { wch: 25 }, { wch: 38 },
    { wch: 29 }, { wch: 19 }, { wch: 19 }, { wch: 19 }, { wch: 15 }, { wch: 15 },
    { wch: 12 }, { wch: 18 }, { wch: 14 }, { wch: 30 }, { wch: 14 },
  ];
  styleTableSheet(XLSX, taskSheet, taskRows.length + 1, taskHeaders.length, 9, 11);
  for (let row = 1; row <= taskRows.length; row += 1) {
    const progressCell = taskSheet[XLSX.utils.encode_cell({ r: row, c: 10 })];
    if (progressCell) {
      progressCell.z = '0"%"';
      progressCell.s = { ...progressCell.s, font: { name: "Aptos", bold: true, color: { rgb: "1957D2" } }, alignment: { horizontal: "center", vertical: "center" } };
    }
  }
  XLSX.utils.book_append_sheet(workbook, taskSheet, tx("Topshiriqlar"));

  const meetingHeaders = [
    "№", "ID", "Yig‘ilish mavzusi", "Sana", "Boshlanish", "Tugash", "O‘tkazilish joyi",
    "Format", "Ishtirokchilar", "Bo‘limlar", "Eslatma", "Telegram", "Yaratuvchi",
  ].map(tx);
  const meetingRows = meetings.map((meeting, index) => [
    index + 1,
    meeting.id,
    tx(meeting.title),
    reportDateTime(meeting.startsAt).slice(0, 10),
    formatTime(meeting.startsAt),
    meeting.endsAt ? formatTime(meeting.endsAt) : "—",
    tx(meeting.place),
    tx(meeting.format),
    tx(meeting.participants.map((item) => item.name).join(", ") || "Ishtirokchi biriktirilmagan"),
    tx([...new Set(meeting.participants.map((item) => item.department).filter(Boolean))].join(", ") || "—"),
    tx(`${meeting.reminderMinutes} daqiqa oldin`),
    tx(meeting.notifyTelegram ? "Yoqilgan" : "O‘chirilgan"),
    tx(meeting.creator),
  ]);
  const meetingSheet = XLSX.utils.aoa_to_sheet([meetingHeaders, ...meetingRows]);
  meetingSheet["!cols"] = [
    { wch: 6 }, { wch: 7 }, { wch: 36 }, { wch: 14 }, { wch: 13 }, { wch: 13 },
    { wch: 35 }, { wch: 15 }, { wch: 40 }, { wch: 28 }, { wch: 20 }, { wch: 14 }, { wch: 25 },
  ];
  styleTableSheet(XLSX, meetingSheet, meetingRows.length + 1, meetingHeaders.length);
  XLSX.utils.book_append_sheet(workbook, meetingSheet, tx("Yig‘ilishlar"));

  XLSX.writeFile(workbook, `ijro-nazorati-hisobot-${localDateKey()}.xlsx`, {
    bookType: "xlsx",
    compression: true,
    cellStyles: true,
  });
}

function PageIntro({ kicker, title, description, actions }: { kicker: string; title: string; description: string; actions?: ReactNode }) {
  return <div className="module-intro"><div><p className="section-kicker">{kicker}</p><h2>{title}</h2><p>{description}</p></div>{actions ? <div className="module-actions">{actions}</div> : null}</div>;
}

function MetricCards({ tasks, overdue, completion }: { tasks: Task[]; overdue: number; completion: number }) {
  const today = tasks.filter((task) => task.deadlineIso && localDateKey(task.deadlineIso) === localDateKey()).length;
  return <section className="metric-grid" aria-label="Asosiy ko‘rsatkichlar"><article className="metric-card"><span className="metric-icon blue"><ClipboardList size={23} /></span><div><span>Ko‘rinadigan topshiriqlar</span><strong>{tasks.length}</strong><small className="positive">Server vakolati bo‘yicha</small></div></article><article className="metric-card"><span className="metric-icon amber"><Clock3 size={23} /></span><div><span>Bugun muddati</span><strong className="amber-text">{today}</strong><small>Kunlik nazorat</small></div></article><article className="metric-card danger-card"><span className="metric-icon red"><CircleAlert size={23} /></span><div><span>Kechikkan</span><strong className="red-text">{overdue}</strong><small className="negative">Nazorat talab etadi</small></div></article><article className="metric-card progress-card"><span className="metric-icon green"><CheckCircle2 size={23} /></span><div><span>Bajarilish</span><strong>{completion}%</strong><small className="positive">O‘rtacha ijro darajasi</small></div><div className="metric-progress"><i style={{ width: `${completion}%` }} /></div></article></section>;
}

function DashboardHome({ data, tasks, overdue, completion, filter, setFilter, onOpenTask, onPin, onCalendar, onExport }: { data: Bootstrap; tasks: Task[]; overdue: number; completion: number; filter: string; setFilter: (value: string) => void; onOpenTask: (id: number) => void; onPin: (task: Task) => void; onCalendar: () => void; onExport: () => void }) {
  const todayMeetings = data.meetings.filter((meeting) => localDateKey(meeting.startsAt) === localDateKey());
  const departmentStats = departmentPerformance(data.tasks);
  return <><MetricCards tasks={data.tasks} overdue={overdue} completion={completion} /><section className="workspace-grid"><div className="workspace-main">{data.tasks.some((task) => task.pinned) ? <article className="pinned-strip"><div className="pinned-title"><span><Pin size={16} /></span><div><strong>Ish stoliga mahkamlangan</strong><small>Shaxsiy muhim topshiriqlar</small></div></div><div className="pinned-items">{data.tasks.filter((task) => task.pinned).slice(0, 3).map((task) => <button key={task.id} className="pinned-item" onClick={() => onOpenTask(task.id)}><span>{task.title}</span><small>{deadlineLabel(task)}</small></button>)}</div></article> : null}<article className="panel tasks-panel"><div className="tasks-header"><div><p className="section-kicker">KUNLIK NAZORAT</p><h2>Faol topshiriqlar</h2></div><div className="task-tools"><div className="filter-group">{["Barchasi", "Bugun", "Kechikkan", "Davomiy"].map((item) => <button key={item} className={filter === item ? "active" : ""} onClick={() => setFilter(item)}>{item}</button>)}</div>{data.actor.permissions.canExport ? <button className="secondary-button" onClick={onExport}><Download size={16} /> Excel</button> : null}</div></div><TaskTable tasks={tasks} onOpen={onOpenTask} onPin={onPin} /></article></div><aside className="workspace-side"><article className="panel meetings-card"><div className="panel-heading compact"><div><p className="section-kicker">BUGUN</p><h2>Yig‘ilishlar</h2></div><span className="agenda-count">{todayMeetings.length} ta</span></div><div className="meeting-list">{todayMeetings.length ? todayMeetings.slice(0, 4).map((meeting) => <button className="meeting-item" key={meeting.id} onClick={onCalendar}><span className={`meeting-time ${avatarColor(meeting.id)}`}>{formatTime(meeting.startsAt)}</span><span><strong>{meeting.title}</strong><small><MapPin size={13} />{meeting.place}</small></span></button>) : <EmptyMini text="Bugun yig‘ilish yo‘q" />}</div><button className="wide-secondary" onClick={onCalendar}><CalendarDays size={16} /> Taqvimni ochish</button></article><article className="panel control-card"><div className="panel-heading compact"><div><p className="section-kicker">BO‘LIMLAR KESIMIDA</p><h2>Ijro holati</h2></div></div><div className="department-list">{departmentStats.slice(0, 5).map((item) => <div className="department-row" key={item.name}><div><span>{item.name}</span><strong>{item.progress}%</strong></div><span className="department-progress"><i style={{ width: `${item.progress}%` }} /></span></div>)}</div></article><article className="telegram-notice"><span className="telegram-large"><Send size={22} /></span><div><strong>Telegram eslatmalari</strong><p>{data.telegram.configured ? `${data.telegram.linkedEmployees} xodim ulangan, ${data.telegram.pendingJobs} xabar navbatda.` : "Bot kodi tayyor. Token kiritilgach webhook faollashtiriladi."}</p></div></article></aside></section></>;
}

function TaskTable({ tasks, onOpen, onPin }: { tasks: Task[]; onOpen: (id: number) => void; onPin: (task: Task) => void }) {
  return <div className="table-wrap"><table><thead><tr><th>Topshiriq</th><th>Ijrochilar</th><th>Muddat</th><th>Holat</th><th>Jarayon</th><th /></tr></thead><tbody>{tasks.map((task) => <tr key={task.id} className="clickable-row" onClick={() => onOpen(task.id)}><td><div className="task-title-cell"><button className={`pin-button ${task.pinned ? "pinned" : ""}`} onClick={(event) => { event.stopPropagation(); onPin(task); }} aria-label="Topshiriqni mahkamlash"><Pin size={15} /></button><div><strong>{task.title}</strong><span><em className={`priority priority-${task.priority.toLowerCase().replace("‘", "")}`}>{task.priority}</em>{task.attachments.length ? <small><Paperclip size={13} />{task.attachments.length} ta fayl</small> : null}</span></div></div></td><td><div className="assignee-cell"><div className="avatar-stack">{task.assignments.slice(0, 3).map((person) => <span key={person.employeeId} className={`person-avatar ${avatarColor(person.employeeId)}`} title={person.name}>{initials(person.name)}</span>)}</div><span>{task.assignments[0]?.name ?? "Ijrochi biriktirilmagan"}{task.assignments.length > 1 ? ` +${task.assignments.length - 1}` : ""}</span></div></td><td><span className={`deadline ${deadlineTone(task)}`}><CalendarDays size={15} />{deadlineLabel(task)}</span></td><td><span className={`status status-${task.status.toLowerCase().replaceAll("‘", "").replaceAll(" ", "-")}`}>{task.status}</span></td><td><div className="progress-cell"><strong>{task.progress}%</strong><span><i style={{ width: `${task.progress}%` }} /></span></div></td><td><ChevronRight size={17} /></td></tr>)}</tbody></table>{tasks.length === 0 ? <div className="empty-state"><Search size={25} /><strong>Topshiriq topilmadi</strong><span>Qidiruv yoki filtrni o‘zgartirib ko‘ring.</span></div> : null}</div>;
}

function TasksPage({ title, tasks, permissions, onNew, onExport, onOpen, onPin }: { title: string; tasks: Task[]; permissions: PermissionSet; onNew: () => void; onExport: () => void; onOpen: (id: number) => void; onPin: (task: Task) => void }) {
  return <section className="module-page"><PageIntro kicker="IJRO JARAYONI" title={title} description={title === "Davomiy vazifalar" ? "Takrorlanuvchi vazifalar va ularning navbatdagi muddatlarini nazorat qiling." : "Vakolatingiz doirasidagi topshiriqlarni muddat, ijrochi va holat bo‘yicha boshqaring."} actions={<>{permissions.canExport ? <button className="secondary-button" onClick={onExport}><FileSpreadsheet size={17} /> Excel’ga eksport</button> : null}{permissions.canCreateTask ? <button className="primary-button" onClick={onNew}><Plus size={17} /> Topshiriq qo‘shish</button> : null}</>} /><div className="summary-strip"><Summary icon={<ClipboardList size={20} />} tone="blue" label="Ko‘rsatilmoqda" value={`${tasks.length} ta`} /><Summary icon={<CircleAlert size={20} />} tone="red" label="Kechikkan" value={`${tasks.filter((task) => task.deadlineIso && new Date(task.deadlineIso) < new Date() && task.status !== "Bajarildi").length} ta`} /><Summary icon={<Repeat2 size={20} />} tone="violet" label="Davomiy" value={`${tasks.filter((task) => task.recurring).length} ta`} /><Summary icon={<Pin size={20} />} tone="green" label="Mahkamlangan" value={`${tasks.filter((task) => task.pinned).length} ta`} /></div><article className="panel management-panel"><div className="management-toolbar"><div className="toolbar-title"><SlidersHorizontal size={17} /><span>Topshiriqlar reyestri</span></div></div><div className="task-card-grid">{tasks.map((task) => <article className="task-detail-card clickable-card" key={task.id} onClick={() => onOpen(task.id)}><div className="task-detail-top"><span className={`priority priority-${task.priority.toLowerCase().replace("‘", "")}`}>{task.priority}</span><button className={`pin-button ${task.pinned ? "pinned" : ""}`} onClick={(event) => { event.stopPropagation(); onPin(task); }}><Pin size={16} /></button></div><h3>{task.title}</h3><div className="task-meta-line"><CalendarClock size={15} /><span>{deadlineLabel(task)}</span></div>{task.recurring ? <div className="task-meta-line recurring"><Repeat2 size={15} /><span>{task.recurrence}</span></div> : null}<div className="task-assignees-line"><div className="avatar-stack">{task.assignments.slice(0, 4).map((person) => <span key={person.employeeId} className={`person-avatar ${avatarColor(person.employeeId)}`}>{initials(person.name)}</span>)}</div><span>{task.assignments.map((person) => person.name).join(", ") || "Ijrochi yo‘q"}</span></div><div className="task-detail-bottom"><span className={`status status-${task.status.toLowerCase().replaceAll("‘", "").replaceAll(" ", "-")}`}>{task.status}</span><div className="card-progress"><span><i style={{ width: `${task.progress}%` }} /></span><strong>{task.progress}%</strong></div></div></article>)}</div>{tasks.length === 0 ? <div className="empty-state"><ClipboardList size={26} /><strong>Topshiriqlar yo‘q</strong><span>Yangi topshiriq berilganda shu yerda ko‘rinadi.</span></div> : null}</article></section>;
}

function Summary({ icon, tone, label, value }: { icon: ReactNode; tone: string; label: string; value: string }) {
  return <div><span className={`metric-icon ${tone}`}>{icon}</span><p><small>{label}</small><strong>{value}</strong></p></div>;
}

function MeetingsPage({ meetings, canCreate, onNew, onEdit, onDelete }: { meetings: Meeting[]; canCreate: boolean; onNew: (date: string) => void; onEdit: (meeting: Meeting) => void; onDelete: (meeting: Meeting) => void }) {
  const [selectedDate, setSelectedDate] = useState(localDateKey());
  const weekStart = startOfWeek(selectedDate);
  const days = Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  const selectedMeetings = meetings.filter((meeting) => localDateKey(meeting.startsAt) === selectedDate);
  const upcoming = meetings.filter((meeting) => new Date(meeting.startsAt) > new Date()).sort((a, b) => a.startsAt.localeCompare(b.startsAt))[0];
  return <section className="module-page"><PageIntro kicker="YIG‘ILISHLAR MODULI" title="Yig‘ilishlar taqvimi" description="Istalgan hafta va kunni tanlang; vaqt, joy, ishtirokchilar va eslatmalar shu kun bo‘yicha ko‘rsatiladi." actions={canCreate ? <button className="primary-button" onClick={() => onNew(selectedDate)}><Plus size={17} /> Yig‘ilish kiritish</button> : undefined} /><div className="calendar-navigation"><button className="secondary-button" onClick={() => setSelectedDate(addDays(selectedDate, -7))}><ChevronLeft size={17} /> Oldingi hafta</button><strong>{formatFullDate(weekStart)} — {formatFullDate(addDays(weekStart, 6))}</strong><button className="secondary-button" onClick={() => setSelectedDate(addDays(selectedDate, 7))}>Keyingi hafta <ChevronRight size={17} /></button></div><div className="calendar-strip">{days.map((key) => { const count = meetings.filter((meeting) => localDateKey(meeting.startsAt) === key).length; const dayName = weekdayShort[dateFromKey(key).getUTCDay()]; return <button className={selectedDate === key ? "active" : ""} key={key} onClick={() => setSelectedDate(key)}><small>{dayName}</small><strong>{Number(key.slice(-2))}</strong><span>{key === localDateKey() ? "Bugun" : count ? `${count} ta` : "—"}</span></button>; })}</div><div className="meetings-layout"><article className="panel agenda-panel"><div className="panel-heading"><div><p className="section-kicker">{formatFullDate(selectedDate).toUpperCase()}</p><h2>Kun tartibi</h2></div><span className="agenda-count">{selectedMeetings.length} ta yig‘ilish</span></div><div className="agenda-list">{selectedMeetings.map((meeting) => <article className="agenda-item" key={meeting.id}><div className="agenda-time"><strong>{formatTime(meeting.startsAt)}</strong><span>{meeting.endsAt ? `${formatTime(meeting.endsAt)} gacha` : `${meeting.reminderMinutes} daqiqa oldin`}</span></div><span className={`agenda-line ${avatarColor(meeting.id)}`} /><div className="agenda-copy"><div><span className={`format-badge ${meeting.format.toLowerCase()}`}>{meeting.format === "Onlayn" ? <Video size={12} /> : <MapPin size={12} />}{meeting.format}</span>{meeting.notifyTelegram ? <span className="telegram-mini"><Send size={11} /> Eslatma faol</span> : null}</div><h3>{meeting.title}</h3><p><MapPin size={14} />{meeting.place}</p><p><Users size={14} />{meeting.participants.map((item) => item.name).join(", ") || "Ishtirokchi yo‘q"}</p>{canCreate ? <div className="agenda-actions"><button className="secondary-button compact-button" onClick={() => onEdit(meeting)}><Pencil size={14} /> Tahrirlash</button><button className="danger-button compact-button" onClick={() => onDelete(meeting)}><Trash2 size={14} /> Bekor qilish</button></div> : null}</div></article>)}{selectedMeetings.length === 0 ? <div className="empty-state"><CalendarDays size={27} /><strong>Bu kunda yig‘ilish yo‘q</strong><span>Boshqa kunni tanlang yoki yangi yig‘ilish kiriting.</span></div> : null}</div></article><aside className="meeting-side-stack"><article className="panel assistant-card"><span className="metric-icon blue"><CalendarClock size={23} /></span><h3>Keyingi yig‘ilish</h3>{upcoming ? <><p>{formatDateTime(upcoming.startsAt)}</p><strong>{upcoming.title}</strong><div className="assistant-next"><small>{formatTime(upcoming.startsAt)}</small><span>{upcoming.place}</span></div></> : <p>Rejalashtirilgan yig‘ilish yo‘q</p>}</article><article className="panel reminder-rules"><div className="panel-heading compact"><div><p className="section-kicker">AVTOMATIK</p><h2>Eslatma qoidalari</h2></div><Send size={18} /></div><ul><li><Check size={14} />Bir kun oldin — kun tartibi</li><li><Check size={14} />Bir soat oldin — joy va vaqt</li><li><Check size={14} />15 daqiqa oldin — tezkor eslatma</li></ul></article></aside></div></section>;
}

function OrganizationPage({ employees, departments }: { employees: Employee[]; departments: Department[] }) {
  return <section className="module-page"><PageIntro kicker="TASHKILIY TUZILMA" title="Bo‘limlar va xodimlar" description="Amaldagi rahbarlik zanjiri, bo‘limlar va Telegram ulanish holati." /><article className="authority-banner"><ShieldCheck size={22} /><div><strong>Vakolatlar serverda tekshiriladi</strong><span>Topshiriq berish va ko‘rish doirasi rol, bo‘lim hamda bevosita rahbarlik zanjiriga asoslanadi.</span></div></article><div className="department-grid">{departments.filter((department) => department.active).map((department) => { const members = employees.filter((employee) => employee.departmentId === department.id); return <article className="panel department-card" key={department.id}><div className="department-card-head"><span className="metric-icon blue"><Building2 size={20} /></span><div><h3>{department.name}</h3><span>{members.length} nafar xodim</span></div></div><div className="employee-list">{members.map((employee) => <div className="employee-row" key={employee.id}><span className={`person-avatar ${avatarColor(employee.id)}`}>{initials(employee.name)}</span><span><strong>{employee.name}</strong><small>{employee.roleName} · {employee.position}</small></span><em className={employee.telegramLinked ? "online" : ""}>{employee.telegramLinked ? <Send size={12} /> : <WifiOff size={12} />}</em></div>)}{members.length === 0 ? <EmptyMini text="Xodim biriktirilmagan" /> : null}</div></article>; })}</div></section>;
}

function ReportsPage({ tasks, departments, onExport }: { tasks: Task[]; departments: Department[]; onExport: () => void }) {
  const completed = tasks.filter((task) => task.status === "Bajarildi").length;
  const overdue = tasks.filter((task) => task.status !== "Bajarildi" && task.deadlineIso && new Date(task.deadlineIso) < new Date()).length;
  const stats = departmentPerformance(tasks);
  return <section className="module-page"><PageIntro kicker="TAHLILIY MONITORING" title="Ijro hisobotlari" description="Ko‘rsatkichlar real topshiriqlar asosida hisoblanadi." actions={<button className="primary-button" onClick={onExport}><FileSpreadsheet size={17} /> Excel hisobot</button>} /><div className="report-grid"><article className="panel report-chart wide"><div className="panel-heading"><div><p className="section-kicker">BO‘LIMLAR</p><h2>Ijro ko‘rsatkichi</h2></div></div><div className="ranking-list">{stats.length ? stats.map((row, index) => <div key={row.name}><span className="rank-number">{index + 1}</span><strong>{row.name}</strong><span className="rank-bar"><i style={{ width: `${row.progress}%` }} /></span><em>{row.progress}%</em></div>) : departments.slice(0, 4).map((department, index) => <div key={department.id}><span className="rank-number">{index + 1}</span><strong>{department.name}</strong><span className="rank-bar"><i style={{ width: "0%" }} /></span><em>0%</em></div>)}</div></article><article className="panel report-chart"><div className="panel-heading compact"><div><p className="section-kicker">HOLATLAR</p><h2>Tezkor ko‘rsatkichlar</h2></div></div><div className="quick-stats"><div><strong>{tasks.length}</strong><span>Jami topshiriq</span></div><div><strong>{completed}</strong><span>Bajarilgan</span></div><div><strong>{overdue}</strong><span>Kechikkan</span></div></div></article></div></section>;
}

function departmentPerformance(tasks: Task[]) {
  const groups = new Map<string, number[]>();
  for (const task of tasks) for (const assignment of task.assignments) { const values = groups.get(assignment.department) ?? []; values.push(assignment.progress); groups.set(assignment.department, values); }
  return [...groups.entries()].filter(([name]) => name).map(([name, values]) => ({ name, progress: Math.round(values.reduce((a, b) => a + b, 0) / values.length) })).sort((a, b) => b.progress - a.progress);
}

function EmployeesPage({ employees, roles, onAdd, onEdit, onLink }: { employees: Employee[]; roles: Role[]; onAdd: () => void; onEdit: (employee: Employee) => void; onLink: (employee: Employee) => void }) {
  return <section className="module-page"><PageIntro kicker="ADMINISTRATOR" title="Xodimlar va akkauntlar" description="Xodimni email orqali tizimga kiriting, rol, bo‘lim, rahbar va Telegram hisobini biriktiring." actions={<button className="primary-button" onClick={onAdd}><UserPlus size={17} /> Xodim qo‘shish</button>} /><div className="summary-strip"><Summary icon={<Users size={20} />} tone="blue" label="Jami xodim" value={`${employees.length} nafar`} /><Summary icon={<CheckCircle2 size={20} />} tone="green" label="Faol" value={`${employees.filter((item) => item.active).length} nafar`} /><Summary icon={<Send size={20} />} tone="violet" label="Telegram ulangan" value={`${employees.filter((item) => item.telegramLinked).length} nafar`} /><Summary icon={<ShieldCheck size={20} />} tone="amber" label="Faol rollar" value={`${roles.filter((item) => item.active).length} ta`} /></div><article className="panel admin-table"><div className="table-wrap"><table><thead><tr><th>Xodim</th><th>Rol</th><th>Bo‘lim</th><th>Rahbar</th><th>Telegram</th><th>Holat</th><th /></tr></thead><tbody>{employees.map((employee) => { const manager = employees.find((item) => item.id === employee.managerId); return <tr key={employee.id}><td><div className="employee-cell"><span className={`person-avatar ${avatarColor(employee.id)}`}>{initials(employee.name)}</span><span><strong>{employee.name}</strong><small>{employee.email}</small></span></div></td><td><strong>{employee.roleName}</strong><small className="table-subtext">{employee.position}</small></td><td>{employee.department}</td><td>{manager?.name ?? "—"}</td><td><button className={`connection-pill ${employee.telegramLinked ? "connected" : ""}`} onClick={() => onLink(employee)}>{employee.telegramLinked ? <Wifi size={13} /> : <Link2 size={13} />}{employee.telegramLinked ? `@${employee.telegramUsername ?? "ulangan"}` : "Ulash"}</button></td><td><span className={`status ${employee.active ? "status-bajarildi" : "status-kechikkan"}`}>{employee.active ? "Faol" : "Faol emas"}</span></td><td><button className="secondary-button compact-button" onClick={() => onEdit(employee)}><UserCog size={15} /> Tahrirlash</button></td></tr>; })}</tbody></table></div></article></section>;
}

function RolesPage({ roles, employees, onAdd, onEdit }: { roles: Role[]; employees: Employee[]; onAdd: () => void; onEdit: (role: Role) => void }) {
  return <section className="module-page"><PageIntro kicker="ADMINISTRATOR" title="Rollar va vakolatlar" description="Yangi rol oching va uning ma’lumot ko‘rish, topshiriq berish hamda boshqaruv vakolatlarini belgilang." actions={<button className="primary-button" onClick={onAdd}><Plus size={17} /> Yangi rol</button>} /><div className="role-grid">{roles.map((role) => <article className={`panel role-card ${!role.active ? "inactive-card" : ""}`} key={role.id}><div className="role-card-head"><span className={`role-symbol ${role.code === "admin" ? "admin" : ""}`}><ShieldCheck size={21} /></span><div><h3>{role.name}</h3><span>{role.code} · {employees.filter((employee) => employee.roleId === role.id && employee.active).length} xodim</span></div>{role.isSystem ? <em>Tizim roli</em> : null}</div><div className="permission-tags"><span>Ko‘rish: {scopeLabel(role.permissions.viewScope)}</span><span>Topshirish: {scopeLabel(role.permissions.assignScope)}</span>{role.permissions.canManageOrganization ? <span>Xodimlar</span> : null}{role.permissions.canManageRoles ? <span>Rollar</span> : null}{role.permissions.canConfigure ? <span>Integratsiya</span> : null}</div><button className="wide-secondary" disabled={role.code === "admin"} onClick={() => onEdit(role)}><SlidersHorizontal size={16} /> Vakolatlarni tahrirlash</button></article>)}</div></section>;
}

function scopeLabel(scope: string) { return ({ all: "Barchasi", subtree: "Quyi tuzilma", department: "O‘z bo‘limi", own: "Faqat o‘zi", none: "Yo‘q" } as Record<string, string>)[scope] ?? scope; }

function DepartmentsPage({ departments, employees, onAdd, onEdit }: { departments: Department[]; employees: Employee[]; onAdd: () => void; onEdit: (department: Department) => void }) {
  return <section className="module-page"><PageIntro kicker="ADMINISTRATOR" title="Bo‘limlar boshqaruvi" description="Tashkiliy bo‘limlarni kiriting, nomi, yuqori bo‘limi va faollik holatini boshqaring." actions={<button className="primary-button" onClick={onAdd}><Plus size={17} /> Bo‘lim qo‘shish</button>} /><div className="department-grid">{departments.map((department) => { const parent = departments.find((item) => item.id === department.parentId); const count = employees.filter((employee) => employee.departmentId === department.id && employee.active).length; return <article className={`panel department-card ${!department.active ? "inactive-card" : ""}`} key={department.id}><div className="department-card-head"><span className="metric-icon blue"><Building2 size={20} /></span><div><h3>{department.name}</h3><span>{count} nafar xodim · {department.active ? "Faol" : "Faol emas"}</span></div><button className="icon-button" onClick={() => onEdit(department)} aria-label={`${department.name} bo‘limini tahrirlash`} title="Bo‘limni tahrirlash"><SlidersHorizontal size={16} /></button></div><p className="department-parent">Yuqori bo‘lim: <strong>{parent?.name ?? "Tashkilot"}</strong></p><button className="wide-secondary department-edit-button" onClick={() => onEdit(department)}><SlidersHorizontal size={16} /> Tahrirlash</button></article>; })}</div></section>;
}

function TelegramPage({ status, employees, onActivate, onProcess, onLink }: { status: Bootstrap["telegram"]; employees: Employee[]; onActivate: () => void; onProcess: () => void; onLink: (employee: Employee) => void }) {
  return <section className="module-page settings-page"><PageIntro kicker="INTEGRATSIYA" title="Telegram bot boshqaruvi" description="Bot xodimlarni bir martalik xavfsiz havola bilan ulaydi, shaxsiy topshiriq va yig‘ilish eslatmalarini yuboradi." actions={<span className={`connection-badge ${status.configured ? "connected" : ""}`}>{status.configured ? <Wifi size={15} /> : <WifiOff size={15} />}{status.configured ? "Server sozlangan" : "Token talab etiladi"}</span>} /><div className="settings-grid"><article className="panel telegram-setup"><div className="setup-hero"><span className="telegram-large"><Send size={25} /></span><div><h3>Ijro nazorati Telegram boti</h3><p>/vazifalar, /bugun, /kechikkan, /yigilishlar buyruqlari va tugmalar orqali ijro holatini yangilash mavjud.</p></div></div><div className="telegram-kpis"><div><strong>{status.linkedEmployees}</strong><span>ulangan xodim</span></div><div><strong>{status.pendingJobs}</strong><span>navbatdagi xabar</span></div></div><div className="secure-note"><ShieldCheck size={18} /><div><strong>Token brauzerga chiqmaydi</strong><span>TELEGRAM_BOT_TOKEN va webhook siri faqat serverning maxfiy muhitida saqlanadi.</span></div></div><div className="module-actions"><button className="primary-button" disabled={!status.configured} onClick={onActivate}><Wifi size={17} /> Webhookni faollashtirish</button><button className="secondary-button" disabled={!status.configured} onClick={onProcess}><RefreshCw size={17} /> Navbatni ishlash</button></div>{!status.configured ? <div className="warning-note"><CircleAlert size={17} /><span>BotFather tokeni hali kiritilmagan. Token sozlangach ushbu tugma faol bo‘ladi.</span></div> : null}</article><article className="panel notification-rules"><div className="panel-heading"><div><p className="section-kicker">XODIMLAR</p><h2>Ulanish holati</h2></div></div><div className="telegram-employee-list">{employees.filter((employee) => employee.active).map((employee) => <button key={employee.id} onClick={() => onLink(employee)}><span className={`person-avatar ${avatarColor(employee.id)}`}>{initials(employee.name)}</span><span><strong>{employee.name}</strong><small>{employee.telegramLinked ? `@${employee.telegramUsername ?? "ulangan"}` : "Ulanmagan"}</small></span><em className={employee.telegramLinked ? "online" : ""}>{employee.telegramLinked ? <Wifi size={13} /> : <Link2 size={13} />}</em></button>)}</div></article></div></section>;
}

function AuditPage({ items }: { items: AuditItem[] }) {
  const labels: Record<string, string> = { "task.created": "Topshiriq yaratildi", "task.updated": "Topshiriq yangilandi", "task.forwarded": "Topshiriq yo‘naltirildi", "task.progress": "Ijro yangilandi", "task.archived": "Topshiriq arxivlandi", "task.recurrence_created": "Davomiy topshiriqning yangi davri yaratildi", "employee.created": "Xodim qo‘shildi", "employee.updated": "Xodim yangilandi", "role.created": "Rol yaratildi", "role.updated": "Rol yangilandi", "meeting.created": "Yig‘ilish yaratildi", "meeting.updated": "Yig‘ilish yangilandi", "meeting.deleted": "Yig‘ilish bekor qilindi", "file.uploaded": "Fayl yuklandi", "file.deleted": "Fayl o‘chirildi", "telegram.link_created": "Telegram ulash havolasi yaratildi", "telegram.webhook_configured": "Telegram webhook sozlandi" };
  return <section className="module-page"><PageIntro kicker="XAVFSIZLIK" title="Audit jurnali" description="Muhim amallar kim, qachon va qaysi obyekt ustida bajargani bilan qayd etiladi." /><article className="panel audit-list">{items.map((item) => <div className="audit-row" key={item.id}><span className="audit-icon"><Activity size={16} /></span><div><strong>{labels[item.action] ?? item.action}</strong><small>{item.actorName} · {item.entityType}{item.entityId ? ` #${item.entityId}` : ""}</small></div><time>{formatDateTime(item.createdAt)}</time></div>)}{items.length === 0 ? <div className="empty-state"><Activity size={25} /><strong>Audit yozuvlari yo‘q</strong><span>Yangi amallar bajarilganda shu yerda paydo bo‘ladi.</span></div> : null}</article></section>;
}

function ModalFrame({ children, onClose, wide = false }: { children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className={`modal-sheet ${wide ? "wide-modal" : ""}`} role="dialog" aria-modal="true" aria-label="Boshqaruv oynasi">{children}</div></div>;
}

function ModalHeader({ kicker, title, subtitle, onClose }: { kicker: string; title: string; subtitle: string; onClose: () => void }) {
  return <div className="modal-header"><div><p className="section-kicker">{kicker}</p><h2>{title}</h2><span>{subtitle}</span></div><button type="button" className="icon-button" onClick={onClose} aria-label="Oynani yopish"><X size={19} /></button></div>;
}

function TaskModal({ employees, onClose, onSubmit }: { employees: Employee[]; onClose: () => void; onSubmit: (payload: Record<string, unknown>, files: File[]) => Promise<boolean> }) {
  const [selected, setSelected] = useState<number[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); if (!selected.length || submitting) return; const form = new FormData(event.currentTarget); setSubmitting(true); const ok = await onSubmit({ title: form.get("title"), description: form.get("description"), priority: form.get("priority"), deadlineIso: form.get("deadlineDate") ? new Date(`${form.get("deadlineDate")}T${form.get("deadlineTime") || "18:00"}:00+05:00`).toISOString() : null, recurring: form.get("recurring") === "on", recurrence: form.get("recurrence"), pinned: form.get("pinned") === "on", notifyTelegram: form.get("telegram") === "on", routeNote: form.get("routeNote"), assigneeIds: selected }, files); if (!ok) setSubmitting(false); }
  return <ModalFrame onClose={onClose} wide><form onSubmit={submit}><ModalHeader kicker="YANGI TOPSHIRIQ" title="Topshiriq berish" subtitle="Bir yoki bir nechta ijrochini vakolatingiz doirasidan tanlang" onClose={onClose} /><div className="modal-body"><div className="form-grid"><label className="full"><span>Topshiriq nomi *</span><input name="title" required minLength={3} placeholder="Aniq va o‘lchanadigan natijani yozing" /></label><label className="full"><span>Batafsil izoh</span><textarea name="description" rows={3} placeholder="Talablar, natija va qo‘shimcha ko‘rsatmalar" /></label><label><span>Ustuvorlik</span><select name="priority" defaultValue="O‘rta"><option>Yuqori</option><option>O‘rta</option><option>Oddiy</option></select></label><label><span>Yo‘naltirish izohi</span><input name="routeNote" placeholder="Ijro bo‘yicha izoh" /></label></div><PeoplePicker employees={employees} selected={selected} setSelected={setSelected} /><div className="form-grid three"><label><span>Muddat sanasi</span><input type="date" name="deadlineDate" defaultValue={addDays(localDateKey(), 1)} /></label><label><span>Vaqt</span><input type="time" name="deadlineTime" defaultValue="18:00" /></label><label><span>Takrorlanish</span><select name="recurrence" defaultValue="Har hafta"><option>Har kuni</option><option>Har hafta</option><option>Har oy</option><option>Har chorak</option></select></label></div><label className="upload-zone"><UploadCloud size={24} /><strong>Fayllarni biriktiring</strong><span>Har bir fayl 25 MB gacha</span><input type="file" multiple onChange={(event) => setFiles(Array.from(event.target.files ?? []))} /></label>{files.length ? <div className="selected-files">{files.map((file) => <span key={`${file.name}-${file.size}`}><FileText size={14} />{file.name}</span>)}</div> : null}<div className="option-row"><label><input type="checkbox" name="recurring" /><span><Repeat2 size={16} /><strong>Davomiy topshiriq</strong><small>Belgilangan davrda takrorlanadi</small></span></label><label><input type="checkbox" name="pinned" /><span><Pin size={16} /><strong>Ish stoliga mahkamlash</strong><small>Faqat sizning panelingizda</small></span></label><label><input type="checkbox" name="telegram" defaultChecked /><span><Send size={16} /><strong>Telegram orqali yuborish</strong><small>Ulangan ijrochilarga</small></span></label></div></div><div className="modal-footer"><span><ShieldCheck size={15} /> Barcha yo‘nalishlar auditda saqlanadi</span><div><button type="button" className="secondary-button" onClick={onClose}>Bekor qilish</button><button className="primary-button" disabled={!selected.length || submitting}><Send size={17} />{submitting ? "Saqlanmoqda..." : "Topshiriqni yuborish"}</button></div></div></form></ModalFrame>;
}

function TaskEditModal({ task, onClose, onSubmit }: { task: Task; onClose: () => void; onSubmit: (payload: Record<string, unknown>) => Promise<boolean> }) {
  const deadline = task.deadlineIso ? localDateTimeParts(task.deadlineIso) : null;
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    const ok = await onSubmit({
      title: form.get("title"),
      description: form.get("description"),
      priority: form.get("priority"),
      deadlineIso: form.get("deadlineDate") ? new Date(`${form.get("deadlineDate")}T${form.get("deadlineTime") || "18:00"}:00+05:00`).toISOString() : null,
      recurring: form.get("recurring") === "on",
      recurrence: form.get("recurrence"),
      notifyTelegram: form.get("telegram") === "on",
    });
    if (!ok) setSubmitting(false);
  }
  return <ModalFrame onClose={onClose} wide><form onSubmit={submit}><ModalHeader kicker={`TOPSHIRIQ #${task.id}`} title="Topshiriqni tahrirlash" subtitle="Mazmuni, muddati, ustuvorligi va eslatmalarini yangilang" onClose={onClose} /><div className="modal-body"><div className="form-grid"><label className="full"><span>Topshiriq nomi *</span><input name="title" defaultValue={task.title} required minLength={3} maxLength={240} /></label><label className="full"><span>Batafsil izoh</span><textarea name="description" rows={4} defaultValue={task.description} maxLength={5000} /></label><label><span>Ustuvorlik</span><select name="priority" defaultValue={task.priority}><option>Yuqori</option><option>O‘rta</option><option>Oddiy</option></select></label><label><span>Takrorlanish</span><select name="recurrence" defaultValue={task.recurrence ?? "Har hafta"}><option>Har kuni</option><option>Har hafta</option><option>Har oy</option><option>Har chorak</option></select></label><label><span>Muddat sanasi</span><input type="date" name="deadlineDate" min={localDateKey()} defaultValue={deadline?.date ?? ""} /></label><label><span>Vaqt</span><input type="time" name="deadlineTime" defaultValue={deadline?.time ?? "18:00"} /></label></div><div className="option-row one"><label><input type="checkbox" name="recurring" defaultChecked={task.recurring} /><span><Repeat2 size={16} /><strong>Davomiy topshiriq</strong><small>Bajarilgach keyingi davr avtomatik yaratiladi</small></span></label><label><input type="checkbox" name="telegram" defaultChecked={task.notifyTelegram} /><span><Send size={16} /><strong>Telegram eslatmalari</strong><small>Ijrochilarga yangilanish va muddat yuboriladi</small></span></label></div></div><div className="modal-footer"><span><ShieldCheck size={15} /> O‘zgarishlar audit jurnalida saqlanadi</span><div><button type="button" className="secondary-button" onClick={onClose}>Bekor qilish</button><button className="primary-button" disabled={submitting}><Save size={16} />{submitting ? "Saqlanmoqda..." : "O‘zgarishlarni saqlash"}</button></div></div></form></ModalFrame>;
}

function PeoplePicker({ employees, selected, setSelected, compact = false }: { employees: Employee[]; selected: number[]; setSelected: (value: number[]) => void; compact?: boolean }) {
  return <fieldset className={`people-picker ${compact ? "compact-picker" : ""}`}><legend>Ijrochilar / ishtirokchilar * <small>Bir nechta tanlash mumkin</small></legend><div>{employees.map((employee) => <button type="button" key={employee.id} className={selected.includes(employee.id) ? "selected" : ""} onClick={() => setSelected(selected.includes(employee.id) ? selected.filter((id) => id !== employee.id) : [...selected, employee.id])}><span className={`person-avatar ${avatarColor(employee.id)}`}>{initials(employee.name)}</span><span><strong>{employee.name}</strong><small>{employee.roleName} · {employee.department}</small></span><em>{selected.includes(employee.id) ? <Check size={14} /> : <Plus size={14} />}</em></button>)}</div>{employees.length === 0 ? <div className="picker-empty">Vakolatingiz doirasida ijrochi topilmadi.</div> : null}</fieldset>;
}

function MeetingModal({ meeting, defaultDate, employees, onClose, onSubmit }: { meeting?: Meeting; defaultDate?: string; employees: Employee[]; onClose: () => void; onSubmit: (payload: Record<string, unknown>) => Promise<boolean> }) {
  const start = meeting ? localDateTimeParts(meeting.startsAt) : { date: defaultDate ?? localDateKey(), time: "10:00" };
  const end = meeting?.endsAt ? localDateTimeParts(meeting.endsAt) : null;
  const [selected, setSelected] = useState<number[]>(meeting?.participants.map((item) => item.employeeId) ?? []);
  const [submitting, setSubmitting] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected.length || submitting) return;
    const form = new FormData(event.currentTarget);
    const date = String(form.get("date"));
    const endTime = String(form.get("endTime") ?? "");
    setSubmitting(true);
    const ok = await onSubmit({
      title: form.get("title"),
      place: form.get("place"),
      format: form.get("format"),
      startsAt: new Date(`${date}T${form.get("time")}:00+05:00`).toISOString(),
      endsAt: endTime ? new Date(`${date}T${endTime}:00+05:00`).toISOString() : null,
      reminderMinutes: Number(form.get("reminderMinutes")),
      notifyTelegram: form.get("telegram") === "on",
      participantIds: selected,
    });
    if (!ok) setSubmitting(false);
  }
  return <ModalFrame onClose={onClose} wide><form onSubmit={submit}><ModalHeader kicker="YIG‘ILISHLAR" title={meeting ? "Yig‘ilishni tahrirlash" : "Yig‘ilish kiritish"} subtitle="Taqvim va Telegram eslatmalari bir vaqtda yangilanadi" onClose={onClose} /><div className="modal-body"><div className="form-grid"><label className="full"><span>Yig‘ilish mavzusi *</span><input name="title" defaultValue={meeting?.title} required minLength={3} maxLength={240} /></label><label><span>Sana *</span><input type="date" name="date" min={localDateKey()} defaultValue={start.date} required /></label><label><span>Boshlanish vaqti *</span><input type="time" name="time" defaultValue={start.time} required /></label><label><span>Tugash vaqti</span><input type="time" name="endTime" defaultValue={end?.time ?? ""} /></label><label><span>O‘tkazilish joyi *</span><input name="place" defaultValue={meeting?.place} required maxLength={500} /></label><label><span>Format</span><select name="format" defaultValue={meeting?.format ?? "Oflayn"}><option>Oflayn</option><option>Onlayn</option><option>Aralash</option></select></label><label className="full"><span>Asosiy eslatma</span><select name="reminderMinutes" defaultValue={String(meeting?.reminderMinutes ?? 60)}><option value="15">15 daqiqa oldin</option><option value="30">30 daqiqa oldin</option><option value="60">1 soat oldin</option><option value="1440">1 kun oldin</option></select></label></div><PeoplePicker employees={employees} selected={selected} setSelected={setSelected} compact /><div className="option-row one"><label><input type="checkbox" name="telegram" defaultChecked={meeting?.notifyTelegram ?? true} /><span><Send size={16} /><strong>Telegram orqali eslatish</strong><small>Faqat botga ulangan ishtirokchilarga</small></span></label></div></div><div className="modal-footer"><span><CalendarClock size={15} /> Taqvim sanalari Asia/Tashkent vaqtida</span><div><button type="button" className="secondary-button" onClick={onClose}>Bekor qilish</button><button className="primary-button" disabled={!selected.length || submitting}><CalendarDays size={17} />{submitting ? "Saqlanmoqda..." : meeting ? "O‘zgarishlarni saqlash" : "Taqvimga kiritish"}</button></div></div></form></ModalFrame>;
}

function TaskDetail({ task, actor, alphabet, assignableEmployees, onClose, onEdit, onArchive, onChanged, onFailed }: { task: Task; actor: Actor; alphabet: Alphabet; assignableEmployees: Employee[]; onClose: () => void; onEdit: () => void; onArchive: () => void; onChanged: (message: string) => Promise<void>; onFailed: (message: string) => void }) {
  const ownAssignment = task.assignments.find((item) => item.employeeId === actor.id);
  const canUpdate = Boolean(ownAssignment || actor.permissions.canUpdateAnyTask);
  const canEdit = task.creator.id === actor.id || actor.permissions.canUpdateAnyTask;
  const [progress, setProgress] = useState(ownAssignment?.progress ?? task.progress);
  const [status, setStatus] = useState(ownAssignment?.status ?? task.status);
  const [forwardIds, setForwardIds] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);
  const forwardCandidates = assignableEmployees.filter((employee) => !task.assignments.some((assignment) => assignment.employeeId === employee.id));
  async function perform(action: () => Promise<unknown>, message: string) { try { setBusy(true); await action(); await onChanged(message); } catch (error) { onFailed(error instanceof Error ? error.message : "Amal bajarilmadi"); } finally { setBusy(false); } }
  return (
    <ModalFrame onClose={onClose} wide>
      <ModalHeader kicker={`TOPSHIRIQ #${task.id}`} title={task.title} subtitle={`${task.creator.name} tomonidan ${formatDateTime(task.createdAt)} da yaratilgan`} onClose={onClose} />
      <div className="modal-body task-detail-body">
        <div className="task-detail-summary">
          <span className={`priority priority-${task.priority.toLowerCase().replace("‘", "")}`}>{task.priority}</span>
          <span className={`status status-${task.status.toLowerCase().replaceAll("‘", "").replaceAll(" ", "-")}`}>{task.status}</span>
          <span><CalendarClock size={15} />{deadlineLabel(task)}</span>
          <span><Activity size={15} />{task.progress}%</span>
          {canEdit && task.status !== "Bajarildi" ? <button className="secondary-button compact-button" disabled={busy} onClick={onEdit}><Pencil size={14} /> Tahrirlash</button> : null}
        </div>
        {task.description ? <article className="detail-section"><h3>Topshiriq mazmuni</h3><p>{task.description}</p></article> : null}
        <article className="detail-section">
          <h3><Users size={17} /> Ijrochilar</h3>
          <div className="detail-assignees">{task.assignments.map((assignment) => <div key={assignment.id}><span className={`person-avatar ${avatarColor(assignment.employeeId)}`}>{initials(assignment.name)}</span><span><strong>{assignment.name}</strong><small>{assignment.role} · {assignment.department}</small></span><em>{assignment.progress}% · {assignment.status}</em></div>)}</div>
        </article>
        <article className="detail-section route-section">
          <div className="detail-heading"><h3><Activity size={17} /> Topshiriq yo‘nalishi</h3><span>Faqat ushbu topshiriq tarixi</span></div>
          <div className="route-timeline">{task.routes.map((route, index) => <div className="route-step" key={route.id}><span className="route-index">{index + 1}</span><div><strong>{route.fromName}</strong><small>{route.fromRole}</small></div><ChevronRight size={18} /><div><strong>{route.toName}</strong><small>{route.toRole}</small></div><div className="route-meta"><em>{route.action}</em><time>{formatDateTime(route.createdAt)}</time>{route.note ? <p>{route.note}</p> : null}</div></div>)}{task.routes.length === 0 ? <EmptyMini text="Yo‘nalish tarixi hali mavjud emas" /> : null}</div>
        </article>
        <article className="detail-section">
          <div className="detail-heading"><h3><Paperclip size={17} /> Biriktirilgan fayllar</h3><label className="compact-upload"><UploadCloud size={15} /> Fayl qo‘shish<input type="file" disabled={!canUpdate || busy} onChange={(event) => { const file = event.target.files?.[0]; event.currentTarget.value = ""; if (!file) return; void perform(async () => { const upload = new FormData(); upload.append("taskId", String(task.id)); upload.append("file", file); await readJson(await fetch("/api/files", { method: "POST", body: upload })); }, "Fayl yuklandi"); }} /></label></div>
          <div className="attachment-list">{task.attachments.map((file) => <div className="attachment-row" key={file.id}><a href={`/api/files?id=${file.id}`}><FileText size={17} /><span><strong>{file.fileName}</strong><small>{humanSize(file.size)}</small></span><Download size={15} /></a>{actor.permissions.canUpdateAnyTask || file.uploadedByEmployeeId === actor.id ? <button className="icon-button attachment-delete" disabled={busy} aria-label={`${file.fileName} faylini o‘chirish`} onClick={() => { if (!window.confirm(alphabetText(`“${file.fileName}” faylini o‘chirasizmi?`, alphabet))) return; void perform(async () => { await readJson(await fetch(`/api/files?id=${file.id}`, { method: "DELETE" })); }, "Fayl o‘chirildi"); }}><Trash2 size={15} /></button> : null}</div>)}{task.attachments.length === 0 ? <EmptyMini text="Fayl biriktirilmagan" /> : null}</div>
        </article>
        {canUpdate ? <article className="detail-section progress-editor"><h3><SlidersHorizontal size={17} /> Ijro holatini yangilash</h3><div className="form-grid three"><label><span>Bajarilish: {progress}%</span><input type="range" min="0" max="100" step="1" value={progress} onChange={(event) => setProgress(Number(event.target.value))} /></label><label><span>Holat</span><select value={status} onChange={(event) => setStatus(event.target.value)}><option>Jarayonda</option><option>Ko‘rib chiqilmoqda</option><option>Kechikkan</option><option>Bajarildi</option></select></label><button className="primary-button align-end" disabled={busy} onClick={() => void perform(() => patchTask(task.id, { action: "progress", progress, status }), "Ijro holati yangilandi")}><Save size={16} /> Saqlash</button></div></article> : null}
        {actor.permissions.canCreateTask && forwardCandidates.length ? <article className="detail-section forward-section"><h3><Send size={17} /> Topshiriqni keyingi ijrochiga yo‘naltirish</h3><PeoplePicker employees={forwardCandidates} selected={forwardIds} setSelected={setForwardIds} compact /><label><span>Yo‘naltirish izohi</span><textarea id={`forward-note-${task.id}`} rows={2} placeholder="Keyingi ijrochiga ko‘rsatma" /></label><button className="primary-button" disabled={!forwardIds.length || busy} onClick={() => { const note = (document.getElementById(`forward-note-${task.id}`) as HTMLTextAreaElement | null)?.value ?? ""; void perform(() => patchTask(task.id, { action: "forward", assigneeIds: forwardIds, note }), "Topshiriq yo‘naltirildi"); }}><Send size={16} /> Yo‘naltirish</button></article> : null}
      </div>
      <div className="modal-footer">
        <span><ShieldCheck size={15} /> Kirish va o‘zgarishlar serverda tekshiriladi</span>
        <div>{actor.permissions.canUpdateAnyTask ? <button className="danger-button" disabled={busy} onClick={onArchive}><Archive size={15} /> Arxivlash</button> : null}<button className="secondary-button" onClick={onClose}>Yopish</button></div>
      </div>
    </ModalFrame>
  );
}

function EmployeeModal({ employee, roles, departments, employees, onClose, onSubmit }: { employee?: Employee; roles: Role[]; departments: Department[]; employees: Employee[]; onClose: () => void; onSubmit: (payload: Record<string, unknown>) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); onSubmit({ name: form.get("name"), email: form.get("email"), position: form.get("position"), roleId: Number(form.get("roleId")), departmentId: form.get("departmentId") ? Number(form.get("departmentId")) : null, managerId: form.get("managerId") ? Number(form.get("managerId")) : null, active: employee ? form.get("active") === "on" : true }); }
  const defaultRoleId = employee?.roleId ?? roles.find((role) => role.code === "xodim")?.id ?? roles[0]?.id;
  return <ModalFrame onClose={onClose}><form onSubmit={submit}><ModalHeader kicker="ADMINISTRATOR" title={employee ? "Xodimni tahrirlash" : "Yangi xodim"} subtitle="Email tizimga kirish identifikatori sifatida ishlatiladi" onClose={onClose} /><div className="modal-body"><div className="form-grid"><label className="full"><span>F.I.Sh. *</span><input name="name" defaultValue={employee?.name} required minLength={3} /></label><label><span>Email *</span><input type="email" name="email" defaultValue={employee?.email} required /></label><label><span>Lavozim</span><input name="position" defaultValue={employee?.position} /></label><label><span>Rol *</span><select name="roleId" defaultValue={defaultRoleId}>{roles.map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label><label><span>Bo‘lim</span><select name="departmentId" defaultValue={employee?.departmentId ?? ""}><option value="">Biriktirilmagan</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label><label className="full"><span>Bevosita rahbar</span><select name="managerId" defaultValue={employee?.managerId ?? ""}><option value="">Biriktirilmagan</option>{employees.map((item) => <option key={item.id} value={item.id}>{item.name} — {item.roleName}</option>)}</select></label></div>{employee ? <label className="switch-row"><input type="checkbox" name="active" defaultChecked={employee.active} /><span><strong>Faol akkaunt</strong><small>Faolsizlantirilgan xodim tizimga kira olmaydi</small></span></label> : null}</div><div className="modal-footer"><span><ShieldCheck size={15} /> Umumiy parol ishlatilmaydi</span><div><button type="button" className="secondary-button" onClick={onClose}>Bekor qilish</button><button className="primary-button"><Save size={16} /> Saqlash</button></div></div></form></ModalFrame>;
}

function RoleModal({ role, onClose, onSubmit }: { role?: Role; onClose: () => void; onSubmit: (payload: Record<string, unknown>) => void }) {
  const permissions = role?.permissions;
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); onSubmit({ name: form.get("name"), code: form.get("code"), level: Number(form.get("level")), active: role ? form.get("active") === "on" : true, permissions: { viewScope: form.get("viewScope"), assignScope: form.get("assignScope"), canCreateTask: form.get("canCreateTask") === "on", canCreateMeeting: form.get("canCreateMeeting") === "on", canExport: form.get("canExport") === "on", canManageOrganization: form.get("canManageOrganization") === "on", canManageRoles: form.get("canManageRoles") === "on", canConfigure: form.get("canConfigure") === "on", canViewAudit: form.get("canViewAudit") === "on", canUpdateAnyTask: form.get("canUpdateAnyTask") === "on" } }); }
  const toggles: [keyof PermissionSet, string][] = [["canCreateTask", "Topshiriq berish"], ["canCreateMeeting", "Yig‘ilish kiritish"], ["canExport", "Excel eksport"], ["canManageOrganization", "Xodim va bo‘limlarni boshqarish"], ["canManageRoles", "Rollarni boshqarish"], ["canConfigure", "Telegram integratsiyasi"], ["canViewAudit", "Audit jurnalini ko‘rish"], ["canUpdateAnyTask", "Barcha topshiriqlarni yangilash"]];
  return <ModalFrame onClose={onClose} wide><form onSubmit={submit}><ModalHeader kicker="ADMINISTRATOR" title={role ? "Rol vakolatlarini tahrirlash" : "Yangi rol yaratish"} subtitle="Vakolatlar barcha API so‘rovlarida server tomonidan tekshiriladi" onClose={onClose} /><div className="modal-body"><div className="form-grid three"><label><span>Rol nomi *</span><input name="name" defaultValue={role?.name} required /></label><label><span>Rol kodi *</span><input name="code" defaultValue={role?.code} disabled={Boolean(role)} required pattern="[a-z][a-z0-9_]{2,29}" /></label><label><span>Daraja</span><input type="number" name="level" defaultValue={role?.level ?? 100} min="1" max="999" /></label><label><span>Ma’lumot ko‘rish doirasi</span><select name="viewScope" defaultValue={permissions?.viewScope ?? "own"}><option value="own">Faqat o‘ziga berilgan</option><option value="department">O‘z bo‘limi</option><option value="subtree">Quyi tuzilma</option><option value="all">Barcha ma’lumot</option></select></label><label><span>Topshiriq berish doirasi</span><select name="assignScope" defaultValue={permissions?.assignScope ?? "none"}><option value="none">Ruxsat yo‘q</option><option value="department">O‘z bo‘limi</option><option value="subtree">Quyi tuzilma</option><option value="all">Barcha xodimlar</option></select></label></div><fieldset className="permission-matrix"><legend>Amaliy vakolatlar</legend><div>{toggles.map(([key, label]) => <label key={key}><input type="checkbox" name={key} defaultChecked={Boolean(permissions?.[key])} /><span><Check size={14} />{label}</span></label>)}</div></fieldset>{role ? <label className="switch-row"><input type="checkbox" name="active" defaultChecked={role.active} /><span><strong>Faol rol</strong><small>Rolni o‘chirishdan oldin xodimlarni boshqa rolga o‘tkazing</small></span></label> : null}</div><div className="modal-footer"><span><ShieldCheck size={15} /> Administrator roli himoyalangan</span><div><button type="button" className="secondary-button" onClick={onClose}>Bekor qilish</button><button className="primary-button"><Save size={16} /> Saqlash</button></div></div></form></ModalFrame>;
}

function DepartmentModal({ department, departments, onClose, onSubmit }: { department?: Department; departments: Department[]; onClose: () => void; onSubmit: (payload: Record<string, unknown>) => void }) {
  function submit(event: FormEvent<HTMLFormElement>) { event.preventDefault(); const form = new FormData(event.currentTarget); onSubmit({ name: form.get("name"), parentId: form.get("parentId") ? Number(form.get("parentId")) : null, active: department ? form.get("active") === "on" : true }); }
  const parentOptions = departments.filter((item) => item.id !== department?.id);
  return <ModalFrame onClose={onClose}><form onSubmit={submit}><ModalHeader kicker="ADMINISTRATOR" title={department ? "Bo‘limni tahrirlash" : "Yangi bo‘lim"} subtitle={department ? "Nomi, yuqori bo‘limi va faollik holatini o‘zgartiring" : "Tashkiliy tuzilmaga yangi bo‘lim kiriting"} onClose={onClose} /><div className="modal-body"><div className="form-grid single"><label><span>Bo‘lim nomi *</span><input name="name" defaultValue={department?.name} required minLength={2} maxLength={160} /></label><label><span>Yuqori bo‘lim</span><select name="parentId" defaultValue={department?.parentId ?? ""}><option value="">Tashkilot</option>{parentOptions.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>{department ? <label className="switch-row"><input type="checkbox" name="active" defaultChecked={department.active} /><span><strong>Faol bo‘lim</strong><small>Faolsizlantirishdan oldin xodimlar va quyi bo‘limlarni boshqa joyga o‘tkazing</small></span></label> : null}</div><div className="modal-footer"><span><Building2 size={15} /> Tashkiliy tuzilma serverda tekshiriladi</span><div><button type="button" className="secondary-button" onClick={onClose}>Bekor qilish</button><button className="primary-button"><Save size={16} /> {department ? "O‘zgarishlarni saqlash" : "Saqlash"}</button></div></div></form></ModalFrame>;
}

function TelegramLinkModal({ state, configured, onClose, onCreate, onTest }: { state: Extract<ModalState, { type: "telegram-link" }>; configured: boolean; onClose: () => void; onCreate: () => Promise<void>; onTest: () => void }) {
  const [loading, setLoading] = useState(false);
  return <ModalFrame onClose={onClose}><ModalHeader kicker="TELEGRAM" title={`${state.employee.name}ni ulash`} subtitle="Bir martalik havola 30 daqiqa amal qiladi" onClose={onClose} /><div className="modal-body"><div className="employee-link-profile"><span className={`person-avatar ${avatarColor(state.employee.id)}`}>{initials(state.employee.name)}</span><div><strong>{state.employee.name}</strong><small>{state.employee.roleName} · {state.employee.department}</small></div><span className={`connection-badge ${state.employee.telegramLinked ? "connected" : ""}`}>{state.employee.telegramLinked ? <Wifi size={14} /> : <WifiOff size={14} />}{state.employee.telegramLinked ? "Ulangan" : "Ulanmagan"}</span></div>{state.link ? <div className="link-result"><CheckCircle2 size={22} /><div><strong>Ulash havolasi tayyor</strong><p>{state.link.url ?? `Botga /start ${state.link.token} buyrug‘ini yuboring`}</p><small>{formatDateTime(state.link.expiresAt)} gacha amal qiladi</small></div>{state.link.url ? <a className="primary-button" href={state.link.url} target="_blank" rel="noreferrer">Telegram’da ochish <ExternalLink size={15} /></a> : null}</div> : <div className="secure-note"><ShieldCheck size={18} /><div><strong>Xavfsiz bog‘lash</strong><span>Chat ID qo‘lda kiritilmaydi. Xodim havolani ochgach Telegram hisobi avtomatik tasdiqlanadi.</span></div></div>}{!configured ? <div className="warning-note"><CircleAlert size={17} /><span>Bot tokeni sozlanmagan. Havola kodi yaratiladi, lekin bot token kiritilmaguncha ishlamaydi.</span></div> : null}</div><div className="modal-footer"><span><Link2 size={15} /> Havola bir marta ishlatiladi</span><div><button className="secondary-button" onClick={onClose}>Yopish</button>{state.employee.telegramLinked ? <button className="primary-button" disabled={!configured} onClick={onTest}><Send size={16} /> Sinov xabari</button> : <button className="primary-button" disabled={loading} onClick={() => { setLoading(true); void onCreate().finally(() => setLoading(false)); }}><Link2 size={16} />{loading ? "Yaratilmoqda..." : "Havola yaratish"}</button>}</div></div></ModalFrame>;
}

function EmptyMini({ text }: { text: string }) { return <div className="empty-mini"><span>—</span>{text}</div>; }
