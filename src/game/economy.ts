import cards from '../data/cards.json';
import type { Profile } from '../app/profile';

type Card = (typeof cards)[number];
export type PackCard = { id: string; name: string; rarity: string; isNew: boolean; shards: number; converted: boolean };
export type PackResult = { profile: Profile; cards: PackCard[]; free: boolean; pityForced: boolean };

const limits: Record<string, number> = { common: 2, rare: 2, epic: 2, legendary: 1 };
const duplicateShards: Record<string, number> = { common: 10, rare: 25, epic: 75, legendary: 250 };
const craftCost: Record<string, number> = { common: 40, rare: 100, epic: 300, legendary: 1000 };
const rarities = ['common', 'rare', 'epic', 'legendary'];

function rollRarity(slot: number, random: () => number): string {
  const r = random();
  const table = slot === 4 ? [0, 0.8, 0.97, 1] : [0.75, 0.95, 0.99, 1];
  return rarities[table.findIndex((edge) => r < edge)];
}
function choose<T>(arr: T[], random: () => number): T { return arr[Math.floor(random() * arr.length)]; }

export function openPack(profile: Profile, random = Math.random): PackResult | null {
  const free = profile.freePacks > 0;
  if (!free && profile.gold < 100) return null;
  const next = structuredClone(profile) as Profile;
  if (free) next.freePacks -= 1; else next.gold -= 100;
  const packCards: PackCard[] = [];
  const seen = new Set<string>();
  let gotLegendary = false;
  let pityForced = false;
  const guarantee = profile.legendaryPity >= 9;

  for (let slot = 0; slot < 5; slot++) {
    let rarity = rollRarity(slot, random);
    if (guarantee && slot === 4 && !gotLegendary) {
      rarity = 'legendary';
      pityForced = true;
    }
    if (rarity === 'legendary') gotLegendary = true;
    const pool = (cards as Card[]).filter((c) => c.packable && c.rarity === rarity && !seen.has(c.id));
    const unowned = pool.filter((c) => (next.owned[c.id] ?? 0) === 0);
    const underCap = pool.filter((c) => (next.owned[c.id] ?? 0) < limits[c.rarity]);
    const candidates = unowned.length ? unowned : underCap;
    if (!candidates.length) {
      const shards = duplicateShards[rarity] ?? 0;
      next.dust += shards;
      packCards.push({ id: `dust-${slot}-${rarity}`, name: `제작 조각 ${shards}`, rarity, isNew: false, shards, converted: true });
      continue;
    }
    const card = choose(candidates, random);
    seen.add(card.id);
    const ownedBefore = next.owned[card.id] ?? 0;
    const converted = ownedBefore >= limits[card.rarity];
    const shards = converted ? (duplicateShards[card.rarity] ?? 0) : 0;
    if (converted) next.dust += shards;
    else next.owned[card.id] = ownedBefore + 1;
    packCards.push({ id: card.id, name: converted ? `조각으로 변환 · ${card.name}` : card.name, rarity: card.rarity, isNew: ownedBefore === 0, shards, converted });
  }
  next.legendaryPity = gotLegendary ? 0 : Math.min(9, profile.legendaryPity + 1);
  next.packsOpened += 1;
  for (const mission of next.weeklyMissions) if (mission.id === 'packs-3') mission.progress = Math.min(mission.goal, mission.progress + 1);
  return { profile: next, cards: packCards, free, pityForced };
}

export function craftCard(profile: Profile, cardId: string): Profile | null {
  const card = (cards as Card[]).find((c) => c.id === cardId && c.packable);
  if (!card) return null;
  const cost = craftCost[card.rarity] ?? 0;
  if (profile.dust < cost || (profile.owned[cardId] ?? 0) >= limits[card.rarity]) return null;
  const next = structuredClone(profile) as Profile;
  next.dust -= cost;
  next.owned[cardId] = (next.owned[cardId] ?? 0) + 1;
  return next;
}
export function disenchantCard(profile: Profile, cardId: string): Profile | null {
  const card = (cards as Card[]).find((c) => c.id === cardId && c.packable);
  if (!card || (profile.owned[cardId] ?? 0) <= 0) return null;
  const next = structuredClone(profile) as Profile;
  next.owned[cardId] -= 1;
  next.dust += duplicateShards[card.rarity] ?? 0;
  return next;
}
export function packOdds() { return { firstFour: [75, 20, 4, 1], fifth: [0, 80, 17, 3] }; }
export function rarityCaps() { return { ...limits }; }
export function disenchantValues() { return { ...duplicateShards }; }
export function craftingCosts() { return { ...craftCost }; }
