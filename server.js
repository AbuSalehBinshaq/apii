require('dotenv').config({ path: './config.env' });
const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const cors = require('cors');
const bodyParser = require('body-parser');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const API_BASE_URL = process.env.API_BASE_URL || `http://localhost:${PORT}`;

// إعدادات دعم اللغات
const SUPPORTED_LANGUAGES = ['ar', 'en'];
const DEFAULT_LANGUAGE = 'ar';

// Middleware للتعامل مع اللغات
app.use((req, res, next) => {
  // تحديد اللغة من query parameter أو header أو الجلسة
  let lang = req.query.lang || req.headers['accept-language']?.split(',')[0]?.split('-')[0] || req.session?.language || DEFAULT_LANGUAGE;
  
  // التأكد من أن اللغة مدعومة
  if (!SUPPORTED_LANGUAGES.includes(lang)) {
    lang = DEFAULT_LANGUAGE;
  }
  
  // حفظ اللغة في الجلسة
  if (req.session) {
    req.session.language = lang;
  }
  
  // إضافة اللغة إلى request object
  req.language = lang;
  
  // إعداد headers للغة العربية
  if (lang === 'ar') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Language', 'ar');
  }
  
  next();
});

// إعداد قاعدة البيانات مع إعادة الاتصال التلقائي
let pool;

function createPool() {
  return new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: {
      rejectUnauthorized: false
    },
    // إعدادات إضافية لتحسين الاستقرار
    max: 20, // الحد الأقصى للاتصالات
    idleTimeoutMillis: 30000, // وقت الانتظار قبل إغلاق الاتصال غير المستخدم
    connectionTimeoutMillis: 2000, // وقت انتظار الاتصال
  });
}

// تهيئة الاتصال بقاعدة البيانات
function initializeDatabase() {
  pool = createPool();
  
  // معالجة أخطاء الاتصال
  pool.on('error', (err) => {
    console.error('خطأ في الاتصال بقاعدة البيانات:', err);
    // إعادة إنشاء الاتصال بعد 5 ثوان
    setTimeout(() => {
      console.log('إعادة الاتصال بقاعدة البيانات...');
      pool = createPool();
    }, 5000);
  });
}

// تهيئة قاعدة البيانات عند بدء التشغيل
initializeDatabase();

// Middleware
app.use(cors({
  origin: [
    'http://localhost:3000',
    'http://localhost:5000',
    'https://your-frontend-domain.com', // استبدل هذا بدومين الفرونت اند الحقيقي
    'https://your-backend-domain.com'   // استبدل هذا بدومين الباك اند الحقيقي
  ],
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept-Language', 'Content-Language']
}));
app.use(bodyParser.json({ limit: '10mb' }));
app.use(bodyParser.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static('.', {
  setHeaders: (res, path) => {
    if (path.endsWith('.html')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
    }
  }
}));

// إعداد الجلسات
app.use(session({
  secret: 'kasrah-secret-key-2025',
  resave: false,
  saveUninitialized: false,
  cookie: { 
    secure: false, 
    maxAge: 24 * 60 * 60 * 1000, // 24 ساعة
    httpOnly: true,
    sameSite: 'lax'
  }
}));

// Middleware للتحقق من تسجيل الدخول
function requireAuth(req, res, next) {
  if (req.session.isAuthenticated) {
    next();
  } else {
    res.status(401).json({ error: 'يجب تسجيل الدخول أولاً' });
  }
}

// دالة مساعدة للتعامل مع قاعدة البيانات
async function executeQuery(query, params = []) {
  try {
    const result = await pool.query(query, params);
    return result;
  } catch (error) {
    console.error('خطأ في قاعدة البيانات:', error);
    throw error;
  }
}

