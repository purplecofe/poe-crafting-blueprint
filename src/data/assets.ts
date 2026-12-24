import { WEAPON_ESSENCES } from './essences';

export const REPOE_ASSET_BASE = 'https://repoe-fork.github.io/poe2/';
export const POE2DB_CDN_BASE = 'https://cdn.poe2db.tw/image/';

export function getPrimaryAssetUrl(iconPath: string): string {
  if (!iconPath) return '';
  if (/^https?:\/\//i.test(iconPath)) return iconPath;
  return `${REPOE_ASSET_BASE}${iconPath.replace(/^\/+/, '')}`;
}

export function getFallbackAssetUrl(iconPath: string): string {
  if (!iconPath) return '';
  if (/^https?:\/\//i.test(iconPath)) return iconPath;
  return `${POE2DB_CDN_BASE}${iconPath.replace(/^\/+/, '')}`;
}

export const CURRENCY_ICON_PATHS = {
  transmute: 'Art/2DItems/Currency/CurrencyUpgradeToMagic.webp',
  augment: 'Art/2DItems/Currency/CurrencyAddModToMagic.webp',
  regal: 'Art/2DItems/Currency/CurrencyUpgradeMagicToRare.webp',
  exalt: 'Art/2DItems/Currency/CurrencyAddModToRare.webp',
  chaos: 'Art/2DItems/Currency/CurrencyRerollRare.webp',
  annul: 'Art/2DItems/Currency/AnnullOrb.webp',
  fracture: 'Art/2DItems/Currency/FracturingOrb.webp',
  omen_greater_exalt: 'Art/2DItems/Currency/Omens/VoodooOmens1Yellow.webp',
  omen_sinistral_exalt: 'Art/2DItems/Currency/Omens/VoodooOmens2Yellow.webp',
  omen_dextral_exalt: 'Art/2DItems/Currency/Omens/VoodooOmens3Yellow.webp',
  omen_sinistral_erasure: 'Art/2DItems/Currency/Omens/VoodooOmens2Dark.webp',
  omen_dextral_erasure: 'Art/2DItems/Currency/Omens/VoodooOmens3Dark.webp',
  omen_whittling: 'Art/2DItems/Currency/Omens/VoodooOmens1Dark.webp',
  omen_sinistral_annul: 'Art/2DItems/Currency/Omens/VoodooOmens2Purple.webp',
  omen_dextral_annul: 'Art/2DItems/Currency/Omens/VoodooOmens3Purple.webp',
  omen_light: 'Art/2DItems/Currency/Omens/OmenOnAnnulRemoveAbyssMod.webp',
  omen_abyssal_echoes: 'Art/2DItems/Currency/Omens/OmenOnAbyssRerollOptions.webp',
  omen_sinistral_cryst: 'Art/2DItems/Currency/Omens/OmenOnPerfectEssencePrefix.webp',
  omen_dextral_cryst: 'Art/2DItems/Currency/Omens/OmenOnPerfectEssenceSuffix.webp',
  omen_sinistral_necromancy: 'Art/2DItems/Currency/Omens/OmenOnAbyssAddPrefixes.webp',
  omen_dextral_necromancy: 'Art/2DItems/Currency/Omens/OmenOnAbyssAddSuffixes.webp',
  omen_sinistral_coronation: 'Art/2DItems/Currency/Omens/VoodooOmens1Red.webp',
  omen_dextral_coronation: 'Art/2DItems/Currency/Omens/VoodooOmens2Red.webp',
  omen_sovereign: 'Art/2DItems/Currency/Omens/OmenOnAbyssGuarenteedLichTypeMod1.webp',
  omen_liege: 'Art/2DItems/Currency/Omens/OmenOnAbyssGuarenteedLichTypeMod2.webp',
  omen_blackblooded: 'Art/2DItems/Currency/Omens/OmenOnAbyssGuarenteedLichTypeMod3.webp',
  essence_haste: 'Art/2DItems/Currency/Essence/SpeedEssencePerfect.webp',
} as const;

export function getEssenceIconPath(essenceName?: string | null): string {
  return WEAPON_ESSENCES.find((e) => e.name === essenceName)?.iconPath ?? CURRENCY_ICON_PATHS.essence_haste;
}
