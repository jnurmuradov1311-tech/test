"""Ma'lumotlar bazasi: sxema, ulanish va namunaviy ma'lumotlar."""
import calendar
import os
import secrets
import sqlite3
import uuid
from datetime import datetime, timedelta

from werkzeug.security import generate_password_hash

DB_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tasks.db")

SCHEMA = """
CREATE TABLE IF NOT EXISTS departments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS users (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    username         TEXT NOT NULL UNIQUE,
    password_hash    TEXT NOT NULL,
    full_name        TEXT NOT NULL,
    role             TEXT NOT NULL,
    position         TEXT NOT NULL DEFAULT '',
    department_id    INTEGER REFERENCES departments(id),
    manager_id       INTEGER REFERENCES users(id),
    telegram_chat_id TEXT NOT NULL DEFAULT '',
    api_token        TEXT
);

CREATE TABLE IF NOT EXISTS tasks (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    assigned_by  INTEGER NOT NULL REFERENCES users(id),
    assigned_to  INTEGER NOT NULL REFERENCES users(id),
    deadline     TEXT NOT NULL,
    priority     TEXT NOT NULL DEFAULT 'orta'
                 CHECK (priority IN ('past','orta','yuqori','shoshilinch')),
    status       TEXT NOT NULL DEFAULT 'yangi'
                 CHECK (status IN ('yangi','jarayonda','bajarildi','tasdiqlandi','qaytarildi')),
    recurrence   TEXT NOT NULL DEFAULT 'yoq'
                 CHECK (recurrence IN ('yoq','kunlik','haftalik','oylik')),
    parent_id    INTEGER REFERENCES tasks(id),
    group_id     TEXT,
    progress     INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    completed_at TEXT
);

CREATE TABLE IF NOT EXISTS comments (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id    INTEGER NOT NULL REFERENCES tasks(id),
    user_id    INTEGER NOT NULL REFERENCES users(id),
    text       TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS task_history (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id    INTEGER NOT NULL REFERENCES tasks(id),
    user_id    INTEGER NOT NULL REFERENCES users(id),
    action     TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id     INTEGER NOT NULL REFERENCES tasks(id),
    user_id     INTEGER NOT NULL REFERENCES users(id),
    orig_name   TEXT NOT NULL,
    stored_name TEXT NOT NULL,
    size        INTEGER NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pins (
    user_id    INTEGER NOT NULL REFERENCES users(id),
    task_id    INTEGER NOT NULL REFERENCES tasks(id),
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, task_id)
);

CREATE TABLE IF NOT EXISTS meetings (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    title        TEXT NOT NULL,
    description  TEXT NOT NULL DEFAULT '',
    location     TEXT NOT NULL DEFAULT '',
    starts_at    TEXT NOT NULL,
    duration_min INTEGER NOT NULL DEFAULT 60,
    created_by   INTEGER NOT NULL REFERENCES users(id),
    created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS meeting_participants (
    meeting_id INTEGER NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
    user_id    INTEGER NOT NULL REFERENCES users(id),
    PRIMARY KEY (meeting_id, user_id)
);

CREATE TABLE IF NOT EXISTS sent_reminders (
    kind       TEXT NOT NULL,
    ref_id     INTEGER NOT NULL,
    tag        TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (kind, ref_id, tag)
);

CREATE TABLE IF NOT EXISTS webhooks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    url        TEXT NOT NULL,
    events     TEXT NOT NULL DEFAULT '*',
    secret     TEXT NOT NULL DEFAULT '',
    active     INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER NOT NULL REFERENCES users(id),
    created_at TEXT NOT NULL
);
"""


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def now_iso():
    return datetime.now().isoformat(timespec="minutes")


def shift_deadline(deadline_str, recurrence):
    """Davomiy topshiriq uchun keyingi muddatni hisoblaydi."""
    dt = datetime.fromisoformat(deadline_str)
    if recurrence == "kunlik":
        dt += timedelta(days=1)
    elif recurrence == "haftalik":
        dt += timedelta(weeks=1)
    elif recurrence == "oylik":
        month = dt.month + 1
        year = dt.year + (month - 1) // 12
        month = (month - 1) % 12 + 1
        day = min(dt.day, calendar.monthrange(year, month)[1])
        dt = dt.replace(year=year, month=month, day=day)
    return dt.isoformat(timespec="minutes")