// دالة إنشاء ملف HTML للمقال
async function generateArticleHTML(article) {
  try {
    console.log(`🔄 بدء إنشاء ملف HTML للمقال: ${article.slug}`);
    
    // جلب إعدادات الموقع
    const siteSettings = await getSiteSettings();
    
    // قراءة قالب المقال
    const templatePath = path.join(__dirname, 'templates', 'article-template.html');
    console.log(`📖 قراءة القالب من: ${templatePath}`);
    
    if (!fs.existsSync(templatePath)) {
      throw new Error(`القالب غير موجود: ${templatePath}`);
    }
    
    let template = fs.readFileSync(templatePath, 'utf8');
    
    // تنسيق التواريخ
    const publishDateISO = article.published_at ? new Date(article.published_at).toISOString() : new Date().toISOString();
    const modifiedDateISO = article.updated_at ? new Date(article.updated_at).toISOString() : publishDateISO;
    
    // إنشاء كود Google Analytics
    const googleAnalyticsCode = generateGoogleAnalyticsCode(siteSettings);
    
    // تحديد اللغة بناءً على المحتوى المتاح
    const articleLanguage = article.language || 'ar';
    const isEnglish = articleLanguage === 'en' || (!article.title && article.title_en);
    
    // اختيار المحتوى المناسب حسب اللغة
    const title = isEnglish ? (article.title_en || article.title || 'New Article') : (article.title || article.title_en || 'مقال جديد');
    const description = isEnglish ? (article.description_en || article.description || '') : (article.description || article.description_en || '');
    const content = isEnglish ? (article.content_en || article.content || '') : (article.content || article.content_en || '');
    const metaTitle = isEnglish ? (article.meta_title_en || article.meta_title || title) : (article.meta_title || article.meta_title_en || title);
    const metaDescription = isEnglish ? (article.meta_description_en || article.meta_description || description) : (article.meta_description || article.meta_description_en || description);
    
    // تنسيق التاريخ حسب اللغة
    const dateLocale = isEnglish ? 'en-US' : 'ar-SA';
    const publishDate = article.published_at ? new Date(article.published_at).toLocaleDateString(dateLocale) : new Date().toLocaleDateString(dateLocale);
    
    // استبدال المتغيرات في القالب
    const replacements = {
      '{{TITLE}}': title,
      '{{DESCRIPTION}}': description,
      '{{IMAGE}}': article.image_url || article.thumbnail_url || '',
      '{{URL}}': `${API_BASE_URL}/articles/${article.slug}.html`,
      '{{SITE_URL}}': API_BASE_URL,
      '{{AUTHOR}}': article.author || 'كسرة - Kasrah',
      '{{PUBLISH_DATE}}': publishDate,
      '{{PUBLISH_DATE_ISO}}': publishDateISO,
      '{{MODIFIED_DATE_ISO}}': modifiedDateISO,
      '{{CONTENT}}': content,
      '{{SLUG}}': article.slug,
      '{{ID}}': article.id || '',
      '{{CATEGORY}}': article.category || '',
      '{{META_TITLE}}': metaTitle,
      '{{META_DESCRIPTION}}': metaDescription,
      '{{META_KEYWORDS}}': article.meta_keywords || '',
      '{{SITE_NAME}}': siteSettings.site_name || 'كسرة - Kasrah',
      '{{SITE_DESCRIPTION}}': siteSettings.site_description || '',
      '{{PRIMARY_COLOR}}': siteSettings.primary_color || '#1e3a8a',
      '{{SECONDARY_COLOR}}': siteSettings.secondary_color || '#3b82f6',
      '{{GOOGLE_ANALYTICS}}': googleAnalyticsCode,
      '{{LANGUAGE}}': articleLanguage,
      '{{DIR}}': isEnglish ? 'ltr' : 'rtl',
      '{{LANG_ATTR}}': articleLanguage
    };
    
    console.log(`🔧 تطبيق الاستبدالات للمقال: ${article.title}`);
    
    // تطبيق الاستبدالات
    Object.keys(replacements).forEach(key => {
      const value = replacements[key] || '';
      template = template.replace(new RegExp(key, 'g'), value);
    });
    
    // إنشاء مجلد المقالات إذا لم يكن موجوداً
    const articlesDir = path.join(__dirname, 'articles');
    if (!fs.existsSync(articlesDir)) {
      console.log(`📁 إنشاء مجلد المقالات: ${articlesDir}`);
      fs.mkdirSync(articlesDir, { recursive: true });
    }
    
    // إنشاء ملف HTML
    const filePath = path.join(articlesDir, `${article.slug}.html`);
    fs.writeFileSync(filePath, template, 'utf8');
    
    console.log(`✅ تم إنشاء ملف HTML للمقال: ${article.slug}.html`);
    console.log(`📄 مسار الملف: ${filePath}`);
    
    return filePath;
  } catch (error) {
    console.error('❌ خطأ في إنشاء ملف HTML للمقال:', error);
    throw error;
  }
}

// دالة حذف ملف HTML للمقال
async function deleteArticleHTML(slug) {
  try {
    const filePath = path.join(__dirname, 'articles', `${slug}.html`);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      console.log(`✅ تم حذف ملف HTML للمقال: ${slug}.html`);
    }
  } catch (error) {
    console.error('❌ خطأ في حذف ملف HTML للمقال:', error);
  }
}

// دالة تحديث ملف HTML للمقال
async function updateArticleHTML(article) {
  try {
    // حذف الملف القديم إذا تغير الـ slug
    if (article.old_slug && article.old_slug !== article.slug) {
      await deleteArticleHTML(article.old_slug);
    }
    
    // إنشاء الملف الجديد
    await generateArticleHTML(article);
  } catch (error) {
    console.error('❌ خطأ في تحديث ملف HTML للمقال:', error);
  }
}

