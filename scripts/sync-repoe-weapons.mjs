import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const OUT_PATH = path.join(PROJECT_ROOT, 'public', 'data', 'poe2-weapons.json');
const REPOE_BASE_URL = 'https://repoe-fork.github.io/poe2/';
const POE2DB_TW_BASE = 'https://poe2db.tw/tw/';
const POE2DB_US_BASE = 'https://poe2db.tw/us/';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

// Reuse the local prototype cache if present to avoid redundant downloads.
const PROTO_CACHE_DIR =
  'C:\\Users\\user\\.gemini\\antigravity\\brain\\a55fcd91-9f78-4c57-8632-cd9665ff0e59\\scratch\\proto-poe2-craft\\cache';

/** Rings, belts and amulets made at the Genesis Tree can hold modifiers that currency never rolls on them. */
const GENESIS_TAG = /^genesis_tree_/;
/** An Altered Collarbone adds this to a ring, belt or amulet, for its Otherworldly modifiers. */
const OTHERWORLDLY_TAG = 'breach_desecration';
/** Tags no base has, whose modifiers an item can still hold. */
const isAddedTag = (tag) => GENESIS_TAG.test(tag) || tag === OTHERWORLDLY_TAG;

/** Classes that cannot hold craftable Augment (rune) sockets; matches `src/data/baseRules.ts`. */
const SOCKETLESS_CLASSES = new Set(['Sceptre', 'Quiver', 'Ring', 'Amulet', 'Belt', 'Jewel']);

/** Supported Phase-1 Warping Runes (6 influence tag-adders + Serle's Triumph +1 suffix). */
const WARPING_RUNE_DEFS = [
  { id: 'kolr', rawId: 'Metadata/Items/SoulCores/RuneWarpingMarksmanInfluence', slug: 'Kolrs_Hunt', tag: 'marksman' },
  { id: 'katla', rawId: 'Metadata/Items/SoulCores/RuneWarpingDecayInfluence', slug: 'Katlas_Gloom', tag: 'decay' },
  { id: 'uhtred', rawId: 'Metadata/Items/SoulCores/RuneWarpingTimeInfluence', slug: 'Uhtreds_Sidereus', tag: 'chronomancy' },
  { id: 'vorana', rawId: 'Metadata/Items/SoulCores/RuneWarpingBerserkerInfluence', slug: 'Voranas_Carnage', tag: 'berserking' },
  { id: 'thrud', rawId: 'Metadata/Items/SoulCores/RuneWarpingDestructionInfluence', slug: 'Thruds_Might', tag: 'destruction' },
  { id: 'medved', rawId: 'Metadata/Items/SoulCores/RuneWarpingSoulInfluence', slug: 'Medveds_Tending', tag: 'soul' },
  { id: 'serle', rawId: 'Metadata/Items/SoulCores/RuneWarpingAdditionalSuffix', slug: 'Serles_Triumph' },
];
const WARPING_TAG_TO_RUNE_ID = new Map(
  WARPING_RUNE_DEFS.filter((d) => d.tag).map((d) => [d.tag, d.id])
);
const WARPING_TAGS = new Set(WARPING_TAG_TO_RUNE_ID.keys());

const ARMOUR_ATTR_SUFFIXES = ['str', 'dex', 'int', 'str_dex', 'str_int', 'dex_int', 'str_dex_int'];
const armourModSlugs = (prefix) => ARMOUR_ATTR_SUFFIXES.map((s) => `${prefix}_${s}`);

const WEAPON_CLASS_DEFS = [
  { id: 'Bow', nameZh: '弓', slug: 'Bows', macro: 'weapon' },
  { id: 'Crossbow', nameZh: '十字弓', slug: 'Crossbows', macro: 'weapon' },
  { id: 'Wand', nameZh: '法杖', slug: 'Wands', macro: 'weapon' },
  { id: 'Staff', nameZh: '長杖', slug: 'Staves', macro: 'weapon' },
  { id: 'Warstaff', nameZh: '細杖', slug: 'Quarterstaves', macro: 'weapon' },
  { id: 'One Hand Mace', nameZh: '單手錘', slug: 'One_Hand_Maces', macro: 'weapon' },
  { id: 'Two Hand Mace', nameZh: '雙手錘', slug: 'Two_Hand_Maces', macro: 'weapon' },
  { id: 'One Hand Sword', nameZh: '單手劍', slug: 'One_Hand_Swords', macro: 'weapon' },
  { id: 'Two Hand Sword', nameZh: '雙手劍', slug: 'Two_Hand_Swords', macro: 'weapon' },
  { id: 'Spear', nameZh: '長矛', slug: 'Spears', macro: 'weapon' },
  { id: 'Dagger', nameZh: '匕首', slug: 'Daggers', macro: 'weapon' },
  { id: 'Sceptre', nameZh: '權杖', slug: 'Sceptres', macro: 'weapon' },
  { id: 'Talisman', nameZh: '魔符', slug: 'Talismans', macro: 'weapon' },
  { id: 'TrapTool', nameZh: '陷阱', slug: 'Traps', macro: 'weapon' },
  { id: 'Body Armour', nameZh: '胸甲', slug: 'Body_Armours', macro: 'armour', modSlugs: armourModSlugs('Body_Armours') },
  { id: 'Helmet', nameZh: '頭部', slug: 'Helmets', macro: 'armour', modSlugs: armourModSlugs('Helmets') },
  { id: 'Gloves', nameZh: '手套', slug: 'Gloves', macro: 'armour', modSlugs: armourModSlugs('Gloves') },
  { id: 'Boots', nameZh: '鞋子', slug: 'Boots', macro: 'armour', modSlugs: armourModSlugs('Boots') },
  { id: 'Quiver', nameZh: '箭袋', slug: 'Quivers', macro: 'offhand' },
  { id: 'TowerShield', nameZh: '塔盾', slug: 'Tower_Shields', macro: 'offhand' },
  { id: 'Buckler', nameZh: '輕盾', slug: 'Bucklers', macro: 'offhand' },
  { id: 'Targe', nameZh: '圓盾', slug: 'Targes', macro: 'offhand' },
  { id: 'CrestShield', nameZh: '紋章盾', slug: 'Crest_Shields', macro: 'offhand' },
  { id: 'Focus', nameZh: '法器', slug: 'Foci', macro: 'offhand' },
  { id: 'Amulet', nameZh: '項鍊', slug: 'Amulets', macro: 'accessory' },
  { id: 'Ring', nameZh: '戒指', slug: 'Rings', macro: 'accessory' },
  { id: 'Belt', nameZh: '腰帶', slug: 'Belts', macro: 'accessory' },
  {
    id: 'Jewel',
    nameZh: '珠寶',
    slug: 'Jewels',
    macro: 'jewel',
    modSlugs: [
      'Ruby',
      'Emerald',
      'Sapphire',
      'Time-Lost_Ruby',
      'Time-Lost_Emerald',
      'Time-Lost_Sapphire',
      'Time-Lost_Diamond',
    ],
  },
];

