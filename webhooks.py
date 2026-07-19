"""Ochiq arxitektura: webhook orqali tashqi tizimlarga hodisa yuborish.

Rahbar «Integratsiya» sahifasida webhook URL'larini ro'yxatdan o'tkazadi.
Tizimda hodisa yuz berganda (topshiriq yaratildi, holat o'zgardi, yig'ilish
qo'shildi va h.k.) ro'yxatdagi barcha faol URL'larga JSON POST yuboriladi.

Agar webhook'ka maxfiy kalit (secret) berilgan bo'lsa, so'rov tanasi ustidan
HMAC-SHA256 imzo hisoblanib `X-Topshiriq-Signature: sha256=<hex>` sarlavhasida
yuboriladi — qabul qiluvchi tomon shu orqali haqiqiylikni tekshiradi.
"""
import hashlib
import hmac
import json
import threading
import urllib.request

from database import now_iso

EVENTS = {
    "task.created": "Topshiriq yaratildi",
    "task.status_changed": "Topshiriq holati o'zgardi",
    "task.commented": "Topshiriqqa izoh yozildi",
    "task.file_attached": "Topshiriqqa fayl biriktirildi",
    "meeting.created": "Yig'ilish yaratildi",
    "meeting.updated": "Yig'ilish o'zgartirildi",
    "meeting.cancelled": "Yig'ilish bekor qilindi",
}


def _deliver(url, secret, body):
    headers = {
        "Content-Type": "application/json",
        "User-Agent": "TopshiriqNazorati-Webhook/1.0",
    }
    if secret:
        sig = hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
        headers["X-Topshiriq-Signature"] = "sha256=" + sig
    req = urllib.request.Request(url, data=body, headers=headers)
    try:
        urllib.request.urlopen(req, timeout=10)
    except Exception as e:
        print(f"Webhook yetkazilmadi ({url}): {e}")


def emit_event(conn, event, data):
    """Hodisani obuna bo'lgan barcha faol webhook'larga alohida oqimda yuboradi."""
    hooks = conn.execute("SELECT url, secret, events FROM webhooks WHERE active = 1").fetchall()
    if not hooks:
        return
    body = json.dumps(
        {"event": event, "timestamp": now_iso(), "data": data},
        ensure_ascii=False,
    ).encode()
    for h in hooks:
        subscribed = h["events"]
        if subscribed != "*" and event not in [e.strip() for e in subscribed.split(",")]:
            continue
        threading.Thread(target=_deliver, args=(h["url"], h["secret"], body), daemon=True).start()
