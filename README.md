# Topshiriqlar nazorati tizimi

Rahbariyat uchun **kunlik topshiriqlarni berish va ularni nazorat qilib borish** dasturi.
Veb-ilova sifatida ishlaydi (Python + Flask + SQLite), o'rnatish juda oddiy.

## Imkoniyatlar

- **Bo'limlar va xodimlar** — tashkilot tuzilmasi: bo'limlar, ularning boshliqlari va xodimlari.
  Rahbar yangi bo'lim, rahbariyat esa yangi xodim qo'sha oladi.
- **Ierarxiya bo'yicha topshiriq berish** — topshiriqlar zanjir bo'lib pastga tushadi:
  - Rahbar → o'rinbosarga, boshqarma boshlig'iga yoki istalgan xodimga;
  - O'rinbosar → boshqarma boshliqlariga va xodimlarga;
  - Boshqarma boshlig'i → o'z boshqarmasidagi xodimlarga.

  Topshiriq olgan xodim uni o'z xodimiga **quyi topshiriq** sifatida yo'naltira oladi
  (masalan: rahbar → o'rinbosar → boshqarma boshlig'i → xodim). Zanjir topshiriq
  sahifasida to'liq ko'rinib turadi va quyi topshiriq muddati asosiy topshiriq
  muddatidan kech bo'lishi mumkin emas.
- **Bitta topshiriqni bir nechta xodimga berish** — ijrochilar ro'yxatidan bir
  nechtasi tanlanadi; har bir ijrochi uchun alohida nazorat yuritiladi va topshiriq
  sahifasida barcha ijrochilarning holati ko'rinib turadi.
- **Dedlayn nazorati** — har bir topshiriqda muddat ko'rinib turadi. Tizim avtomatik
  ravishda «Bugun tugaydi», «Muddat yaqin» va «Muddati o'tgan!» belgilarini qo'yadi.
- **Davomiy topshiriqlar** — kunlik, haftalik va oylik takrorlanadigan topshiriqlar.
  Topshiriq bajarilgach, tizim keyingi davr uchun yangi nusxani avtomatik yaratadi.
- **Telegram eslatmalari** — topshiriq berilganda, bajarilganda, tasdiqlanganda /
  qaytarilganda, izoh yoki fayl qo'shilganda tegishli xodimga Telegram xabar boradi.
  Bundan tashqari muddatga **1 kun** va **1 soat** qolganda hamda **muddat o'tganda**
  avtomatik eslatma yuboriladi (sozlash quyida).
- **Fayl biriktirish** — topshiriqqa hujjat, jadval, rasm va arxivlar (20 MB gacha)
  biriktiriladi; ijrochi hisobot faylini yuklaydi, rahbar uni ko'rib chiqadi.
- **Excel'ga eksport** — topshiriqlar ro'yxati va hisobot-statistika bir tugma bilan
  `.xlsx` faylga yuklab olinadi.
- **Mahkamlash (pin)** — muhim topshiriqlar bosh sahifaning yuqorisiga mahkamlab
  qo'yiladi; har bir foydalanuvchining o'z pin ro'yxati bo'ladi.
- **Ish stoli vidjeti** — `widget.py` kompyuter ekranining chetida doim ustida
  turadigan mini-oyna ochadi: faol topshiriqlar, muddatlar, ogohlantirishlar.
  Muqobil: `/widget` sahifasini kichik brauzer oynasida ochib ekran chetiga qo'yish.
- **Qidiruv** — barcha ko'rish huquqi bo'lgan topshiriqlar bo'yicha tezkor qidiruv
  (yon paneldagi qidiruv maydoni).
- **Xodimlar reytingi (KPI)** — o'z vaqtida bajarish bo'yicha ball tizimi va
  yetakchilar jadvali (hisobot sahifasida, rahbariyat uchun).
