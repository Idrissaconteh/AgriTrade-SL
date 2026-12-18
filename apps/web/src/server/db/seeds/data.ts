// server/db/seed/data.ts
// Reference data for the seed. Everything marked "estimate" needs owner review (RF-39).

/** 16 districts of Sierra Leone (as of the 2017 changes). Province names: Eastern, Northern, North West, Southern, Western.
 *  Source checked 2026-10-01: Wikipedia "Districts of Sierra Leone" and the Kambia and Karene district pages. */
export const DISTRICTS: { name: string; province: string }[] = [
  { name: 'Kailahun', province: 'Eastern' },
  { name: 'Kenema', province: 'Eastern' },
  { name: 'Kono', province: 'Eastern' },
  { name: 'Bombali', province: 'Northern' },
  { name: 'Falaba', province: 'Northern' },
  { name: 'Koinadugu', province: 'Northern' },
  { name: 'Tonkolili', province: 'Northern' },
  { name: 'Kambia', province: 'North West' },
  { name: 'Karene', province: 'North West' },
  { name: 'Port Loko', province: 'North West' },
  { name: 'Bo', province: 'Southern' },
  { name: 'Bonthe', province: 'Southern' },
  { name: 'Moyamba', province: 'Southern' },
  { name: 'Pujehun', province: 'Southern' },
  { name: 'Western Area Rural', province: 'Western' },
  { name: 'Western Area Urban', province: 'Western' },
];

export const UNITS = [
  { code: 'kg', name: 'Kilogram', approxKg: '1.00', scale: 100, requiresPieces: false },
  { code: 'lb', name: 'Pound', approxKg: '0.45', scale: 100, requiresPieces: false },
  // A bag's weight differs by crop and region; left empty until the owner supplies it (Q2 in progress.md).
  { code: 'bag', name: 'Bag', approxKg: null, scale: 1, requiresPieces: false },
  { code: 'set', name: 'Set', approxKg: null, scale: 1, requiresPieces: true },
] as const;

export const CATEGORIES = [
  { key: 'fruit', nameEn: 'Fruit', sortOrder: 1 },
  { key: 'vegetable', nameEn: 'Vegetable', sortOrder: 2 },
  { key: 'leafy_vegetable', nameEn: 'Leafy vegetable', sortOrder: 3 },
  { key: 'root_crop', nameEn: 'Root crop', sortOrder: 4 },
  { key: 'grain_cereal', nameEn: 'Grain and cereal', sortOrder: 5 },
  { key: 'legume', nameEn: 'Legume', sortOrder: 6 },
  { key: 'spice_pepper', nameEn: 'Spice and pepper', sortOrder: 7 },
  { key: 'tree_crop', nameEn: 'Tree crop', sortOrder: 8 },
  { key: 'other', nameEn: 'Other', sortOrder: 99 },
] as const;

type UnitCode = 'kg' | 'lb' | 'bag' | 'set';
interface CropSeed { name: string; category: string; shelfLifeDays: number; units?: UnitCode[]; defaultUnit?: UnitCode }

const ALL: UnitCode[] = ['bag', 'kg', 'lb', 'set'];
const WEIGHT: UnitCode[] = ['bag', 'kg', 'lb'];

/** About 50 common crops. shelfLifeDays are rough ESTIMATES at normal village temperature, not facts.
 *  Every row is saved with shelf_life_needs_review = true so the owner and admins can correct them. */
