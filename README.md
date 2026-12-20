# رادار الكرة — Kora Radar

تطبيق ويب عربي (RTL) خفيف وسريع لعرض **الاحتمالات الإحصائية لمباريات كرة القدم** بدون أي استهلاك مباشر لـ API من المتصفح، حيث يقرأ الزوار ملف `data/today_matches.json` فقط بينما يقوم سكربت `scripts/update.py` بتحديثه تلقائياً عبر **GitHub Actions** ضمن حد الباقة المجانية (**100 طلب يومياً**).

---

## 📁 هيكل المشروع | Project Structure

```text
├── scripts/
│   └── update.py              # سكربت التحديث (بايثون بدون أي مكتبات خارجية)
├── data/
│   └── today_matches.json     # ملف JSON وحيد يُستبدل بالكامل في كل تشغيل
├── public/
│   ├── index.html             # واجهة عربية RTL متجاوبة للهواتف والحواسيب
│   ├── styles.css             # تصميم عصري (الوضع الداكن افتراضياً + الوضع الفاتح)
│   └── app.js                 # يقرأ فقط من data/today_matches.json (صفر مفاتيح API)
├── .github/
│   └── workflows/
│       ├── update.yml         # جدول GitHub Actions كل ساعة + استدعاء النشر التلقائي
│       └── pages.yml          # بناء ونشر الموقع الثابت تلقائياً على GitHub Pages
├── .env.example               # نموذج متغيرات البيئة الآمن
└── README.md                  # دليل الإعداد بالعربية والإنجليزية
```

---

## 🇸🇦 دليل الإعداد السريع (العربية)

### 1. الحصول على مفاتيح API المجانية
1. **API-Football (api-sports.io):** سجّل مجاناً عبر https://dashboard.api-football.com/ واحصل على `FOOTBALL_API_KEY` (الباقة المجانية: 100 طلب/يوم).
   - *(بديل جاهز)*: يمكنك استخدام **football-data.org** عبر ضبط `FOOTBALL_PROVIDER=football-data` ووضع مفتاحك في `FOOTBALL_API_KEY`.
2. **Gemini API:** احصل على مفتاح مجاني من https://aistudio.google.com/apikey وضعه في `GEMINI_API_KEY`.

### 2. التشغيل المحلي والمعاينة الفورية
التطبيق يأتي جاهزاً ببيانات تجريبية واقعية داخل `data/today_matches.json`.

لتشغيل الموقع محلياً (لأن المتصفحات تمنع `fetch` من بروتوكول `file://`):
```bash
# من مجلد المشروع الرئيسي
python -m http.server 8000
# ثم افتح في المتصفح:
# http://localhost:8000/public/
```
أو عبر **XAMPP** مباشرة:
`http://localhost/ootball/public/`

لتجربة سكربت التحديث محلياً:
```bash
# 1) انسخ ملف البيئة وأضف مفاتيحك (لا ترفع .env إلى GitHub)
cp .env.example .env

# 2) تشغيل تجريبي بدون API
python scripts/update.py --mode mock

# 3) تشغيل تلقائي ذكي (يجلب البيانات الكاملة مرة يومياً ويدمج النتائج ساعياً)
python scripts/update.py
```

### 3. تفعيل التحديث التلقائي كل ساعة عبر GitHub Actions
1. ارفع المشروع إلى مستودع GitHub خاص أو عام.
2. انتقل إلى: **Settings → Secrets and variables → Actions → New repository secret**.
3. أضف الأسرار التالية:
   - `FOOTBALL_API_KEY`: مفتاح API-Football (أو football-data.org).
   - `GEMINI_API_KEY`: مفتاح Gemini API.
4. *(اختياري)* في تبويب **Variables** يمكنك تعديل:
   - `FOOTBALL_PROVIDER` (افتراضياً `espn` لجلب **أحدث مباريات الموسم الحالي 2026-27** عبر جميع البطولات بدون قيد موسم 2024؛ أو `api-football` / `football-data` لمن لديه اشتراك مدفوع أو توكن)
   - `MAX_HEAVY_MATCHES` (افتراضياً `14` مباراة يومياً)
   - `GEMINI_MODEL` (افتراضياً `gemini-3.5-flash-lite` — نموذج مجاني سريع جداً يدعم `responseSchema`)
   - `QUIET_HOURS_SKIP` (افتراضياً `true` لتخطي الاتصال ليلاً بين 02:00–07:59 UTC عند غياب مباريات مباشرة)
5. انتقل إلى تبويب **Actions** وفعّل Workflow باسم **Update Football Probabilities Data**.
   - يمكنك الضغط على **Run workflow** للتشغيل اليدوي الفوري، وبعدها سيعمل تلقائياً كل ساعة.

> **ملاحظة:** تأكد من تفعيل صلاحية الكتابة في **Settings → Actions → General → Workflow permissions → Read and write permissions** حتى يتمكن البوت من حفظ التحديث في `data/today_matches.json`.

### 4. تفعيل النشر المجاني التلقائي عبر GitHub Pages
بعد رفع المشروع إلى GitHub وإضافة الأسرار أعلاه:
1. افتح مستودعك ثم انتقل إلى **Settings → Pages**.
2. تحت قسم **Build and deployment** اختر من قائمة **Source**: **`GitHub Actions`**.
3. هذا كل شيء! سيقوم ملف `.github/workflows/pages.yml` بتجميع `public/` مع `data/today_matches.json` في المسار `./data/today_matches.json` ونشره تلقائياً على:
   `https://<username>.github.io/<repo>/`
