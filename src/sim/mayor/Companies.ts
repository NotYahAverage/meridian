import type { ZonedStyle } from '../buildings/Archetypes';

/** The developers that bring proposals to the mayor, each with its own trade and temper. */

export interface Scheme {
  name: string;
  /** Read by the Design Studio's composer to draw the look. */
  text: string;
  style: ZonedStyle;
  typeId: string;
  w: number;
  d: number;
  floors: number;
  level: number;
}

export type Trade = 'commercial' | 'office' | 'residential';

export interface Company {
  id: string;
  name: string;
  rep: string;
  role: string;
  /** One line: what they are good at and what they are like. */
  about: string;
  trades: Trade[];
  /** The city's share of a build they ask for at neutral terms. */
  share: number;
  /** How hard they take being turned down or haggled with (1 = ordinary). */
  grudge: number;
  /** Added chance of walking away when pushed on price. */
  nerve: number;
  /** Three schemes per trade: modest, middle, ambitious. All fit inside the last one's lot. */
  schemes: Partial<Record<Trade, Scheme[]>>;
}

export const COMPANIES: Company[] = [
  {
    id: 'northbank', name: 'Northbank Development', rep: 'Dana Okafor', role: 'Managing Director',
    about: 'Shops and offices. Ambitious, and remembers a slight.',
    trades: ['commercial', 'office'], share: 0.12, grudge: 1, nerve: 0,
    schemes: {
      commercial: [
        { name: 'Market Arcade', text: 'brick shops with arches and awnings and a gable roof', style: 'shop', typeId: 'corner_shop', w: 36, d: 24, floors: 2, level: 2 },
        { name: 'Garden Block', text: 'green timber shops with balconies and a roof garden', style: 'mixeduse', typeId: 'mixed_use', w: 30, d: 32, floors: 5, level: 2 },
        { name: 'Glass Hotel', text: 'modern glass hotel tower with a flat roof', style: 'hotel', typeId: 'hotel', w: 38, d: 37, floors: 14, level: 3 },
      ],
      office: [
        { name: 'Brickworks Offices', text: 'brick offices with arches and a gable roof', style: 'office', typeId: 'office_low', w: 38, d: 26, floors: 4, level: 2 },
        { name: 'Terrace Offices', text: 'green stone offices with terraces and a roof garden', style: 'office', typeId: 'office_mid', w: 32, d: 34, floors: 9, level: 2 },
        { name: 'Crown Tower', text: 'modern glass office tower with a flat roof', style: 'officeTower', typeId: 'office_tower', w: 38, d: 37, floors: 18, level: 3 },
      ],
    },
  },
  {
    id: 'hearth', name: 'Hearth Homes Cooperative', rep: 'Mateo Lindqvist', role: 'Chair',
    about: 'Housing. Patient, but thin margins: haggle and they walk.',
    trades: ['residential'], share: 0.18, grudge: 0.6, nerve: 0.15,
    schemes: {
      residential: [
        { name: 'Terrace Row', text: 'brick townhouses with a gable roof', style: 'townhouse', typeId: 'townhouse_row', w: 32, d: 26, floors: 3, level: 2 },
        { name: 'Courtyard Homes', text: 'green timber apartments with balconies and a roof garden', style: 'lowrise', typeId: 'lowrise_apts', w: 34, d: 34, floors: 4, level: 2 },
        { name: 'Park Tower', text: 'modern white apartment tower with a flat roof', style: 'tower', typeId: 'res_tower', w: 38, d: 38, floors: 14, level: 2 },
      ],
    },
  },
];

export const COMPANY_BY_ID = new Map(COMPANIES.map((c) => [c.id, c]));

/** Who brings a given kind of development. */
export const companyFor = (trade: Trade): Company => COMPANIES.find((c) => c.trades.includes(trade))!;

export type Tier = 'cold' | 'wary' | 'neutral' | 'trusted' | 'partner';

export interface Terms {
  tier: Tier;
  label: string;
  /** Days between visits. */
  gap: number;
  /** Multiplies the city's infrastructure contribution. */
  price: number;
  /** Multiplies how tall the schemes are. */
  ambition: number;
  /** Projects they will run at once. */
  capacity: number;
}

/** How a company deals with the city, from how the city has dealt with it (−100…100). */
export function termsFor(standing: number): Terms {
  if (standing <= -40) return { tier: 'cold', label: 'Walked away', gap: 180, price: 1.5, ambition: 0.5, capacity: 0 };
  if (standing < -12) return { tier: 'wary', label: 'Wary', gap: 150, price: 1.35, ambition: 0.65, capacity: 1 };
  if (standing < 20) return { tier: 'neutral', label: 'Businesslike', gap: 90, price: 1, ambition: 1, capacity: 1 };
  if (standing < 50) return { tier: 'trusted', label: 'Trusting', gap: 60, price: 0.75, ambition: 1.15, capacity: 1 };
  return { tier: 'partner', label: 'Partner', gap: 45, price: 0.5, ambition: 1.3, capacity: 2 };
}
