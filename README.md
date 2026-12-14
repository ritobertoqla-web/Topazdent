# topazedent.hup — 8K Manual Video Enhancement & Edit Studio

منصة **topazedent.hup** الشاملة لمعالجة وتحسين الفيديو حتى **8K** مباشرة عبر معالج الهاتف/المتصفح أو عبر خادم Node.js + FFmpeg.

## أبرز الميزات المتضمنة
- **Edit Studio (AE × CapCut)**: تعديل متعدد المسارات، استيراد قوالب After Effects (`.aepx` / `.xml` / `.mogrt`)، انتقالات، سرعة وعكس الفيديو، تراكب PIP ونصوص.
- **طبقة Color CC المستقلة + Cold CC وخطوط الضوء**: معاينة فورية متزامنة مع التصدير، ونمط **Cold CC** متوازن مع خطوط ضوء تفاعلية تظهر عند وجود إضاءة قوية أو مساحات بيضاء.
- **غرف التحسين (Ultra 10× HDR / Topaz Video AI / AI Upscaler)**: معالجة فورية عبر معالج الهاتف والـ Canvas مع الحفاظ على الصوت وتفاصيل الوجوه والملابس والعشب والنصوص.
- **نسخة HTML متكاملة واحدة + حزمة جميع الصور + PWA**: تنزيل الاستوديو في ملف HTML واحد، وتنزيل حزمة الصور (ZIP / HTML)، وتثبيت التطبيق على Android وiOS وسطح المكتب.

## النشر التلقائي على GitHub Pages
تم تجهيز ملف سير العمل التلقائي في `.github/workflows/deploy-github-pages.yml`:
1. أنشئ مستودعاً جديداً على حسابك في **GitHub** (مثلاً `topazedent-hup`).
2. اربط المستودع وارفع الكود من مجلد المشروع:
   ```bash
   git remote add origin https://github.com/YOUR_USERNAME/topazedent-hup.git
   git push -u origin main
   ```
3. من إعدادات المستودع على GitHub افتح **Settings → Pages** واختر **Source: GitHub Actions** ليتم البناء والنشر تلقائياً وإصدار رابطك العام المباشر.

## التشغيل الكامل مع الخادم (اختياري)
يدعم المشروع أيضاً النشر المباشر على **Render / Docker / Railway / VPS** عبر:
```bash
npm install
npm run build
npm start
```
