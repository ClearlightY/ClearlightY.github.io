const fs = require('fs');
const path = require('path');
const frontMatter = require('hexo-front-matter');

const DEFAULT_SOURCE_DIR = path.join('source', 'recipes', 'data');
const DATA_ROUTE = 'recipes/data.json';

const INGREDIENT_FAMILIES = {
  '\u51b0\u7cd6': '\u7cd6',
  '\u4f4e\u7b4b\u9762\u7c89': '\u9762\u7c89',
  '\u7ea2\u8336': '\u8336\u53f6',
  '\u9e21\u80f8\u8089': '\u9e21\u8089',
  '\u9e21\u817f': '\u9e21\u8089',
  '\u4e94\u82b1\u8089': '\u732a\u8089',
  '\u732a\u8089\u672b': '\u732a\u8089',
  '\u9984\u9968\u76ae': '\u9762\u7c89',
  '\u6625\u5377\u76ae': '\u9762\u7c89'
};

const CATEGORY_ACCENTS = {
  '\u5bb6\u5e38\u83dc': '#667b68',
  '\u4e3b\u98df': '#9a7655',
  '\u6c64\u7fb9': '#6f8c91',
  '\u5c0f\u5403': '#b76545',
  '\u70d8\u7119': '#a97968',
  '\u996e\u54c1': '#718b7b',
  '\u5176\u4ed6': '#7b817d'
};

let cachedRecipesBuild = null;

