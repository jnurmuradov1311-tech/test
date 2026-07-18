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
- **Dedlayn nazorati** — har bir topshiriqda muddat ko'rinib turadi. Tizim avtomatik
  ravishda «Bugun tugaydi», «Muddat yaqin» va «Muddati o'tgan!» belgilarini qo'yadi,
  muddati o'tgan topshiriqlar qizil rangda ajratiladi.
- **Davomiy topshiriqlar** — kunlik, haftalik va oylik takrorlanadigan topshiriqlar.
  Topshiriq bajarilgach, tizim keyingi davr uchun yangi nusxani avtomatik yaratadi.
- **Ijro nazorati (workflow)** — topshiriq holatlari: Yangi → Jarayonda → Bajarildi →
  rahbar **Tasdiqlaydi** yoki **Qayta ishlashga qaytaradi**. Ijrochi bajarilish
  foizini (progress) yangilab boradi.
- **Ikki tomonlama ko'rinish** — har bir foydalanuvchi «Menga berilganlar» va
  «Men berganlarim» ro'yxatlarini alohida ko'radi, holat bo'yicha filtrlaydi.
- **Muhimlik darajalari** — Past / O'rta / Yuqori / Shoshilinch (rang bilan ajratilgan).
- **Izohlar va tarix** — har bir topshiriq bo'yicha muloqot (izohlar) va barcha
  harakatlar jurnali (kim, qachon, nima qildi).
- **Hisobot va statistika** — bo'limlar va xodimlar kesimida: jami, bajarilgan,
  faol, muddati o'tgan topshiriqlar va ijro darajasi (%). Boshqarma boshlig'i faqat
  o'z bo'limini, xodim faqat o'zini ko'radi.
- **Bosh sahifa (dashboard)** — shaxsiy ko'rsatkichlar, bugun tugaydigan va muddati
  o'tgan topshiriqlar, tasdiqlashni kutayotgan ishlar, so'nggi harakatlar lentasi.

## O'rnatish va ishga tushirish

```bash
pip install -r requirements.txt
python app.py
```

So'ng brauzerda oching: **http://localhost:5000**

Birinchi ishga tushirishda `tasks.db` bazasi namunaviy tashkilot tuzilmasi va
topshiriqlar bilan avtomatik yaratiladi.

## Namunaviy hisoblar

Barcha hisoblar uchun parol: **1234**

| Login        | F.I.Sh.           | Rol                                  |
|--------------|-------------------|--------------------------------------|
| `rahbar`     | Alisher Karimov   | Rahbar (bosh direktor)               |
| `orinbosar1` | Dilshod Rahimov   | Birinchi o'rinbosar                  |
| `orinbosar2` | Nodira Yusupova   | Moliya-iqtisod bo'yicha o'rinbosar   |
| `moliya_b`   | Jasur Toshmatov   | Moliya boshqarmasi boshlig'i         |
| `kadrlar_b`  | Gulnora Ismoilova | Kadrlar boshqarmasi boshlig'i        |
| `it_b`       | Bekzod Olimov     | IT boshqarmasi boshlig'i             |
| `ishlab_b`   | Rustam Ergashev   | Ishlab chiqarish boshqarmasi boshlig'i |
| `malika`     | Malika Azimova    | Xodim (Moliya)                       |
| `sardor`     | Sardor Qodirov    | Xodim (Moliya)                       |
| `aziz`       | Aziz Nazarov      | Xodim (Kadrlar)                      |
| `kamola`     | Kamola Sattorova  | Xodim (IT)                           |
| `timur`      | Timur Yo'ldoshev  | Xodim (IT)                           |
| `zilola`     | Zilola Hamidova   | Xodim (Ishlab chiqarish)             |

## Eslatmalar

- Ishlab chiqarish (production) muhitida `SECRET_KEY` muhit o'zgaruvchisini
  albatta o'zgartiring: `SECRET_KEY=maxfiy-kalit python app.py`
- Bazani noldan boshlash uchun `tasks.db` faylini o'chirib, dasturni qayta
  ishga tushiring.