- **Yig'ilishlar bo'limi** — rahbar yordamchisi (yoki rahbariyat) yig'ilishlarning
  qachon va qayerda bo'lishini kiritadi, ishtirokchilarni tanlaydi. Ishtirokchilarga
  saytda ham, Telegram orqali ham (yaratilganda, o'zgarganda, 1 kun va 1 soat
  qolganda) xabar boradi. Yig'ilish bekor qilinsa ham ogohlantiriladi.
- **Ijro nazorati (workflow)** — topshiriq holatlari: Yangi → Jarayonda → Bajarildi →
  rahbar **Tasdiqlaydi** yoki **Qayta ishlashga qaytaradi**. Ijrochi bajarilish
  foizini (progress) yangilab boradi.
- **Ikki tomonlama ko'rinish** — har bir foydalanuvchi «Menga berilganlar» va
  «Men berganlarim» ro'yxatlarini alohida ko'radi, holat bo'yicha filtrlaydi.
- **Muhimlik darajalari** — Past / O'rta / Yuqori / Shoshilinch (rang bilan ajratilgan).
- **Izohlar va tarix** — har bir topshiriq bo'yicha muloqot (izohlar) va barcha
  harakatlar jurnali (kim, qachon, nima qildi).
- **Hisobot va statistika** — bo'limlar va xodimlar kesimida: jami, bajarilgan,
  faol, muddati o'tgan topshiriqlar va ijro darajasi (%).
- **Profil** — har bir xodim o'z Telegram chat ID'sini kiritadi va parolini o'zgartiradi.

## Ochiq arxitektura va integratsiya

Tizim tashqi dasturlar bilan oson bog'lanadigan qilib qurilgan:

| Usul | Tavsif |
|------|--------|
| **REST API (v1)** | Barcha asosiy amallar JSON API orqali: topshiriq berish, holat o'zgartirish, izohlar, ro'yxatlar. Autentifikatsiya — shaxsiy token (`Authorization: Bearer ...`), huquqlar veb-interfeys bilan bir xil. CORS ochiq. Hujjatlar: tizim ichida **/api/docs** |
| **Webhook'lar** | Rahbar «Integratsiya» sahifasida URL ro'yxatdan o'tkazadi; hodisa yuz berganda (topshiriq yaratildi, holat o'zgardi, yig'ilish qo'shildi...) o'sha URL'ga JSON POST boradi. HMAC-SHA256 imzo bilan himoyalanadi |
| **Ish stoli vidjeti** | `widget.py` — API token bilan ishlaydigan mustaqil dastur (faqat Python + Tkinter, qo'shimcha kutubxona kerak emas) |
| **Kalendar (.ics)** | Yig'ilishlar iCalendar formatida eksport qilinadi — Google Calendar / Outlook'ka import |
| **Excel (.xlsx)** | Topshiriqlar va hisobotlar eksporti |
| **Telegram bot** | Xabarnoma va eslatmalar |

API tokenlar har bir foydalanuvchi uchun avtomatik yaratiladi va **Profil**
sahifasida ko'rinadi (u yerda yangilash ham mumkin).

### Ish stoli vidjetini o'rnatish

1. `widget.py` faylini kompyuteringizga ko'chiring (Python o'rnatilgan bo'lishi kerak;
   Linux'da qo'shimcha: `sudo apt install python3-tk`).
2. Ishga tushiring: `python widget.py`
3. Server manzili va API tokenni kiriting (token — Profil sahifasida).
4. Oyna ekranning o'ng past burchagida ochiladi: doim ustida turadi, sichqoncha
   bilan istalgan joyga sudraladi, topshiriq ustiga bosilsa brauzerda ochiladi,
   har daqiqada o'zi yangilanadi. Windows'da avtomatik ishga tushirish uchun
   `shell:startup` papkasiga yorliq qo'shing.

## O'rnatish va ishga tushirish

```bash
pip install -r requirements.txt
python app.py
```

So'ng brauzerda oching: **http://localhost:5000**

