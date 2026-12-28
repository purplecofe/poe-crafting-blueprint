const HAN = /\p{Script=Han}/u;

/** Words players use for an item class. Taken from real listings and guides, see docs/public-index-decisions.md. */
const CLASS_WORDS: Readonly<Record<string, string>> = {
  Bow: 'bow,bows,弓',
  Crossbow: 'crossbow,crossbows,xbow,十字弓,弩',
  Wand: 'wand,wands,法杖',
  Staff: 'staff,staves,長杖,长杖',
  Warstaff: 'quarterstaff,quarterstaves,細杖,细杖',
  Spear: 'spear,spears,長矛,长矛,長鋒,长锋',
  Dagger: 'dagger,daggers,匕首',
  Sceptre: 'sceptre,scepter,sceptres,權杖,权杖',
  'Body Armour': 'body armour,body armor,chest,胸甲,身體裝備,衣服',
  Helmet: 'helmet,helm,helmets,頭部,頭盔,头盔',
  Gloves: 'gloves,glove,手套',
  Boots: 'boots,boot,鞋子,鞋',
  Quiver: 'quiver,quivers,箭袋',
  Focus: 'focus,foci,法器',
  Amulet: 'amulet,amulets,amu,項鍊,項鏈,项链',
  Ring: 'ring,rings,戒指',
  Belt: 'belt,belts,腰帶,腰带',
  Jewel: 'jewel,jewels,珠寶,珠宝',
};
/** The game's wording for a modifier, and what players write instead. */
const MOD_WORDS: Readonly<Record<string, string>> = {
  'physical damage': 'phys,pdps',
  critical: 'crit,暴率,暴击',
  spirit: '精魄',
  minion: 'minions,召喚物,召喚,召唤',
  projectile: 'proj',
  spell: 'spells,caster,法术',
  'energy shield': 'es,能量护盾',
  'increased attack speed': '攻速',
  rarity: 'iir',
  'level of all': 'skill,skills,技能',
  melee: '近战',
  cooldown: 'cdr,冷却',
  adds: 'flat,點傷,点伤',
  elemental: 'wed',
  chaos: '混沌',
};
const DICTIONARY = [
  ...Object.entries(CLASS_WORDS).flatMap(([cls, words]) => words.split(',').map((word) => ({ word, cls, game: null }))),
  ...Object.entries(MOD_WORDS).flatMap(([game, words]) => words.split(',').map((word) => ({ word, cls: null, game }))),
]
  // A long word first: "crossbow" is not a bow.
  .sort((a, b) => b.word.length - a.word.length)
  .map((x) => ({ ...x, find: new RegExp(HAN.test(x.word) ? x.word : `(?<![a-z])${x.word}(?![a-z])`, 'g') }));

/** Same spelling for what is stored and what is searched. Spaces between Chinese characters carry no meaning. */
export const fold = (text: string) =>
  text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').replace(/(?<=\p{Script=Han}) (?=\p{Script=Han})/gu, '').trim();

const MAX_QUERY = 60;
const MAX_WORDS = 6;

export interface Query {
  readonly cls: string | null;
  /** Each word in the spellings that count as a match; all words have to match. */
  readonly words: readonly (readonly string[])[];
}

/** Ways to read a search, strictest first. The next one is for when the last found nothing. */
export function readings(raw: string): readonly Query[] {
  const text = [...raw].slice(0, MAX_QUERY).join('').normalize('NFKC').toLowerCase();
  const read = (withClass: boolean): Query => {
    let rest = ` ${text} `;
    let cls: string | null = null;
    const words: string[][] = [];
    for (const x of DICTIONARY) {
      if (x.cls && (cls || !withClass)) continue;
      const next = rest.replace(x.find, ' ');
      if (next === rest) continue;
      rest = next;
      if (x.cls) cls = x.cls;
      else words.push([x.word, x.game!]);
    }
    // Bare numbers are mostly rolls ("+3", "35 ms"), which plans do not hold.
    for (const w of rest.split(/[^\p{L}\p{N}]+/u)) if (w && !/^\d+$/.test(w)) words.push([w]);
    return { cls, words: words.slice(0, MAX_WORDS) };
  };
  const full = read(true);
  // "Lightning Spear" is a skill as well as a spear, so try without a class. Last, only the words we know.
  const known = { cls: full.cls, words: full.words.filter((w) => w.length > 1) };
  // A reading equal to an earlier one would find nothing again.
  const shorter = known.words.length < full.words.length && (known.cls || known.words.length);
  return [full, ...(full.cls ? [read(false)] : []), ...(shorter ? [known] : [])];
}

/** Words to look for in the name of a set. */
export const nameWords = (raw: string) => [...raw].slice(0, MAX_QUERY).join('').split(/\s+/).map(fold).filter(Boolean).slice(0, MAX_WORDS);
