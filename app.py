"""Rahbariyat uchun kunlik topshiriqlarni berish va nazorat qilish tizimi."""
import io
import os
import secrets as pysecrets
import uuid
from datetime import datetime, timedelta
from functools import wraps

from flask import (Flask, Response, abort, flash, g, jsonify, redirect,
                   render_template, request, send_file, session, url_for)
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

from database import get_db, init_db, now_iso, shift_deadline
from notifier import notify_users, premark, start_scheduler, telegram_enabled
from webhooks import EVENTS as WEBHOOK_EVENTS
from webhooks import emit_event

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "topshiriq-nazorat-maxfiy-kalit-2026")
app.config["UPLOAD_FOLDER"] = os.path.join(BASE_DIR, "uploads")
app.config["MAX_CONTENT_LENGTH"] = 20 * 1024 * 1024  # 20 MB

os.makedirs(app.config["UPLOAD_FOLDER"], exist_ok=True)
init_db()

ROLE_LEVEL = {"rahbar": 1, "orinbosar": 2, "yordamchi": 3, "boshqarma_boshligi": 4, "xodim": 5}
ROLE_LABEL = {
    "rahbar": "Rahbar",
    "orinbosar": "Rahbar o'rinbosari",
    "yordamchi": "Rahbar yordamchisi",
    "boshqarma_boshligi": "Boshqarma boshlig'i",
    "xodim": "Xodim",
}
ROLE_ORDER_SQL = ("CASE {col} WHEN 'rahbar' THEN 1 WHEN 'orinbosar' THEN 2"
                  " WHEN 'yordamchi' THEN 3 WHEN 'boshqarma_boshligi' THEN 4 ELSE 5 END")
STATUS_LABEL = {
    "yangi": "Yangi",
    "jarayonda": "Jarayonda",
    "bajarildi": "Bajarildi",
    "tasdiqlandi": "Tasdiqlandi",
    "qaytarildi": "Qayta ishlashga qaytarildi",
}
PRIORITY_LABEL = {
    "past": "Past",
    "orta": "O'rta",
    "yuqori": "Yuqori",
    "shoshilinch": "Shoshilinch",
}
RECURRENCE_LABEL = {
    "yoq": "Bir martalik",
    "kunlik": "Kunlik",
    "haftalik": "Haftalik",
    "oylik": "Oylik",
}
ACTIVE_STATUSES = ("yangi", "jarayonda", "qaytarildi")
ALLOWED_EXTENSIONS = {"pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt",
                      "csv", "png", "jpg", "jpeg", "gif", "zip", "rar", "7z"}

TASK_SELECT = """
SELECT t.*,
       ub.full_name AS by_name, ub.position AS by_position,
       ut.full_name AS to_name, ut.position AS to_position,
       d.name AS to_department
FROM tasks t
JOIN users ub ON ub.id = t.assigned_by
JOIN users ut ON ut.id = t.assigned_to
LEFT JOIN departments d ON d.id = ut.department_id
"""


# ---------------------------------------------------------------- yordamchilar

def db():
    if "db" not in g:
        g.db = get_db()
    return g.db


@app.teardown_appcontext
def close_db(exc):
    conn = g.pop("db", None)
    if conn is not None:
        conn.close()


def current_user():
    uid = session.get("user_id")
    if uid is None:
        return None
    return db().execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()


def login_required(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        user = current_user()
        if user is None:
            return redirect(url_for("login"))
        g.user = user
        return view(*args, **kwargs)
    return wrapped


def deadline_state(task):
    """Muddat holati: overdue / today / soon / ok / done."""
    if task["status"] in ("bajarildi", "tasdiqlandi"):
        return "done"
    now = datetime.now()
    dl = datetime.fromisoformat(task["deadline"])
    if dl < now:
        return "overdue"
    if dl.date() == now.date():
        return "today"
    if (dl - now).days < 2:
        return "soon"
    return "ok"


def fmt_dt(value):
    if not value:
        return "—"
    return datetime.fromisoformat(value).strftime("%d.%m.%Y %H:%M")


def fmt_size(n):
    if n >= 1024 * 1024:
        return f"{n / (1024 * 1024):.1f} MB"
    if n >= 1024:
        return f"{n / 1024:.0f} KB"
    return f"{n} B"


def can_manage_meetings(user):
    return user["role"] in ("rahbar", "orinbosar", "yordamchi")


app.jinja_env.globals.update(
    ROLE_LABEL=ROLE_LABEL,
    STATUS_LABEL=STATUS_LABEL,
    PRIORITY_LABEL=PRIORITY_LABEL,
    RECURRENCE_LABEL=RECURRENCE_LABEL,
    WEBHOOK_EVENTS=WEBHOOK_EVENTS,
    fmt_dt=fmt_dt,
    fmt_size=fmt_size,
    deadline_state=deadline_state,
    can_manage_meetings=can_manage_meetings,
    telegram_enabled=telegram_enabled,
)


def assignable_users(user):
    """Ierarxiya bo'yicha ushbu foydalanuvchi topshiriq bera oladigan xodimlar.

    Rahbar -> hammaga; o'rinbosar -> boshqarma boshliqlari va xodimlarga;
    boshqarma boshlig'i -> faqat o'z boshqarmasidagi xodimlarga.
    """
    q = ("SELECT u.*, d.name AS department_name FROM users u"
         " LEFT JOIN departments d ON d.id = u.department_id WHERE u.id != ?")
    params = [user["id"]]
    if user["role"] == "rahbar":
        pass
    elif user["role"] == "orinbosar":
        q += " AND u.role IN ('boshqarma_boshligi','xodim')"
    elif user["role"] == "boshqarma_boshligi":
        q += " AND u.role = 'xodim' AND u.department_id = ?"
        params.append(user["department_id"])
    else:
        return []
    q += " ORDER BY " + ROLE_ORDER_SQL.format(col="u.role") + ", d.name, u.full_name"
    return db().execute(q, params).fetchall()


def can_view_task(user, task):
    if user["id"] in (task["assigned_by"], task["assigned_to"]):
        return True
    if user["role"] in ("rahbar", "orinbosar"):
        return True
    if user["role"] == "boshqarma_boshligi":
        dep = user["department_id"]
        row = db().execute(
            "SELECT 1 FROM tasks t JOIN users ub ON ub.id = t.assigned_by"
            " JOIN users ut ON ut.id = t.assigned_to"
            " WHERE t.id = ? AND (ub.department_id = ? OR ut.department_id = ?)",
            (task["id"], dep, dep),
        ).fetchone()
        return row is not None
    return False


def visible_tasks_scope(user):
    """Ro'yxat/qidiruv uchun rol bo'yicha ko'rinish sharti (SQL, params)."""
    if user["role"] in ("rahbar", "orinbosar"):
        return "1=1", []
    if user["role"] == "boshqarma_boshligi":
        return ("(ub.department_id = ? OR ut.department_id = ?"
                " OR t.assigned_by = ? OR t.assigned_to = ?)"), \
            [user["department_id"], user["department_id"], user["id"], user["id"]]
    return "(t.assigned_by = ? OR t.assigned_to = ?)", [user["id"], user["id"]]


def add_history(task_id, user_id, action):
    db().execute(
        "INSERT INTO task_history (task_id, user_id, action, created_at) VALUES (?, ?, ?, ?)",
        (task_id, user_id, action, now_iso()),
    )


def fetch_task(task_id):
    task = db().execute(TASK_SELECT + " WHERE t.id = ?", (task_id,)).fetchone()
    if task is None:
        abort(404)
    return task


def task_to_dict(t):
    """TASK_SELECT qatorini API/webhook uchun JSON ko'rinishga o'tkazadi."""
    return {
        "id": t["id"],
        "title": t["title"],
        "description": t["description"],
        "assigned_by": {"id": t["assigned_by"], "name": t["by_name"], "position": t["by_position"]},
        "assigned_to": {"id": t["assigned_to"], "name": t["to_name"], "position": t["to_position"],
                        "department": t["to_department"]},
        "deadline": t["deadline"],
        "priority": t["priority"],
        "status": t["status"],
        "is_overdue": t["status"] in ACTIVE_STATUSES and t["deadline"] < now_iso(),
        "recurrence": t["recurrence"],
        "parent_id": t["parent_id"],
        "group_id": t["group_id"],
        "progress": t["progress"],
        "created_at": t["created_at"],
        "completed_at": t["completed_at"],
    }


def insert_task(title, description, assigned_by, assigned_to, deadline,
                priority, recurrence, parent_id=None, group_id=None):
    cur = db().execute(
        "INSERT INTO tasks (title, description, assigned_by, assigned_to, deadline,"
        " priority, recurrence, parent_id, group_id, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (title, description, assigned_by, assigned_to, deadline,
         priority, recurrence, parent_id, group_id, now_iso()),
    )
    task_id = cur.lastrowid
    add_history(task_id, assigned_by, "Topshiriq yaratildi")
    premark(db(), "task", task_id, deadline)
    return task_id


