"""Rahbariyat uchun kunlik topshiriqlarni berish va nazorat qilish tizimi."""
import os
from datetime import datetime
from functools import wraps

from flask import (Flask, abort, flash, g, redirect, render_template, request,
                   session, url_for)
from werkzeug.security import check_password_hash, generate_password_hash

from database import get_db, init_db, now_iso, shift_deadline

app = Flask(__name__)
app.secret_key = os.environ.get("SECRET_KEY", "topshiriq-nazorat-maxfiy-kalit-2026")

init_db()

ROLE_LEVEL = {"rahbar": 1, "orinbosar": 2, "boshqarma_boshligi": 3, "xodim": 4}
ROLE_LABEL = {
    "rahbar": "Rahbar",
    "orinbosar": "Rahbar o'rinbosari",
    "boshqarma_boshligi": "Boshqarma boshlig'i",
    "xodim": "Xodim",
}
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


def is_overdue(task):
    return task["status"] in ACTIVE_STATUSES and task["deadline"] < now_iso()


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


app.jinja_env.globals.update(
    ROLE_LABEL=ROLE_LABEL,
    STATUS_LABEL=STATUS_LABEL,
    PRIORITY_LABEL=PRIORITY_LABEL,
    RECURRENCE_LABEL=RECURRENCE_LABEL,
    fmt_dt=fmt_dt,
    deadline_state=deadline_state,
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
    q += " ORDER BY CASE u.role WHEN 'orinbosar' THEN 1 WHEN 'boshqarma_boshligi' THEN 2 ELSE 3 END, d.name, u.full_name"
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

    recent_history = db().execute(
        "SELECT h.*, u.full_name, t.title FROM task_history h"
        " JOIN users u ON u.id = h.user_id JOIN tasks t ON t.id = h.task_id"
        " WHERE t.assigned_by = ? OR t.assigned_to = ?"
        " ORDER BY h.id DESC LIMIT 10",
        (user["id"], user["id"]),
    ).fetchall()

    return render_template(
        "dashboard.html", user=user,
        my_active=my_active, my_overdue=my_overdue, my_today=my_today,
        awaiting=awaiting, given_active=given_active, recent_history=recent_history,
    )


# -------------------------------------------------------------- topshiriqlar

@app.route("/tasks")
@login_required
def my_tasks():
    status = request.args.get("status", "")
    q = TASK_SELECT + " WHERE t.assigned_to = ?"
    params = [g.user["id"]]
    if status == "muddati_otgan":
        q += " AND t.status IN ('yangi','jarayonda','qaytarildi') AND t.deadline < ?"
        params.append(now_iso())
    elif status in STATUS_LABEL:
        q += " AND t.status = ?"
        params.append(status)
    q += " ORDER BY CASE WHEN t.status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END, t.deadline"
    tasks = db().execute(q, params).fetchall()
    return render_template("tasks.html", user=g.user, tasks=tasks, status=status,
                           title="Menga berilgan topshiriqlar", mode="my")


@app.route("/given")
@login_required
def given_tasks():
    status = request.args.get("status", "")
    q = TASK_SELECT + " WHERE t.assigned_by = ?"
    params = [g.user["id"]]
    if status == "muddati_otgan":
        q += " AND t.status IN ('yangi','jarayonda','qaytarildi') AND t.deadline < ?"
        params.append(now_iso())
    elif status in STATUS_LABEL:
        q += " AND t.status = ?"
        params.append(status)
    q += " ORDER BY CASE WHEN t.status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END, t.deadline"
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
        assigned_to = request.form.get("assigned_to", type=int)
        deadline = request.form.get("deadline", "")
        priority = request.form.get("priority", "orta")
        recurrence = request.form.get("recurrence", "yoq")

        errors = []
        if not title:
            errors.append("Topshiriq nomi kiritilishi shart")
        if not deadline:
            errors.append("Muddat (dedlayn) kiritilishi shart")
        if assigned_to not in [c["id"] for c in candidates]:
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
            cur = db().execute(
                "INSERT INTO tasks (title, description, assigned_by, assigned_to, deadline,"
                " priority, recurrence, parent_id, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (title, description, user["id"], assigned_to, deadline,
                 priority, recurrence, parent_id or None, now_iso()),
            )
            add_history(cur.lastrowid, user["id"], "Topshiriq yaratildi")
            db().commit()
            flash("Topshiriq berildi", "success")
            return redirect(url_for("task_detail", task_id=cur.lastrowid))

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

    comments = db().execute(
        "SELECT c.*, u.full_name, u.position FROM comments c JOIN users u ON u.id = c.user_id"
        " WHERE c.task_id = ? ORDER BY c.id", (task_id,),
    ).fetchall()

    history = db().execute(
        "SELECT h.*, u.full_name FROM task_history h JOIN users u ON u.id = h.user_id"
        " WHERE h.task_id = ? ORDER BY h.id", (task_id,),
    ).fetchall()

    can_delegate = (task["assigned_to"] == g.user["id"]
                    and task["status"] in ACTIVE_STATUSES
                    and bool(assignable_users(g.user)))

    return render_template(
        "task_detail.html", user=g.user, task=task, chain=chain, children=children,
        comments=comments, history=history, can_delegate=can_delegate,
        is_assignee=task["assigned_to"] == g.user["id"],
        is_assigner=task["assigned_by"] == g.user["id"],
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

        # Davomiy topshiriq bajarilganda keyingi davr uchun nusxa yaratiladi
        if new_status == "bajarildi" and task["recurrence"] != "yoq":
            next_deadline = shift_deadline(task["deadline"], task["recurrence"])
            while next_deadline < now_iso():
                next_deadline = shift_deadline(next_deadline, task["recurrence"])
            cur = db().execute(
                "INSERT INTO tasks (title, description, assigned_by, assigned_to, deadline,"
                " priority, recurrence, parent_id, created_at)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (task["title"], task["description"], task["assigned_by"], task["assigned_to"],
                 next_deadline, task["priority"], task["recurrence"], task["parent_id"], now_iso()),
            )
            add_history(cur.lastrowid, user["id"],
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
        db().commit()
    return redirect(url_for("task_detail", task_id=task_id))


# ------------------------------------------------------- bo'limlar va xodimlar

@app.route("/departments")
@login_required
def departments():
    deps = db().execute("SELECT * FROM departments ORDER BY name").fetchall()
    users = db().execute(
        "SELECT u.*, m.full_name AS manager_name FROM users u"
        " LEFT JOIN users m ON m.id = u.manager_id"
        " ORDER BY CASE u.role WHEN 'rahbar' THEN 1 WHEN 'orinbosar' THEN 2"
        " WHEN 'boshqarma_boshligi' THEN 3 ELSE 4 END, u.full_name",
    ).fetchall()

    stats = {}
    for row in db().execute(
        "SELECT assigned_to AS uid,"
        " SUM(CASE WHEN status IN ('yangi','jarayonda','qaytarildi') THEN 1 ELSE 0 END) AS active,"
        " SUM(CASE WHEN status IN ('yangi','jarayonda','qaytarildi') AND deadline < ? THEN 1 ELSE 0 END) AS overdue"
        " FROM tasks GROUP BY assigned_to", (now_iso(),),
    ).fetchall():
        stats[row["uid"]] = row

    leadership = [u for u in users if u["role"] in ("rahbar", "orinbosar")]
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

        errors = []
        if not username or not full_name or not password:
            errors.append("Login, parol va F.I.Sh. kiritilishi shart")
        if role not in ROLE_LEVEL:
            errors.append("Lavozim noto'g'ri")
        if role == "rahbar" and g.user["role"] != "rahbar":
            errors.append("Rahbar lavozimini faqat rahbar qo'sha oladi")
        if role in ("boshqarma_boshligi", "xodim") and not department_id:
            errors.append("Boshqarma boshlig'i va xodim uchun bo'lim tanlanishi shart")
        if errors:
            for e in errors:
                flash(e, "error")
        else:
            try:
                db().execute(
                    "INSERT INTO users (username, password_hash, full_name, role, position,"
                    " department_id, manager_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (username, generate_password_hash(password), full_name, role,
                     position, department_id, manager_id),
                )
                db().commit()
                flash(f"Xodim qo'shildi: {full_name}", "success")
                return redirect(url_for("departments"))
            except Exception:
                flash("Bunday login allaqachon mavjud", "error")

    return render_template("user_form.html", user=g.user, deps=deps, managers=managers)


