"""Ma'lumotlar bazasi: sxema, ulanish va namunaviy ma'lumotlar."""
import calendar
import os
import sqlite3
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
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    full_name     TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('rahbar','orinbosar','boshqarma_boshligi','xodim')),
    position      TEXT NOT NULL DEFAULT '',
    department_id INTEGER REFERENCES departments(id),
    manager_id    INTEGER REFERENCES users(id)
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
"""


def get_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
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


def init_db():
    """Baza mavjud bo'lmasa, sxema va namunaviy ma'lumotlarni yaratadi."""
    fresh = not os.path.exists(DB_PATH)
    conn = get_db()
    conn.executescript(SCHEMA)
    if fresh:
        seed(conn)
    conn.commit()
    conn.close()


def seed(conn):
    pw = generate_password_hash("1234")
    today = datetime.now().replace(second=0, microsecond=0)

    def day(offset, hour=18):
        return (today + timedelta(days=offset)).replace(hour=hour, minute=0).isoformat(timespec="minutes")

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
            "INSERT INTO users (username, password_hash, full_name, role, position, department_id, manager_id)"
            " VALUES (?, ?, ?, ?, ?, ?, ?)",
            (username, pw, full_name, role, position, dep, manager),
        )
        return cur.lastrowid

    rahbar = add_user("rahbar", "Alisher Karimov", "rahbar", "Bosh direktor")
    orin1 = add_user("orinbosar1", "Dilshod Rahimov", "orinbosar", "Birinchi o'rinbosar", manager=rahbar)
    orin2 = add_user("orinbosar2", "Nodira Yusupova", "orinbosar", "Moliya-iqtisod bo'yicha o'rinbosar", manager=rahbar)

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
                 recurrence="yoq", parent=None, progress=0):
        cur = conn.execute(
            "INSERT INTO tasks (title, description, assigned_by, assigned_to, deadline, priority,"
            " status, recurrence, parent_id, progress, created_at)"
            " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (title, desc, by, to, deadline, priority, status, recurrence, parent, progress, now_iso()),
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


if __name__ == "__main__":
    init_db()
    print("Ma'lumotlar bazasi tayyor:", DB_PATH)