const EXCLUDED_BASE_IDS = new Set([
  'Metadata/Items/Jewels/JewelDiamond',
  'Metadata/Items/Rings/FourRingBase',
  'Metadata/Items/Armours/BodyArmours/FourBodyStrDexIntBase',
  'Metadata/Items/Armours/BodyArmours/FourBodyStrDexIntBaseVerisium',
  'Metadata/Items/Armours/BodyArmours/FourBodyDemigod',
  'Metadata/Items/Armours/Gloves/FourGlovesDexIntAscendancy',
]);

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
  BaseLocalDefences: '基礎防禦',
  BaseLocalDefencesAndLife: '防禦 / 最大生命',
  LocalIncreasedPhysicalDamageReductionRating: '護甲 %',
  LocalIncreasedEvasionRating: '閃避 %',
  LocalIncreasedEnergyShield: '能量護盾 %',
  LocalIncreasedPhysicalDamageReductionRatingAndEvasionRating: '護甲 / 閃避 %',
  LocalIncreasedPhysicalDamageReductionRatingAndEnergyShield: '護甲 / 護盾 %',
  LocalIncreasedEvasionRatingAndEnergyShield: '閃避 / 護盾 %',
  LocalIncreasedBlockChance: '格擋機率',
  IncreasedLife: '最大生命',
  LifeRegeneration: '生命回復',
  AllAttributes: '全部能力',
  FireResistance: '火焰抗性',
  ColdResistance: '冰冷抗性',
  LightningResistance: '閃電抗性',
  ChaosResistance: '混沌抗性',
  AllResistances: '全部元素抗性',
  MovementVelocity: '移動速度',
  DefencesPercent: '全域防禦 %',
  EnergyShieldPercent: '能量護盾 %',
  EnergyShieldRechargeRate: '護盾充能速度',
  EnergyShieldDelay: '護盾開始充能速度',
  ArmourPercent: '護甲 %',
  EvasionPercent: '閃避 %',
  ArmourRating: '護甲值',
  EvasionRating: '閃避值',
  EnergyShield: '能量護盾',
  IncreasedFlaskChargesGained: '藥劑充能獲取',
  IncreasedFlaskChargesUsed: '藥劑充能消耗',
  IncreasedFlaskDuration: '藥劑持續時間',
  IncreasedCharmChargesGained: '護符充能獲取',
  CharmSlots: '護符欄位',
  RecoupFireDamageAsLife: '承受火傷補償生命',
  RecoupColdDamageAsLife: '承受冰傷補償生命',
  RecoupLightningDamageAsLife: '承受電傷補償生命',
  DamageTakenGainedAsLife: '承受傷害補償生命',
  DamageTakenGainedAsMana: '承受傷害補償魔力',
  BlockChance: '格擋機率',
  AilmentThreshold: '元素異常狀態門檻',
  StunThreshold: '暈眩門檻',
  SkillGemLevel: '技能等級',
  SpellSkillGemLevel: '法術技能等級',
  ProjectileSkillGemLevel: '投射物技能等級',
  MeleeSkillGemLevel: '近戰技能等級',
  MinionSkillGemLevel: '召喚物技能等級',
  GlobalSpellDamage: '法術傷害 %',
  ThornsDamage: '荊棘傷害',
  LifeFlaskRecovery: '生命藥劑回復',
  ManaFlaskRecovery: '魔力藥劑回復',
  FlaskRecoveryRate: '藥劑回復速度',
  JewelRadius: '珠寶範圍效果',
  JewelRadiusLargerRadius: '珠寶範圍升級',
  JewelRadiusSmallNodeEffect: '範圍內小天賦效果',
  JewelRadiusNotableEffect: '範圍內核心天賦效果',
  GrantedSkill: '賦予技能',
  MinionGainPuppetMasterOnCommand: '號令獲得傀儡大師',
  PuppeteerEffect: '傀儡大師效果',
  EnemyCriticalMultiplier: '減少承受暴擊傷害',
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

// Hand-written TW text, in PoE2DB's wording, for mods absent from PoE2DB's ModsView tab
const MANUAL_MOD_ZH_FALLBACKS = {
  // RePoE has (1-2) seconds while PoE2DB prints "1 second" for the same tier.
  BerserkInfluenceRageLossDelay1: { nameZh: '狂戰士之', textZh: '盛怒的固有損失延後(1–2)秒開始' },
  ConquerorsAmuletBloodGroundBoost1: { nameZh: '鮮血之', textZh: '可以被元素地面強化的技能，同時可以被鮮血地面強化' },
  // PoE2DB TW inserts a line break (<br/>) mid-sentence here, which breaks the ' / ' stat-count invariant.
  ConquerorsDaggerAmbushingCorruptedBlood1: { nameZh: '鮮血之', textZh: '伏擊擊中會施加等同於(30–50)%擊中傷害的腐化之血' },
  ConquerorsAmuletSigilOfPower1: { nameZh: '鮮血之', textZh: '賦予技能：力量印記' },
  ConquerorsBeltMagebloodLegacy1: { nameZh: '鮮血之', textZh: '法血之遺' },
  GrenadeSkillAdditionalProjectile2: { nameZh: '散射之', textZh: '擲彈技能發射2個額外投射物' },
  GrenadeSkillAdditionalProjectile1: { nameZh: '分叉之', textZh: '擲彈技能發射1個額外投射物' },
  GrenadeSkillAdditionalCooldownUse3: { textZh: '擲彈技能有+3次冷卻使用次數' },
  GrenadeSkillCooldownRecovery6: { nameZh: '裝填之', textZh: '增加(33–40)%擲彈技能的冷卻時間恢復率' },
  GrenadeSkillCooldownRecovery5: { nameZh: '裝填之', textZh: '增加(27–32)%擲彈技能的冷卻時間恢復率' },
  GrenadeSkillCooldownRecovery4: { nameZh: '裝填之', textZh: '增加(22–26)%擲彈技能的冷卻時間恢復率' },
  GrenadeSkillCooldownRecovery3: { nameZh: '裝填之', textZh: '增加(15–21)%擲彈技能的冷卻時間恢復率' },
  GrenadeSkillCooldownRecovery2: { nameZh: '裝填之', textZh: '增加(9–14)%擲彈技能的冷卻時間恢復率' },
  GrenadeSkillCooldownRecovery1: { nameZh: '裝填之', textZh: '增加(4–8)%擲彈技能的冷卻時間恢復率' },
};

function cleanModText(text) {
  if (!text) return '';
  return String(text)
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, '$2')
    .replace(/\[([^\]]+)\]/g, '$1')
    .replace(/\n+/g, ' / ')
    .trim();
}

