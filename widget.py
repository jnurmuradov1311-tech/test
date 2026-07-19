#!/usr/bin/env python3
"""Ish stoli vidjeti — topshiriqlarni kompyuter ekranining chetida ko'rsatadi.

Kichik, doim ustida turadigan oyna: faol topshiriqlar, muddatlar va
ogohlantirishlar. Server bilan REST API orqali ishlaydi (tizimga kirish
shart emas — Profil sahifasidagi API token kifoya).

Ishga tushirish:
    python widget.py

Birinchi ishga tushirishda server manzili va API token so'raladi
(token — tizimdagi Profil sahifasida). Sozlamalar quyidagi faylda saqlanadi:
    ~/.topshiriq_widget.json

Talab: Python 3.8+ va Tkinter (Windows/Mac'da Python bilan birga keladi,
Linux'da: sudo apt install python3-tk).
"""
import json
import os
import sys
import urllib.request
import webbrowser
from datetime import datetime

try:
    import tkinter as tk
    from tkinter import simpledialog, messagebox
except ImportError:
    print("Tkinter topilmadi. O'rnating: sudo apt install python3-tk")
    sys.exit(1)

CONFIG_PATH = os.path.join(os.path.expanduser("~"), ".topshiriq_widget.json")
POLL_MS = 60_000  # yangilash oralig'i (1 daqiqa)

BG = "#16283f"
CARD = "#1f3554"
FG = "#e8eef7"
MUTED = "#93a6bd"
RED = "#ff6b5e"
ORANGE = "#f0b429"
GREEN = "#4cc38a"


def load_config():
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, encoding="utf-8") as f:
                cfg = json.load(f)
            if cfg.get("server") and cfg.get("token"):
                return cfg
        except Exception:
            pass
    return None


def save_config(cfg):
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


def ask_config(root):
    server = simpledialog.askstring(
        "Sozlash", "Server manzili (masalan http://localhost:5000):",
        parent=root) or ""
    token = simpledialog.askstring(
        "Sozlash", "API token (tizimdagi Profil sahifasidan nusxalang):",
        parent=root) or ""
    server = server.strip().rstrip("/")
    token = token.strip()
    if not server or not token:
        return None
    cfg = {"server": server, "token": token}
    save_config(cfg)
    return cfg


def api_get(cfg, path):
    req = urllib.request.Request(
        cfg["server"] + path,
        headers={"Authorization": "Bearer " + cfg["token"]},
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read().decode())