// دالة جلب إعدادات الموقع
async function getSiteSettings() {
  try {
    const result = await executeQuery('SELECT * FROM site_settings');
    const settings = {};
    result.rows.forEach(row => {
      settings[row.setting_key] = row.setting_value;
    });
    return settings;
  } catch (error) {
    console.error('خطأ في جلب إعدادات الموقع:', error);
    return {};
  }
}

// دالة إنشاء كود Google Analytics
function generateGoogleAnalyticsCode(siteSettings) {
  const analyticsId = siteSettings.google_analytics_id;
  const enableStatistics = siteSettings.enable_statistics;
  
  if (!analyticsId || enableStatistics !== 'true') {
    return '';
  }
  
  return `
    <!-- Google tag (gtag.js) -->
    <script async src="https://www.googletagmanager.com/gtag/js?id=${analyticsId}"></script>
    <script>
      window.dataLayer = window.dataLayer || [];
      function gtag(){dataLayer.push(arguments);}
      gtag('js', new Date());
      gtag('config', '${analyticsId}');
    </script>
  `;
}

// دالة تتبع زيارات الصفحات
async function trackPageVisit(pagePath, pageType, title, req) {
  try {
    const visitorIp = req.ip || req.connection.remoteAddress || req.headers['x-forwarded-for'] || 'unknown';
    const userAgent = req.headers['user-agent'] || '';
    const referrer = req.headers.referer || '';
    
    // تسجيل الزيارة
    await executeQuery(
      'INSERT INTO page_visits (page_path, page_type, title, visitor_ip, user_agent, referrer) VALUES ($1, $2, $3, $4, $5, $6)',
      [pagePath, pageType, title, visitorIp, userAgent, referrer]
    );
    
    // تحديث أو إنشاء إحصائيات الصفحة
    const statsResult = await executeQuery(
      'SELECT * FROM page_statistics WHERE page_path = $1',
      [pagePath]
    );
    
    if (statsResult.rows.length > 0) {
      // تحديث الإحصائيات الموجودة
      const stats = statsResult.rows[0];
      const newViewsCount = stats.views_count + 1;
      
      // حساب الزوار الفريدين (بناءً على IP)
      const uniqueVisitorsResult = await executeQuery(
        'SELECT COUNT(DISTINCT visitor_ip) as unique_count FROM page_visits WHERE page_path = $1',
        [pagePath]
      );
      const uniqueVisitors = uniqueVisitorsResult.rows[0].unique_count;
      
      await executeQuery(
        'UPDATE page_statistics SET views_count = $1, unique_visitors = $2, last_visited = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE page_path = $3',
        [newViewsCount, uniqueVisitors, pagePath]
      );
    } else {
      // إنشاء إحصائيات جديدة
      await executeQuery(
        'INSERT INTO page_statistics (page_path, page_type, title, views_count, unique_visitors) VALUES ($1, $2, $3, 1, 1)',
        [pagePath, pageType, title]
      );
    }
  } catch (error) {
    console.error('خطأ في تتبع زيارة الصفحة:', error);
  }
}

// دالة جلب إحصائيات الموقع
async function getSiteStatistics() {
  try {
    // إجمالي المشاهدات
    const totalViewsResult = await executeQuery('SELECT SUM(views_count) as total_views FROM page_statistics');
    const totalViews = totalViewsResult.rows[0].total_views || 0;
    
    // إجمالي الزوار الفريدين
    const totalUniqueVisitorsResult = await executeQuery('SELECT COUNT(DISTINCT visitor_ip) as total_unique FROM page_visits');
    const totalUniqueVisitors = totalUniqueVisitorsResult.rows[0].total_unique || 0;
    
    // عدد المقالات
    const articlesCountResult = await executeQuery('SELECT COUNT(*) as articles_count FROM articles WHERE is_published = true');
    const articlesCount = articlesCountResult.rows[0].articles_count || 0;
    
    // أكثر المقالات مشاهدة
    const topArticlesResult = await executeQuery(`
      SELECT title, views_count, unique_visitors, last_visited 
      FROM page_statistics 
      WHERE page_type = 'article' 
      ORDER BY views_count DESC 
      LIMIT 5
    `);
    
    // إحصائيات اليوم
    const todayStatsResult = await executeQuery(`
      SELECT COUNT(*) as today_visits 
      FROM page_visits 
      WHERE DATE(visit_date) = CURRENT_DATE
    `);
    const todayVisits = todayStatsResult.rows[0].today_visits || 0;
    
    // إحصائيات الأسبوع
    const weekStatsResult = await executeQuery(`
      SELECT COUNT(*) as week_visits 
      FROM page_visits 
      WHERE visit_date >= CURRENT_DATE - INTERVAL '7 days'
    `);
    const weekVisits = weekStatsResult.rows[0].week_visits || 0;
    
    // إحصائيات الشهر
    const monthStatsResult = await executeQuery(`
      SELECT COUNT(*) as month_visits 
      FROM page_visits 
      WHERE visit_date >= CURRENT_DATE - INTERVAL '30 days'
    `);
    const monthVisits = monthStatsResult.rows[0].month_visits || 0;
    
    return {
      totalViews,
      totalUniqueVisitors,
      articlesCount,
      topArticles: topArticlesResult.rows,
      todayVisits,
      weekVisits,
      monthVisits
    };
  } catch (error) {
    console.error('خطأ في جلب إحصائيات الموقع:', error);
    return {
      totalViews: 0,
      totalUniqueVisitors: 0,
      articlesCount: 0,
      topArticles: [],
      todayVisits: 0,
      weekVisits: 0,
      monthVisits: 0
    };
  }
}