/** On PoE2DB's list of stackable currency, but used on no item: money, map and league access, and gem levels. */
const NOT_FOR_ITEMS =
  /^(Gold|Rogue's Marker|Exotic Coinage|.* Artifact|.* Splinter|Shattered Triskelion|Cryptic Key|Liquid Verisium|Mark of Silas|Albino Rhoa Feather|Ancient Infuser|Preserved Vertebrae|Thaumaturgic Flux .*)$/;

/** Names on PoE2DB's list of stackable currency by slug, in its order. RePoE also marks PoE1 leftovers as released; this list does not have them. */
function parseStackableCurrency(html) {
  const names = new Map();
  for (const [, slug, name] of (html ?? '').matchAll(/<a class="item_currency[^>]*href="([^"#?]+)"><img[^>]*>([^<]+)<\/a>/g)) {
    const key = normKey(decodeURIComponent(slug));
    if (!names.has(key)) names.set(key, stripHtml(name));
  }
  // Without the list, most currency would quietly go missing.
  if (names.size < 100) throw new Error(`PoE2DB stackable currency list has only ${names.size} entries`);
  return names;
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

const USE_LOCAL_CACHE = process.argv.includes('--use-cache');

function parseLastModifiedIso(headerValue) {
  if (!headerValue) return undefined;
  const ms = Date.parse(headerValue);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

async function loadRePoEJson(filename) {
  if (USE_LOCAL_CACHE) {
    const localPath = path.join(PROTO_CACHE_DIR, filename);
    try {
      const raw = await fs.readFile(localPath, 'utf8');
      if (raw.length > 0) {
        return { data: JSON.parse(raw), source: 'local_cache', fromCache: true, lastModified: undefined };
      }
    } catch {
    }
  }
  const url = `${REPOE_BASE_URL}${filename}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  return {
    data: await res.json(),
    source: url,
    fromCache: false,
    lastModified: parseLastModifiedIso(res.headers.get('last-modified')),
  };
}

async function loadRePoEVersion() {
  if (USE_LOCAL_CACHE) {
    const localPath = path.join(PROTO_CACHE_DIR, 'version.txt');
    try {
      const raw = (await fs.readFile(localPath, 'utf8')).trim();
      if (/^[0-9A-Za-z._-]{1,32}$/.test(raw)) {
        return { gameVersion: raw, fromCache: true, lastModified: undefined };
      }
    } catch {
    }
    return { gameVersion: undefined, fromCache: true, lastModified: undefined };
  }
  const url = `${REPOE_BASE_URL}version.txt`;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) {
      console.warn(`  [warn] Failed to fetch ${url}: HTTP ${res.status}`);
      return { gameVersion: undefined, fromCache: false, lastModified: undefined };
    }
    const raw = (await res.text()).trim();
    if (!/^[0-9A-Za-z._-]{1,32}$/.test(raw)) {
      console.warn(`  [warn] Unexpected version.txt payload: ${raw.slice(0, 40)}`);
      return { gameVersion: undefined, fromCache: false, lastModified: undefined };
    }
    return {
      gameVersion: raw,
      fromCache: false,
      lastModified: parseLastModifiedIso(res.headers.get('last-modified')),
    };
  } catch (err) {
    console.warn(`  [warn] Failed to fetch ${url}: ${err.message}`);
    return { gameVersion: undefined, fromCache: false, lastModified: undefined };
  }
}

// Wording for stats PoE2DB prints as raw ids. Its English and Chinese pages leave the same ones raw.
const IMPLICIT_WORDS = {
  zh: {
    elements: { fire: '火焰', cold: '冰冷', lightning: '閃電', chaos: '混沌', physical: '物理' },
    converted: (n, el) => `基礎傷害 ${n}% 轉為${el}傷害`,
    smallRadius: '範圍：小',
    adds: (min, max, el) => `附加 ${min}–${max} ${el}傷害`,
    addsUpTo: (max, el) => `附加最多 ${max} ${el}傷害`,
    addsAtLeast: (min, el) => `附加最少 ${min} ${el}傷害`,
  },
  en: {
    elements: { fire: 'Fire', cold: 'Cold', lightning: 'Lightning', chaos: 'Chaos', physical: 'Physical' },
    converted: (n, el) => `${n}% of base damage is ${el} Damage`,
    smallRadius: 'Radius: Small',
    adds: (min, max, el) => `Adds ${min} to ${max} ${el} Damage`,
    addsUpTo: (max, el) => `Adds up to ${max} ${el} Damage`,
    addsAtLeast: (min, el) => `Adds at least ${min} ${el} Damage`,
  },
};

function cleanImplicit(raw, lang) {
  if (!raw) return undefined;
  const words = IMPLICIT_WORDS[lang];
  const elementName = (id) => words.elements[id.toLowerCase()] ?? id;
  const parts = String(raw)
    .split(/\s*\/\s*/)
    .map((p) => p.trim())
    .filter(Boolean);

  const out = [];
  const addedDmg = new Map(); // elem -> { min?, max? }

  for (const part of parts) {
    const convMatch = part.match(/^local weapon implicit hidden %\s*base damage is\s*(\w+)\s*\[(\d+)\]/i);
    if (convMatch) {
      out.push(words.converted(convMatch[2], elementName(convMatch[1])));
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
    if (/^local jewel effect base radius\s*\[1000\]$/i.test(part)) {
      out.push(words.smallRadius);
      continue;
    }
    if (/^local level requirement override\s*\[\d+\]$/i.test(part)) {
      continue;
    }
    out.push(part);
  }

  for (const [elem, { minimum, maximum }] of addedDmg) {
    const el = elementName(elem);
    if (minimum !== undefined && maximum !== undefined) {
      out.push(words.adds(minimum, maximum, el));
    } else if (maximum !== undefined) {
      out.push(words.addsUpTo(maximum, el));
    } else if (minimum !== undefined) {
      out.push(words.addsAtLeast(minimum, el));
    }
  }

  return out.length > 0 ? out.join(' / ') : undefined;
}

function cleanModTextZh(raw) {
  if (!raw) return '';
  let text = String(raw)
    .replace(/\[([^|\]]+)\|([^\]]+)\]/g, '$2')
    .replace(/\s*\/\s*local jewel effect base radius\s*\[\d+\]/gi, '')
    .replace(/\blocal jewel effect base radius\s*\[\d+\]/gi, '')
    .replace(/minion area of effect \+%\s*\[(\d+)\s*,\s*(\d+)\]/gi, ' / 召喚物增加($1–$2)%範圍效果');
  const parts = text
    .split(/\s*\/\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.join(' / ');
}

/** PoE2DB English in RePoE's typography. */
const hyphenate = (text) => text.replace(/[–—]/g, '-');

/** The game wraps some long sentences; ' / ' should only separate modifiers. */
const unwrap = (text) => text.replace(/ \/ (?=[a-z])/g, ' ').replace(/\b(on|that|an?|to|of|the|with|for) \/ /g, '$1 ');

/** PoE2DB English for a modifier RePoE describes only in part, or '' if it adds nothing. */
function fullerEnglish(poe2dbText) {
  const text = hyphenate(poe2dbText)
    .replace(/\s*\/\s*local jewel effect base radius\s*\[\d+\]/gi, '')
    .replace(/minion area of effect \+%\s*\[(\d+)\s*,\s*(\d+)\]/gi, ' / Minions have ($1-$2)% increased Area of Effect')
    .split(/\s*\/\s*/)
    .map((p) => p.trim())
    .filter(Boolean)
    .join(' / ');
  return /Passive Skills in Radius also grant|^Minions have .* \/ Minions have .* Area of Effect$/.test(text) ? text : '';
}

/** Reads prefix/suffix cap shifts directly from RePoE implicit modifier stats. */
function affixLimitShiftFromImplicits(implicitIds, rawMods) {
  let P = 0;
  let S = 0;
  for (const id of implicitIds ?? []) {
    for (const st of rawMods[id]?.stats ?? []) {
      if (st.id === 'local_maximum_prefixes_allowed_+') P += Number(st.min ?? 0);
      else if (st.id === 'local_maximum_suffixes_allowed_+') S += Number(st.min ?? 0);
    }
  }
  return P !== 0 || S !== 0 ? { P, S } : undefined;
}

/** Appends any prefix/suffix cap shift lines missing from an item's displayed implicit text. */
function appendAffixLimitShift(text, shift, lang) {
  if (!shift) return text;
  const parts = text ? text.split(/\s*\/\s*/).filter(Boolean) : [];
  const fmtSigned = (n) => (n > 0 ? `+${n}` : String(n));
  const checkP = lang === 'zh' ? /前綴/ : /prefix modifiers? allowed/i;
  const checkS = lang === 'zh' ? /後綴/ : /suffix modifiers? allowed/i;
  if (shift.P !== 0 && !parts.some((p) => checkP.test(p))) {
    parts.push(
      lang === 'zh'
        ? `允許${fmtSigned(shift.P)}條前綴`
        : `${fmtSigned(shift.P)} Prefix ${Math.abs(shift.P) === 1 ? 'Modifier' : 'Modifiers'} allowed`
    );
  }
  if (shift.S !== 0 && !parts.some((p) => checkS.test(p))) {
    parts.push(
      lang === 'zh'
        ? `允許${fmtSigned(shift.S)}條後綴`
        : `${fmtSigned(shift.S)} Suffix ${Math.abs(shift.S) === 1 ? 'Modifier' : 'Modifiers'} allowed`
    );
  }
  return parts.length > 0 ? parts.join(' / ') : undefined;
}

/**
 * English for the implicit PoE2DB shows in Chinese. Several bases share a name and PoE2DB lists one page for
 * them, so RePoE's own text wins when it describes something else.
 */
function implicitEnglish(poe2dbText, implicitIds, rawMods) {
  const own = implicitIds.map((id) => cleanModText(rawMods[id]?.text)).filter(Boolean).join(' / ');
  if (!poe2dbText) return own || undefined;
  const ownLines = new Set(own.split(' / ').map(modTextKey));
  const lines = poe2dbText.split(' / ');
  const onlyOnPoE2DB = /charm slot|^grants skill|base damage|^adds .* damage$|^radius:/i;
  return !own || lines.some((l) => ownLines.has(modTextKey(l)) || onlyOnPoE2DB.test(l)) ? hyphenate(poe2dbText) : own;
}

/** Modifier text reduced to what identifies it, so RePoE and PoE2DB wording can be compared. */
function modTextKey(text) {
  return String(text || '')
    .toLowerCase()
    .split(/\s*\/\s*/)
    .map((line) => line.replace(/[—–]/g, '-').replace(/[^a-z0-9.%-]+/g, ''))
    // Only PoE2DB spells out where Time-Lost jewel modifiers apply.
    .map((line) => line.replace(/^(small|notable)passiveskillsinradiusalsogrant/, ''))
    .filter((line) => line && !line.startsWith('localjeweleffectbaseradius'))
    .sort()
    .join('/');
}

function parseModsView(html) {
  const match = html?.match(/new ModsView\((\{[\s\S]*?\})\);\s*\}\);/);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch (err) {
    console.warn(`  [warn] ModsView JSON parse failed: ${err.message}`);
    return null;
  }
}

/** The English page lists the same modifiers in the same order; null if it ever stops doing so. */
function alignedEnglishList(list, enList) {
  const aligned =
    Array.isArray(enList) &&
    enList.length === list.length &&
    list.every(
      (item, i) =>
        item.Level === enList[i].Level &&
        item.ModGenerationTypeID === enList[i].ModGenerationTypeID &&
        String(item.ModFamilyList) === String(enList[i].ModFamilyList)
    );
  return aligned ? enList : null;
}

function addUnique(map, key, entry) {
  const arr = map.get(key);
  if (!arr) map.set(key, [entry]);
  else if (!arr.some((e) => e.level === entry.level && e.textZh === entry.textZh && e.nameZh === entry.nameZh && e.enKey === entry.enKey)) {
    arr.push(entry);
  }
}

function parsePoE2DBWeaponPage(html, enHtml, slug) {
  const baseByNormSlug = new Map();
  const baseByIcon = new Map();
  const baseBySlugAndIcon = new Map();
  const modByGroup = new Map(); // key: `${domain}|${side}|${group}` -> [{ level, nameZh, textZh, textEn, enKey, spawnTags }]
  let modCount = 0;

  // 1. Parse base item cards in HTML
  const cardRx =
    /<img[^>]*src="https:\/\/cdn\.poe2db\.tw\/image\/([^"]+\.webp)"[^>]*>\s*<\/a><\/div><div class="flex-grow-1 ms-2"><a class="whiteitem[^"]*"[^>]*href="([^"#?]+)"[^>]*>([^<]+)<\/a>([\s\S]{0,4000}?)(?=<div class="col"|<\/section|<div class="tab-pane|<div class="d-flex mt-|$)/gi;
  const implicitEnBySlug = new Map();
  const implicitEnBySlugAndIcon = new Map();
  for (const card of (enHtml ?? '').matchAll(cardRx)) {
    const imp = card[4].match(/<div class="implicitMod">([\s\S]*?)<\/div>/i);
    if (!imp) continue;
    const text = cleanImplicit(stripHtml(imp[1]), 'en');
    const enSlug = normKey(decodeURIComponent(card[2].trim()));
    implicitEnBySlug.set(enSlug, text);
    implicitEnBySlugAndIcon.set(`${enSlug}|${card[1].trim().toLowerCase()}`, text);
  }
  let m;
  while ((m = cardRx.exec(html)) !== null) {
    const iconPath = m[1].trim();
    const baseSlug = decodeURIComponent(m[2].trim());
    const slugAndIcon = `${normKey(baseSlug)}|${iconPath.toLowerCase()}`;
    const nameZh = stripHtml(m[3]);
    const body = m[4];
    const impMatch = body.match(/<div class="implicitMod">([\s\S]*?)<\/div>/i);
    const implicitZh = impMatch ? cleanImplicit(stripHtml(impMatch[1]), 'zh') : undefined;
    const entry = {
      nameZh,
      implicitZh,
      implicitEn: implicitEnBySlugAndIcon.get(slugAndIcon) ?? implicitEnBySlug.get(normKey(baseSlug)),
      slug: baseSlug,
      iconPath,
    };
    baseByNormSlug.set(normKey(baseSlug), entry);
    baseByIcon.set(iconPath.toLowerCase(), entry);
    baseBySlugAndIcon.set(slugAndIcon, entry);
  }

  // Fallback anchor pass for any base items whose icon markup differed
  const anchorRx = /<a class="whiteitem[^"]*"[^>]*href="([^"#?]+)"[^>]*>([^<]+)<\/a>/gi;
  while ((m = anchorRx.exec(html)) !== null) {
    const baseSlug = decodeURIComponent(m[1].trim());
    const nk = normKey(baseSlug);
    if (!baseByNormSlug.has(nk)) {
      baseByNormSlug.set(nk, { nameZh: stripHtml(m[2]), slug: baseSlug });
    }
  }

  // 2. Parse embedded ModsView JSON
  const mv = parseModsView(html);
  const enMv = parseModsView(enHtml);
  for (const [list, enList, domain] of [
    [mv?.normal, enMv?.normal, 'item'],
    // Genesis Tree modifiers, which RePoE keeps in the ordinary domain.
    [mv?.breach_minion, enMv?.breach_minion, 'item'],
    [mv?.breach_caster, enMv?.breach_caster, 'item'],
    [mv?.desecrated, enMv?.desecrated, 'desecrated'],
    [mv?.breach_otherworldly, enMv?.breach_otherworldly, 'desecrated'],
    [mv?.bloodmark, enMv?.bloodmark, 'bloodmarked'],
  ]) {
    if (!Array.isArray(list)) continue;
    const english = alignedEnglishList(list, enList);
    if (!english && list.length > 0) console.warn(`  [warn] ${slug}: English ${domain} list does not line up, matching by keywords`);
    list.forEach((item, i) => {
      const side = item.ModGenerationTypeID === '1' ? 'P' : item.ModGenerationTypeID === '2' ? 'S' : null;
      if (!side) return;
      const nameZh = stripHtml(item.Name || '');
      const textZh = cleanModTextZh(stripHtml(item.str || ''));
      if (!textZh && !nameZh) return;
      modCount++;
      const entry = {
        level: Number(item.Level || 0),
        nameZh,
        textZh,
        textEn: english ? stripHtml(english[i].str || '') : '',
        enKey: english ? modTextKey(stripHtml(english[i].str || '')) : '',
        spawnTags: Array.isArray(item.spawn_no) ? item.spawn_no : [],
      };
      for (const fam of Array.isArray(item.ModFamilyList) && item.ModFamilyList.length > 0 ? item.ModFamilyList : ['']) {
        addUnique(modByGroup, `${domain}|${side}|${fam}`, entry);
      }
    });
  }

  return { baseByNormSlug, baseByIcon, baseBySlugAndIcon, modByGroup, modCount };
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
  [/trap/i, /陷阱/],
  [/endurance/i, /耐力球/],
  [/frenzy/i, /狂怒球/],
  [/power/i, /暴擊球/],
  [/warcry|warcries/i, /戰吼/],
  [/shapeshift/i, /變形/],
  [/\barmour\b/i, /護甲/],
  [/\bevasion\b/i, /閃避/],
  [/energy.?shield/i, /能量護盾/],
  [/\bstrength\b/i, /力量/],
  [/\bdexterity\b/i, /敏捷/],
  [/\bintelligence\b/i, /智慧/],
  [/\btotem\b/i, /圖騰/],
  [/wasting/i, /凋零/],
  [/\brecoup\b/i, /補償/],
  [/\bcharm\b/i, /護符/],
  [/\bflask\b/i, /藥劑/],
  [/large/i, /至大/],
  [/medium/i, /至中/],
  [/reduced.*effect/i, /減少.*效果/],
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
  const [baseItemsRes, modsRes, augmentsRes, versionRes] = await Promise.all([
    loadRePoEJson('base_items.min.json'),
    loadRePoEJson('mods.min.json'),
    loadRePoEJson('augments.min.json'),
    loadRePoEVersion(),
  ]);

  const baseItems = baseItemsRes.data;
  const rawMods = modsRes.data;
  const rawAugments = augmentsRes.data;

  const slugsToFetch = [];
  const seenSlugs = new Set();
  for (const cls of WEAPON_CLASS_DEFS) {
    for (const s of [cls.slug, ...(cls.modSlugs || [])]) {
      if (!seenSlugs.has(s)) {
        seenSlugs.add(s);
        slugsToFetch.push(s);
      }
    }
  }

  console.log(`Fetching PoE2DB TW pages (${WEAPON_CLASS_DEFS.length} classes, ${slugsToFetch.length} pages)...`);
  const twBaseByNormSlug = new Map();
  const twBaseByIcon = new Map();
  const twBaseBySlugAndIcon = new Map();
  const twModByGroup = new Map();

  await mapWithConcurrency(slugsToFetch, 4, async (slug) => {
    const url = `${POE2DB_TW_BASE}${slug}`;
    const [html, enHtml] = await Promise.all([fetchText(url), fetchText(`${POE2DB_US_BASE}${slug}`)]);
    if (!html) {
      console.warn(`  [warn] Missing PoE2DB page for ${slug} (${url})`);
      return;
    }
    const parsed = parsePoE2DBWeaponPage(html, enHtml, slug);
    for (const [k, v] of parsed.baseByNormSlug) {
      if (!twBaseByNormSlug.has(k)) twBaseByNormSlug.set(k, v);
    }
    for (const [k, v] of parsed.baseByIcon) {
      if (!twBaseByIcon.has(k)) twBaseByIcon.set(k, v);
    }
    for (const [k, v] of parsed.baseBySlugAndIcon) {
      if (!twBaseBySlugAndIcon.has(k)) twBaseBySlugAndIcon.set(k, v);
    }
    for (const [k, arr] of parsed.modByGroup) for (const e of arr) addUnique(twModByGroup, k, e);
    console.log(`  [${slug}] bases=${parsed.baseByNormSlug.size} mods=${parsed.modCount}`);
  });

  function readDefenceProp(val) {
    if (val === undefined || val === null) return undefined;
    const n = typeof val === 'object' ? Number(val.max ?? val.min) : Number(val);
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }

  function deriveDefenceArchetype(tags) {
    if (tags.includes('str_dex_int_armour')) return 'str_dex_int';
    if (tags.includes('str_dex_armour')) return 'str_dex';
    if (tags.includes('str_int_armour')) return 'str_int';
    if (tags.includes('dex_int_armour')) return 'dex_int';
    if (tags.includes('str_armour')) return 'str';
    if (tags.includes('dex_armour')) return 'dex';
    if (tags.includes('int_armour')) return 'int';
    return undefined;
  }

  let bases = [];
  let runeforgedSkipped = 0;
  const allWeaponTags = new Set();
  const missingBases = [];
  const MACRO_BY_CLASS = new Map(WEAPON_CLASS_DEFS.map((c) => [c.id, c.macro]));

  for (const [id, b] of Object.entries(baseItems)) {
    if (!WEAPON_CLASS_SET.has(b.item_class)) continue;
    if (b.release_state !== 'released') continue;
    if (b.domain !== 'item' && b.domain !== 'misc') continue;
    if (EXCLUDED_BASE_IDS.has(id)) continue;
    if (/Unique/i.test(id)) continue;
    if (!b.name || /\[DNT\]/i.test(b.name)) continue;
    if (MACRO_BY_CLASS.get(b.item_class) === 'weapon' && b.properties?.physical_damage_max === 0) continue;

    const ownTags = Array.isArray(b.tags) ? b.tags : [];
    // An implicit such as Grasping Mail's "can roll Ring Modifiers" works by adding tags to the item.
    const addedTags = (b.implicits ?? []).flatMap((i) => rawMods[i]?.adds_tags ?? []);
    const tags = [...new Set([...ownTags, ...addedTags])];
    if (/Demigod/i.test(id) || tags.includes('demigods')) continue;
    // Runeforged bases are left out on purpose. The name check catches ones RePoE does not tag.
    if (tags.includes('runeforged') || /^Rune(forged|mastered) /.test(b.name)) {
      runeforgedSkipped++;
      continue;
    }
    for (const t of tags) {
      if (t !== 'default') allWeaponTags.add(t);
    }

    const iconPath = ddsToWebp(b.visual_identity?.dds_file);
    const hit =
      (iconPath ? twBaseBySlugAndIcon.get(`${normKey(b.name)}|${iconPath.toLowerCase()}`) : undefined) ??
      twBaseByNormSlug.get(normKey(b.name)) ??
      (iconPath ? twBaseByIcon.get(iconPath.toLowerCase()) : undefined);

    if (!hit) missingBases.push(b.name);

    const p = b.properties || {};
    const attackTimeMs = p.attack_time ? Number(p.attack_time) : undefined;
    const aps = attackTimeMs ? Math.round((1000 / attackTimeMs) * 100) / 100 : undefined;
    const armour = readDefenceProp(p.armour);
    const evasion = readDefenceProp(p.evasion);
    const energyShield = readDefenceProp(p.energy_shield);
    const block = p.block !== undefined ? Number(p.block) : undefined;
    const hasWeaponProp = p.physical_damage_min !== undefined || p.critical_strike_chance !== undefined || aps !== undefined;
    const hasDefenceProp = armour !== undefined || evasion !== undefined || energyShield !== undefined || block !== undefined;
    const properties =
      hasWeaponProp || hasDefenceProp
        ? {
            ...(p.physical_damage_min !== undefined ? { physMin: Number(p.physical_damage_min) } : {}),
            ...(p.physical_damage_max !== undefined ? { physMax: Number(p.physical_damage_max) } : {}),
            ...(p.critical_strike_chance !== undefined
              ? { critChance: Math.round((Number(p.critical_strike_chance) / 100) * 100) / 100 }
              : {}),
            ...(attackTimeMs !== undefined ? { attackTimeMs } : {}),
            ...(aps !== undefined ? { aps } : {}),
            ...(p.range !== undefined ? { range: Number(p.range) } : {}),
            ...(armour !== undefined ? { armour } : {}),
            ...(evasion !== undefined ? { evasion } : {}),
            ...(energyShield !== undefined ? { energyShield } : {}),
            ...(block !== undefined && Number.isFinite(block) ? { block } : {}),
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

    const defenceArchetype = deriveDefenceArchetype(tags);

    const TWO_STONE_IMPLICITS = {
      'Metadata/Items/Rings/FourRing13a': '+(12–16)%火焰與冰冷抗性',
      'Metadata/Items/Rings/FourRing13b': '+(12–16)%火焰與閃電抗性',
      'Metadata/Items/Rings/FourRing13c': '+(12–16)%冰冷與閃電抗性',
    };
    const shift = affixLimitShiftFromImplicits(b.implicits, rawMods);
    const implicitZh = appendAffixLimitShift(
      TWO_STONE_IMPLICITS[id] ??
        hit?.implicitZh ??
        (b.item_class === 'Jewel' && tags.includes('radius_jewel') ? '範圍：小' : undefined),
      shift,
      'zh'
    );

    const implicitEn = appendAffixLimitShift(
      b.item_class === 'Jewel' && tags.includes('radius_jewel')
        ? IMPLICIT_WORDS.en.smallRadius
        : implicitEnglish(hit?.implicitEn, b.implicits ?? [], rawMods),
      shift,
      'en'
    );

    bases.push({
      id,
      name: b.name,
      nameZh: hit?.nameZh || b.name,
      itemClass: b.item_class,
      domain: b.domain,
      dropLevel: Number(b.drop_level || 0),
      tags,
      iconPath,
      inventoryWidth: Number(b.inventory_width || 1),
      inventoryHeight: Number(b.inventory_height || 2),
      ...(properties ? { properties } : {}),
      ...(requirements ? { requirements } : {}),
      ...(implicitZh ? { implicitZh } : {}),
      ...(implicitEn ? { implicitEn: unwrap(implicitEn) } : {}),
      ...(shift ? { affixLimitShift: shift } : {}),
      ...(defenceArchetype ? { defenceArchetype } : {}),
    });
  }

  bases.sort((a, b) => {
    if (a.itemClass !== b.itemClass) return a.itemClass.localeCompare(b.itemClass);
    if (b.dropLevel !== a.dropLevel) return b.dropLevel - a.dropLevel;
    return a.name.localeCompare(b.name);
  });

  const extractTwPageName = (html) => {
    if (!html) return undefined;
    const candidates = [
      html.match(/<div class="itemHeader[^"]*">[\s\S]*?<span class="lc">([^<]+)<\/span>/i)?.[1],
      html.match(/<h5[^>]*>([^<]+)<\/h5>/i)?.[1],
      html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.split(' - ')[0],
    ];
    for (const raw of candidates) {
      const t = raw?.trim();
      if (t && !/^[\x00-\x7F]+$/.test(t)) return t;
    }
    return undefined;
  };

  const uniqueMissing = [...new Set(missingBases)];
  if (uniqueMissing.length > 0) {
    console.log(`Looking up ${uniqueMissing.length} missing base names directly...`);
    const directHits = new Map();
    await mapWithConcurrency(uniqueMissing.slice(0, 120), 4, async (name) => {
      const slug = toSlug(name);
      const html = await fetchText(`${POE2DB_TW_BASE}${encodeURIComponent(slug)}`);
      if (!html) return;
      const t = extractTwPageName(html);
      const impMatch = html.match(/<div class="implicitMod">([\s\S]*?)<\/div>/i);
      const implicitZh = impMatch ? cleanImplicit(stripHtml(impMatch[1]), 'zh') : undefined;
      if (t) {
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

  function pickRepresentativeBase(items, classId) {
    const candidates = items.filter((b) => b.itemClass === classId && b.iconPath);
    return candidates.reduce((best, cur) => (!best || cur.dropLevel > best.dropLevel ? cur : best), null);
  }

  const weaponClassMeta = {};
  for (const def of WEAPON_CLASS_DEFS) {
    const repBase = pickRepresentativeBase(bases, def.id);
    weaponClassMeta[def.id] = {
      name: def.slug.replace(/_/g, ' '),
      nameZh: def.nameZh,
      slug: def.slug,
      macro: def.macro,
      iconPath: repBase?.iconPath || '',
    };
  }

  const stripCellText = (html) =>
    stripHtml(String(html || '').replace(/<span\s+class="(?:badge|secondary)[^"]*"[^>]*>[\s\S]*?<\/span>/gi, ''));

  const parseRuneModRows = (html) => {
    if (!html) return [];
    const rows = [];
    for (const m of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [...m[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1]);
      if (cells.length < 4) continue;
      const sideText = stripHtml(cells[2]);
      const side = /前綴|Prefix/i.test(sideText) ? 'P' : /後綴|Suffix/i.test(sideText) ? 'S' : null;
      if (!side) continue;
      const level = Number(stripHtml(cells[1]));
      if (!Number.isFinite(level)) continue;
      const name = stripHtml(cells[0]);
      const text = stripCellText(cells[3]);
      if (!text) continue;
      rows.push({ name, level, side, text });
    }
    return rows;
  };

  const extractRuneCardText = (html) => {
    if (!html) return { nameZh: undefined, effectZh: undefined, bondedZh: undefined };
    const nameZh = extractTwPageName(html);
    const impMatch = html.match(/<div class="implicitMod">([\s\S]*?)<\/div>/i);
    const effectZh = impMatch
      ? stripCellText(impMatch[1]).replace(/^[^:：]+[:：]\s*/, '').replace(/[,，\s]+$/, '').trim() || undefined
      : undefined;
    const bondedDivs = [...html.matchAll(/<div class="bondedMod">([\s\S]*?)<\/div>/gi)]
      .map((m) => stripCellText(m[1]).replace(/^[^:：]+[:：]\s*/, '').trim())
      .filter((t) => t && !/^命定[:：]?$/.test(t));
    const bondedZh = bondedDivs.length > 0 ? bondedDivs.join(' / ') : undefined;
    return { nameZh, effectZh, bondedZh };
  };

  const resolveAugmentClasses = (aug) => {
    const out = new Set();
    for (const info of Object.values(aug?.categories ?? {})) {
      const target = info?.target;
      if (target === 'All Equipment') {
        for (const c of WEAPON_CLASSES) if (!SOCKETLESS_CLASSES.has(c)) out.add(c);
      } else if (target === 'Weapon') {
        for (const def of WEAPON_CLASS_DEFS) if (def.macro === 'weapon' && !SOCKETLESS_CLASSES.has(def.id)) out.add(def.id);
      } else if (Array.isArray(target)) {
        for (const t of target) {
          const hit = WEAPON_CLASS_DEFS.find(
            (def) => def.id === t || def.slug.replace(/_/g, ' ') === t
          );
          if (hit && !SOCKETLESS_CLASSES.has(hit.id)) out.add(hit.id);
        }
      }
    }
    return [...out];
  };

  const cleanAugmentTextEn = (arr) =>
    Array.isArray(arr) && arr.length > 0 ? arr.map((s) => cleanModText(s)).filter(Boolean).join(' / ') : undefined;

  console.log(`Fetching PoE2DB Warping Rune pages (${WARPING_RUNE_DEFS.length} runes)...`);
  const twWarpByEnKey = new Map();
  const runes = [];
  for (const def of WARPING_RUNE_DEFS) {
    const aug = rawAugments[def.rawId];
    const bi = baseItems[def.rawId];
    if (!aug || !bi) {
      throw new Error(`Missing RePoE data for warping rune ${def.id} (${def.rawId})`);
    }
    const [twHtml, enHtml] = await Promise.all([
      fetchText(`${POE2DB_TW_BASE}${def.slug}`),
      fetchText(`${POE2DB_US_BASE}${def.slug}`),
    ]);
    const card = extractRuneCardText(twHtml);
    const catInfo = Object.values(aug.categories ?? {})[0] ?? {};
    const statIds = (catInfo.stats ?? []).map((s) => s.id);
    const shiftP = statIds.includes('local_maximum_prefixes_allowed_+') ? 1 : 0;
    const shiftS = statIds.includes('local_maximum_suffixes_allowed_+') ? 1 : 0;
    const affixLimitShift = shiftP !== 0 || shiftS !== 0 ? { P: shiftP, S: shiftS } : undefined;
    const effectEn = cleanAugmentTextEn(catInfo.stat_text) ?? bi.name;
    const bondedEn = cleanAugmentTextEn(catInfo.bonded_stat_text);

    const twRows = parseRuneModRows(twHtml);
    const enRows = parseRuneModRows(enHtml);
    if (def.tag) {
      if (twRows.length !== enRows.length || twRows.length === 0) {
        console.warn(`  [warn] ${def.slug}: TW/EN rune mod table mismatch (${twRows.length} vs ${enRows.length})`);
      } else {
        for (let i = 0; i < twRows.length; i++) {
          const tw = twRows[i];
          const en = enRows[i];
          const key = `${def.tag}|${en.side}|${en.level}|${modTextKey(en.text)}`;
          twWarpByEnKey.set(key, {
            nameZh: tw.name,
            textZh: cleanModTextZh(tw.text),
            textEn: hyphenate(en.text),
          });
        }
      }
      console.log(`  [${def.slug}] nameZh=${card.nameZh ?? '?'} | mods=${twRows.length}`);
    } else {
      console.log(`  [${def.slug}] nameZh=${card.nameZh ?? '?'} | shift=${JSON.stringify(affixLimitShift)}`);
    }

    runes.push({
      id: def.id,
      rawId: def.rawId,
      name: bi.name,
      nameZh: card.nameZh || bi.name,
      iconPath: ddsToWebp(bi.visual_identity?.dds_file),
      itemClasses: resolveAugmentClasses(aug),
      ...(def.tag ? { addsTags: [def.tag] } : {}),
      ...(affixLimitShift ? { affixLimitShift } : {}),
      effectEn,
      effectZh: card.effectZh || effectEn,
      ...(bondedEn ? { bondedEn } : {}),
      ...(card.bondedZh ? { bondedZh: card.bondedZh } : {}),
    });
  }

  const mods = [];
  let itemModCount = 0;
  let desecratedModCount = 0;
  let bloodmarkedModCount = 0;
  let warpingModCount = 0;
  let exactModZh = 0;
  let fallbackModZh = 0;
  const guessedMods = [];
  const autoGroupLabelsZh = { ...CURATED_GROUP_LABELS_ZH };

  const BLOODVIAL_TAG_MAP = {
    conquerors_karui_mod: 'komaki',
    conquerors_ezomyte_mod: 'eldra',
    conquerors_maraketh_mod: 'rithva',
    conquerors_vampire_mod: 'sevira',
  };

  for (const [id, m] of Object.entries(rawMods)) {
    if (m.domain !== 'item' && m.domain !== 'misc' && m.domain !== 'desecrated' && m.domain !== 'conquerors') continue;
    if (m.generation_type !== 'prefix' && m.generation_type !== 'suffix') continue;
    if (!Array.isArray(m.spawn_weights) || m.spawn_weights.length === 0) continue;

    const warpTagHit = m.spawn_weights.find((sw) => sw.weight > 0 && WARPING_TAGS.has(sw.tag));
    const canSpawnOnWeapon = m.spawn_weights.some(
      (sw) => sw.weight > 0 && (allWeaponTags.has(sw.tag) || isAddedTag(sw.tag))
    );
    if (!canSpawnOnWeapon && !warpTagHit) continue;

    const runeId = warpTagHit ? WARPING_TAG_TO_RUNE_ID.get(warpTagHit.tag) : undefined;
    const side = m.generation_type === 'prefix' ? 'P' : 'S';
    const domain = m.domain === 'desecrated' ? 'desecrated' : m.domain === 'conquerors' ? 'bloodmarked' : 'item';
    const groups = Array.isArray(m.groups) && m.groups.length > 0 ? m.groups : [m.type || id];
    const primaryGroup = groups[0];
    const requiredLevel = Number(m.required_level || 0);
    const bloodvials =
      domain === 'bloodmarked'
        ? (m.implicit_tags ?? []).map((t) => BLOODVIAL_TAG_MAP[t]).filter(Boolean)
        : [];
    const relevantWeights = m.spawn_weights
      .filter((sw) => allWeaponTags.has(sw.tag) || WARPING_TAGS.has(sw.tag) || isAddedTag(sw.tag) || sw.tag === 'default')
      .map((sw) => [sw.tag, sw.weight > 0 ? 1 : 0]);

    if (runeId) warpingModCount++;
    if (domain === 'item') itemModCount++;
    else if (domain === 'desecrated') desecratedModCount++;
    else bloodmarkedModCount++;

    // Resolve Official Traditional Chinese mod name & text with tag/keyword disambiguation
    const rawSpawnTags = m.spawn_weights.map((sw) => sw.tag);
    const cleanedText = cleanModText(m.text);
    const enKey = modTextKey(cleanedText);
    const warpHit = warpTagHit
      ? twWarpByEnKey.get(`${warpTagHit.tag}|${side}|${requiredLevel}|${enKey}`)
      : undefined;
    let hit = MANUAL_MOD_ZH_FALLBACKS[id] ?? warpHit ?? null;
    if (MANUAL_MOD_ZH_FALLBACKS[id]) {
      fallbackModZh++;
    } else if (warpHit) {
      exactModZh++;
    } else {
      // PoE2DB lists mods without a family under an empty one.
      const families = !m.groups?.length ? [...groups, ''] : groups;
      const candidates = families.flatMap((g) => twModByGroup.get(`${domain}|${side}|${g}`) ?? []);
      const sameText = candidates.filter((c) => c.enKey && c.enKey === enKey);
      // Many modifiers share a group and level, so go by the English text and guess from keywords only without it.
      const pool = sameText.length > 0 ? sameText : candidates;
      const distance = (c) => Math.abs(c.level - requiredLevel);
      const nearest = Math.min(...pool.map(distance));
      hit =
        MANUAL_MOD_ZH_FALLBACKS[id] ??
        pickBestModCandidate(pool.filter((c) => distance(c) === nearest), id, cleanedText, rawSpawnTags);
      if (sameText.length > 0) {
        exactModZh++;
      } else if (hit) {
        fallbackModZh++;
        guessedMods.push(`${id}: ${cleanedText} => ${hit.textZh}`);
      }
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
      stats: (m.stats ?? []).map((s) => s.id).sort(),
      text: unwrap(fullerEnglish(hit?.textEn ?? '') || cleanedText),
      ...(hit?.textZh ? { textZh: hit.textZh } : {}),
      ...(bloodvials.length > 0 ? { bloodvials } : {}),
      ...(runeId ? { runeId } : {}),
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
  const [omenHtml, essHtml, currHtml, stackHtml] = await Promise.all([
    fetchText(`${POE2DB_TW_BASE}Omen`),
    fetchText(`${POE2DB_TW_BASE}Essence`),
    fetchText(`${POE2DB_TW_BASE}Currency`),
    fetchText(`${POE2DB_TW_BASE}Stackable_Currency`),
  ]);
  const stackable = parseStackableCurrency(stackHtml);
  const currencyNameMap = new Map([
    ...stackable,
    ...parseListingLinks(currHtml),
    ...parseListingLinks(essHtml),
    ...parseListingLinks(omenHtml),
  ]);

  const FORGEMARK_NAME_ZH = {
    'Crimson Iron': '腥紅鐵錠',
    'Sanguine Iron': '緋紅鐵錠',
    'Sovereign Iron': '君王鐵錠',
    'Scarlet Hide': '鮮紅皮革',
    'Incurable Hide': '無救皮革',
    'Undying Hide': '不死皮革',
    'Vermilion Gold': '朱紅金錠',
    'Auric Gold': '燦燿金錠',
    'Eternal Gold': '永恆金錠',
    'Raw Bloodstone': '粗劣血石',
  };
  const BLOODVIAL_NAME_ZH = {
    'Bloodvial of Komaki': '科馬凱的血瓶',
    'Bloodvial of Eldra': '艾爾德拉的血瓶',
    'Bloodvial of Rithva': '瑞瑟瓦的血瓶',
    'Bloodvial of Sevira': '瑟薇拉的血瓶',
  };

  const currencies = {
    orbs: [],
    essences: [],
    omens: [],
    fracture: [],
    desecrate: [],
    forgemark: [],
    bloodmark: [],
    catalysts: [],
    emotions: [],
    verisium: [],
  };
  const stacked = new Set();

  for (const [id, b] of Object.entries(baseItems)) {
    if (b.release_state !== 'released' || !b.name) continue;
    const nm = b.name;
    const cls = b.item_class || '';
    const iconPath = ddsToWebp(b.visual_identity?.dds_file);
    const entry = {
      id,
      name: nm,
      nameZh: FORGEMARK_NAME_ZH[nm] || BLOODVIAL_NAME_ZH[nm] || currencyNameMap.get(normKey(nm)) || nm,
      iconPath,
    };
    if (/\bOmen of\b/i.test(nm)) {
      currencies.omens.push(entry);
    } else if (/Essence/i.test(nm) && /Currency/i.test(cls)) {
      currencies.essences.push(entry);
    } else if (/^Fracturing Orb$/i.test(nm)) {
      currencies.fracture.push(entry);
    } else if (/Jawbone|Collarbone|\bRib\b|Cranium/i.test(nm)) {
      currencies.desecrate.push(entry);
    } else if (Object.hasOwn(FORGEMARK_NAME_ZH, nm)) {
      currencies.forgemark.push(entry);
    } else if (Object.hasOwn(BLOODVIAL_NAME_ZH, nm)) {
      currencies.bloodmark.push(entry);
    } else if (
      /^(Greater |Perfect )?(Orb of Transmutation|Orb of Augmentation|Regal Orb|Exalted Orb|Chaos Orb|Orb of Annulment)$/i.test(
        nm
      )
    ) {
      currencies.orbs.push(entry);
    } else if (cls === 'StackableCurrency' && stackable.has(normKey(nm)) && !NOT_FOR_ITEMS.test(nm) && !stacked.has(nm)) {
      // Two items can share a name, such as a quest version.
      stacked.add(nm);
      const group = /CurrencyJewel(lery)?Quality/.test(id) ? 'catalysts'
        : /DistilledEmotion/.test(id) ? 'emotions'
        : /CurrencyVerisium|CurrencyArcaneFlux|CurrencyUpgradeInherentTo20/.test(id) ? 'verisium'
        : /ConquerorsReforge/.test(id) ? 'forgemark'
        : 'orbs';
      currencies[group].push(entry);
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
      const t = extractTwPageName(html);
      if (t) {
        c.nameZh = t;
      }
    });
  }

  // Show an implicit in both languages or in neither.
  for (const b of bases) if (!b.implicitZh) delete b.implicitEn;

  for (const k of Object.keys(currencies)) {
    currencies[k].sort((a, b) => a.name.localeCompare(b.name));
  }
  // PoE2DB lists these from weakest to strongest.
  const listed = [...stackable.keys()];
  for (const k of ['catalysts', 'emotions', 'verisium']) {
    currencies[k].sort((a, b) => listed.indexOf(normKey(a.name)) - listed.indexOf(normKey(b.name)));
  }

  const fromCache = Boolean(baseItemsRes.fromCache || modsRes.fromCache);
  const upstreamTimes = fromCache
    ? []
    : [baseItemsRes.lastModified, modsRes.lastModified, versionRes.lastModified]
        .filter(Boolean)
        .map((iso) => Date.parse(iso));
  const upstreamUpdatedAt =
    upstreamTimes.length > 0 ? new Date(Math.max(...upstreamTimes)).toISOString() : undefined;

  const dataset = {
    schemaVersion: '2.0',
    ...(versionRes.gameVersion ? { gameVersion: versionRes.gameVersion } : {}),
    ...(upstreamUpdatedAt ? { upstreamUpdatedAt } : {}),
    generatedAt: new Date().toISOString(),
    ...(fromCache ? { fromCache: true } : {}),
    source: 'repoe-fork.github.io/poe2 + poe2db.tw/tw',
    weightNote: 'RePoE PoE2 client exports contain binary (0/1) spawn weights only. Real numeric weights come from pluggable WeightOverlay layers.',
    weaponClasses: WEAPON_CLASSES,
    weaponClassMeta,
    groupLabelsZh: autoGroupLabelsZh,
    bases,
    mods,
    runes,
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
  console.log(`  GameVersion: ${versionRes.gameVersion ?? 'unknown'} | UpstreamUpdatedAt: ${upstreamUpdatedAt ?? 'unknown'} | FromCache: ${fromCache}`);
  console.log(`  Size: ${(stat.size / 1024).toFixed(1)} KB (${(stat.size / (1024 * 1024)).toFixed(2)} MB)`);
  console.log(`  Classes: ${WEAPON_CLASS_DEFS.length} | Bases: ${bases.length} (skipped runeforged: ${runeforgedSkipped}, Unique leaks: ${uniqueCheck}) | nameZh=${baseZhCount}/${bases.length} | icon=${baseIconCount}/${bases.length}`);
  console.log(`  Mods: ${mods.length} (item=${itemModCount}, desecrated=${desecratedModCount}, bloodmarked=${bloodmarkedModCount}, warping=${warpingModCount}) | sameTextZh=${exactModZh}, guessedZh=${fallbackModZh}, totalZh=${exactModZh + fallbackModZh}/${mods.length}`);
  console.log(`  Runes: ${runes.length} | missingZh=${runes.filter((r) => r.nameZh === r.name).length}`);
  console.log(`  GroupLabelsZh: ${Object.keys(autoGroupLabelsZh).length}`);
  console.log(`  Currencies: total=${allCurrEntries.length} | nameZh=${currZhCount}/${allCurrEntries.length} | icon=${currIconCount}/${allCurrEntries.length}`);
  const oneLanguage = bases.filter((b) => b.implicitZh && !b.implicitEn).map((b) => b.name);
  if (oneLanguage.length > 0) console.log(`  Implicit has no English (${oneLanguage.length}):`, oneLanguage.slice(0, 20));
  const stillMissingBases = bases.filter((b) => b.nameZh === b.name).map((b) => `${b.itemClass}: ${b.name}`);
  if (stillMissingBases.length > 0) {
    console.log(`  Still English bases (${stillMissingBases.length}):`, stillMissingBases.slice(0, 20));
  }
  if (guessedMods.length > 0) {
    console.log(`  Chinese guessed from keywords (${guessedMods.length}), check these:`);
    for (const g of guessedMods) console.log(`    ${g}`);
  }
  const stillMissingMods = mods.filter((m) => !m.textZh).map((m) => `${m.domain}/${m.side}/${m.id} (${m.primaryGroup})`);
  if (stillMissingMods.length > 0) {
    console.log(`  Missing mod textZh (${stillMissingMods.length}):`, stillMissingMods.slice(0, 30));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
