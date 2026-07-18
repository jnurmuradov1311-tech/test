"""Rahbariyat uchun kunlik topshiriqlarni berish va nazorat qilish tizimi."""
import io
import os
import uuid
from datetime import datetime, timedelta
from functools import wraps

from flask import (Flask, abort, flash, g, redirect, render_template, request,
                   send_file, session, url_for)
from werkzeug.security import check_password_hash, generate_password_hash
from werkzeug.utils import secure_filename

from database import get_db, init_db, now_iso, shift_deadline
from notifier import notify_users, premark, start_scheduler, telegram_enabled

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
            return redirect(url_for("dashboard"))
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
        title = request.form.get("title", "").strip()
        description = request.form.get("description", "").strip()
        assignee_ids = request.form.getlist("assigned_to", type=int)
        deadline = request.form.get("deadline", "")
        priority = request.form.get("priority", "orta")
        recurrence = request.form.get("recurrence", "yoq")

        candidate_ids = {c["id"] for c in candidates}
        errors = []
        if not title:
            errors.append("Topshiriq nomi kiritilishi shart")
        if not deadline:
            errors.append("Muddat (dedlayn) kiritilishi shart")
        if not assignee_ids:
            errors.append("Kamida bitta ijrochi tanlanishi shart")
        elif not set(assignee_ids) <= candidate_ids:
            errors.append("Ijrochi noto'g'ri tanlangan")
        if priority not in PRIORITY_LABEL or recurrence not in RECURRENCE_LABEL:
            errors.append("Noto'g'ri qiymat yuborildi")
        if parent and deadline and deadline > parent["deadline"]:
            errors.append("Quyi topshiriq muddati asosiy topshiriq muddatidan "
                          f"({fmt_dt(parent['deadline'])}) kech bo'lishi mumkin emas")
        if errors:
            for e in errors:
                flash(e, "error")
        else:
            group_id = uuid.uuid4().hex if len(assignee_ids) > 1 else None
            first_id = None
            for aid in assignee_ids:
                task_id = insert_task(title, description, user["id"], aid, deadline,
                                      priority, recurrence, parent_id or None, group_id)
                first_id = first_id or task_id
                notify_users(db(), [aid],
                             f"\U0001f4cc Sizga yangi topshiriq berildi:\n«{title}»\n"
                             f"Muddat: {fmt_dt(deadline)}\nKim berdi: {user['full_name']}")
            db().commit()
            if len(assignee_ids) > 1:
                flash(f"Topshiriq {len(assignee_ids)} nafar xodimga berildi", "success")
                return redirect(url_for("given_tasks"))
            flash("Topshiriq berildi", "success")
            return redirect(url_for("task_detail", task_id=first_id))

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
    user = g.user
    action = request.form.get("action", "")

    assignee_actions = {"boshlash": "jarayonda", "bajarish": "bajarildi"}
    assigner_actions = {"tasdiqlash": "tasdiqlandi", "qaytarish": "qaytarildi"}

    if action in assignee_actions and task["assigned_to"] == user["id"]:
        new_status = assignee_actions[action]
        if new_status == "bajarildi" and task["status"] not in ACTIVE_STATUSES:
            abort(400)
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
            flash(f"Keyingi davr avtomatik yaratildi — muddat: {fmt_dt(next_deadline)}", "success")

    elif action in assigner_actions and task["assigned_by"] == user["id"]:
        if task["status"] != "bajarildi":
            abort(400)
        new_status = assigner_actions[action]
        progress = 100 if new_status == "tasdiqlandi" else task["progress"]
        db().execute(
            "UPDATE tasks SET status = ?, progress = ?, completed_at = ? WHERE id = ?",
            (new_status, progress,
             task["completed_at"] if new_status == "tasdiqlandi" else None, task_id),
        )
        add_history(task_id, user["id"], f"Holat o'zgardi: {STATUS_LABEL[new_status]}")
        note = request.form.get("note", "").strip()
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
        abort(403)

    db().commit()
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
    if location:
        text += f"\nJoyi: {location}"

    for uid in set(participant_ids):
        db().execute("INSERT OR IGNORE INTO meeting_participants (meeting_id, user_id)"
                     " VALUES (?, ?)", (meeting_id, uid))
    notify_users(db(), participant_ids, text)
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
    participant_ids = [r["id"] for r in
                       _meeting_participants_map([meeting_id]).get(meeting_id, [])]
    if meeting["starts_at"] >= now_iso():
        notify_users(db(), participant_ids,
                     f"❌ Yig'ilish bekor qilindi: «{meeting['title']}»"
                     f" ({fmt_dt(meeting['starts_at'])})")
    db().execute("DELETE FROM meetings WHERE id = ?", (meeting_id,))
    db().execute("DELETE FROM sent_reminders WHERE kind = 'meeting' AND ref_id = ?",
                 (meeting_id,))
    db().commit()
    flash("Yig'ilish bekor qilindi", "success")
    return redirect(url_for("meetings"))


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
                    " department_id, manager_id, telegram_chat_id)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                    (username, generate_password_hash(password), full_name, role,
                     position, department_id, manager_id, telegram_chat_id),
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


@app.route("/reports")
@login_required
def reports():
    dep_stats, user_stats, totals = _report_data(g.user)
    return render_template("reports.html", user=g.user, dep_stats=dep_stats,
                           user_stats=user_stats, totals=totals)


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
        where, params, label = "t.assigned_by = ?", [user["id"]], "Men bergan topshiriqlar"
    elif mode == "all":
        if user["role"] in ("rahbar", "orinbosar"):
            where, params, label = "1=1", [], "Barcha topshiriqlar"
        elif user["role"] == "boshqarma_boshligi":
            where, params = "(ub.department_id = ? OR ut.department_id = ?)", \
                [user["department_id"], user["department_id"]]
            label = "Boshqarma topshiriqlari"
        else:
            where, params, label = "t.assigned_to = ?", [user["id"]], "Mening topshiriqlarim"
    else:
        where, params, label = "t.assigned_to = ?", [user["id"]], "Menga berilgan topshiriqlar"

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


if __name__ == "__main__":
    start_scheduler()
    app.run(host="0.0.0.0", port=5000, debug=True, use_reloader=False)