def migrate(conn):
    """Eski bazaga yangi ustunlarni qo'shadi (ma'lumotlar saqlanadi)."""
    user_cols = {r[1] for r in conn.execute("PRAGMA table_info(users)")}
    if "telegram_chat_id" not in user_cols:
        conn.execute("ALTER TABLE users ADD COLUMN telegram_chat_id TEXT NOT NULL DEFAULT ''")
    if "api_token" not in user_cols:
        conn.execute("ALTER TABLE users ADD COLUMN api_token TEXT")
    task_cols = {r[1] for r in conn.execute("PRAGMA table_info(tasks)")}
    if "group_id" not in task_cols:
        conn.execute("ALTER TABLE tasks ADD COLUMN group_id TEXT")
    # Har bir foydalanuvchiga shaxsiy API token
    for r in conn.execute("SELECT id FROM users WHERE api_token IS NULL OR api_token = ''").fetchall():
        conn.execute("UPDATE users SET api_token = ? WHERE id = ?",
                     (secrets.token_hex(20), r[0]))
    conn.execute("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_api_token ON users(api_token)")


def init_db():
    """Baza mavjud bo'lmasa, sxema va namunaviy ma'lumotlarni yaratadi."""
    fresh = not os.path.exists(DB_PATH)
    conn = get_db()
    conn.executescript(SCHEMA)
    migrate(conn)
    if fresh:
        seed(conn)
    conn.commit()
    conn.close()