# ------------------------------------------- umumiy biznes-logika (web + API)

def create_task_batch(user, *, title, description, assignee_ids, deadline,
                      priority, recurrence, parent=None):
    """Topshiriq(lar)ni tekshirib yaratadi. (ids, errors) qaytaradi.

    Veb-forma ham, REST API ham aynan shu funksiyadan foydalanadi, shuning
    uchun huquq va muddat qoidalari ikkala kanalda bir xil ishlaydi.
    """
    candidates = assignable_users(user)
    candidate_ids = {c["id"] for c in candidates}
    errors = []
    if not candidate_ids:
        return [], ["Sizda topshiriq berish huquqi yo'q"]
    if not title:
        errors.append("Topshiriq nomi kiritilishi shart")
    if not deadline:
        errors.append("Muddat (dedlayn) kiritilishi shart")
    else:
        try:
            deadline = datetime.fromisoformat(deadline).isoformat(timespec="minutes")
        except ValueError:
            errors.append("Muddat formati noto'g'ri (YYYY-MM-DDTHH:MM)")
    if not assignee_ids:
        errors.append("Kamida bitta ijrochi tanlanishi shart")
    elif not set(assignee_ids) <= candidate_ids:
        errors.append("Ijrochi noto'g'ri tanlangan (ierarxiya bo'yicha ruxsat yo'q)")
    if priority not in PRIORITY_LABEL or recurrence not in RECURRENCE_LABEL:
        errors.append("Muhimlik yoki davomiylik qiymati noto'g'ri")
    if parent and not errors and deadline > parent["deadline"]:
        errors.append("Quyi topshiriq muddati asosiy topshiriq muddatidan "
                      f"({fmt_dt(parent['deadline'])}) kech bo'lishi mumkin emas")
    if errors:
        return [], errors

    group_id = uuid.uuid4().hex if len(assignee_ids) > 1 else None
    ids = []
    for aid in dict.fromkeys(assignee_ids):
        task_id = insert_task(title, description, user["id"], aid, deadline,
                              priority, recurrence, parent["id"] if parent else None, group_id)
        ids.append(task_id)
        notify_users(db(), [aid],
                     f"\U0001f4cc Sizga yangi topshiriq berildi:\n«{title}»\n"
                     f"Muddat: {fmt_dt(deadline)}\nKim berdi: {user['full_name']}")
        emit_event(db(), "task.created", task_to_dict(fetch_task(task_id)))
    db().commit()
    return ids, []


def apply_status_action(task, user, action, note=""):
    """Topshiriq holatini o'zgartiradi. (ok, xabar) qaytaradi."""
    task_id = task["id"]
    assignee_actions = {"boshlash": "jarayonda", "bajarish": "bajarildi"}
    assigner_actions = {"tasdiqlash": "tasdiqlandi", "qaytarish": "qaytarildi"}
    message = ""

    if action in assignee_actions and task["assigned_to"] == user["id"]:
        new_status = assignee_actions[action]
        if task["status"] not in ACTIVE_STATUSES:
            return False, "Bu holatda o'zgartirish mumkin emas"
        completed = now_iso() if new_status == "bajarildi" else None
        progress = 100 if new_status == "bajarildi" else task["progress"]
        db().execute(
            "UPDATE tasks SET status = ?, progress = ?, completed_at = ? WHERE id = ?",
            (new_status, progress, completed, task_id),
        )
        add_history(task_id, user["id"], f"Holat o'zgardi: {STATUS_LABEL[new_status]}")
        if new_status == "bajarildi":
            notify_users(db(), [task["assigned_by"]],
                         f"✅ «{task['title']}» topshirig'i bajarildi deb belgilandi."
                         f"\nIjrochi: {user['full_name']}\nTasdiqlashingiz kutilmoqda.")

        # Davomiy topshiriq bajarilganda keyingi davr uchun nusxa yaratiladi
        if new_status == "bajarildi" and task["recurrence"] != "yoq":
            next_deadline = shift_deadline(task["deadline"], task["recurrence"])
            while next_deadline < now_iso():
                next_deadline = shift_deadline(next_deadline, task["recurrence"])
            new_id = insert_task(task["title"], task["description"], task["assigned_by"],
                                 task["assigned_to"], next_deadline, task["priority"],
                                 task["recurrence"], task["parent_id"], task["group_id"])
            add_history(new_id, user["id"],
                        f"Davomiy topshiriqning keyingi davri yaratildi (muddat: {fmt_dt(next_deadline)})")
            emit_event(db(), "task.created", task_to_dict(fetch_task(new_id)))
            message = f"Keyingi davr avtomatik yaratildi — muddat: {fmt_dt(next_deadline)}"

    elif action in assigner_actions and task["assigned_by"] == user["id"]:
        if task["status"] != "bajarildi":
            return False, "Faqat «Bajarildi» holatidagi topshiriqni tasdiqlash/qaytarish mumkin"
        new_status = assigner_actions[action]
        progress = 100 if new_status == "tasdiqlandi" else task["progress"]
        db().execute(
            "UPDATE tasks SET status = ?, progress = ?, completed_at = ? WHERE id = ?",
            (new_status, progress,
             task["completed_at"] if new_status == "tasdiqlandi" else None, task_id),
        )
        add_history(task_id, user["id"], f"Holat o'zgardi: {STATUS_LABEL[new_status]}")
        if note:
            db().execute(
                "INSERT INTO comments (task_id, user_id, text, created_at) VALUES (?, ?, ?, ?)",
                (task_id, user["id"], note, now_iso()),
            )
        if new_status == "tasdiqlandi":
            text = f"\U0001f389 «{task['title']}» topshirig'i tasdiqlandi."
        else:
            text = f"↩️ «{task['title']}» topshirig'i qayta ishlashga qaytarildi."
        if note:
            text += f"\nIzoh: {note}"
        notify_users(db(), [task["assigned_to"]], text)
    else:
        return False, "Bu amalni bajarishga huquqingiz yo'q"

    emit_event(db(), "task.status_changed", task_to_dict(fetch_task(task_id)))
    db().commit()
    return True, message


# -------------------------------------------------------------------- kirish

@app.route("/login", methods=["GET", "POST"])
def login():
    if request.method == "POST":
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")
        user = db().execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
        if user and check_password_hash(user["password_hash"], password):
            session.clear()
            session["user_id"] = user["id"]
            return redirect(request.args.get("next") or url_for("dashboard"))
        flash("Login yoki parol noto'g'ri", "error")
    return render_template("login.html")


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login"))


# ---------------------------------------------------------------- bosh sahifa

