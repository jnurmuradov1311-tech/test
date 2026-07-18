"""Telegram xabarnomalari va muddat eslatmalari.

TELEGRAM_BOT_TOKEN muhit o'zgaruvchisi o'rnatilgan bo'lsa ishlaydi; aks holda
barcha yuborishlar jimgina o'tkazib yuboriladi. Har bir foydalanuvchi o'z
Telegram chat ID sini profil sahifasida kiritadi.
"""
import json
import threading
import time
import traceback
import urllib.request
import os
from datetime import datetime

from database import get_db, now_iso

CHECK_INTERVAL = 60  # soniya

# Eslatma bosqichlari: muddatgacha qolgan vaqt (soniya) -> teg
REMINDER_STAGES = [(0, "otgan"), (3600, "1soat"), (86400, "1kun")]


def bot_token():
    return os.environ.get("TELEGRAM_BOT_TOKEN", "")


def telegram_enabled():
    return bool(bot_token())


def _post(chat_id, text):
    url = f"https://api.telegram.org/bot{bot_token()}/sendMessage"
    data = json.dumps({"chat_id": chat_id, "text": text}).encode()
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    try:
        urllib.request.urlopen(req, timeout=15)
    except Exception as e:
        print(f"Telegram xabari yuborilmadi (chat {chat_id}): {e}")


def send_telegram(chat_id, text):
    """Xabarni alohida oqimda yuboradi (so'rovni sekinlashtirmaslik uchun)."""
    if not telegram_enabled() or not chat_id:
        return
    threading.Thread(target=_post, args=(chat_id, text), daemon=True).start()


def notify_users(conn, user_ids, text):
    """Chat ID kiritgan foydalanuvchilarga Telegram xabar yuboradi."""
    user_ids = [uid for uid in set(user_ids) if uid]
    if not telegram_enabled() or not user_ids:
        return
    placeholders = ",".join("?" * len(user_ids))
    rows = conn.execute(
        f"SELECT telegram_chat_id FROM users WHERE id IN ({placeholders})"
        " AND telegram_chat_id != ''", user_ids,
    ).fetchall()
    for r in rows:
        send_telegram(r["telegram_chat_id"], text)


def _mark_sent(conn, kind, ref_id, tag):
    """Eslatma yuborilganini belgilaydi; birinchi marta bo'lsa True qaytaradi."""
    cur = conn.execute(
        "INSERT OR IGNORE INTO sent_reminders (kind, ref_id, tag, created_at) VALUES (?, ?, ?, ?)",
        (kind, ref_id, tag, now_iso()),
    )
    return cur.rowcount > 0


def premark(conn, kind, ref_id, when_str):
    """Yaratilish paytida allaqachon boshlangan eslatma bosqichlarini belgilaydi,
    aks holda yangi topshiriq/yig'ilish uchun darhol eslatma ketib qolardi."""
    delta = (datetime.fromisoformat(when_str) - datetime.now()).total_seconds()
    for threshold, tag in REMINDER_STAGES:
        if delta <= threshold:
            _mark_sent(conn, kind, ref_id, tag)


def _fmt(dt_str):
    return datetime.fromisoformat(dt_str).strftime("%d.%m.%Y %H:%M")


def _stage_for(when_str, now):
    delta = (datetime.fromisoformat(when_str) - now).total_seconds()
    for threshold, tag in REMINDER_STAGES:
        if delta <= threshold:
            return tag
    return None


def check_reminders():
    """Topshiriq muddatlari va yig'ilishlar bo'yicha eslatmalarni yuboradi."""
    conn = get_db()
    try:
        now = datetime.now()

        tasks = conn.execute(
            "SELECT id, title, deadline, assigned_to, assigned_by FROM tasks"
            " WHERE status IN ('yangi','jarayonda','qaytarildi')",
        ).fetchall()
        for t in tasks:
            tag = _stage_for(t["deadline"], now)
            if tag is None or not _mark_sent(conn, "task", t["id"], tag):
                continue
            if tag == "otgan":
                text = (f"❗ Topshiriq muddati o'tdi: «{t['title']}»\n"
                        f"Muddat: {_fmt(t['deadline'])}")
                targets = [t["assigned_to"], t["assigned_by"]]
            elif tag == "1soat":
                text = (f"⏰ Eslatma: «{t['title']}» topshirig'i muddatiga"
                        f" 1 soatdan kam vaqt qoldi!\nMuddat: {_fmt(t['deadline'])}")
                targets = [t["assigned_to"]]
            else:
                text = (f"⏳ Eslatma: «{t['title']}» topshirig'i muddatiga"
                        f" 1 kundan kam vaqt qoldi.\nMuddat: {_fmt(t['deadline'])}")
                targets = [t["assigned_to"]]
            notify_users(conn, targets, text)

        meetings = conn.execute(
            "SELECT id, title, location, starts_at FROM meetings WHERE starts_at >= ?",
            (now.isoformat(timespec="minutes"),),
        ).fetchall()
        for m in meetings:
            tag = _stage_for(m["starts_at"], now)
            if tag is None or tag == "otgan" or not _mark_sent(conn, "meeting", m["id"], tag):
                continue
            when = "1 soat ichida boshlanadi" if tag == "1soat" else "1 kun ichida bo'lib o'tadi"
            text = (f"\U0001f4c5 Yig'ilish {when}: «{m['title']}»\n"
                    f"Vaqti: {_fmt(m['starts_at'])}")
            if m["location"]:
                text += f"\nJoyi: {m['location']}"
            participants = [r["user_id"] for r in conn.execute(
                "SELECT user_id FROM meeting_participants WHERE meeting_id = ?", (m["id"],))]
            notify_users(conn, participants, text)

        conn.commit()
    finally:
        conn.close()


def start_scheduler():
    """Fonda har daqiqada eslatmalarni tekshiruvchi oqimni ishga tushiradi."""
    def loop():
        while True:
            if telegram_enabled():
                try:
                    check_reminders()
                except Exception:
                    traceback.print_exc()
            time.sleep(CHECK_INTERVAL)

    threading.Thread(target=loop, daemon=True, name="reminder-scheduler").start()
