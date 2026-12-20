import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUT_PATH = path.join(PROJECT_ROOT, 'public', 'data', 'poe2-weapons.json');
const REPOE_BASE_URL = 'https://repoe-fork.github.io/poe2/';
const POE2DB_TW_BASE = 'https://poe2db.tw/tw/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// Reuse the local prototype cache if present to avoid redundant downloads.
const PROTO_CACHE_DIR =
  'C:\\Users\\user\\.gemini\\antigravity\\brain\\a55fcd91-9f78-4c57-8632-cd9665ff0e59\\scratch\\proto-poe2-craft\\cache';

const WEAPON_CLASS_DEFS = [
  { id: 'Bow', nameZh: '弓', slug: 'Bows' },
  { id: 'Crossbow', nameZh: '十字弓', slug: 'Crossbows' },
  { id: 'Wand', nameZh: '法杖', slug: 'Wands' },
  { id: 'Staff', nameZh: '長杖', slug: 'Staves' },
  { id: 'Warstaff', nameZh: '細杖', slug: 'Quarterstaves' },
  { id: 'One Hand Mace', nameZh: '單手錘', slug: 'One_Hand_Maces' },
  { id: 'Two Hand Mace', nameZh: '雙手錘', slug: 'Two_Hand_Maces' },
  { id: 'One Hand Sword', nameZh: '單手劍', slug: 'One_Hand_Swords' },
  { id: 'Two Hand Sword', nameZh: '雙手劍', slug: 'Two_Hand_Swords' },
  { id: 'One Hand Axe', nameZh: '單手斧', slug: 'One_Hand_Axes' },
  { id: 'Two Hand Axe', nameZh: '雙手斧', slug: 'Two_Hand_Axes' },
  { id: 'Spear', nameZh: '長矛', slug: 'Spears' },
  { id: 'Dagger', nameZh: '匕首', slug: 'Daggers' },
  { id: 'Claw', nameZh: '爪', slug: 'Claws' },
  { id: 'Flail', nameZh: '鏈錘', slug: 'Flails' },
  { id: 'Sceptre', nameZh: '權杖', slug: 'Sceptres' },
];

const WEAPON_CLASSES = WEAPON_CLASS_DEFS.map((c) => c.id);
const WEAPON_CLASS_SET = new Set(WEAPON_CLASSES);

const CURATED_GROUP_LABELS_ZH = {
  IncreasedAccuracy: '命中值',
  IncreasedMana: '最大魔力',
  ManaRegeneration: '魔力回復率',
  LocalAttributeRequirements: '能力需求降低',
  LifeGainedFromEnemyDeath: '擊殺獲得生命',
  ManaGainedFromEnemyDeath: '擊殺獲得魔力',
  LifeGainPerTarget: '擊中獲得生命',
  LightRadiusAndAccuracy: '照亮範圍與命中',
  LightRadiusAndManaRegeneration: '照亮與回魔',
  Dexterity: '敏捷',
  Strength: '力量',
  Intelligence: '智慧',
  LifeLeech: '物理生命偷取',
  ManaLeech: '物理魔力偷取',
  IgniteChanceIncrease: '點燃機率',
  FireDamage: '火焰點傷',
  ColdDamage: '冰冷點傷',
  LightningDamage: '閃電點傷',
  ChaosDamage: '混沌點傷',
  PhysicalDamage: '物理點傷',
  LocalPhysicalDamagePercent: '物理傷害 %',
  LocalIncreasedPhysicalDamagePercentAndAccuracyRating: '物理傷害 % / 命中',
  IncreasedWeaponElementalDamagePercent: '武器元素傷害 %',
  WeaponCasterDamagePrefix: '法術傷害 %',
  SpellDamageAndMana: '法術傷害 / 魔力',
  IncreasedAttackSpeed: '攻擊速度',
  IncreasedCastSpeed: '施放速度',
  CriticalStrikeChanceIncrease: '暴擊率',
  SpellCriticalStrikeChanceIncrease: '法術暴擊率',
  CriticalStrikeMultiplier: '暴擊傷害加成',
  AilmentEffect: '異常狀態效果',
  CurseEffectiveness: '詛咒效果',
  ExposureEffect: '暴露效果',
  MovementVelocityPenalty: '移動速度減懲',
  AdditionalChargeChance: '額外充能機率',
  ElementalInfusion: '元素灌注',
  SpellsFire2AdditionalProjectileChance: '法術額外投射物',
  LightningResistancePenetration: '閃電抗性穿透',
  FireResistancePenetration: '火焰抗性穿透',
  ColdResistancePenetration: '冰冷抗性穿透',
  IncreaseSocketedGemLevel: '技能等級',
  AdditionalArrows: '額外箭矢',
  ChanceToBlind: '致盲機率',
  ChanceToBleed: '流血機率',
  ChanceToPoison: '中毒機率',
  StunDurationIncrease: '暈眩持續時間',
  StunThresholdReduction: '暈眩門檻降低',
  GainAsExtraFire: '獲得額外火焰傷害',
  GainAsExtraCold: '獲得額外冰冷傷害',
  GainAsExtraLightning: '獲得額外閃電傷害',
  GainAsExtraChaos: '獲得額外混沌傷害',
  IncreasedFireDamage: '火焰傷害 %',
  IncreasedColdDamage: '冰冷傷害 %',
  IncreasedLightningDamage: '閃電傷害 %',
  IncreasedSpellDamage: '法術傷害 %',
  ChanceToPierce: '穿透機率',
  ProjectileSpeed: '投射物速度',
  Spirit: '精魂',
  ManaCostEfficiency: '魔力消耗效率',
  ItemRarity: '物品稀有度',
  OnslaughtOnKill: '擊殺獲得猛攻',
  MinionDamage: '召喚物傷害',
  MinionLife: '召喚物生命',
  AlliesDamage: '友軍傷害',
  AlliesAttackSpeed: '友軍攻擊速度',
  AlliesCastSpeed: '友軍施放速度',
  AlliesCriticalStrikeChance: '友軍暴擊率',
  PresenceAreaOfEffect: '存在範圍效果',
};