// دالة إنشاء الصفحة الرئيسية
async function generateIndexHTML() {
  try {
    console.log('🔄 بدء إنشاء الصفحة الرئيسية...');
    
    // جلب إعدادات الموقع
    const siteSettings = await getSiteSettings();
    
    // جلب المقالات المنشورة
    const result = await executeQuery('SELECT * FROM articles WHERE is_published = true ORDER BY published_at DESC LIMIT 10');
    const articles = result.rows;
    
    // قراءة قالب الصفحة الرئيسية
    const templatePath = path.join(__dirname, 'templates', 'index-template.html');
    console.log(`📖 قراءة قالب الصفحة الرئيسية من: ${templatePath}`);
    
    if (!fs.existsSync(templatePath)) {
      throw new Error(`قالب الصفحة الرئيسية غير موجود: ${templatePath}`);
    }
    
    let template = fs.readFileSync(templatePath, 'utf8');
    
    // إنشاء HTML للمقالات مع دعم اللغات
    const articlesHTML = articles.map(article => {
      const articleLanguage = article.language || 'ar';
      const isEnglish = articleLanguage === 'en' || (!article.title && article.title_en);
      
      const title = isEnglish ? (article.title_en || article.title || 'New Article') : (article.title || article.title_en || 'مقال جديد');
      const description = isEnglish ? (article.description_en || article.description || '') : (article.description || article.description_en || '');
      const author = article.author || 'كسرة - Kasrah';
      const dateLocale = isEnglish ? 'en-US' : 'ar-SA';
      const publishDate = new Date(article.published_at).toLocaleDateString(dateLocale);
      
      return `
        <div class="article-card" onclick="window.location.href='/articles/${article.slug}.html'" dir="${isEnglish ? 'ltr' : 'rtl'}">
            <div class="article-image">
                <img src="${article.thumbnail_url || article.image_url || 'https://via.placeholder.com/400x250/1e3a8a/ffffff?text=كسرة'}" 
                     alt="${title}" loading="lazy">
            </div>
            <div class="article-content">
                <h3 class="article-title">${title}</h3>
                <p class="article-description">${description}</p>
                <div class="article-meta">
                    <span class="article-author">${isEnglish ? 'By: ' : 'من: '}${author}</span>
                    <span class="article-date">${publishDate}</span>
                </div>
            </div>
        </div>
      `;
    }).join('');
    
    // إنشاء كود Google Analytics
    const googleAnalyticsCode = generateGoogleAnalyticsCode(siteSettings);
    
    // استبدال المتغيرات في القالب
    const replacements = {
      '{{ARTICLES_HTML}}': articlesHTML,
      '{{SITE_URL}}': API_BASE_URL,
      '{{SITE_NAME}}': siteSettings.site_name || 'كسرة - Kasrah',
      '{{SITE_DESCRIPTION}}': siteSettings.site_description || '',
      '{{PRIMARY_COLOR}}': siteSettings.primary_color || '#1e3a8a',
      '{{SECONDARY_COLOR}}': siteSettings.secondary_color || '#3b82f6',
      '{{GOOGLE_ANALYTICS}}': googleAnalyticsCode
    };
    
    console.log(`🔧 تطبيق الاستبدالات للصفحة الرئيسية`);
    
    // تطبيق الاستبدالات
    Object.keys(replacements).forEach(key => {
      const value = replacements[key] || '';
      template = template.replace(new RegExp(key, 'g'), value);
    });
    
    // إنشاء ملف الصفحة الرئيسية
    const indexPath = path.join(__dirname, 'index.html');
    fs.writeFileSync(indexPath, template, 'utf8');
    
    console.log(`✅ تم إنشاء الصفحة الرئيسية: ${indexPath}`);
    return indexPath;
  } catch (error) {
    console.error('❌ خطأ في إنشاء الصفحة الرئيسية:', error);
    throw error;
  }
}