export const CROPS: CropSeed[] = [
  // fruit
  { name: 'Mango', category: 'fruit', shelfLifeDays: 5, units: ALL, defaultUnit: 'bag' },
  { name: 'Pineapple', category: 'fruit', shelfLifeDays: 6, units: ALL, defaultUnit: 'set' },
  { name: 'Orange', category: 'fruit', shelfLifeDays: 14, units: ALL, defaultUnit: 'bag' },
  { name: 'Banana', category: 'fruit', shelfLifeDays: 5, units: ALL, defaultUnit: 'set' },
  { name: 'Plantain', category: 'fruit', shelfLifeDays: 6, units: ALL, defaultUnit: 'set' },
  { name: 'Watermelon', category: 'fruit', shelfLifeDays: 10, units: ALL, defaultUnit: 'set' },
  { name: 'Pawpaw', category: 'fruit', shelfLifeDays: 5, units: ALL, defaultUnit: 'set' },
  { name: 'Coconut', category: 'fruit', shelfLifeDays: 30, units: ALL, defaultUnit: 'set' },
  { name: 'Lime', category: 'fruit', shelfLifeDays: 14, units: ALL, defaultUnit: 'bag' },
  { name: 'Avocado', category: 'fruit', shelfLifeDays: 5, units: ALL, defaultUnit: 'bag' },
  { name: 'Guava', category: 'fruit', shelfLifeDays: 4, units: ALL, defaultUnit: 'bag' },
  // vegetable
  { name: 'Tomato', category: 'vegetable', shelfLifeDays: 5, units: ALL, defaultUnit: 'bag' },
  { name: 'Okra', category: 'vegetable', shelfLifeDays: 3, units: ALL, defaultUnit: 'bag' },
  { name: 'Onion', category: 'vegetable', shelfLifeDays: 60, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Cabbage', category: 'vegetable', shelfLifeDays: 10, units: ALL, defaultUnit: 'set' },
  { name: 'Cucumber', category: 'vegetable', shelfLifeDays: 5, units: ALL, defaultUnit: 'set' },
  { name: 'Bitter ball', category: 'vegetable', shelfLifeDays: 7, units: ALL, defaultUnit: 'bag' },
  { name: 'Eggplant', category: 'vegetable', shelfLifeDays: 6, units: ALL, defaultUnit: 'bag' },
  { name: 'Carrot', category: 'vegetable', shelfLifeDays: 14, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Sweet pepper', category: 'vegetable', shelfLifeDays: 6, units: ALL, defaultUnit: 'bag' },
  { name: 'Lettuce', category: 'vegetable', shelfLifeDays: 3, units: ALL, defaultUnit: 'set' },
  { name: 'Pumpkin', category: 'vegetable', shelfLifeDays: 30, units: ALL, defaultUnit: 'set' },
  // leafy vegetable (sold in bundles, use "set")
  { name: 'Pumpkin leaf', category: 'leafy_vegetable', shelfLifeDays: 2, units: ALL, defaultUnit: 'set' },
  { name: 'Cassava leaf', category: 'leafy_vegetable', shelfLifeDays: 2, units: ALL, defaultUnit: 'set' },
  { name: 'Potato leaf', category: 'leafy_vegetable', shelfLifeDays: 2, units: ALL, defaultUnit: 'set' },
  { name: 'Jute leaf', category: 'leafy_vegetable', shelfLifeDays: 2, units: ALL, defaultUnit: 'set' },
  { name: 'Sorrel leaf', category: 'leafy_vegetable', shelfLifeDays: 2, units: ALL, defaultUnit: 'set' },
  { name: 'Spinach', category: 'leafy_vegetable', shelfLifeDays: 2, units: ALL, defaultUnit: 'set' },
  // root crop
  { name: 'Cassava', category: 'root_crop', shelfLifeDays: 3, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Sweet potato', category: 'root_crop', shelfLifeDays: 14, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Yam', category: 'root_crop', shelfLifeDays: 60, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Cocoyam', category: 'root_crop', shelfLifeDays: 30, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Garri', category: 'root_crop', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
  // grain and cereal
  { name: 'Rice (local)', category: 'grain_cereal', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Maize', category: 'grain_cereal', shelfLifeDays: 90, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Millet', category: 'grain_cereal', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Fonio', category: 'grain_cereal', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
  // legume
  { name: 'Groundnut', category: 'legume', shelfLifeDays: 120, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Cowpea', category: 'legume', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Pigeon pea', category: 'legume', shelfLifeDays: 150, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Benniseed', category: 'legume', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
  // spice and pepper
  { name: 'Hot pepper (fresh)', category: 'spice_pepper', shelfLifeDays: 6, units: ALL, defaultUnit: 'bag' },
  { name: 'Hot pepper (dried)', category: 'spice_pepper', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Ginger', category: 'spice_pepper', shelfLifeDays: 30, units: WEIGHT, defaultUnit: 'bag' },
  // tree crop
  { name: 'Cocoa', category: 'tree_crop', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Coffee', category: 'tree_crop', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Palm oil', category: 'tree_crop', shelfLifeDays: 180, units: ['kg', 'lb'], defaultUnit: 'kg' },
  { name: 'Palm kernel', category: 'tree_crop', shelfLifeDays: 90, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Kola nut', category: 'tree_crop', shelfLifeDays: 30, units: WEIGHT, defaultUnit: 'bag' },
  { name: 'Cashew nut', category: 'tree_crop', shelfLifeDays: 180, units: WEIGHT, defaultUnit: 'bag' },
];

/** Placeholder NIN rule. The real format is NOT confirmed (Q20). Change it in app_settings, not in code. */
export const NIN_RULE_DEFAULT = { min: 5, max: 30, pattern: '^[A-Z0-9]+$', note: 'placeholder until Q20 is answered' };