function ddsToWebp(ddsPath) {
  if (!ddsPath || typeof ddsPath !== 'string') return '';
  return ddsPath.replace(/\.dds$/i, '.webp').replace(/^\/+/, '');
}

function toSlug(name) {
  return String(name || '')
    .trim()
    .replace(/\s+/g, '_');
}

function normKey(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function stripHtml(html) {
  if (!html) return '';
  return String(html)
    .replace(/<span class="ndash">[^<]*<\/span>/g, '–')
    .replace(/<br\s*\/?>/gi, ' / ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/抺/g, '抹')
    .replace(/\s+/g, ' ')
    .trim();
}

// Direct official TW fallbacks for the 9 crossbow/dagger mods absent from PoE2DB's ModsView tab
const MANUAL_MOD_ZH_FALLBACKS = {
  AbyssModDaggerAmanamuSuffixMaximumImpales: { nameZh: '阿姆那姆之', textZh: '你可在目標上施加 +(20–30) 層最大穿刺' },
  GrenadeSkillAdditionalProjectile2: { nameZh: '散射之', textZh: '榴彈技能發射 2 個額外投射物' },
  GrenadeSkillAdditionalProjectile1: { nameZh: '分叉之', textZh: '榴彈技能發射 1 個額外投射物' },
  GrenadeSkillCooldownRecovery6: { nameZh: '裝填之', textZh: '榴彈技能增加 (33–40)% 冷卻恢復速度' },
  GrenadeSkillCooldownRecovery5: { nameZh: '裝填之', textZh: '榴彈技能增加 (27–32)% 冷卻恢復速度' },
  GrenadeSkillCooldownRecovery4: { nameZh: '裝填之', textZh: '榴彈技能增加 (22–26)% 冷卻恢復速度' },
  GrenadeSkillCooldownRecovery3: { nameZh: '裝填之', textZh: '榴彈技能增加 (15–21)% 冷卻恢復速度' },
  GrenadeSkillCooldownRecovery2: { nameZh: '裝填之', textZh: '榴彈技能增加 (9–14)% 冷卻恢復速度' },
  GrenadeSkillCooldownRecovery1: { nameZh: '裝填之', textZh: '榴彈技能增加 (4–8)% 冷卻恢復速度' },
};

function cleanModText(text) {
  if (!text) return '';
  return String(text)
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\n+/g, ' / ')
    .trim();
}

async function fetchText(url, retries = 2) {
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA } });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.text();
    } catch (err) {
      if (i === retries) {
        console.warn(`  [warn] fetch failed: ${url} (${err.message})`);
        return null;
      }
      await new Promise((r) => setTimeout(r, 400 * (i + 1)));
    }
  }
  return null;
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

