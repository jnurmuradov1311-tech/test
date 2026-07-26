# Ijro nazorati

Rahbariyat topshiriqlari, ijro ierarxiyasi, yig‘ilishlar va Telegram
eslatmalarini boshqaruvchi to‘liq veb-ilova.

## Asosiy imkoniyatlar

- administrator orqali bo‘lim, xodim va rollarni yaratish hamda tahrirlash;
- rol, bo‘lim va bevosita rahbarlik zanjiriga asoslangan server vakolatlari;
- bitta topshiriqni bir nechta xodimga berish;
- rahbar → o‘rinbosar → boshqarma boshlig‘i → xodim yo‘nalish tarixini ko‘rish;
- xodimga faqat vakolati doirasidagi topshiriqlarni ko‘rsatish;
- topshiriq muddati, ustuvorligi, jarayoni, fayllari va shaxsiy pinlar;
- kunlik, haftalik, oylik va choraklik davomiy topshiriqlar;
- bajarilgan davomiy topshiriqning keyingi davrini avtomatik yaratish;
- yig‘ilishlar taqvimi, tahrirlash, bekor qilish va ishtirokchilar;
- Telegram bot orqali topshiriq va yig‘ilish eslatmalari;
- butun interfeysni Lotin yoki Кирилл alifbosida ko‘rsatish va tanlovni saqlash;
- uch varaqli, rangli va filtrlanuvchi professional Excel hisoboti;
- audit jurnali va bo‘limlar kesimidagi hisobotlar;
- moslashuvchan desktop, planshet va mobil interfeys.

## Texnologiyalar

- TypeScript, React 19, Next.js/Vinext
- Cloudflare Workers
- Cloudflare D1 (ma’lumotlar bazasi)
- Cloudflare R2 (biriktirilgan fayllar)
- Telegram Bot API

## Kompyuterda ishga tushirish

Talab: Node.js 22.13 yoki undan yangi versiya.

```bash
git clone --branch production-sites --single-branch https://github.com/jnurmuradov1311-tech/test.git ijro-nazorati
cd ijro-nazorati
npm ci
npm run db:local:migrate
npm run dev
```

Brauzerda `http://localhost:5173` manzilini oching. Mahalliy ishlab chiqish
rejimida tizim namunaviy administrator sifatida ochiladi:

- email: `jnurmuradov1311@gmail.com`
- rol: `Administrator`

Mahalliy D1 va R2 ma’lumotlari `.wrangler/` papkasida saqlanadi. Bu papka
GitHub’ga yuborilmaydi.

## Telegram botini ulash

1. `.env.example` faylidan nusxa olib `.env.local` yarating.
2. BotFather bergan yangi tokenni `TELEGRAM_BOT_TOKEN` qiymatiga kiriting.
3. `TELEGRAM_WEBHOOK_SECRET` va `REMINDER_JOB_SECRET` uchun uzun, tasodifiy
   qiymatlar yarating.
4. Ommaviy HTTPS manzilni `SITE_BASE_URL` sifatida kiriting.
5. Dasturdagi **Telegram → Webhookni faollashtirish** tugmasini bosing.
6. Administrator har bir xodim uchun bir martalik ulash havolasini yaratadi.

Telegram webhook mahalliy `localhost` manziliga kira olmaydi. Mahalliy sinovda
HTTPS tunnel yoki ommaviy test domeni kerak bo‘ladi.

> Bot tokeni, webhook siri va boshqa maxfiy qiymatlarni `.env.example`,
> dastur kodi yoki GitHub’ga hech qachon yozmang.

## Production’ga chiqarish

Production muhiti quyidagilarni ta’minlashi kerak:

1. `DB` nomli Cloudflare D1 binding;
2. `BUCKET` nomli Cloudflare R2 binding;
3. `drizzle/` ichidagi barcha migratsiyalarni D1 bazaga qo‘llash;
4. quyidagi maxfiy muhit qiymatlari:
   `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`,
   `REMINDER_JOB_SECRET`;
5. oddiy muhit qiymatlari:
   `TELEGRAM_BOT_USERNAME`, `SITE_BASE_URL`,
   `APP_TIMEZONE=Asia/Tashkent`;
6. foydalanuvchi emailini ishonchli `oai-authenticated-user-email`
   sarlavhasi orqali beradigan autentifikatsiya qatlami.

Joriy production nusxasi OpenAI Sites autentifikatsiyasi, D1 va R2
resurslaridan foydalanadi.

## Tekshirish

```bash
npm run lint
npx tsc --noEmit --incremental false
npm test
```

Yoki barcha tekshiruvlarni birgalikda:

```bash
npm run check
```

## Muhim xavfsizlik qoidalari

- GitHub repozitoriysi ichki tizim uchun imkon qadar private bo‘lsin.
- Dasturga kirish emaili faqat administrator tomonidan beriladi.
- Oxirgi faol administratorni faolsizlantirish bloklanadi.
- Xodim, bo‘lim va rahbarlik ierarxiyasidagi aylana serverda bloklanadi.
- Fayl va topshiriqlarga kirish har bir API so‘rovida qayta tekshiriladi.
- Barcha muhim o‘zgarishlar audit jurnaliga yoziladi.

## Zaxira nusxa

Production’da D1 bazasi va R2 bucket uchun muntazam zaxira siyosatini yoqing.
GitHub faqat dastur kodini saqlaydi; amaldagi topshiriqlar, xodimlar va fayllar
GitHub’ga kirmaydi.