@app.route("/")
@login_required
def dashboard():
    user = g.user
    now = now_iso()
    today = datetime.now().date().isoformat()

    pinned = db().execute(
        TASK_SELECT + " JOIN pins p ON p.task_id = t.id WHERE p.user_id = ?"
        " ORDER BY p.created_at DESC", (user["id"],),
    ).fetchall()

    my_active = db().execute(
        TASK_SELECT + " WHERE t.assigned_to = ? AND t.status IN ('yangi','jarayonda','qaytarildi')"
        " ORDER BY t.deadline", (user["id"],),
    ).fetchall()
    my_overdue = [t for t in my_active if t["deadline"] < now]
    my_today = [t for t in my_active if t["deadline"][:10] == today]

    awaiting = db().execute(
        TASK_SELECT + " WHERE t.assigned_by = ? AND t.status = 'bajarildi' ORDER BY t.deadline",
        (user["id"],),
    ).fetchall()

    given_active = db().execute(
        "SELECT COUNT(*) AS c FROM tasks WHERE assigned_by = ?"
        " AND status IN ('yangi','jarayonda','qaytarildi')", (user["id"],),
    ).fetchone()["c"]

    week_later = (datetime.now() + timedelta(days=7)).isoformat(timespec="minutes")
    meetings = db().execute(
        "SELECT m.*, EXISTS(SELECT 1 FROM meeting_participants mp"
        " WHERE mp.meeting_id = m.id AND mp.user_id = ?) AS am_participant"
        " FROM meetings m WHERE m.starts_at >= ? AND m.starts_at <= ?"
        " ORDER BY m.starts_at", (user["id"], now, week_later),
    ).fetchall()
    meetings = [m for m in meetings
                if m["am_participant"] or m["created_by"] == user["id"] or can_manage_meetings(user)]

    recent_history = db().execute(
        "SELECT h.*, u.full_name, t.title FROM task_history h"
        " JOIN users u ON u.id = h.user_id JOIN tasks t ON t.id = h.task_id"
        " WHERE t.assigned_by = ? OR t.assigned_to = ?"
        " ORDER BY h.id DESC LIMIT 10",
        (user["id"], user["id"]),
    ).fetchall()

    return render_template(
        "dashboard.html", user=user, pinned=pinned,
        my_active=my_active, my_overdue=my_overdue, my_today=my_today,
        awaiting=awaiting, given_active=given_active, meetings=meetings,
        recent_history=recent_history,
    )


# ------------------------------------------------------------- ixcham vidjet

@app.route("/widget")
@login_required
def widget():
    """Brauzer oynasini kichraytirib ekran chetiga qo'yish uchun ixcham ko'rinish."""
    user = g.user
    now = now_iso()
    tasks = db().execute(
        TASK_SELECT + " WHERE t.assigned_to = ? AND t.status IN ('yangi','jarayonda','qaytarildi')"
        " ORDER BY t.deadline LIMIT 12", (user["id"],),
    ).fetchall()
    overdue = sum(1 for t in tasks if t["deadline"] < now)
    today = sum(1 for t in tasks if t["deadline"][:10] == now[:10] and t["deadline"] >= now)
    awaiting = db().execute(
        "SELECT COUNT(*) AS c FROM tasks WHERE assigned_by = ? AND status = 'bajarildi'",
        (user["id"],),
    ).fetchone()["c"]
    return render_template("widget.html", user=user, tasks=tasks,
                           overdue=overdue, today=today, awaiting=awaiting)


# -------------------------------------------------------------- topshiriqlar

def _task_list_query(mode, status):
    field = "t.assigned_to" if mode == "my" else "t.assigned_by"
    q = TASK_SELECT + f" WHERE {field} = ?"
    params = [g.user["id"]]
    if status == "muddati_otgan":
        q += " AND t.status IN ('yangi','jarayonda','qaytarildi') AND t.deadline < ?"
        params.append(now_iso())
    elif status in STATUS_LABEL:
        q += " AND t.status = ?"
        params.append(status)
    q += " ORDER BY CASE WHEN t.status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END, t.deadline"
    return q, params


@app.route("/tasks")
@login_required
def my_tasks():
    status = request.args.get("status", "")
    q, params = _task_list_query("my", status)
    tasks = db().execute(q, params).fetchall()
    return render_template("tasks.html", user=g.user, tasks=tasks, status=status,
                           title="Menga berilgan topshiriqlar", mode="my")


@app.route("/given")
@login_required
def given_tasks():
    status = request.args.get("status", "")
    q, params = _task_list_query("given", status)
    tasks = db().execute(q, params).fetchall()
    return render_template("tasks.html", user=g.user, tasks=tasks, status=status,
                           title="Men bergan topshiriqlar", mode="given")


@app.route("/search")
@login_required
def search():
    qtext = request.args.get("q", "").strip()
    tasks = []
    if qtext:
        scope_sql, scope_params = visible_tasks_scope(g.user)
        like = f"%{qtext}%"
        tasks = db().execute(
            TASK_SELECT + f" WHERE {scope_sql} AND (t.title LIKE ? OR t.description LIKE ?)"
            " ORDER BY CASE WHEN t.status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END,"
            " t.deadline LIMIT 100",
            scope_params + [like, like],
        ).fetchall()
    return render_template("search.html", user=g.user, tasks=tasks, qtext=qtext)


@app.route("/tasks/new", methods=["GET", "POST"])
@login_required
def new_task():
    user = g.user
    candidates = assignable_users(user)
    if not candidates:
        flash("Sizda topshiriq berish huquqi yo'q", "error")
        return redirect(url_for("dashboard"))

    parent = None
    parent_id = request.values.get("parent", type=int)
    if parent_id:
        parent = fetch_task(parent_id)
        if parent["assigned_to"] != user["id"]:
            abort(403)

    if request.method == "POST":
        ids, errors = create_task_batch(
            user,
            title=request.form.get("title", "").strip(),
            description=request.form.get("description", "").strip(),
            assignee_ids=request.form.getlist("assigned_to", type=int),
            deadline=request.form.get("deadline", ""),
            priority=request.form.get("priority", "orta"),
            recurrence=request.form.get("recurrence", "yoq"),
            parent=parent,
        )
        if errors:
            for e in errors:
                flash(e, "error")
        elif len(ids) > 1:
            flash(f"Topshiriq {len(ids)} nafar xodimga berildi", "success")
            return redirect(url_for("given_tasks"))
        else:
            flash("Topshiriq berildi", "success")
            return redirect(url_for("task_detail", task_id=ids[0]))

    return render_template("task_form.html", user=user, candidates=candidates, parent=parent)


@app.route("/tasks/<int:task_id>")
@login_required
def task_detail(task_id):
    task = fetch_task(task_id)
    if not can_view_task(g.user, task):
        abort(403)

    # Ierarxiya zanjiri: yuqoriga (ota topshiriqlar) va pastga (quyi topshiriqlar)
    chain = []
    cursor = task
    while cursor["parent_id"]:
        cursor = db().execute(TASK_SELECT + " WHERE t.id = ?", (cursor["parent_id"],)).fetchone()
        if cursor is None:
            break
        chain.insert(0, cursor)

    children = db().execute(
        TASK_SELECT + " WHERE t.parent_id = ? ORDER BY t.deadline", (task_id,),
    ).fetchall()

    siblings = []
    if task["group_id"]:
        siblings = db().execute(
            TASK_SELECT + " WHERE t.group_id = ? AND t.id != ? ORDER BY ut.full_name",
            (task["group_id"], task_id),
        ).fetchall()

    comments = db().execute(
        "SELECT c.*, u.full_name, u.position FROM comments c JOIN users u ON u.id = c.user_id"
        " WHERE c.task_id = ? ORDER BY c.id", (task_id,),
    ).fetchall()

    attachments = db().execute(
        "SELECT a.*, u.full_name FROM attachments a JOIN users u ON u.id = a.user_id"
        " WHERE a.task_id = ? ORDER BY a.id", (task_id,),
    ).fetchall()

    history = db().execute(
        "SELECT h.*, u.full_name FROM task_history h JOIN users u ON u.id = h.user_id"
        " WHERE h.task_id = ? ORDER BY h.id", (task_id,),
    ).fetchall()

    is_pinned = db().execute(
        "SELECT 1 FROM pins WHERE user_id = ? AND task_id = ?",
        (g.user["id"], task_id),
    ).fetchone() is not None

    is_assignee = task["assigned_to"] == g.user["id"]
    is_assigner = task["assigned_by"] == g.user["id"]
    can_delegate = (is_assignee and task["status"] in ACTIVE_STATUSES
                    and bool(assignable_users(g.user)))

    return render_template(
        "task_detail.html", user=g.user, task=task, chain=chain, children=children,
        siblings=siblings, comments=comments, attachments=attachments, history=history,
        can_delegate=can_delegate, is_pinned=is_pinned,
        is_assignee=is_assignee, is_assigner=is_assigner,
        can_attach=is_assignee or is_assigner,
    )