Birinchi ishga tushirishda `tasks.db` bazasi namunaviy tashkilot tuzilmasi va
topshiriqlar bilan avtomatik yaratiladi.

## Telegram eslatmalarini sozlash

1. Telegramda **@BotFather** orqali yangi bot yarating va tokenini oling.
2. Dasturni token bilan ishga tushiring:
   ```bash
   TELEGRAM_BOT_TOKEN=123456:ABC-sizning-tokeningiz python app.py
   ```
3. Har bir xodim:
   - yaratilgan botga **/start** deb yozadi (aks holda bot unga yoza olmaydi);
   - **@userinfobot** ga yozib o'z chat ID raqamini biladi;
   - tizimdagi **Profil** sahifasida shu raqamni kiritadi.

Token sozlanmagan bo'lsa dastur odatdagidek ishlayveradi, faqat Telegram
xabarlari yuborilmaydi. Eslatmalar fonda har daqiqada tekshiriladi va har bir
bosqich (1 kun, 1 soat, muddat o'tdi) faqat bir marta yuboriladi.

## Namunaviy hisoblar

Barcha hisoblar uchun parol: **1234**

| Login        | F.I.Sh.            | Rol                                    |
|--------------|--------------------|----------------------------------------|
| `rahbar`     | Alisher Karimov    | Rahbar (bosh direktor)                 |
| `orinbosar1` | Dilshod Rahimov    | Birinchi o'rinbosar                    |
| `orinbosar2` | Nodira Yusupova    | Moliya-iqtisod bo'yicha o'rinbosar     |
| `yordamchi`  | Shahnoza Mirzayeva | Rahbar yordamchisi (yig'ilishlar)      |
| `moliya_b`   | Jasur Toshmatov    | Moliya boshqarmasi boshlig'i           |
| `kadrlar_b`  | Gulnora Ismoilova  | Kadrlar boshqarmasi boshlig'i          |
| `it_b`       | Bekzod Olimov      | IT boshqarmasi boshlig'i               |
| `ishlab_b`   | Rustam Ergashev    | Ishlab chiqarish boshqarmasi boshlig'i |
| `malika`     | Malika Azimova     | Xodim (Moliya)                         |
| `sardor`     | Sardor Qodirov     | Xodim (Moliya)                         |
| `aziz`       | Aziz Nazarov       | Xodim (Kadrlar)                        |
| `kamola`     | Kamola Sattorova   | Xodim (IT)                             |
| `timur`      | Timur Yo'ldoshev   | Xodim (IT)                             |
| `zilola`     | Zilola Hamidova    | Xodim (Ishlab chiqarish)               |

## Eslatmalar

## Loyiha tuzilishi

```
app.py        — asosiy dastur: veb-sahifalar + REST API (v1)
database.py   — SQLite sxemasi, migratsiya va namunaviy ma'lumotlar
notifier.py   — Telegram xabarnomalari va muddat eslatmalari (fon oqimi)
webhooks.py   — tashqi tizimlarga hodisa yuborish (HMAC imzo bilan)
widget.py     — ish stoli vidjeti (mustaqil dastur, faqat stdlib)
templates/    — sahifalar (Jinja2)
static/       — dizayn (CSS)
```

## Eslatmalar

- Ishlab chiqarish (production) muhitida `SECRET_KEY` muhit o'zgaruvchisini
  albatta o'zgartiring: `SECRET_KEY=maxfiy-kalit python app.py`
- Bazani noldan boshlash uchun `tasks.db` faylini o'chirib, dasturni qayta
  ishga tushiring. Avvalgi (birinchi) versiyadan yangilanayotgan bo'lsangiz ham
  shu tavsiya etiladi — yangi «rahbar yordamchisi» roli va namunaviy yig'ilish
  faqat yangi bazada yaratiladi (mavjud bazaga yangi ustunlar avtomatik qo'shiladi,
  ma'lumotlar yo'qolmaydi).
- Biriktirilgan fayllar `uploads/` papkasida saqlanadi.