// API للمقالات (عام - بدون حماية)
app.get('/api/articles', async (req, res) => {
  try {
    const { category, exclude, limit } = req.query;
    const lang = req.language || req.session?.language || DEFAULT_LANGUAGE;
    let query = 'SELECT id, title, title_en, slug, description, description_en, image_url, thumbnail_url, author, published_at, category, language FROM articles WHERE is_published = true';
    let params = [];
    let paramIndex = 1;

    // إضافة فلتر التصنيف
    if (category) {
      query += ` AND category = $${paramIndex}`;
      params.push(category);
      paramIndex++;
    }

    // استبعاد مقال محدد
    if (exclude) {
      query += ` AND id != $${paramIndex}`;
      params.push(exclude);
      paramIndex++;
    }

    query += ' ORDER BY published_at DESC';

    // إضافة حد للمقالات
    if (limit) {
      query += ` LIMIT $${paramIndex}`;
      params.push(parseInt(limit));
    }

    const result = await executeQuery(query, params);
    
    // تنسيق البيانات حسب اللغة
    const articles = result.rows.map(article => ({
      ...article,
      title: lang === 'en' && article.title_en ? article.title_en : article.title,
      description: lang === 'en' && article.description_en ? article.description_en : article.description
    }));
    
    res.json(articles);
  } catch (error) {
    console.error('خطأ في جلب المقالات:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

app.get('/api/articles/:slug', async (req, res) => {
  try {
    const { slug } = req.params;
    const lang = req.language || req.session?.language || DEFAULT_LANGUAGE;
    
    const result = await executeQuery(
      'SELECT * FROM articles WHERE slug = $1 AND is_published = true',
      [slug]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'المقال غير موجود' });
    }
    
    const article = result.rows[0];
    
    // تنسيق البيانات حسب اللغة
    if (lang === 'en') {
      article.title = article.title_en || article.title;
      article.content = article.content_en || article.content;
      article.description = article.description_en || article.description;
    }
    
    res.json(article);
  } catch (error) {
    console.error('خطأ في جلب المقال:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// API لتغيير اللغة
app.post('/api/change-language', (req, res) => {
  try {
    const { language } = req.body;
    
    if (!SUPPORTED_LANGUAGES.includes(language)) {
      return res.status(400).json({ error: 'اللغة غير مدعومة' });
    }
    
    req.session.language = language;
    res.json({ 
      success: true, 
      message: `تم تغيير اللغة إلى ${language === 'ar' ? 'العربية' : 'English'}`,
      language 
    });
  } catch (error) {
    console.error('خطأ في تغيير اللغة:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// API لجلب اللغة الحالية
app.get('/api/current-language', (req, res) => {
  try {
    const currentLanguage = req.session?.language || req.language || DEFAULT_LANGUAGE;
    res.json({ 
      language: currentLanguage,
      supportedLanguages: SUPPORTED_LANGUAGES
    });
  } catch (error) {
    console.error('خطأ في جلب اللغة الحالية:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// API لجلب المقالات حسب اللغة
app.get('/api/articles-by-language/:language', async (req, res) => {
  try {
    const { language } = req.params;
    const { category, limit = 10 } = req.query;
    
    if (!SUPPORTED_LANGUAGES.includes(language)) {
      return res.status(400).json({ error: 'اللغة غير مدعومة' });
    }
    
    let query = 'SELECT id, title, title_en, slug, description, description_en, image_url, thumbnail_url, author, published_at, category, language FROM articles WHERE is_published = true';
    let params = [];
    let paramIndex = 1;
    
    // إضافة فلتر اللغة
    query += ` AND (language = $${paramIndex} OR (language IS NULL AND $${paramIndex} = 'ar'))`;
    params.push(language);
    paramIndex++;
    
    // إضافة فلتر التصنيف
    if (category) {
      query += ` AND category = $${paramIndex}`;
      params.push(category);
      paramIndex++;
    }
    
    query += ' ORDER BY published_at DESC';
    
    // إضافة حد للمقالات
    if (limit) {
      query += ` LIMIT $${paramIndex}`;
      params.push(parseInt(limit));
    }
    
    const result = await executeQuery(query, params);
    
    // تنسيق البيانات حسب اللغة
    const articles = result.rows.map(article => {
      const isEnglish = language === 'en';
      return {
        ...article,
        title: isEnglish ? (article.title_en || article.title) : (article.title || article.title_en),
        description: isEnglish ? (article.description_en || article.description) : (article.description || article.description_en)
      };
    });
    
    res.json(articles);
  } catch (error) {
    console.error('خطأ في جلب المقالات حسب اللغة:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// تسجيل الدخول للوحة التحكم
app.post('/api/login', async (req, res) => {
  try {
    const { username, password } = req.body;
    
    if (username === process.env.ADMIN_USERNAME && 
        password === process.env.ADMIN_PASSWORD) {
      req.session.isAuthenticated = true;
      req.session.username = username;
      res.json({ success: true, message: 'تم تسجيل الدخول بنجاح' });
    } else {
      res.status(401).json({ error: 'اسم المستخدم أو كلمة المرور غير صحيحة' });
    }
  } catch (error) {
    console.error('خطأ في تسجيل الدخول:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// تسجيل الخروج
app.post('/api/logout', (req, res) => {
  req.session.destroy();
  res.json({ success: true, message: 'تم تسجيل الخروج بنجاح' });
});

// API محمي للمقالات (للوحة التحكم)
app.get('/api/admin/articles', requireAuth, async (req, res) => {
  try {
    const result = await executeQuery('SELECT * FROM articles ORDER BY published_at DESC');
    res.json(result.rows);
  } catch (error) {
    console.error('خطأ في جلب المقالات:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// تحديث API إضافة المقال
app.post('/api/admin/articles', requireAuth, async (req, res) => {
  try {
    const { 
      title, 
      title_en, 
      slug, 
      content, 
      content_en, 
      description, 
      description_en, 
      meta_title, 
      meta_description, 
      meta_keywords, 
      image_url, 
      thumbnail_url, 
      category,
      language = 'ar'
    } = req.body;
    
    const result = await executeQuery(
      `INSERT INTO articles (title, title_en, slug, content, content_en, description, description_en, meta_title, meta_description, meta_keywords, image_url, thumbnail_url, category, language) 
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
      [title, title_en, slug, content, content_en, description, description_en, meta_title, meta_description, meta_keywords, image_url, thumbnail_url, category, language]
    );
    
    const newArticle = result.rows[0];
    
    // إنشاء ملف HTML للمقال الجديد
    try {
      if (newArticle.is_published) {
        await generateArticleHTML(newArticle);
        // إنشاء الصفحة الرئيسية أيضاً
        await generateIndexHTML();
      }
    } catch (htmlError) {
      console.error('خطأ في إنشاء ملف HTML للمقال:', htmlError);
      // لا نريد أن نفشل في إضافة المقال إذا فشل إنشاء HTML
      // سنستمر ونرجع المقال المضاف
    }
    
    res.json(newArticle);
  } catch (error) {
    console.error('خطأ في إضافة المقال:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// تحديث API تحديث المقال
app.put('/api/admin/articles/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { 
      title, 
      title_en, 
      slug, 
      content, 
      content_en, 
      description, 
      description_en, 
      meta_title, 
      meta_description, 
      meta_keywords, 
      image_url, 
      thumbnail_url, 
      category, 
      is_published,
      language = 'ar'
    } = req.body;
    
    // جلب المقال الحالي لمعرفة الـ slug القديم
    const currentArticle = await executeQuery('SELECT slug FROM articles WHERE id = $1', [id]);
    const oldSlug = currentArticle.rows[0]?.slug;
    
    const result = await executeQuery(
      `UPDATE articles SET title = $1, title_en = $2, slug = $3, content = $4, content_en = $5, 
       description = $6, description_en = $7, meta_title = $8, meta_description = $9, meta_keywords = $10,
       image_url = $11, thumbnail_url = $12, category = $13, is_published = $14, language = $15, 
       updated_at = CURRENT_TIMESTAMP WHERE id = $16 RETURNING *`,
      [title, title_en, slug, content, content_en, description, description_en, meta_title, meta_description, meta_keywords, image_url, thumbnail_url, category, is_published, language, id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'المقال غير موجود' });
    }
    
    const updatedArticle = result.rows[0];
    updatedArticle.old_slug = oldSlug;
    
    // تحديث ملف HTML للمقال
    if (is_published) {
      await updateArticleHTML(updatedArticle);
    } else {
      // حذف الملف إذا تم إلغاء النشر
      await deleteArticleHTML(updatedArticle.slug);
    }
    
    // إنشاء الصفحة الرئيسية
    await generateIndexHTML();
    
    res.json(updatedArticle);
  } catch (error) {
    console.error('خطأ في تحديث المقال:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// تحديث API حذف المقال
app.delete('/api/admin/articles/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    
    // جلب المقال قبل الحذف لمعرفة الـ slug
    const article = await executeQuery('SELECT slug FROM articles WHERE id = $1', [id]);
    const slug = article.rows[0]?.slug;
    
    const result = await executeQuery('DELETE FROM articles WHERE id = $1 RETURNING *', [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'المقال غير موجود' });
    }
    
    // حذف ملف HTML للمقال
    if (slug) {
      await deleteArticleHTML(slug);
    }
    
    // إنشاء الصفحة الرئيسية
    await generateIndexHTML();
    
    res.json({ success: true, message: 'تم حذف المقال بنجاح' });
  } catch (error) {
    console.error('خطأ في حذف المقال:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// API لإعدادات الموقع
app.get('/api/settings', async (req, res) => {
  try {
    const result = await executeQuery('SELECT * FROM site_settings');
    const settings = {};
    result.rows.forEach(row => {
      settings[row.setting_key] = row.setting_value;
    });
    res.json(settings);
  } catch (error) {
    console.error('خطأ في جلب إعدادات الموقع:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

app.put('/api/admin/settings', requireAuth, async (req, res) => {
  try {
    const settings = req.body;
    
    for (const [key, value] of Object.entries(settings)) {
      await executeQuery(
        'INSERT INTO site_settings (setting_key, setting_value) VALUES ($1, $2) ON CONFLICT (setting_key) DO UPDATE SET setting_value = $2, updated_at = CURRENT_TIMESTAMP',
        [key, value]
      );
    }
    
    // إعادة إنشاء جميع الملفات الثابتة لتطبيق الإعدادات الجديدة
    try {
      // إعادة إنشاء الصفحة الرئيسية
      await generateIndexHTML();
      
      // إعادة إنشاء جميع المقالات المنشورة
      const result = await executeQuery('SELECT * FROM articles WHERE is_published = true');
      const articles = result.rows;
      
      for (const article of articles) {
        await generateArticleHTML(article);
      }
      
      console.log(`✅ تم إعادة إنشاء ${articles.length} مقال وملف الصفحة الرئيسية`);
    } catch (htmlError) {
      console.error('خطأ في إعادة إنشاء الملفات الثابتة:', htmlError);
      // لا نريد أن نفشل في حفظ الإعدادات إذا فشل إنشاء HTML
    }
    
    res.json({ success: true, message: 'تم تحديث الإعدادات وإعادة إنشاء الملفات بنجاح' });
  } catch (error) {
    console.error('خطأ في تحديث إعدادات الموقع:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// API للإعلانات
app.get('/api/ads', async (req, res) => {
  try {
    const { position } = req.query;
    let query = 'SELECT * FROM advertisements WHERE is_active = true';
    let params = [];
    
    if (position) {
      query += ' AND position = $1';
      params.push(position);
    }
    
    const result = await executeQuery(query, params);
    res.json(result.rows);
  } catch (error) {
    console.error('خطأ في جلب الإعلانات:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

app.get('/api/admin/ads', requireAuth, async (req, res) => {
  try {
    const result = await executeQuery('SELECT * FROM advertisements ORDER BY created_at DESC');
    res.json(result.rows);
  } catch (error) {
    console.error('خطأ في جلب الإعلانات:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

app.post('/api/admin/ads', requireAuth, async (req, res) => {
  try {
    const { name, ad_code, position, is_active = true } = req.body;
    
    const result = await executeQuery(
      'INSERT INTO advertisements (name, ad_code, position, is_active) VALUES ($1, $2, $3, $4) RETURNING *',
      [name, ad_code, position, is_active]
    );
    
    res.json(result.rows[0]);
  } catch (error) {
    console.error('خطأ في إضافة الإعلان:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

app.put('/api/admin/ads/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    const { name, ad_code, position, is_active } = req.body;
    
    const result = await executeQuery(
      'UPDATE advertisements SET name = $1, ad_code = $2, position = $3, is_active = $4, updated_at = CURRENT_TIMESTAMP WHERE id = $5 RETURNING *',
      [name, ad_code, position, is_active, id]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'الإعلان غير موجود' });
    }
    
    res.json(result.rows[0]);
  } catch (error) {
    console.error('خطأ في تحديث الإعلان:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

app.delete('/api/admin/ads/:id', requireAuth, async (req, res) => {
  try {
    const { id } = req.params;
    
    const result = await executeQuery('DELETE FROM advertisements WHERE id = $1 RETURNING *', [id]);
    
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'الإعلان غير موجود' });
    }
    
    res.json({ success: true, message: 'تم حذف الإعلان بنجاح' });
  } catch (error) {
    console.error('خطأ في حذف الإعلان:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// الصفحة الرئيسية
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

// صفحة المقال
app.get('/article', (req, res) => {
  res.sendFile(path.join(__dirname, 'article.html'));
});

// لوحة التحكم
app.get('/admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'admin/index.html'));
});

// صفحة اختبار الإدارة
app.get('/test-admin', (req, res) => {
  res.sendFile(path.join(__dirname, 'test-admin.html'));
});

// الصفحات الأخرى
app.get('/pages/:page', (req, res) => {
  const page = req.params.page;
  res.sendFile(path.join(__dirname, `pages/${page}.html`));
});

app.get('/pages/news/index', (req, res) => {
  res.sendFile(path.join(__dirname, 'pages/news/index.html'));
});

// إضافة route لملفات المقالات
app.get('/articles/:slug.html', async (req, res) => {
  const { slug } = req.params;
  const filePath = path.join(__dirname, 'articles', `${slug}.html`);
  
  console.log(`🔍 البحث عن ملف: ${filePath}`);
  
  if (fs.existsSync(filePath)) {
    console.log(`✅ تم العثور على الملف: ${filePath}`);
    
    // تتبع زيارة المقال
    try {
      const articleResult = await executeQuery('SELECT title FROM articles WHERE slug = $1', [slug]);
      if (articleResult.rows.length > 0) {
        const title = articleResult.rows[0].title;
        await trackPageVisit(`/articles/${slug}.html`, 'article', title, req);
      }
    } catch (error) {
      console.error('خطأ في تتبع زيارة المقال:', error);
    }
    
    res.sendFile(filePath);
  } else {
    console.log(`❌ الملف غير موجود: ${filePath}`);
    res.status(404).send(`
      <html dir="rtl">
        <head><title>المقال غير موجود</title></head>
        <body>
          <h1>المقال غير موجود</h1>
          <p>عذراً، المقال المطلوب غير موجود.</p>
          <a href="/">العودة للرئيسية</a>
        </body>
      </html>
    `);
  }
});

// إضافة route للمقالات بدون .html
app.get('/articles/:slug', (req, res) => {
  const { slug } = req.params;
  const filePath = path.join(__dirname, 'articles', `${slug}.html`);
  
  if (fs.existsSync(filePath)) {
    res.sendFile(filePath);
  } else {
    res.redirect(`/articles/${slug}.html`);
  }
});

// إضافة route للصفحة الرئيسية مع تتبع الزيارات
app.get('/', async (req, res) => {
  try {
    // تتبع زيارة الصفحة الرئيسية
    await trackPageVisit('/', 'homepage', 'الصفحة الرئيسية', req);
  } catch (error) {
    console.error('خطأ في تتبع زيارة الصفحة الرئيسية:', error);
  }
  
  // إرسال ملف index.html
  const indexPath = path.join(__dirname, 'index.html');
  if (fs.existsSync(indexPath)) {
    res.sendFile(indexPath);
  } else {
    res.status(404).send('الصفحة الرئيسية غير موجودة');
  }
});

// API لإنشاء ملفات HTML لجميع المقالات المنشورة
app.post('/api/admin/generate-all-articles', requireAuth, async (req, res) => {
  try {
    const result = await executeQuery('SELECT * FROM articles WHERE is_published = true');
    const articles = result.rows;
    
    let successCount = 0;
    let errorCount = 0;
    
    for (const article of articles) {
      try {
        await generateArticleHTML(article);
        successCount++;
      } catch (error) {
        console.error(`خطأ في إنشاء ملف للمقال ${article.slug}:`, error);
        errorCount++;
      }
    }
    
    // إنشاء الصفحة الرئيسية أيضاً
    await generateIndexHTML();
    
    res.json({ 
      success: true, 
      message: `تم إنشاء ${successCount} ملف بنجاح، ${errorCount} أخطاء، وتم إنشاء الصفحة الرئيسية`,
      successCount,
      errorCount
    });
  } catch (error) {
    console.error('خطأ في إنشاء ملفات المقالات:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// API لإنشاء الصفحة الرئيسية
app.post('/api/admin/generate-index', requireAuth, async (req, res) => {
  try {
    await generateIndexHTML();
    res.json({ 
      success: true, 
      message: 'تم إنشاء الصفحة الرئيسية بنجاح'
    });
  } catch (error) {
    console.error('خطأ في إنشاء الصفحة الرئيسية:', error);
    res.status(500).json({ error: 'خطأ في الخادم' });
  }
});

// API لجلب إحصائيات الموقع
app.get('/api/admin/statistics', requireAuth, async (req, res) => {
  try {
    const statistics = await getSiteStatistics();
    res.json(statistics);
  } catch (error) {
    console.error('خطأ في جلب الإحصائيات:', error);
    res.status(500).json({ error: 'خطأ في جلب الإحصائيات' });
  }
});

// Middleware للتعامل مع الأخطاء
app.use((err, req, res, next) => {
  console.error('خطأ في الخادم:', err);
  res.status(500).json({ 
    error: 'خطأ في الخادم',
    message: process.env.NODE_ENV === 'development' ? err.message : 'حدث خطأ غير متوقع'
  });
});

// Middleware للتعامل مع الصفحات غير الموجودة
app.use((req, res) => {
  res.status(404).json({ 
    error: 'الصفحة غير موجودة',
    message: 'عذراً، الصفحة المطلوبة غير موجودة'
  });
});

// تشغيل الخادم
app.listen(PORT, () => {
  console.log(`🚀 الخادم يعمل على المنفذ ${PORT}`);
  console.log(`📱 الموقع متاح على: http://localhost:${PORT}`);
  console.log(`🔧 لوحة التحكم: http://localhost:${PORT}/admin`);
  console.log(`🌐 اللغات المدعومة: ${SUPPORTED_LANGUAGES.join(', ')}`);
});

// إغلاق الاتصال بقاعدة البيانات عند إغلاق التطبيق
process.on('SIGINT', async () => {
  await pool.end();
  process.exit(0);
}); 