@app.route("/tasks/<int:task_id>/status", methods=["POST"])
@login_required
def change_status(task_id):
    task = fetch_task(task_id)
    ok, message = apply_status_action(task, g.user, request.form.get("action", ""),
                                      request.form.get("note", "").strip())
    if not ok:
        flash(message, "error")
    elif message:
        flash(message, "success")
    return redirect(url_for("task_detail", task_id=task_id))


@app.route("/tasks/<int:task_id>/progress", methods=["POST"])
@login_required
def update_progress(task_id):
    task = fetch_task(task_id)
    if task["assigned_to"] != g.user["id"] or task["status"] not in ACTIVE_STATUSES:
        abort(403)
    progress = max(0, min(100, request.form.get("progress", type=int, default=0)))
    status = "jarayonda" if task["status"] == "yangi" and progress > 0 else task["status"]
    db().execute("UPDATE tasks SET progress = ?, status = ? WHERE id = ?",
                 (progress, status, task_id))
    add_history(task_id, g.user["id"], f"Bajarilish darajasi yangilandi: {progress}%")
    db().commit()
    return redirect(url_for("task_detail", task_id=task_id))


@app.route("/tasks/<int:task_id>/comment", methods=["POST"])
@login_required
def add_comment(task_id):
    task = fetch_task(task_id)
    if not can_view_task(g.user, task):
        abort(403)
    text = request.form.get("text", "").strip()
    if text:
        db().execute(
            "INSERT INTO comments (task_id, user_id, text, created_at) VALUES (?, ?, ?, ?)",
            (task_id, g.user["id"], text, now_iso()),
        )
        counterpart = (task["assigned_by"] if g.user["id"] == task["assigned_to"]
                       else task["assigned_to"])
        notify_users(db(), [counterpart],
                     f"\U0001f4ac «{task['title']}» topshirig'iga yangi izoh:\n"
                     f"{g.user['full_name']}: {text}")
        emit_event(db(), "task.commented",
                   {"task": task_to_dict(task), "author": g.user["full_name"], "text": text})
        db().commit()
    return redirect(url_for("task_detail", task_id=task_id))


@app.route("/tasks/<int:task_id>/pin", methods=["POST"])
@login_required
def toggle_pin(task_id):
    task = fetch_task(task_id)
    if not can_view_task(g.user, task):
        abort(403)
    existing = db().execute(
        "SELECT 1 FROM pins WHERE user_id = ? AND task_id = ?",
        (g.user["id"], task_id),
    ).fetchone()
    if existing:
        db().execute("DELETE FROM pins WHERE user_id = ? AND task_id = ?",
                     (g.user["id"], task_id))
        flash("Topshiriq bosh sahifadan olib tashlandi", "success")
    else:
        db().execute("INSERT INTO pins (user_id, task_id, created_at) VALUES (?, ?, ?)",
                     (g.user["id"], task_id, now_iso()))
        flash("Topshiriq bosh sahifaga mahkamlandi", "success")
    db().commit()
    return redirect(request.referrer or url_for("task_detail", task_id=task_id))


# ------------------------------------------------------------ fayl biriktirish

@app.route("/tasks/<int:task_id>/upload", methods=["POST"])
@login_required
def upload_file(task_id):
    task = fetch_task(task_id)
    if g.user["id"] not in (task["assigned_by"], task["assigned_to"]):
        abort(403)
    file = request.files.get("file")
    if file is None or not file.filename:
        flash("Fayl tanlanmagan", "error")
        return redirect(url_for("task_detail", task_id=task_id))
    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in file.filename else ""
    if ext not in ALLOWED_EXTENSIONS:
        flash("Bu turdagi faylga ruxsat berilmagan. Mumkin: "
              + ", ".join(sorted(ALLOWED_EXTENSIONS)), "error")
        return redirect(url_for("task_detail", task_id=task_id))
    orig_name = secure_filename(file.filename) or f"fayl.{ext}"
    stored_name = f"{uuid.uuid4().hex}.{ext}"
    path = os.path.join(app.config["UPLOAD_FOLDER"], stored_name)
    file.save(path)
    db().execute(
        "INSERT INTO attachments (task_id, user_id, orig_name, stored_name, size, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?)",
        (task_id, g.user["id"], orig_name, stored_name, os.path.getsize(path), now_iso()),
    )
    add_history(task_id, g.user["id"], f"Fayl biriktirildi: {orig_name}")
    counterpart = (task["assigned_by"] if g.user["id"] == task["assigned_to"]
                   else task["assigned_to"])
    notify_users(db(), [counterpart],
                 f"\U0001f4ce «{task['title']}» topshirig'iga fayl biriktirildi: {orig_name}")
    emit_event(db(), "task.file_attached",
               {"task": task_to_dict(task), "file": orig_name, "by": g.user["full_name"]})
    db().commit()
    flash("Fayl biriktirildi", "success")
    return redirect(url_for("task_detail", task_id=task_id))


@app.route("/files/<int:attachment_id>")
@login_required
def download_file(attachment_id):
    att = db().execute("SELECT * FROM attachments WHERE id = ?", (attachment_id,)).fetchone()
    if att is None:
        abort(404)
    task = fetch_task(att["task_id"])
    if not can_view_task(g.user, task):
        abort(403)
    path = os.path.join(app.config["UPLOAD_FOLDER"], att["stored_name"])
    if not os.path.exists(path):
        abort(404)
    return send_file(path, as_attachment=True, download_name=att["orig_name"])


@app.route("/files/<int:attachment_id>/delete", methods=["POST"])
@login_required
def delete_file(attachment_id):
    att = db().execute("SELECT * FROM attachments WHERE id = ?", (attachment_id,)).fetchone()
    if att is None:
        abort(404)
    if att["user_id"] != g.user["id"]:
        abort(403)
    db().execute("DELETE FROM attachments WHERE id = ?", (attachment_id,))
    add_history(att["task_id"], g.user["id"], f"Fayl o'chirildi: {att['orig_name']}")
    db().commit()
    path = os.path.join(app.config["UPLOAD_FOLDER"], att["stored_name"])
    if os.path.exists(path):
        os.remove(path)
    flash("Fayl o'chirildi", "success")
    return redirect(url_for("task_detail", task_id=att["task_id"]))


@app.errorhandler(413)
def too_large(e):
    flash("Fayl hajmi 20 MB dan oshmasligi kerak", "error")
    return redirect(request.referrer or url_for("dashboard"))


# ---------------------------------------------------------------- yig'ilishlar

def _meeting_participants_map(meeting_ids):
    if not meeting_ids:
        return {}
    placeholders = ",".join("?" * len(meeting_ids))
    rows = db().execute(
        f"SELECT mp.meeting_id, u.id, u.full_name FROM meeting_participants mp"
        f" JOIN users u ON u.id = mp.user_id WHERE mp.meeting_id IN ({placeholders})"
        " ORDER BY u.full_name", list(meeting_ids),
    ).fetchall()
    result = {}
    for r in rows:
        result.setdefault(r["meeting_id"], []).append(r)
    return result


def meeting_to_dict(m, participants=None):
    return {
        "id": m["id"],
        "title": m["title"],
        "description": m["description"],
        "location": m["location"],
        "starts_at": m["starts_at"],
        "duration_min": m["duration_min"],
        "participants": [p["full_name"] for p in (participants or [])],
    }


@app.route("/meetings")
@login_required
def meetings():
    now = now_iso()
    upcoming = db().execute(
        "SELECT m.*, u.full_name AS creator_name FROM meetings m"
        " JOIN users u ON u.id = m.created_by WHERE m.starts_at >= ?"
        " ORDER BY m.starts_at", (now,),
    ).fetchall()
    past = db().execute(
        "SELECT m.*, u.full_name AS creator_name FROM meetings m"
        " JOIN users u ON u.id = m.created_by WHERE m.starts_at < ?"
        " ORDER BY m.starts_at DESC LIMIT 15", (now,),
    ).fetchall()
    participants = _meeting_participants_map(
        [m["id"] for m in upcoming] + [m["id"] for m in past])
    return render_template("meetings.html", user=g.user, upcoming=upcoming,
                           past=past, participants=participants)