class Widget:
    def __init__(self, root, cfg):
        self.root = root
        self.cfg = cfg
        root.overrideredirect(True)          # ramkasiz oyna
        root.attributes("-topmost", True)    # doim ustida
        try:
            root.attributes("-alpha", 0.97)
        except tk.TclError:
            pass
        root.configure(bg=BG)

        w, h = 320, 420
        sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
        root.geometry(f"{w}x{h}+{sw - w - 16}+{sh - h - 60}")  # o'ng past burchak

        # Sarlavha paneli (sudrab ko'chirish mumkin)
        bar = tk.Frame(root, bg=BG)
        bar.pack(fill="x", padx=8, pady=(8, 2))
        title = tk.Label(bar, text="☑  Topshiriqlar", bg=BG, fg=FG,
                         font=("Segoe UI", 11, "bold"))
        title.pack(side="left")
        tk.Button(bar, text="✕", command=root.destroy, bg=BG, fg=MUTED,
                  relief="flat", bd=0, activebackground=BG,
                  activeforeground=FG).pack(side="right")
        tk.Button(bar, text="⚙", command=self.reconfigure, bg=BG, fg=MUTED,
                  relief="flat", bd=0, activebackground=BG,
                  activeforeground=FG).pack(side="right")
        tk.Button(bar, text="⟳", command=self.refresh, bg=BG, fg=MUTED,
                  relief="flat", bd=0, activebackground=BG,
                  activeforeground=FG).pack(side="right")
        for widget in (bar, title):
            widget.bind("<ButtonPress-1>", self.start_drag)
            widget.bind("<B1-Motion>", self.on_drag)

        self.summary = tk.Label(root, text="Yuklanmoqda...", bg=BG, fg=MUTED,
                                font=("Segoe UI", 9), anchor="w", justify="left")
        self.summary.pack(fill="x", padx=12)

        self.list_frame = tk.Frame(root, bg=BG)
        self.list_frame.pack(fill="both", expand=True, padx=8, pady=6)

        self.status = tk.Label(root, text="", bg=BG, fg=MUTED, font=("Segoe UI", 8))
        self.status.pack(fill="x", padx=12, pady=(0, 6))

        self.refresh()

    # -- oynani sudrash ------------------------------------------------------
    def start_drag(self, e):
        self._drag = (e.x_root - self.root.winfo_x(), e.y_root - self.root.winfo_y())

    def on_drag(self, e):
        dx, dy = self._drag
        self.root.geometry(f"+{e.x_root - dx}+{e.y_root - dy}")

    # -- sozlamalarni qayta kiritish ----------------------------------------
    def reconfigure(self):
        cfg = ask_config(self.root)
        if cfg:
            self.cfg = cfg
            self.refresh()

    # -- ma'lumotni yangilash ------------------------------------------------
    def refresh(self):
        try:
            summary = api_get(self.cfg, "/api/v1/summary")
            tasks = api_get(self.cfg, "/api/v1/tasks?scope=my&status=faol&limit=10")["tasks"]
            self.render(summary, tasks)
            self.status.config(text="Yangilandi: " + datetime.now().strftime("%H:%M"))
        except Exception as e:
            self.status.config(text=f"Ulanish xatosi: {e}")
        self.root.after(POLL_MS, self.refresh)

    def render(self, summary, tasks):
        parts = [f"Faol: {summary.get('active', 0)}"]
        if summary.get("today"):
            parts.append(f"Bugun: {summary['today']}")
        if summary.get("overdue"):
            parts.append(f"Muddati o'tgan: {summary['overdue']}")
        if summary.get("awaiting_confirmation"):
            parts.append(f"Tasdiq kutmoqda: {summary['awaiting_confirmation']}")
        self.summary.config(text="  ·  ".join(parts))

        for child in self.list_frame.winfo_children():
            child.destroy()

        if not tasks:
            tk.Label(self.list_frame, text="Faol topshiriqlar yo'q \U0001f389",
                     bg=BG, fg=MUTED, font=("Segoe UI", 10)).pack(pady=20)
            return

        for t in tasks:
            color = GREEN
            if t.get("is_overdue"):
                color = RED
            elif t["deadline"][:10] == datetime.now().date().isoformat():
                color = ORANGE
            card = tk.Frame(self.list_frame, bg=CARD, padx=8, pady=5)
            card.pack(fill="x", pady=2)
            name = tk.Label(card, text=t["title"][:44], bg=CARD, fg=FG,
                            font=("Segoe UI", 9, "bold"), anchor="w")
            name.pack(fill="x")
            dl = t["deadline"].replace("T", " ")
            info = tk.Label(card, text=f"⏰ {dl}   {t['progress']}%",
                            bg=CARD, fg=color, font=("Segoe UI", 8), anchor="w")
            info.pack(fill="x")
            url = f"{self.cfg['server']}/tasks/{t['id']}"
            for widget in (card, name, info):
                widget.bind("<Button-1>", lambda e, u=url: webbrowser.open(u))
                widget.configure(cursor="hand2")


def main():
    root = tk.Tk()
    root.withdraw()
    cfg = load_config()
    if cfg is None:
        cfg = ask_config(root)
        if cfg is None:
            messagebox.showerror("Xato", "Server manzili va token kiritilmadi.")
            return
    root.deiconify()
    Widget(root, cfg)
    root.mainloop()


if __name__ == "__main__":
    main()