function escapeHtml(value) {
  return String(value || '').replace(/[&<>'"]/g, ch => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[ch]));
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function renderSsrRecipeCard(recipe) {
  const ingredients = (recipe.ingredients || []).slice(0, 3);
  const accent = /^#[0-9a-f]{6}$/i.test(recipe.accent || '')
    ? recipe.accent
    : (CATEGORY_ACCENTS[recipe.category] || CATEGORY_ACCENTS['\u5176\u4ed6']);
  const iconChar = (recipe.category || '\u98df').slice(0, 1) || '\u98df';
  const ingHtml = ingredients
    .map(item => `<span class="card-ingredient">${escapeHtml(item.name)}</span>`)
    .join('') + (recipe.ingredients.length > 3 ? `<span class="more-ingredients">+${recipe.ingredients.length - 3}</span>` : '');

  return `<article class="recipe-card" tabindex="0" role="link" data-recipe="${escapeHtml(recipe.slug)}" aria-label="\u67e5\u770b${escapeHtml(recipe.name)}">` +
    `<div class="recipe-card-visual" style="--recipe-accent:${accent}" aria-hidden="true"><span>${escapeHtml(iconChar)}</span></div>` +
    `<div class="recipe-card-body"><div class="recipe-card-top"><div><h2>${escapeHtml(recipe.name)}</h2><p>${escapeHtml(recipe.description)}</p></div>` +
    (recipe.favorite ? '<span class="favorite-badge">\u5e38\u505a</span>' : '') +
    `</div><div class="recipe-meta"><span>${escapeHtml(recipe.category)}</span><span>${escapeHtml(recipe.difficulty)}</span><span>${escapeHtml(recipe.time)} \u5206\u949f</span><span>${escapeHtml(recipe.servings)} \u4eba\u4efd</span></div>` +
    `<div class="recipe-card-footer"><div class="card-ingredients">${ingHtml}</div><span class="recipe-card-arrow">\u2192</span></div></div></article>`;
}

function resolveSourceDir(hexo, sourceDir) {
  const value = String(sourceDir || '').trim();
  if (!value) return path.join(hexo.base_dir, DEFAULT_SOURCE_DIR);
  if (path.isAbsolute(value)) return value;
  return path.join(hexo.base_dir, value);
}

function stringValue(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback || '';
  return String(value).trim();
}

function stringList(value) {
  if (Array.isArray(value)) return value.map(item => stringValue(item)).filter(Boolean);
  if (!value) return [];
  return String(value).split(/[，,]/).map(item => item.trim()).filter(Boolean);
}

function dateValue(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  return stringValue(value);
}

function booleanValue(value) {
  if (typeof value === 'boolean') return value;
  return /^(?:true|yes|1)$/i.test(stringValue(value));
}

function sectionKey(title) {
  const value = stringValue(title).replace(/\s+/g, '');
  const mapping = {
    '\u98df\u6750': 'ingredients',
    '\u98df\u6750\u6e05\u5355': 'ingredients',
    '\u5236\u4f5c\u6b65\u9aa4': 'steps',
    '\u6b65\u9aa4': 'steps',
    '\u6ce8\u610f\u4e8b\u9879': 'notes',
    '\u5907\u6ce8': 'notes',
    '\u4e0b\u53a8\u8bb0\u5f55': 'logs',
    '\u5236\u4f5c\u8bb0\u5f55': 'logs'
  };
  return mapping[value] || '';
}

function splitCells(value) {
  return String(value || '').split('|').map(item => item.trim());
}

function durationSeconds(value) {
  const text = stringValue(value);
  const minutes = text.match(/(\d+(?:\.\d+)?)\s*分钟/);
  if (minutes) return Math.max(1, Math.round(Number(minutes[1]) * 60));
  const seconds = text.match(/(\d+(?:\.\d+)?)\s*秒/);
  return seconds ? Math.max(1, Math.round(Number(seconds[1]))) : 0;
}

function parseRecipeBody(body) {
  const result = { ingredients: [], steps: [], notes: [], logs: [] };
  const lines = String(body || '').split(/\r?\n/);
  let section = '';
  let currentStep = null;

  for (const rawLine of lines) {
    const heading = rawLine.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      section = sectionKey(heading[1]);
      currentStep = null;
      continue;
    }

    const line = rawLine.trim();
    if (!line || !section) continue;

    if (section === 'ingredients') {
      const match = line.match(/^[-*]\s+(.+)$/);
      if (!match) continue;
      const cells = splitCells(match[1]);
      if (cells[0]) {
        result.ingredients.push({
          name: cells[0],
          amount: cells[1] || '\u9002\u91cf',
          prep: cells.slice(2).join(' | ')
        });
      }
      continue;
    }

    if (section === 'steps') {
      const stepMatch = line.match(/^\d+[.)]\s+(?:\*\*(.+?)\*\*|([^\uff1a:]+))[\uff1a:]\s*(.+)$/);
      if (stepMatch) {
        currentStep = { title: stringValue(stepMatch[1] || stepMatch[2]), text: stringValue(stepMatch[3]), tip: '', timer: 0 };
        result.steps.push(currentStep);
        continue;
      }
      const tipMatch = line.match(/^(?:[-*]\s*)?(?:\u63d0\u793a|\u6ce8\u610f)[\uff1a:]\s*(.+)$/);
      if (tipMatch && currentStep) {
        currentStep.tip = stringValue(tipMatch[1]);
        continue;
      }
      const timerMatch = line.match(/^(?:[-*]\s*)?计时[：:]\s*(.+)$/);
      if (timerMatch && currentStep) {
        currentStep.timer = durationSeconds(timerMatch[1]);
        continue;
      }
      if (currentStep && !/^[-*]\s+/.test(line)) currentStep.text += ` ${line}`;
      continue;
    }

    if (section === 'notes') {
      const match = line.match(/^[-*]\s+(.+)$/);
      if (match) result.notes.push(stringValue(match[1]));
      continue;
    }

    if (section === 'logs') {
      const match = line.match(/^[-*]\s+(.+)$/);
      if (!match) continue;
      const cells = splitCells(match[1]);
      if (cells[0]) {
        result.logs.push({
          date: cells[0],
          rating: Math.max(0, Math.min(5, Number(cells[1]) || 0)),
          note: cells.slice(2).join(' | ')
        });
      }
    }
  }

  return result;
}

function parseRecipeFile(filePath) {
  // Pages CMS may save Markdown with CRLF. hexo-front-matter 3.x only
  // recognizes the opening delimiter reliably after normalizing line endings.
  const raw = fs.readFileSync(filePath, 'utf8').replace(/\r\n?/g, '\n');
  const parsed = frontMatter.parse(raw);
  const body = parseRecipeBody(parsed._content);
  const slug = stringValue(parsed.slug, path.basename(filePath, path.extname(filePath)));
  const tags = stringList(parsed.tags);
  const favorite = parsed.favorite === undefined ? tags.includes('\u5e38\u505a') : booleanValue(parsed.favorite);

  return {
    slug,
    name: stringValue(parsed.name || parsed.title),
    description: stringValue(parsed.description),
    category: stringValue(parsed.category, '\u5176\u4ed6'),
    tags,
    time: Math.max(0, Number(parsed.time) || 0),
    difficulty: stringValue(parsed.difficulty, '\u7b80\u5355'),
    servings: Math.max(1, Number(parsed.servings) || 1),
    favorite,
    updated: dateValue(parsed.updated),
    aliases: stringList(parsed.aliases),
    cover: stringValue(parsed.cover),
    accent: stringValue(parsed.accent),
    ingredients: body.ingredients,
    steps: body.steps,
    notes: body.notes,
    logs: body.logs,
    source: path.basename(filePath)
  };
}

function loadRecipes(hexo) {
  if (cachedRecipesBuild) return cachedRecipesBuild;
  const cfg = (hexo.config && hexo.config.recipes_page) || {};
  const sourceDir = resolveSourceDir(hexo, cfg.source_dir);
  if (!fs.existsSync(sourceDir)) {
    cachedRecipesBuild = { recipes: [], sourceDir };
    return cachedRecipesBuild;
  }

  const files = fs.readdirSync(sourceDir)
    .filter(name => !name.startsWith('_') && name.toLowerCase().endsWith('.md'))
    .sort()
    .map(name => path.join(sourceDir, name));

  const recipes = [];
  const slugs = new Map();
  for (const filePath of files) {
    const recipe = parseRecipeFile(filePath);
    if (!recipe.name) {
      hexo.log.warn(`[recipes] Skip ${path.basename(filePath)}: missing name/title.`);
      continue;
    }
    if (!recipe.slug) {
      hexo.log.warn(`[recipes] Skip ${path.basename(filePath)}: missing slug.`);
      continue;
    }
    if (slugs.has(recipe.slug)) {
      throw new Error(`[recipes] Duplicate slug "${recipe.slug}" in ${slugs.get(recipe.slug)} and ${path.basename(filePath)}.`);
    }
    slugs.set(recipe.slug, path.basename(filePath));
    if (!recipe.ingredients.length) hexo.log.warn(`[recipes] ${recipe.source} has no ingredients.`);
    if (!recipe.steps.length) hexo.log.warn(`[recipes] ${recipe.source} has no steps.`);
    recipes.push(recipe);
  }

  recipes.sort((a, b) => {
    const updatedDiff = (b.updated || '').localeCompare(a.updated || '');
    return updatedDiff || a.name.localeCompare(b.name, 'zh-CN');
  });
  cachedRecipesBuild = { recipes, sourceDir };
  return cachedRecipesBuild;
}

hexo.extend.filter.register('before_generate', function() {
  cachedRecipesBuild = null;
});

hexo.extend.filter.register('after_generate', function() {
  cachedRecipesBuild = null;
});

hexo.extend.generator.register('recipes-data', function() {
  const { recipes, sourceDir } = loadRecipes(this);
  this.log.info(`[recipes] Loaded ${recipes.length} Markdown recipes from ${sourceDir}`);
  return {
    path: DATA_ROUTE,
    data: JSON.stringify({ recipes }, null, 2)
  };
});

hexo.extend.filter.register('after_render:html', function(str, data) {
  const pagePath = String((data && data.path) || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (pagePath !== 'recipes/index.html' || !str || str.includes('id="recipes-boot-data"')) {
    return str;
  }
  const { recipes } = loadRecipes(hexo);
  if (!recipes.length) return str;

  const validRecipes = recipes.filter(r => r.slug && r.ingredients.length && r.steps.length);
  const ingredientSet = new Set();
  for (const r of validRecipes) {
    for (const ing of r.ingredients) {
      ingredientSet.add(INGREDIENT_FAMILIES[ing.name] || ing.name);
    }
  }
  const latestUpdate = validRecipes.map(r => r.updated).filter(Boolean).sort().reverse()[0] || '\u2014';
  const ssrCardsHtml = validRecipes.slice(0, 12).map(renderSsrRecipeCard).join('\n');
  const bootScript = `<script id="recipes-boot-data" type="application/json">${safeJsonForScript({ recipes: validRecipes })}</script>`;
  const seoListLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'My Kitchen \u00b7 \u4e2a\u4eba\u98df\u8c31\u5e93',
    numberOfItems: validRecipes.length,
    itemListElement: validRecipes.map((r, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: r.name,
      url: `https://clearlight.com.cn/recipes/?recipe=${encodeURIComponent(r.slug)}`
    }))
  };
  const seoScript = `<script type="application/ld+json">${safeJsonForScript(seoListLd)}</script>`;

  let out = str;
  if (/<body(?![^>]*recipes-page)([^>]*)>/i.test(out)) {
    out = out.replace(/<body([^>]*)>/i, (m, attrs) => {
      if (/class=["'][^"']*["']/i.test(attrs)) {
        return `<body${attrs.replace(/class=(["'])([^"']*)\1/i, 'class=$1$2 recipes-page$1')}>`;
      }
      return `<body class="recipes-page"${attrs}>`;
    });
  }
  out = out.replace(/(<strong id="recipe-total">)0(<\/strong>)/, `$1${validRecipes.length}$2`);
  out = out.replace(/(<strong id="ingredient-total">)0(<\/strong>)/, `$1${ingredientSet.size}$2`);
  out = out.replace(/(<strong id="latest-update">)\u2014(<\/strong>)/, `$1${escapeHtml(latestUpdate)}$2`);
  out = out.replace(/(<strong id="result-count">)0(<\/strong>)/, `$1${validRecipes.length}$2`);
  out = out.replace(
    /<p class="recipe-loading">[\s\S]*?<\/p>/,
    ssrCardsHtml
  );
  out = out.replace(
    /(<div id="recipe-toast"[^>]*><\/div>\s*<\/div>)/,
    `${bootScript}\n${seoScript}\n$1`
  );
  return out;
});