def _meeting_form(meeting=None):
    users = db().execute(
        "SELECT u.*, d.name AS department_name FROM users u"
        " LEFT JOIN departments d ON d.id = u.department_id"
        " ORDER BY " + ROLE_ORDER_SQL.format(col="u.role") + ", d.name, u.full_name",
    ).fetchall()
    selected = set()
    if meeting is not None:
        selected = {r["id"] for r in _meeting_participants_map([meeting["id"]]).get(meeting["id"], [])}
    return render_template("meeting_form.html", user=g.user, users=users,
                           meeting=meeting, selected=selected)


def _save_meeting(meeting=None):
    title = request.form.get("title", "").strip()
    location = request.form.get("location", "").strip()
    description = request.form.get("description", "").strip()
    starts_at = request.form.get("starts_at", "")
    duration = max(15, min(480, request.form.get("duration_min", type=int, default=60)))
    participant_ids = request.form.getlist("participants", type=int)
    if request.form.get("all_users"):
        participant_ids = [r["id"] for r in db().execute("SELECT id FROM users")]

    if not title or not starts_at:
        flash("Yig'ilish nomi va vaqti kiritilishi shart", "error")
        return None
    if not participant_ids:
        flash("Kamida bitta ishtirokchi tanlanishi shart", "error")
        return None

    if meeting is None:
        cur = db().execute(
            "INSERT INTO meetings (title, description, location, starts_at, duration_min,"
            " created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (title, description, location, starts_at, duration, g.user["id"], now_iso()),
        )
        meeting_id = cur.lastrowid
        premark(db(), "meeting", meeting_id, starts_at)
        text = (f"\U0001f4c5 Yangi yig'ilish: «{title}»\nVaqti: {fmt_dt(starts_at)}")
        event = "meeting.created"
    else:
        meeting_id = meeting["id"]
        db().execute(
            "UPDATE meetings SET title = ?, description = ?, location = ?, starts_at = ?,"
            " duration_min = ? WHERE id = ?",
            (title, description, location, starts_at, duration, meeting_id),
        )
        db().execute("DELETE FROM meeting_participants WHERE meeting_id = ?", (meeting_id,))
        if starts_at != meeting["starts_at"]:
            # Vaqt o'zgardi - eslatmalar qaytadan yuborilsin
            db().execute("DELETE FROM sent_reminders WHERE kind = 'meeting' AND ref_id = ?",
                         (meeting_id,))
            premark(db(), "meeting", meeting_id, starts_at)
        text = (f"✏️ Yig'ilish ma'lumotlari o'zgardi: «{title}»\n"
                f"Vaqti: {fmt_dt(starts_at)}")
        event = "meeting.updated"
    if location:
        text += f"\nJoyi: {location}"

    for uid in set(participant_ids):
        db().execute("INSERT OR IGNORE INTO meeting_participants (meeting_id, user_id)"
                     " VALUES (?, ?)", (meeting_id, uid))
    notify_users(db(), participant_ids, text)
    saved = db().execute("SELECT * FROM meetings WHERE id = ?", (meeting_id,)).fetchone()
    plist = _meeting_participants_map([meeting_id]).get(meeting_id, [])
    emit_event(db(), event, meeting_to_dict(saved, plist))
    db().commit()
    return meeting_id


@app.route("/meetings/new", methods=["GET", "POST"])
@login_required
def new_meeting():
    if not can_manage_meetings(g.user):
        abort(403)
    if request.method == "POST":
        if _save_meeting() is not None:
            flash("Yig'ilish qo'shildi, ishtirokchilarga xabar yuborildi", "success")
            return redirect(url_for("meetings"))
    return _meeting_form()


@app.route("/meetings/<int:meeting_id>/edit", methods=["GET", "POST"])
@login_required
def edit_meeting(meeting_id):
    meeting = db().execute("SELECT * FROM meetings WHERE id = ?", (meeting_id,)).fetchone()
    if meeting is None:
        abort(404)
    if not can_manage_meetings(g.user):
        abort(403)
    if request.method == "POST":
        if _save_meeting(meeting) is not None:
            flash("Yig'ilish yangilandi", "success")
            return redirect(url_for("meetings"))
    return _meeting_form(meeting)


@app.route("/meetings/<int:meeting_id>/delete", methods=["POST"])
@login_required
def delete_meeting(meeting_id):
    meeting = db().execute("SELECT * FROM meetings WHERE id = ?", (meeting_id,)).fetchone()
    if meeting is None:
        abort(404)
    if not can_manage_meetings(g.user):
        abort(403)
    plist = _meeting_participants_map([meeting_id]).get(meeting_id, [])
    if meeting["starts_at"] >= now_iso():
        notify_users(db(), [p["id"] for p in plist],
                     f"❌ Yig'ilish bekor qilindi: «{meeting['title']}»"
                     f" ({fmt_dt(meeting['starts_at'])})")
    emit_event(db(), "meeting.cancelled", meeting_to_dict(meeting, plist))
    db().execute("DELETE FROM meetings WHERE id = ?", (meeting_id,))
    db().execute("DELETE FROM sent_reminders WHERE kind = 'meeting' AND ref_id = ?",
                 (meeting_id,))
    db().commit()
    flash("Yig'ilish bekor qilindi", "success")
    return redirect(url_for("meetings"))


@app.route("/meetings/export.ics")
@login_required
def export_ics():
    """Yig'ilishlarni iCalendar formatida eksport (Google/Outlook kalendar uchun)."""
    rows = db().execute(
        "SELECT m.* FROM meetings m WHERE m.starts_at >= ?"
        " AND (EXISTS(SELECT 1 FROM meeting_participants mp"
        "      WHERE mp.meeting_id = m.id AND mp.user_id = ?) OR ? = 1)"
        " ORDER BY m.starts_at",
        ((datetime.now() - timedelta(days=30)).isoformat(timespec="minutes"),
         g.user["id"], 1 if can_manage_meetings(g.user) else 0),
    ).fetchall()

    def esc(s):
        return (s or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")

    lines = ["BEGIN:VCALENDAR", "VERSION:2.0",
             "PRODID:-//Topshiriqlar nazorati//UZ", "CALSCALE:GREGORIAN"]
    for m in rows:
        dt = datetime.fromisoformat(m["starts_at"])
        lines += [
            "BEGIN:VEVENT",
            f"UID:meeting-{m['id']}@topshiriq-nazorati",
            f"DTSTART:{dt.strftime('%Y%m%dT%H%M%S')}",
            f"DURATION:PT{m['duration_min']}M",
            f"SUMMARY:{esc(m['title'])}",
        ]
        if m["location"]:
            lines.append(f"LOCATION:{esc(m['location'])}")
        if m["description"]:
            lines.append(f"DESCRIPTION:{esc(m['description'])}")
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return Response("\r\n".join(lines) + "\r\n", mimetype="text/calendar",
                    headers={"Content-Disposition": "attachment; filename=yigilishlar.ics"})


# ------------------------------------------------------- bo'limlar va xodimlar

@app.route("/departments")
@login_required
def departments():
    deps = db().execute("SELECT * FROM departments ORDER BY name").fetchall()
    users = db().execute(
        "SELECT u.*, m.full_name AS manager_name FROM users u"
        " LEFT JOIN users m ON m.id = u.manager_id"
        " ORDER BY " + ROLE_ORDER_SQL.format(col="u.role") + ", u.full_name",
    ).fetchall()

    stats = {}
    for row in db().execute(
        "SELECT assigned_to AS uid,"
        " SUM(CASE WHEN status IN ('yangi','jarayonda','qaytarildi') THEN 1 ELSE 0 END) AS active,"
        " SUM(CASE WHEN status IN ('yangi','jarayonda','qaytarildi') AND deadline < ? THEN 1 ELSE 0 END) AS overdue"
        " FROM tasks GROUP BY assigned_to", (now_iso(),),
    ).fetchall():
        stats[row["uid"]] = row

    leadership = [u for u in users if u["role"] in ("rahbar", "orinbosar", "yordamchi")]
    by_dep = {}
    for u in users:
        if u["department_id"]:
            by_dep.setdefault(u["department_id"], []).append(u)

    return render_template("departments.html", user=g.user, deps=deps,
                           leadership=leadership, by_dep=by_dep, stats=stats)


@app.route("/departments/new", methods=["POST"])
@login_required
def new_department():
    if g.user["role"] != "rahbar":
        abort(403)
    name = request.form.get("name", "").strip()
    description = request.form.get("description", "").strip()
    if not name:
        flash("Bo'lim nomi kiritilishi shart", "error")
    else:
        try:
            db().execute("INSERT INTO departments (name, description) VALUES (?, ?)",
                         (name, description))
            db().commit()
            flash("Bo'lim qo'shildi", "success")
        except Exception:
            flash("Bunday nomli bo'lim allaqachon mavjud", "error")
    return redirect(url_for("departments"))


@app.route("/users/new", methods=["GET", "POST"])
@login_required
def new_user():
    if g.user["role"] not in ("rahbar", "orinbosar"):
        abort(403)
    deps = db().execute("SELECT * FROM departments ORDER BY name").fetchall()
    managers = db().execute(
        "SELECT * FROM users WHERE role != 'xodim' ORDER BY full_name").fetchall()

    if request.method == "POST":
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "")
        full_name = request.form.get("full_name", "").strip()
        role = request.form.get("role", "xodim")
        position = request.form.get("position", "").strip()
        department_id = request.form.get("department_id", type=int) or None
        manager_id = request.form.get("manager_id", type=int) or None
        telegram_chat_id = request.form.get("telegram_chat_id", "").strip()

        errors = []
        if not username or not full_name or not password:
            errors.append("Login, parol va F.I.Sh. kiritilishi shart")
        if role not in ROLE_LEVEL:
            errors.append("Lavozim noto'g'ri")
        if role in ("rahbar", "orinbosar", "yordamchi") and g.user["role"] != "rahbar":
            errors.append("Bu lavozimni faqat rahbar qo'sha oladi")
        if role in ("boshqarma_boshligi", "xodim") and not department_id:
            errors.append("Boshqarma boshlig'i va xodim uchun bo'lim tanlanishi shart")
        if errors:
            for e in errors:
                flash(e, "error")
        else:
            try:
                db().execute(
                    "INSERT INTO users (username, password_hash, full_name, role, position,"
                    " department_id, manager_id, telegram_chat_id, api_token)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                    (username, generate_password_hash(password), full_name, role,
                     position, department_id, manager_id, telegram_chat_id,
                     pysecrets.token_hex(20)),
                )
                db().commit()
                flash(f"Xodim qo'shildi: {full_name}", "success")
                return redirect(url_for("departments"))
            except Exception:
                flash("Bunday login allaqachon mavjud", "error")

    return render_template("user_form.html", user=g.user, deps=deps, managers=managers)