# ----------------------------------------------------------------- hisobotlar

@app.route("/reports")
@login_required
def reports():
    user = g.user
    now = now_iso()

    dep_filter = ""
    params = []
    if user["role"] == "boshqarma_boshligi":
        dep_filter = " WHERE ut.department_id = ?"
        params.append(user["department_id"])
    elif user["role"] == "xodim":
        dep_filter = " WHERE t.assigned_to = ?"
        params.append(user["id"])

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

    user_stats = db().execute(
        "SELECT ut.id, ut.full_name, ut.position, ut.role, d.name AS department_name,"
        " COUNT(t.id) AS total,"
        " SUM(CASE WHEN t.status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END) AS done,"
        " SUM(CASE WHEN t.status IN ('yangi','jarayonda','qaytarildi') THEN 1 ELSE 0 END) AS active,"
        " SUM(CASE WHEN t.status IN ('yangi','jarayonda','qaytarildi') AND t.deadline < ? THEN 1 ELSE 0 END) AS overdue"
        " FROM users ut"
        " LEFT JOIN departments d ON d.id = ut.department_id"
        " LEFT JOIN tasks t ON t.assigned_to = ut.id"
        + (" WHERE ut.department_id = ?" if user["role"] == "boshqarma_boshligi"
           else " WHERE ut.id = ?" if user["role"] == "xodim" else "")
        + " GROUP BY ut.id"
        " ORDER BY CASE ut.role WHEN 'rahbar' THEN 1 WHEN 'orinbosar' THEN 2"
        " WHEN 'boshqarma_boshligi' THEN 3 ELSE 4 END, d.name, ut.full_name",
        tuple([now] + params),
    ).fetchall()

    totals = db().execute(
        "SELECT COUNT(*) AS total,"
        " SUM(CASE WHEN status IN ('bajarildi','tasdiqlandi') THEN 1 ELSE 0 END) AS done,"
        " SUM(CASE WHEN status IN ('yangi','jarayonda','qaytarildi') THEN 1 ELSE 0 END) AS active,"
        " SUM(CASE WHEN status IN ('yangi','jarayonda','qaytarildi') AND deadline < ? THEN 1 ELSE 0 END) AS overdue,"
        " SUM(CASE WHEN recurrence != 'yoq' THEN 1 ELSE 0 END) AS recurring"
        " FROM tasks", (now,),
    ).fetchone()

    return render_template("reports.html", user=user, dep_stats=dep_stats,
                           user_stats=user_stats, totals=totals)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