def seed(conn):
    pw = generate_password_hash("1234")
    today = datetime.now().replace(second=0, microsecond=0)

    def day(offset, hour=18, minute=0):
        return (today + timedelta(days=offset)).replace(hour=hour, minute=minute).isoformat(timespec="minutes")

    dep_ids = {}
    for name, desc in [
        ("Moliya boshqarmasi", "Moliyaviy rejalashtirish, buxgalteriya va hisobotlar"),
        ("Kadrlar boshqarmasi", "Xodimlarni boshqarish, ish yuritish va o'qitish"),
        ("Axborot texnologiyalari boshqarmasi", "IT infratuzilma, dasturiy ta'minot va xavfsizlik"),
        ("Ishlab chiqarish boshqarmasi", "Ishlab chiqarish jarayonlari va sifat nazorati"),
    ]:
        cur = conn.execute("INSERT INTO departments (name, description) VALUES (?, ?)", (name, desc))
        dep_ids[name] = cur.lastrowid

    def add_user(username, full_name, role, position, dep=None, manager=None):
        cur = conn.execute(
            "INSERT INTO users (username, password_hash, full_name, role, position, department_id,"
            " manager_id, api_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (username, pw, full_name, role, position, dep, manager, secrets.token_hex(20)),
        )
        return cur.lastrowid

    rahbar = add_user("rahbar", "Alisher Karimov", "rahbar", "Bosh direktor")
    orin1 = add_user("orinbosar1", "Dilshod Rahimov", "orinbosar", "Birinchi o'rinbosar", manager=rahbar)
    orin2 = add_user("orinbosar2", "Nodira Yusupova", "orinbosar", "Moliya-iqtisod bo'yicha o'rinbosar", manager=rahbar)
    yordamchi = add_user("yordamchi", "Shahnoza Mirzayeva", "yordamchi", "Rahbar yordamchisi", manager=rahbar)

    moliya = dep_ids["Moliya boshqarmasi"]
    kadrlar = dep_ids["Kadrlar boshqarmasi"]
    it = dep_ids["Axborot texnologiyalari boshqarmasi"]
    ishlab = dep_ids["Ishlab chiqarish boshqarmasi"]

    moliya_b = add_user("moliya_b", "Jasur Toshmatov", "boshqarma_boshligi", "Boshqarma boshlig'i", moliya, orin2)
    kadrlar_b = add_user("kadrlar_b", "Gulnora Ismoilova", "boshqarma_boshligi", "Boshqarma boshlig'i", kadrlar, orin1)
    it_b = add_user("it_b", "Bekzod Olimov", "boshqarma_boshligi", "Boshqarma boshlig'i", it, orin1)
    ishlab_b = add_user("ishlab_b", "Rustam Ergashev", "boshqarma_boshligi", "Boshqarma boshlig'i", ishlab, orin1)

    malika = add_user("malika", "Malika Azimova", "xodim", "Yetakchi iqtisodchi", moliya, moliya_b)
    add_user("sardor", "Sardor Qodirov", "xodim", "Buxgalter", moliya, moliya_b)
    aziz = add_user("aziz", "Aziz Nazarov", "xodim", "Kadrlar bo'yicha mutaxassis", kadrlar, kadrlar_b)
    kamola = add_user("kamola", "Kamola Sattorova", "xodim", "Tizim administratori", it, it_b)
    add_user("timur", "Timur Yo'ldoshev", "xodim", "Dasturchi", it, it_b)
    add_user("zilola", "Zilola Hamidova", "xodim", "Sifat nazorati mutaxassisi", ishlab, ishlab_b)

    def add_task(title, desc, by, to, deadline, priority="orta", status="yangi",
                 recurrence="yoq", parent=None, progress=0, group=None):
        cur = conn.execute(
            "INSERT INTO tasks (title, description, assigned_by, assigned_to, deadline, priority,"
            " status, recurrence, parent_id, group_id, progress, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (title, desc, by, to, deadline, priority, status, recurrence, parent, group, progress, now_iso()),
        )
        task_id = cur.lastrowid
        conn.execute(
            "INSERT INTO task_history (task_id, user_id, action, created_at) VALUES (?, ?, ?, ?)",
            (task_id, by, "Topshiriq yaratildi", now_iso()),
        )
        return task_id

    # Ierarxiya bo'yicha zanjir: rahbar -> o'rinbosar -> boshqarma boshlig'i -> xodim
    t1 = add_task(
        "Yillik faoliyat hisobotini tayyorlash",
        "Tashkilotning yillik faoliyati bo'yicha umumlashtirilgan hisobot tayyorlansin.",
        rahbar, orin1, day(5), priority="yuqori", status="jarayonda", progress=30,
    )
    t2 = add_task(
        "Moliyaviy ko'rsatkichlarni umumlashtirish",
        "Yillik hisobot uchun barcha moliyaviy ko'rsatkichlar yig'ilsin va tahlil qilinsin.",
        orin1, moliya_b, day(4), priority="yuqori", status="jarayonda", parent=t1, progress=45,
    )
    add_task(
        "Birinchi chorak balansini tayyorlash",
        "Balans hisoboti tayyorlanib, boshqarma boshlig'iga taqdim etilsin.",
        moliya_b, malika, day(3), priority="yuqori", parent=t2,
    )

    # Davomiy topshiriqlar
    add_task(
        "Kunlik moliyaviy monitoring",
        "Har kuni kassadagi va hisob raqamlardagi mablag'lar holati monitoring qilinsin.",
        rahbar, orin2, day(0), priority="orta", recurrence="kunlik",
    )
    add_task(
        "Server zaxira nusxalarini tekshirish",
        "Har kuni tungi zaxira nusxalari muvaffaqiyatli yakunlangani tekshirilsin.",
        it_b, kamola, day(0, hour=10), priority="yuqori", recurrence="kunlik", status="jarayonda", progress=50,
    )
    add_task(
        "Haftalik davomat hisoboti",
        "Har hafta xodimlar davomati bo'yicha hisobot rahbariyatga taqdim etilsin.",
        orin1, kadrlar_b, day(2), priority="orta", recurrence="haftalik",
    )

    # Guruh topshirig'i: bitta topshiriq bir nechta xodimga
    grp = uuid.uuid4().hex
    for uid in (kadrlar_b, it_b, ishlab_b):
        add_task(
            "Boshqarma bo'yicha oylik ish rejasini taqdim etish",
            "Avgust oyi uchun boshqarmangizning ish rejasi tayyorlanib taqdim etilsin.",
            orin1, uid, day(4, hour=12), priority="orta", group=grp,
        )

    # Oddiy va muddati o'tgan topshiriqlar
    add_task(
        "Yangi xodimlar hujjatlarini rasmiylashtirish",
        "Iyul oyida qabul qilingan xodimlarning shaxsiy yig'majildlari rasmiylashtirilsin.",
        kadrlar_b, aziz, day(2), priority="orta",
    )
    add_task(
        "Ombor inventarizatsiyasini o'tkazish",
        "Asosiy vositalar va materiallar inventarizatsiyadan o'tkazilib, dalolatnoma tuzilsin.",
        orin1, ishlab_b, day(-1), priority="shoshilinch",
    )

    # Namunaviy yig'ilish (rahbar yordamchisi kiritadi)
    cur = conn.execute(
        "INSERT INTO meetings (title, description, location, starts_at, duration_min, created_by, created_at)"
        " VALUES (?, ?, ?, ?, ?, ?, ?)",
        ("Haftalik apparat yig'ilishi",
         "Haftalik natijalar muhokamasi va yangi hafta rejalari. Boshqarma boshliqlari o'z hisobotlari bilan kelishlari so'raladi.",
         "Majlislar zali, 3-qavat", day(1, hour=10), 90, yordamchi, now_iso()),
    )
    meeting_id = cur.lastrowid
    for uid in (rahbar, orin1, orin2, yordamchi, moliya_b, kadrlar_b, it_b, ishlab_b):
        conn.execute("INSERT INTO meeting_participants (meeting_id, user_id) VALUES (?, ?)",
                     (meeting_id, uid))


if __name__ == "__main__":
    init_db()
    print("Ma'lumotlar bazasi tayyor:", DB_PATH)