# --------------------------------------------------------------------- profil

@app.route("/profile", methods=["GET", "POST"])
@login_required
def profile():
    if request.method == "POST":
        form_type = request.form.get("form_type", "")
        if form_type == "telegram":
            chat_id = request.form.get("telegram_chat_id", "").strip()
            db().execute("UPDATE users SET telegram_chat_id = ? WHERE id = ?",
                         (chat_id, g.user["id"]))
            db().commit()
            flash("Telegram sozlamalari saqlandi", "success")
        elif form_type == "api_token":
            db().execute("UPDATE users SET api_token = ? WHERE id = ?",
                         (pysecrets.token_hex(20), g.user["id"]))
            db().commit()
            flash("Yangi API token yaratildi. Eski token endi ishlamaydi.", "success")
        elif form_type == "password":
            old = request.form.get("old_password", "")
            new = request.form.get("new_password", "")
            if not check_password_hash(g.user["password_hash"], old):
                flash("Joriy parol noto'g'ri", "error")
            elif len(new) < 4:
                flash("Yangi parol kamida 4 belgidan iborat bo'lsin", "error")
            else:
                db().execute("UPDATE users SET password_hash = ? WHERE id = ?",
                             (generate_password_hash(new), g.user["id"]))
                db().commit()
                flash("Parol o'zgartirildi", "success")
        return redirect(url_for("profile"))
    return render_template("profile.html", user=g.user)


# --------------------------------------------------------- integratsiya paneli

@app.route("/integrations")
@login_required
def integrations():
    if g.user["role"] != "rahbar":
        abort(403)
    hooks = db().execute(
        "SELECT w.*, u.full_name AS creator_name FROM webhooks w"
        " JOIN users u ON u.id = w.created_by ORDER BY w.id",
    ).fetchall()
    return render_template("integrations.html", user=g.user, hooks=hooks)


@app.route("/integrations/webhooks", methods=["POST"])
@login_required
def add_webhook():
    if g.user["role"] != "rahbar":
        abort(403)
    url = request.form.get("url", "").strip()
    secret = request.form.get("secret", "").strip()
    events = request.form.getlist("events")
    events_str = "*" if not events or "*" in events else ",".join(
        e for e in events if e in WEBHOOK_EVENTS)
    if not url.startswith(("http://", "https://")):
        flash("URL http:// yoki https:// bilan boshlanishi kerak", "error")
    else:
        db().execute(
            "INSERT INTO webhooks (url, events, secret, created_by, created_at)"
            " VALUES (?, ?, ?, ?, ?)",
            (url, events_str, secret, g.user["id"], now_iso()),
        )
        db().commit()
        flash("Webhook qo'shildi", "success")
    return redirect(url_for("integrations"))


@app.route("/integrations/webhooks/<int:hook_id>/toggle", methods=["POST"])
@login_required
def toggle_webhook(hook_id):
    if g.user["role"] != "rahbar":
        abort(403)
    db().execute("UPDATE webhooks SET active = 1 - active WHERE id = ?", (hook_id,))
    db().commit()
    return redirect(url_for("integrations"))


@app.route("/integrations/webhooks/<int:hook_id>/delete", methods=["POST"])
@login_required
def delete_webhook(hook_id):
    if g.user["role"] != "rahbar":
        abort(403)
    db().execute("DELETE FROM webhooks WHERE id = ?", (hook_id,))
    db().commit()
    flash("Webhook o'chirildi", "success")
    return redirect(url_for("integrations"))


@app.route("/api/docs")
@login_required
def api_docs():
    return render_template("api_docs.html", user=g.user,
                           base_url=request.url_root.rstrip("/"))


# ----------------------------------------------------------------- hisobotlar

def _report_data(user):
    now = now_iso()
    dep_stats = db().execute(
        "SELECT d.id, d.name,"
        " COUNT(t.id) AS total,"
        " SUM(CASE WHEN t.status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END) AS done,"
        " SUM(CASE WHEN t.status IN ('yangi','jarayonda','qaytarildi') THEN 1 ELSE 0 END) AS active,"
        " SUM(CASE WHEN t.status IN ('yangi','jarayonda','qaytarildi') AND t.deadline < ? THEN 1 ELSE 0 END) AS overdue"
        " FROM departments d"
        " LEFT JOIN users ut ON ut.department_id = d.id"
        " LEFT JOIN tasks t ON t.assigned_to = ut.id"
        " GROUP BY d.id ORDER BY d.name",
        (now,),
    ).fetchall()

    scope_sql, scope_params = "", []
    if user["role"] == "boshqarma_boshligi":
        scope_sql = " WHERE ut.department_id = ?"
        scope_params = [user["department_id"]]
    elif user["role"] in ("xodim", "yordamchi"):
        scope_sql = " WHERE ut.id = ?"
        scope_params = [user["id"]]

    user_stats = db().execute(
        "SELECT ut.id, ut.full_name, ut.position, ut.role, d.name AS department_name,"
        " COUNT(t.id) AS total,"
        " SUM(CASE WHEN t.status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END) AS done,"
        " SUM(CASE WHEN t.status IN ('yangi','jarayonda','qaytarildi') THEN 1 ELSE 0 END) AS active,"
        " SUM(CASE WHEN t.status IN ('yangi','jarayonda','qaytarildi') AND t.deadline < ? THEN 1 ELSE 0 END) AS overdue"
        " FROM users ut"
        " LEFT JOIN departments d ON d.id = ut.department_id"
        " LEFT JOIN tasks t ON t.assigned_to = ut.id"
        + scope_sql
        + " GROUP BY ut.id ORDER BY " + ROLE_ORDER_SQL.format(col="ut.role") + ", d.name, ut.full_name",
        tuple([now] + scope_params),
    ).fetchall()

    totals = db().execute(
        "SELECT COUNT(*) AS total,"
        " SUM(CASE WHEN status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END) AS done,"
        " SUM(CASE WHEN status IN ('yangi','jarayonda','qaytarildi') THEN 1 ELSE 0 END) AS active,"
        " SUM(CASE WHEN status IN ('yangi','jarayonda','qaytarildi') AND deadline < ? THEN 1 ELSE 0 END) AS overdue,"
        " SUM(CASE WHEN recurrence != 'yoq' THEN 1 ELSE 0 END) AS recurring"
        " FROM tasks", (now,),
    ).fetchone()

    return dep_stats, user_stats, totals