async function loadRePoEJson(filename) {
  const localPath = path.join(PROTO_CACHE_DIR, filename);
  try {
    const raw = await fs.readFile(localPath, 'utf8');
    if (raw.length > 0) {
      return { data: JSON.parse(raw), source: 'local_cache' };
    }
  } catch {
    // Fall through to live fetch
  }
  const url = `${REPOE_BASE_URL}${filename}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  return { data: await res.json(), source: url };
}

const ELEMENT_ZH = {
  fire: '火焰',
  cold: '冰冷',
  lightning: '閃電',
  chaos: '混沌',
  physical: '物理',
};

function cleanImplicitZh(raw) {
  if (!raw) return undefined;
  const parts = String(raw)
    .split(/\s*\/\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  const out = [];
  const addedDmg = new Map(); // elem -> { min?, max? }

  for (const part of parts) {
    const convMatch = part.match(/^local weapon implicit hidden %\s*base damage is\s*(\w+)\s*\[(\d+)\]/i);
    if (convMatch) {
      const el = ELEMENT_ZH[convMatch[1].toLowerCase()] ?? convMatch[1];
      out.push(`基礎傷害 ${convMatch[2]}% 轉為${el}傷害`);
      continue;
    }
    const addMatch = part.match(/^local weapon implicit hidden added\s*(minimum|maximum)\s*(\w+)\s*damage\s*\[(\d+)\]/i);
    if (addMatch) {
      const bound = addMatch[1].toLowerCase();
      const elem = addMatch[2].toLowerCase();
      const val = Number(addMatch[3]);
      const rec = addedDmg.get(elem) ?? {};
      rec[bound] = val;
      addedDmg.set(elem, rec);
      continue;
    }
    if (/^local weapon implicit hidden/i.test(part)) {
      continue;
    }
    out.push(part);
  }

  for (const [elem, { minimum, maximum }] of addedDmg) {
    const el = ELEMENT_ZH[elem] ?? elem;
    if (minimum !== undefined && maximum !== undefined) {
      out.push(`附加 ${minimum}–${maximum} ${el}傷害`);
    } else if (maximum !== undefined) {
      out.push(`附加最多 ${maximum} ${el}傷害`);
    } else if (minimum !== undefined) {
      out.push(`附加最少 ${minimum} ${el}傷害`);
    }
  }

  return out.length > 0 ? out.join(' / ') : undefined;
}

function parsePoE2DBWeaponPage(html) {
  const baseByNormSlug = new Map();
  const baseByIcon = new Map();
  const modExact = new Map(); // key: `${domain}|${side}|${group}|${level}` -> [{ nameZh, textZh, spawnTags }]
  const modByGroup = new Map(); // key: `${domain}|${side}|${group}` -> [{ level, nameZh, textZh, spawnTags }]

  // 1. Parse base item cards in HTML
  const cardRx =
    /<img[^>]*src="https:\/\/cdn\.poe2db\.tw\/image\/([^"]+\.webp)"[^>]*>\s*<\/a><\/div><div class="flex-grow-1 ms-2"><a class="whiteitem[^"]*"[^>]*href="([^"#?]+)"[^>]*>([^<]+)<\/a>([\s\S]{0,1600}?)(?=<div class="col"|<\/section|<div class="tab-pane|<div class="d-flex mt-|$)/gi;
  let m;
  while ((m = cardRx.exec(html)) !== null) {
    const iconPath = m[1].trim();
    const slug = decodeURIComponent(m[2].trim());
    const nameZh = stripHtml(m[3]);
    const body = m[4];
    const impMatch = body.match(/<div class="implicitMod">([\s\S]*?)<\/div>/i);
    const implicitZh = impMatch ? cleanImplicitZh(stripHtml(impMatch[1])) : undefined;
    const entry = { nameZh, implicitZh, slug, iconPath };
    baseByNormSlug.set(normKey(slug), entry);
    baseByIcon.set(iconPath.toLowerCase(), entry);
  }

  // Fallback anchor pass for any base items whose icon markup differed
  const anchorRx = /<a class="whiteitem[^"]*"[^>]*href="([^"#?]+)"[^>]*>([^<]+)<\/a>/gi;
  while ((m = anchorRx.exec(html)) !== null) {
    const slug = decodeURIComponent(m[1].trim());
    const nk = normKey(slug);
    if (!baseByNormSlug.has(nk)) {
      baseByNormSlug.set(nk, { nameZh: stripHtml(m[2]), slug });
    }
  }

  // 2. Parse embedded ModsView JSON
  const mvMatch = html.match(/new ModsView\((\{[\s\S]*?\})\);\s*\}\);/);
  if (mvMatch) {
    try {
      const mv = JSON.parse(mvMatch[1]);
      const addModList = (list, domain) => {
        if (!Array.isArray(list)) return;
        for (const item of list) {
          const side = item.ModGenerationTypeID === '1' ? 'P' : item.ModGenerationTypeID === '2' ? 'S' : null;
          if (!side) continue;
          const level = Number(item.Level || 0);
          const fams = Array.isArray(item.ModFamilyList) ? item.ModFamilyList : [];
          const nameZh = stripHtml(item.Name || '');
          const textZh = stripHtml(item.str || '');
          const spawnTags = Array.isArray(item.spawn_no) ? item.spawn_no : [];
          if (!textZh && !nameZh) continue;
          for (const fam of fams) {
            const exactKey = `${domain}|${side}|${fam}|${level}`;
            const eArr = modExact.get(exactKey);
            if (eArr) {
              if (!eArr.some((x) => x.textZh === textZh && x.nameZh === nameZh)) {
                eArr.push({ nameZh, textZh, spawnTags });
              }
            } else {
              modExact.set(exactKey, [{ nameZh, textZh, spawnTags }]);
            }
            const gKey = `${domain}|${side}|${fam}`;
            const arr = modByGroup.get(gKey);
            if (arr) {
              if (!arr.some((e) => e.level === level && e.textZh === textZh && e.nameZh === nameZh)) {
                arr.push({ level, nameZh, textZh, spawnTags });
              }
            } else {
              modByGroup.set(gKey, [{ level, nameZh, textZh, spawnTags }]);
            }
          }
        }
      };
      addModList(mv.normal, 'item');
      addModList(mv.desecrated, 'desecrated');
    } catch (err) {
      console.warn(`  [warn] ModsView JSON parse failed: ${err.message}`);
    }
  }

  return { baseByNormSlug, baseByIcon, modExact, modByGroup };
}

const KEYWORD_PAIRS = [
  [/lightning/i, /閃電/],
  [/fire/i, /火焰/],
  [/cold/i, /冰冷/],
  [/chaos/i, /混沌/],
  [/physical/i, /物理/],
  [/projectile/i, /投射物/],
  [/melee/i, /近戰/],
  [/minion/i, /召喚物/],
  [/spell/i, /法術/],
  [/attack/i, /攻擊/],
  [/ulaman/i, /烏拉曼/],
  [/amanamu/i, /阿姆那姆/],
  [/kurgal/i, /柯戈/],
  [/gain.*extra/i, /獲得.*額外/],
  [/penetrat/i, /穿透/],
  [/bleed/i, /流血/],
  [/poison/i, /中毒/],
  [/ignite/i, /點燃/],
  [/blind/i, /致盲/],
  [/chill/i, /冰緩/],
  [/freeze/i, /冰凍/],
  [/shock/i, /感電/],
  [/stun/i, /暈眩/],
  [/critical/i, /暴擊/],
  [/accuracy/i, /命中/],
  [/mana/i, /魔力/],
  [/life/i, /生命/],
  [/spirit/i, /精魂/],
  [/pierce/i, /穿透/],
  [/arrow/i, /箭矢|投射物/],
  [/grenade/i, /榴彈/],
  [/reload/i, /裝填/],
  [/bolt/i, /弩箭/],
];

function pickBestModCandidate(candidates, modId, modText, spawnTags) {
  if (!candidates || candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];
  const src = `${modId} ${modText}`;
  const modTagSet = new Set(spawnTags || []);
  let best = candidates[0];
  let bestScore = -999;
  for (const c of candidates) {
    let score = 0;
    const cTagSet = new Set(c.spawnTags || []);
    for (const t of modTagSet) {
      if (t !== 'default' && cTagSet.has(t)) score += 3;
      if (t.startsWith('no_') && cTagSet.has(t)) score += 10;
    }
    for (const t of cTagSet) {
      if (t.startsWith('no_') && !modTagSet.has(t)) score -= 8;
    }
    const cStr = `${c.nameZh} ${c.textZh}`;
    for (const [enRx, zhRx] of KEYWORD_PAIRS) {
      const enHit = enRx.test(src);
      const zhHit = zhRx.test(cStr);
      if (enHit && zhHit) score += 6;
      else if (enHit && !zhHit) score -= 4;
      else if (!enHit && zhHit) score -= 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

function parseListingLinks(html) {
  const map = new Map();
  if (!html) return map;
  const rx = /href="(?:\/tw\/)?([^"#?]+)"[^>]*>([^<]{1,60})<\/a>/gi;
  let m;
  while ((m = rx.exec(html)) !== null) {
    const slug = decodeURIComponent(m[1].trim());
    const nameZh = stripHtml(m[2]);
    if (!nameZh || /^[\x00-\x7F]+$/.test(nameZh)) continue;
    const nk = normKey(slug);
    if (!map.has(nk)) map.set(nk, nameZh);
  }
  return map;
}

function deriveShortGroupLabel(textZh) {
  if (!textZh) return '';
  let s = textZh
    .replace(/以此武器造成的擊中會/g, '')
    .replace(/此裝備的?/g, '')
    .replace(/裝備的?/g, '')
    .replace(/[\d()–—\-+]+%?/g, '')
    .replace(/點(?=[一-龥])/g, '')
    .replace(/^\s*[/·、，,\s]+|[/·、，,\s]+\s*$/g, '')
    .replace(/\s+/g, '');
  if (s.length > 14) s = s.slice(0, 14);
  return s;
}

async function main() {
  const [baseItemsRes, modsRes] = await Promise.all([
    loadRePoEJson('base_items.min.json'),
    loadRePoEJson('mods.min.json'),
  ]);

  const baseItems = baseItemsRes.data;
  const rawMods = modsRes.data;

  // 1. Fetch all 16 PoE2DB TW weapon class pages
  console.log('Fetching PoE2DB TW weapon pages (16 classes)...');
  const twBaseByNormSlug = new Map();
  const twBaseByIcon = new Map();
  const twModExact = new Map();
  const twModByGroup = new Map();

  await mapWithConcurrency(WEAPON_CLASS_DEFS, 4, async (cls) => {
    const url = `${POE2DB_TW_BASE}${cls.slug}`;
    const html = await fetchText(url);
    if (!html) {
      console.warn(`  [warn] Missing PoE2DB page for ${cls.id} (${url})`);
      return;
    }
    const parsed = parsePoE2DBWeaponPage(html);
    for (const [k, v] of parsed.baseByNormSlug) {
      if (!twBaseByNormSlug.has(k)) twBaseByNormSlug.set(k, v);
    }
    for (const [k, v] of parsed.baseByIcon) {
      if (!twBaseByIcon.has(k)) twBaseByIcon.set(k, v);
    }
    for (const [k, arr] of parsed.modExact) {
      const existing = twModExact.get(k);
      if (existing) {
        for (const e of arr) {
          if (!existing.some((x) => x.textZh === e.textZh && x.nameZh === e.nameZh)) {
            existing.push(e);
          }
        }
      } else {
        twModExact.set(k, [...arr]);
      }
    }
    for (const [k, arr] of parsed.modByGroup) {
      const existing = twModByGroup.get(k);
      if (existing) {
        for (const e of arr) {
          if (!existing.some((x) => x.level === e.level && x.textZh === e.textZh && x.nameZh === e.nameZh)) {
            existing.push(e);
          }
        }
      } else {
        twModByGroup.set(k, [...arr]);
      }
    }
    console.log(`  [${cls.slug}] bases=${parsed.baseByNormSlug.size} mods=${parsed.modExact.size}`);
  });

  // 2. Collect all released, non-unique, non-DNT PoE2 weapon bases with full visual/stat metadata
  const bases = [];
  const allWeaponTags = new Set();
  const missingBases = [];

  for (const [id, b] of Object.entries(baseItems)) {
    if (!WEAPON_CLASS_SET.has(b.item_class)) continue;
    if (b.release_state !== 'released') continue;
    if (/Unique/i.test(id)) continue;
    if (!b.name || /\[DNT\]/i.test(b.name)) continue;

    const tags = Array.isArray(b.tags) ? b.tags : [];
    for (const t of tags) {
      if (t !== 'default') allWeaponTags.add(t);
    }

    const iconPath = ddsToWebp(b.visual_identity?.dds_file);
    const hit =
      twBaseByNormSlug.get(normKey(b.name)) ??
      (iconPath ? twBaseByIcon.get(iconPath.toLowerCase()) : undefined);

    if (!hit) missingBases.push(b.name);

    const p = b.properties || {};
    const attackTimeMs = p.attack_time ? Number(p.attack_time) : undefined;
    const aps = attackTimeMs ? Math.round((1000 / attackTimeMs) * 100) / 100 : undefined;
    const properties =
      p.physical_damage_min !== undefined || p.critical_strike_chance !== undefined || aps !== undefined
        ? {
            physMin: p.physical_damage_min !== undefined ? Number(p.physical_damage_min) : undefined,
            physMax: p.physical_damage_max !== undefined ? Number(p.physical_damage_max) : undefined,
            critChance:
              p.critical_strike_chance !== undefined
                ? Math.round((Number(p.critical_strike_chance) / 100) * 100) / 100
                : undefined,
            attackTimeMs,
            aps,
            range: p.range !== undefined ? Number(p.range) : undefined,
          }
        : undefined;

    const r = b.requirements || {};
    const requirements =
      r.level || r.strength || r.dexterity || r.intelligence
        ? {
            level: Number(r.level || 0) || undefined,
            str: Number(r.strength || 0) || undefined,
            dex: Number(r.dexterity || 0) || undefined,
            int: Number(r.intelligence || 0) || undefined,
          }
        : undefined;

    bases.push({
      id,
      name: b.name,
      nameZh: hit?.nameZh || b.name,
      itemClass: b.item_class,
      dropLevel: Number(b.drop_level || 0),
      tags,
      iconPath,
      inventoryWidth: Number(b.inventory_width || 1),
      inventoryHeight: Number(b.inventory_height || 2),
      properties,
      requirements,
      ...(hit?.implicitZh ? { implicitZh: hit.implicitZh } : {}),
    });
  }

  bases.sort((a, b) => {
    if (a.itemClass !== b.itemClass) return a.itemClass.localeCompare(b.itemClass);
    if (b.dropLevel !== a.dropLevel) return b.dropLevel - a.dropLevel;
    return a.name.localeCompare(b.name);
  });

  // 2b. For any missing weapon base names, query PoE2DB TW directly by slug (capped to avoid excessive calls)
  const uniqueMissing = [...new Set(missingBases)];
  if (uniqueMissing.length > 0) {
    console.log(`Looking up ${uniqueMissing.length} missing base names directly...`);
    const directHits = new Map();
    await mapWithConcurrency(uniqueMissing.slice(0, 60), 4, async (name) => {
      const slug = toSlug(name);
      const html = await fetchText(`${POE2DB_TW_BASE}${encodeURIComponent(slug)}`);
      if (!html) return;
      const t = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || ['', ''])[1].split(' - ')[0].trim();
      const impMatch = html.match(/<div class="implicitMod">([\s\S]*?)<\/div>/i);
      const implicitZh = impMatch ? cleanImplicitZh(stripHtml(impMatch[1])) : undefined;
      if (t && !/^[\x00-\x7F]+$/.test(t)) {
        directHits.set(name, { nameZh: t, implicitZh });
      }
    });
    for (let i = 0; i < bases.length; i++) {
      const h = directHits.get(bases[i].name);
      if (h) {
        bases[i] = {
          ...bases[i],
          nameZh: h.nameZh,
          ...(h.implicitZh && !bases[i].implicitZh ? { implicitZh: h.implicitZh } : {}),
        };
      }
    }
  }

  // Build weaponClassMeta using highest dropLevel base icon for each class
  const weaponClassMeta = {};
  for (const def of WEAPON_CLASS_DEFS) {
    const repBase = bases.find((b) => b.itemClass === def.id && b.iconPath);
    weaponClassMeta[def.id] = {
      nameZh: def.nameZh,
      slug: def.slug,
      iconPath: repBase?.iconPath || '',
    };
  }

  // 3. Collect all item & desecrated prefix/suffix mods applicable to any weapon tag
  const mods = [];
  let itemModCount = 0;
  let desecratedModCount = 0;
  let exactModZh = 0;
  let fallbackModZh = 0;
  const autoGroupLabelsZh = { ...CURATED_GROUP_LABELS_ZH };

  for (const [id, m] of Object.entries(rawMods)) {
    if (m.domain !== 'item' && m.domain !== 'desecrated') continue;
    if (m.generation_type !== 'prefix' && m.generation_type !== 'suffix') continue;
    if (!Array.isArray(m.spawn_weights) || m.spawn_weights.length === 0) continue;

    const canSpawnOnWeapon = m.spawn_weights.some(
      (sw) => sw.weight > 0 && allWeaponTags.has(sw.tag)
    );
    if (!canSpawnOnWeapon) continue;

    const side = m.generation_type === 'prefix' ? 'P' : 'S';
    const domain = m.domain;
    const groups = Array.isArray(m.groups) && m.groups.length > 0 ? m.groups : [m.type || id];
    const primaryGroup = groups[0];
    const requiredLevel = Number(m.required_level || 0);
    const relevantWeights = m.spawn_weights
      .filter((sw) => allWeaponTags.has(sw.tag) || sw.tag === 'default')
      .map((sw) => [sw.tag, sw.weight > 0 ? 1 : 0]);

    if (domain === 'item') itemModCount++;
    else desecratedModCount++;

    // Resolve Official Traditional Chinese mod name & text with tag/keyword disambiguation
    const rawSpawnTags = m.spawn_weights.map((sw) => sw.tag);
    const cleanedText = cleanModText(m.text);
    const exactCandidates = [];
    for (const g of groups) {
      const arr = twModExact.get(`${domain}|${side}|${g}|${requiredLevel}`);
      if (arr) exactCandidates.push(...arr);
    }
    let hit = pickBestModCandidate(exactCandidates, id, cleanedText, rawSpawnTags);
    if (hit) {
      exactModZh++;
    } else {
      // Closest level fallback inside same (domain, side, group)
      const candidates = twModByGroup.get(`${domain}|${side}|${primaryGroup}`);
      if (candidates && candidates.length > 0) {
        const sorted = [...candidates].sort(
          (a, b) => Math.abs(a.level - requiredLevel) - Math.abs(b.level - requiredLevel)
        );
        const nearestLevel = sorted[0].level;
        const nearPool = sorted.filter((c) => c.level === nearestLevel);
        hit = pickBestModCandidate(nearPool, id, cleanedText, rawSpawnTags);
        fallbackModZh++;
      }
    }

    if (!hit && MANUAL_MOD_ZH_FALLBACKS[id]) {
      hit = MANUAL_MOD_ZH_FALLBACKS[id];
      fallbackModZh++;
    }

    if (hit?.textZh && !autoGroupLabelsZh[primaryGroup]) {
      const derived = deriveShortGroupLabel(hit.textZh);
      if (derived) autoGroupLabelsZh[primaryGroup] = derived;
    }

    mods.push({
      id,
      name: m.name || id,
      ...(hit?.nameZh ? { nameZh: hit.nameZh } : {}),
      side,
      domain,
      groups,
      primaryGroup,
      requiredLevel,
      text: cleanedText,
      ...(hit?.textZh ? { textZh: hit.textZh } : {}),
      spawnWeights: relevantWeights,
    });
  }

  mods.sort((a, b) => {
    if (a.domain !== b.domain) return a.domain.localeCompare(b.domain);
    if (a.side !== b.side) return a.side.localeCompare(b.side);
    if (a.primaryGroup !== b.primaryGroup) return a.primaryGroup.localeCompare(b.primaryGroup);
    if (a.requiredLevel !== b.requiredLevel) return b.requiredLevel - a.requiredLevel;
    return a.id.localeCompare(b.id);
  });

  // 4. Fetch PoE2DB TW names for currencies, omens, essences, abyssal bones
  console.log('Fetching PoE2DB TW currency / omen / essence listings...');
  const [omenHtml, essHtml, currHtml] = await Promise.all([
    fetchText(`${POE2DB_TW_BASE}Omen`),
    fetchText(`${POE2DB_TW_BASE}Essence`),
    fetchText(`${POE2DB_TW_BASE}Currency`),
  ]);
  const currencyNameMap = new Map([
    ...parseListingLinks(currHtml),
    ...parseListingLinks(essHtml),
    ...parseListingLinks(omenHtml),
  ]);

  const currencies = {
    orbs: [],
    essences: [],
    omens: [],
    fracture: [],
    desecrate: [],
  };

  for (const [id, b] of Object.entries(baseItems)) {
    if (b.release_state !== 'released' || !b.name) continue;
    const nm = b.name;
    const cls = b.item_class || '';
    const iconPath = ddsToWebp(b.visual_identity?.dds_file);
    const entry = {
      id,
      name: nm,
      nameZh: currencyNameMap.get(normKey(nm)) || nm,
      iconPath,
    };
    if (/\bOmen of\b/i.test(nm)) {
      currencies.omens.push(entry);
    } else if (/Essence/i.test(nm) && /Currency/i.test(cls)) {
      currencies.essences.push(entry);
    } else if (/^Fracturing Orb$/i.test(nm)) {
      currencies.fracture.push(entry);
    } else if (/Jawbone|Collarbone|\bRib\b/i.test(nm)) {
      currencies.desecrate.push(entry);
    } else if (
      /^(Greater |Perfect )?(Orb of Transmutation|Orb of Augmentation|Regal Orb|Exalted Orb|Chaos Orb|Orb of Annulment)$/i.test(
        nm
      )
    ) {
      currencies.orbs.push(entry);
    }
  }

  // Direct slug lookup for any key currencies still in English
  const allCurrEntries = Object.values(currencies).flat();
  const missingCurr = allCurrEntries.filter((c) => c.nameZh === c.name);
  if (missingCurr.length > 0) {
    console.log(`Looking up ${missingCurr.length} missing currency TW names...`);
    await mapWithConcurrency(missingCurr, 4, async (c) => {
      const html = await fetchText(`${POE2DB_TW_BASE}${encodeURIComponent(toSlug(c.name))}`);
      if (!html) return;
      const t = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || ['', ''])[1].split(' - ')[0].trim();
      if (t && !/^[\x00-\x7F]+$/.test(t)) {
        c.nameZh = t;
      }
    });
  }

  for (const k of Object.keys(currencies)) {
    currencies[k].sort((a, b) => a.name.localeCompare(b.name));
  }

  const dataset = {
    schemaVersion: '2.0',
    generatedAt: new Date().toISOString(),
    source: 'repoe-fork.github.io/poe2 + poe2db.tw/tw',
    weightNote: 'RePoE PoE2 client exports contain binary (0/1) spawn weights only. Real numeric weights come from pluggable WeightOverlay layers.',
    weaponClasses: WEAPON_CLASSES,
    weaponClassMeta,
    groupLabelsZh: autoGroupLabelsZh,
    bases,
    mods,
    currencies,
  };

  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
  const json = JSON.stringify(dataset);
  await fs.writeFile(OUT_PATH, json, 'utf8');

  const stat = await fs.stat(OUT_PATH);
  const uniqueCheck = bases.filter((b) => /Unique/i.test(b.id)).length;
  const baseZhCount = bases.filter((b) => b.nameZh && b.nameZh !== b.name).length;
  const baseIconCount = bases.filter((b) => Boolean(b.iconPath)).length;
  const currZhCount = allCurrEntries.filter((c) => c.nameZh && c.nameZh !== c.name).length;
  const currIconCount = allCurrEntries.filter((c) => Boolean(c.iconPath)).length;

  console.log(`\nSynced RePoE PoE2 + PoE2DB TW dataset -> ${OUT_PATH}`);
  console.log(`  Source: ${baseItemsRes.source}`);
  console.log(`  Size: ${(stat.size / 1024).toFixed(1)} KB (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`  Bases: ${bases.length} (Unique leaks: ${uniqueCheck}) | nameZh=${baseZhCount}/${bases.length} | icon=${baseIconCount}/${bases.length}`);
  console.log(`  Mods: ${mods.length} (item=${itemModCount}, desecrated=${desecratedModCount}) | exactZh=${exactModZh}, fallbackZh=${fallbackModZh}, totalZh=${exactModZh + fallbackModZh}/${mods.length}`);
  console.log(`  GroupLabelsZh: ${Object.keys(autoGroupLabelsZh).length}`);
  console.log(`  Currencies: total=${allCurrEntries.length} | nameZh=${currZhCount}/${allCurrEntries.length} | icon=${currIconCount}/${allCurrEntries.length}`);
  if (missingBases.length > 0) {
    const stillMissing = bases.filter((b) => b.nameZh === b.name).map((b) => b.name);
    if (stillMissing.length > 0) {
      console.log(`  Still English bases (${stillMissing.length}):`, stillMissing.slice(0, 15));
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