4. كل دفع جديد على فرع `main` وكل تحديث ساعي من `update.yml` (عبر `commit_sha` المحدّث مباشرة حتى مع وجود `[skip ci]`) سيُحدّث الموقع الحي تلقائياً.

> **المنطقة الزمنية:** يتم تخزين جميع الأوقات داخل `data/today_matches.json` بصيغة **ISO 8601 UTC** القياسية (مثل `2026-12-20T19:00:00Z`)، بينما تقوم الواجهة تلقائياً بتحويل أوقات المباريات و`آخر تحديث` إلى **التوقيت المحلي لمتصفح كل زائر** باستخدام `Intl.DateTimeFormat`.

### 5. كيف يحمي النظام حد الـ 100 طلب/يوم؟
- **الوضع الكامل (Heavy Mode — مرة واحدة يومياً):**
  - 1 طلب لجلب مباريات اليوم واختيار أهم `12` مباراة.
  - 3 طلبات لكل مباراة (آخر 10 مباريات لصاحب الأرض، آخر 10 للضيف، آخر 5 مواجهات مباشرة) = `36` طلباً.
  - الإجمالي = **37 طلباً فقط** + طلب **واحد مجمّع** لـ Gemini API لكل المباريات.
- **الوضع الخفيف (Light Mode — كل ساعة خلال ساعات اللعب):**
  - طلب **واحد فقط** لجلب النتائج والحالة ودمجها في `data/today_matches.json` وتحديث `سجل المصداقية` دون إعادة استدعاء H2H أو Gemini.
- **ساعات الهدوء (Quiet Hours):** يتخطى الطلبات بين `02:00` و`07:59 UTC` إذا لم توجد مباريات مباشرة.
- **المجموع اليومي التقريبي:** ~50–55 طلباً/يوم (هامش أمان كبير تحت حد 100).

---

## 🇬🇧 Setup Guide (English)

### 1. Free API Keys
1. **API-Football (api-sports.io):** Sign up at https://dashboard.api-football.com/ and copy `FOOTBALL_API_KEY` (100 req/day free tier).
   - *Drop-in alternative:* Set `FOOTBALL_PROVIDER=football-data` and use a token from https://www.football-data.org/.
2. **Gemini API:** Create a free key at https://aistudio.google.com/apikey for `GEMINI_API_KEY`.

### 2. Local Preview & Updater
Realistic preview data is already included in `data/today_matches.json`.

Serve locally (browsers block `fetch()` over `file://`):
```bash
python -m http.server 8000
# Open: http://localhost:8000/public/
```
Run the updater manually:
```bash
cp .env.example .env      # fill in your keys (gitignored)
python scripts/update.py --mode mock
python scripts/update.py  # auto mode: heavy once/day, light hourly
```
Zero `pip install` needed — `scripts/update.py` uses only the Python 3.11+ standard library.

### 3. Enable Hourly Updates & Free GitHub Pages Deployment
1. Push this repo to GitHub.
2. Go to **Settings → Secrets and variables → Actions** and add repository secrets:
   - `FOOTBALL_API_KEY`
   - `GEMINI_API_KEY`
   - *(Optional variable)* `GEMINI_MODEL` (defaults to `gemini-3.5-flash-lite`; falls back safely to local Poisson probabilities on HTTP `404` or `429`).
3. Under **Settings → Actions → General → Workflow permissions**, enable **Read and write permissions**.
4. Under **Settings → Pages → Build and deployment**, set **Source** to **`GitHub Actions`**.
   - `.github/workflows/pages.yml` automatically stages `public/` + `data/today_matches.json` into `_site/` (`./data/today_matches.json`) and deploys to `https://<username>.github.io/<repo>/` on every push to `main` and after every hourly `update.yml` run.
5. Open the **Actions** tab, enable **Update Football Probabilities Data**, and optionally click **Run workflow** once to test immediately.

### 4. Timezone Handling
All timestamps stored in `data/today_matches.json` are normalized to **ISO 8601 UTC** (`YYYY-MM-DDTHH:MM:SSZ`). The frontend automatically converts kickoff times and `last_updated` into each visitor's local browser timezone via `Intl.DateTimeFormat`.

### 5. Quota Protection Strategy (<100 req/day)
- **Heavy Fetch (once/day):** 1 fixtures call + 3 calls per top match (`last=10` home, `last=10` away, `h2h last=5`). With `MAX_HEAVY_MATCHES=12`, that's **37 requests/day** + **1 batched Gemini call** for all matches using Structured JSON Output.
- **Light Update (hourly):** **1 single API call** to refresh live scores, statuses, and `track_record`.
- **Quiet-Hours Skip:** Skips API calls during `02:00–07:59 UTC` when no matches are live.
- **Safe Budget Cap:** Persists daily usage in `data/today_matches.json` (`meta.quota`) and stops before exceeding `DAILY_REQUEST_BUDGET` (`95`).

### 5. Disclaimer
Displayed probabilities are historical statistical estimates computed from a weighted Poisson + recency + home/away split + H2H model (never guarantees). Always display confidence scores responsibly.