def _rating_data():
    """KPI reyting: o'z vaqtida bajarish bo'yicha xodimlar ballari."""
    now = now_iso()
    rows = db().execute(
        "SELECT ut.id, ut.full_name, ut.position, ut.role, d.name AS department_name,"
        " COUNT(t.id) AS total,"
        " SUM(CASE WHEN t.completed_at IS NOT NULL AND t.completed_at <= t.deadline"
        "     AND t.status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END) AS on_time,"
        " SUM(CASE WHEN t.completed_at IS NOT NULL AND t.completed_at > t.deadline"
        "     AND t.status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END) AS late,"
        " SUM(CASE WHEN t.status IN ('yangi','jarayonda','qaytarildi') AND t.deadline < ? THEN 1 ELSE 0 END) AS overdue"
        " FROM users ut"
        " LEFT JOIN departments d ON d.id = ut.department_id"
        " JOIN tasks t ON t.assigned_to = ut.id"
        " GROUP BY ut.id",
        (now,),
    ).fetchall()
    rating = []
    for r in rows:
        score = (r["on_time"] or 0) * 10 + (r["late"] or 0) * 4 - (r["overdue"] or 0) * 5
        rating.append({**dict(r), "score": score})
    rating.sort(key=lambda x: x["score"], reverse=True)
    return rating


@app.route("/reports")
@login_required
def reports():
    dep_stats, user_stats, totals = _report_data(g.user)
    rating = _rating_data() if g.user["role"] in ("rahbar", "orinbosar") else []
    return render_template("reports.html", user=g.user, dep_stats=dep_stats,
                           user_stats=user_stats, totals=totals, rating=rating)


# --------------------------------------------------------------- Excel eksport

def _xlsx_response(wb, filename):
    buf = io.BytesIO()
    wb.save(buf)
    buf.seek(0)
    return send_file(
        buf, as_attachment=True, download_name=filename,
        mimetype="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


def _style_header(ws, ncols):
    from openpyxl.styles import Alignment, Font, PatternFill
    fill = PatternFill(start_color="16283F", end_color="16283F", fill_type="solid")
    font = Font(bold=True, color="FFFFFF")
    for col in range(1, ncols + 1):
        cell = ws.cell(row=1, column=col)
        cell.fill = fill
        cell.font = font
        cell.alignment = Alignment(vertical="center")
    ws.freeze_panes = "A2"


def _autofit(ws, widths):
    from openpyxl.utils import get_column_letter
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w


@app.route("/export/tasks.xlsx")
@login_required
def export_tasks():
    from openpyxl import Workbook
    user = g.user
    mode = request.args.get("mode", "my")

    if mode == "given":
        where, params = "t.assigned_by = ?", [user["id"]]
    elif mode == "all":
        where, params = visible_tasks_scope(user)
    else:
        where, params = "t.assigned_to = ?", [user["id"]]

    tasks = db().execute(
        TASK_SELECT + f" WHERE {where} ORDER BY t.deadline", params).fetchall()

    wb = Workbook()
    ws = wb.active
    ws.title = "Topshiriqlar"
    headers = ["№", "Topshiriq", "Tavsif", "Kim berdi", "Ijrochi", "Bo'lim", "Dedlayn",
               "Muhimlik", "Holat", "Davomiylik", "Bajarilishi %", "Berilgan sana",
               "Bajarilgan sana"]
    ws.append(headers)
    now = now_iso()
    for i, t in enumerate(tasks, start=1):
        status = STATUS_LABEL[t["status"]]
        if t["status"] in ACTIVE_STATUSES and t["deadline"] < now:
            status += " (muddati o'tgan!)"
        ws.append([
            i, t["title"], t["description"], t["by_name"], t["to_name"],
            t["to_department"] or "—", fmt_dt(t["deadline"]), PRIORITY_LABEL[t["priority"]],
            status, RECURRENCE_LABEL[t["recurrence"]], t["progress"],
            fmt_dt(t["created_at"]), fmt_dt(t["completed_at"]),
        ])
    _style_header(ws, len(headers))
    _autofit(ws, [5, 40, 50, 22, 22, 28, 17, 12, 22, 12, 13, 17, 17])
    return _xlsx_response(wb, "topshiriqlar.xlsx")


@app.route("/export/report.xlsx")
@login_required
def export_report():
    from openpyxl import Workbook
    dep_stats, user_stats, totals = _report_data(g.user)

    wb = Workbook()
    ws = wb.active
    ws.title = "Bo'limlar"
    headers = ["Bo'lim", "Jami", "Bajarilgan", "Faol", "Muddati o'tgan", "Ijro darajasi %"]
    ws.append(headers)
    for d in dep_stats:
        pct = round(100 * (d["done"] or 0) / d["total"]) if d["total"] else 0
        ws.append([d["name"], d["total"] or 0, d["done"] or 0, d["active"] or 0,
                   d["overdue"] or 0, pct])
    _style_header(ws, len(headers))
    _autofit(ws, [38, 10, 12, 10, 15, 16])

    ws2 = wb.create_sheet("Xodimlar")
    headers2 = ["Xodim", "Lavozim", "Bo'lim", "Jami", "Bajarilgan", "Faol",
                "Muddati o'tgan", "Ijro darajasi %"]
    ws2.append(headers2)
    for u in user_stats:
        pct = round(100 * (u["done"] or 0) / u["total"]) if u["total"] else 0
        ws2.append([u["full_name"], u["position"] or ROLE_LABEL[u["role"]],
                    u["department_name"] or "—", u["total"] or 0, u["done"] or 0,
                    u["active"] or 0, u["overdue"] or 0, pct])
    _style_header(ws2, len(headers2))
    _autofit(ws2, [24, 26, 32, 10, 12, 10, 15, 16])

    return _xlsx_response(wb, "hisobot.xlsx")


# ===================================================================== REST API
# Ochiq arxitektura: barcha asosiy amallar JSON API orqali ham bajariladi.
# Autentifikatsiya: Authorization: Bearer <token> (token — Profil sahifasida).
# Hujjatlar: /api/docs

def api_error(message, code=400):
    return jsonify({"error": message}), code


def api_auth(view):
    @wraps(view)
    def wrapped(*args, **kwargs):
        auth = request.headers.get("Authorization", "")
        token = auth[7:].strip() if auth.startswith("Bearer ") else ""
        if not token:
            return api_error("Token talab qilinadi (Authorization: Bearer <token>)", 401)
        user = db().execute("SELECT * FROM users WHERE api_token = ?", (token,)).fetchone()
        if user is None:
            return api_error("Token noto'g'ri", 401)
        g.user = user
        return view(*args, **kwargs)
    return wrapped


@app.after_request
def api_cors(resp):
    if request.path.startswith("/api/"):
        resp.headers["Access-Control-Allow-Origin"] = "*"
        resp.headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type"
        resp.headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    return resp


@app.route("/api/<path:_subpath>", methods=["OPTIONS"])
def api_preflight(_subpath):
    return "", 204


@app.route("/api/v1/me")
@api_auth
def api_me():
    u = g.user
    dep = None
    if u["department_id"]:
        row = db().execute("SELECT name FROM departments WHERE id = ?",
                           (u["department_id"],)).fetchone()
        dep = row["name"] if row else None
    return jsonify({
        "id": u["id"], "username": u["username"], "full_name": u["full_name"],
        "role": u["role"], "role_label": ROLE_LABEL[u["role"]],
        "position": u["position"], "department": dep,
    })


@app.route("/api/v1/summary")
@api_auth
def api_summary():
    uid = g.user["id"]
    now = now_iso()
    today = now[:10]
    row = db().execute(
        "SELECT"
        " SUM(CASE WHEN assigned_to = ? AND status IN ('yangi','jarayonda','qaytarildi') THEN 1 ELSE 0 END) AS active,"
        " SUM(CASE WHEN assigned_to = ? AND status IN ('yangi','jarayonda','qaytarildi') AND deadline < ? THEN 1 ELSE 0 END) AS overdue,"
        " SUM(CASE WHEN assigned_to = ? AND status IN ('yangi','jarayonda','qaytarildi') AND substr(deadline,1,10) = ? THEN 1 ELSE 0 END) AS today,"
        " SUM(CASE WHEN assigned_by = ? AND status = 'bajarildi' THEN 1 ELSE 0 END) AS awaiting_confirmation,"
        " SUM(CASE WHEN assigned_by = ? AND status IN ('yangi','jarayonda','qaytarildi') THEN 1 ELSE 0 END) AS given_active"
        " FROM tasks",
        (uid, uid, now, uid, today, uid, uid),
    ).fetchone()
    return jsonify({k: row[k] or 0 for k in row.keys()})


@app.route("/api/v1/tasks", methods=["GET", "POST"])
@api_auth
def api_tasks():
    if request.method == "POST":
        data = request.get_json(silent=True) or {}
        assignees = data.get("assigned_to", [])
        if isinstance(assignees, int):
            assignees = [assignees]
        parent = None
        if data.get("parent_id"):
            parent = db().execute(TASK_SELECT + " WHERE t.id = ?",
                                  (data["parent_id"],)).fetchone()
            if parent is None:
                return api_error("parent_id topilmadi", 404)
            if parent["assigned_to"] != g.user["id"]:
                return api_error("Faqat o'zingizga berilgan topshiriqni yo'naltira olasiz", 403)
        ids, errors = create_task_batch(
            g.user,
            title=str(data.get("title", "")).strip(),
            description=str(data.get("description", "")).strip(),
            assignee_ids=[int(a) for a in assignees if str(a).isdigit()],
            deadline=str(data.get("deadline", "")),
            priority=data.get("priority", "orta"),
            recurrence=data.get("recurrence", "yoq"),
            parent=parent,
        )
        if errors:
            return api_error("; ".join(errors), 422)
        created = [task_to_dict(fetch_task(i)) for i in ids]
        return jsonify({"created": created}), 201

    scope = request.args.get("scope", "my")
    status = request.args.get("status", "")
    limit = min(200, request.args.get("limit", type=int, default=50))
    field = "t.assigned_by" if scope == "given" else "t.assigned_to"
    q = TASK_SELECT + f" WHERE {field} = ?"
    params = [g.user["id"]]
    if status == "muddati_otgan":
        q += " AND t.status IN ('yangi','jarayonda','qaytarildi') AND t.deadline < ?"
        params.append(now_iso())
    elif status == "faol":
        q += " AND t.status IN ('yangi','jarayonda','qaytarildi')"
    elif status in STATUS_LABEL:
        q += " AND t.status = ?"
        params.append(status)
    q += " ORDER BY t.deadline LIMIT ?"
    params.append(limit)
    tasks = db().execute(q, params).fetchall()
    return jsonify({"tasks": [task_to_dict(t) for t in tasks]})


@app.route("/api/v1/tasks/<int:task_id>")
@api_auth
def api_task_detail(task_id):
    task = db().execute(TASK_SELECT + " WHERE t.id = ?", (task_id,)).fetchone()
    if task is None:
        return api_error("Topshiriq topilmadi", 404)
    if not can_view_task(g.user, task):
        return api_error("Ruxsat yo'q", 403)
    result = task_to_dict(task)
    result["comments"] = [
        {"author": c["full_name"], "text": c["text"], "created_at": c["created_at"]}
        for c in db().execute(
            "SELECT c.*, u.full_name FROM comments c JOIN users u ON u.id = c.user_id"
            " WHERE c.task_id = ? ORDER BY c.id", (task_id,))
    ]
    result["history"] = [
        {"user": h["full_name"], "action": h["action"], "created_at": h["created_at"]}
        for h in db().execute(
            "SELECT h.*, u.full_name FROM task_history h JOIN users u ON u.id = h.user_id"
            " WHERE h.task_id = ? ORDER BY h.id", (task_id,))
    ]
    return jsonify(result)


@app.route("/api/v1/tasks/<int:task_id>/status", methods=["POST"])
@api_auth
def api_task_status(task_id):
    task = db().execute(TASK_SELECT + " WHERE t.id = ?", (task_id,)).fetchone()
    if task is None:
        return api_error("Topshiriq topilmadi", 404)
    data = request.get_json(silent=True) or {}
    action = data.get("action", "")
    if action not in ("boshlash", "bajarish", "tasdiqlash", "qaytarish"):
        return api_error("action qiymati: boshlash | bajarish | tasdiqlash | qaytarish")
    ok, message = apply_status_action(task, g.user, action,
                                      str(data.get("note", "")).strip())
    if not ok:
        return api_error(message, 403)
    return jsonify({"task": task_to_dict(fetch_task(task_id)), "message": message})


@app.route("/api/v1/tasks/<int:task_id>/comment", methods=["POST"])
@api_auth
def api_task_comment(task_id):
    task = db().execute(TASK_SELECT + " WHERE t.id = ?", (task_id,)).fetchone()
    if task is None:
        return api_error("Topshiriq topilmadi", 404)
    if not can_view_task(g.user, task):
        return api_error("Ruxsat yo'q", 403)
    data = request.get_json(silent=True) or {}
    text = str(data.get("text", "")).strip()
    if not text:
        return api_error("text maydoni bo'sh")
    db().execute(
        "INSERT INTO comments (task_id, user_id, text, created_at) VALUES (?, ?, ?, ?)",
        (task_id, g.user["id"], text, now_iso()),
    )
    counterpart = (task["assigned_by"] if g.user["id"] == task["assigned_to"]
                   else task["assigned_to"])
    notify_users(db(), [counterpart],
                 f"\U0001f4ac «{task['title']}» topshirig'iga yangi izoh:\n"
                 f"{g.user['full_name']}: {text}")
    emit_event(db(), "task.commented",
               {"task": task_to_dict(task), "author": g.user["full_name"], "text": text})
    db().commit()
    return jsonify({"ok": True}), 201


@app.route("/api/v1/users")
@api_auth
def api_users():
    rows = db().execute(
        "SELECT u.id, u.full_name, u.role, u.position, d.name AS department"
        " FROM users u LEFT JOIN departments d ON d.id = u.department_id"
        " ORDER BY " + ROLE_ORDER_SQL.format(col="u.role") + ", u.full_name",
    ).fetchall()
    return jsonify({"users": [dict(r) for r in rows]})


@app.route("/api/v1/assignable")
@api_auth
def api_assignable():
    rows = assignable_users(g.user)
    return jsonify({"users": [
        {"id": r["id"], "full_name": r["full_name"], "role": r["role"],
         "position": r["position"], "department": r["department_name"]}
        for r in rows
    ]})


@app.route("/api/v1/departments")
@api_auth
def api_departments():
    rows = db().execute(
        "SELECT d.id, d.name, d.description, COUNT(u.id) AS members"
        " FROM departments d LEFT JOIN users u ON u.department_id = d.id"
        " GROUP BY d.id ORDER BY d.name",
    ).fetchall()
    return jsonify({"departments": [dict(r) for r in rows]})


@app.route("/api/v1/meetings")
@api_auth
def api_meetings():
    rows = db().execute(
        "SELECT m.* FROM meetings m WHERE m.starts_at >= ?"
        " AND (EXISTS(SELECT 1 FROM meeting_participants mp"
        "      WHERE mp.meeting_id = m.id AND mp.user_id = ?) OR ? = 1)"
        " ORDER BY m.starts_at LIMIT 50",
        (now_iso(), g.user["id"], 1 if can_manage_meetings(g.user) else 0),
    ).fetchall()
    pmap = _meeting_participants_map([m["id"] for m in rows])
    return jsonify({"meetings": [meeting_to_dict(m, pmap.get(m["id"], [])) for m in rows]})


if __name__ == "__main__":
    start_scheduler()
    app.run(host="0.0.0.0", port=5000, debug=True, use_reloader=False)
