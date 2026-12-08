import cards from '../data/cards.json';
import starterDeck from '../data/starterDeck.json';

export type CardDef = (typeof cards)[number];
export type Deck = { id: string; name: string; cardIds: string[] };
export type Mission = { id: string; title: string; progress: number; goal: number; gold: number; dust: number; claimed: boolean; period: 'daily' | 'weekly' };
export type Settings = { music: boolean; sound: boolean; voice: boolean; shake: boolean; skipAnimations: boolean; textScale: number; highContrast: boolean };
const tokenCards = {
  TOKEN_COIN: { id: 'TOKEN_COIN', name: '반짝 파편', rarity: 'token', type: 'spell', cost: 0, attack: null, health: null, rulesText: '이번 턴 임시 자원 +1. 후공 첫 자기 턴에만 사용 가능.', quote: '', copies: 0, packable: false, special: false },
  TOKEN_SPORE: { id: 'TOKEN_SPORE', name: '포자', rarity: 'token', type: 'minion', cost: 0, attack: 1, health: 1, rulesText: '효과 없음.', quote: '', copies: 0, packable: false, special: false },
  TOKEN_APPRENTICE: { id: 'TOKEN_APPRENTICE', name: '견습병', rarity: 'token', type: 'minion', cost: 0, attack: 1, health: 1, rulesText: '효과 없음.', quote: '', copies: 0, packable: false, special: false },
  TOKEN_NOODLES: { id: 'TOKEN_NOODLES', name: '야식 라면', rarity: 'token', type: 'spell', cost: 1, attack: null, health: null, rulesText: '아군 하나를 2 회복한다.', quote: '', copies: 0, packable: false, special: false },
  TOKEN_NOTES: { id: 'TOKEN_NOTES', name: '야간 필기', rarity: 'token', type: 'spell', cost: 1, attack: null, health: null, rulesText: '카드 한 장을 뽑는다.', quote: '', copies: 0, packable: false, special: false },
} as unknown as Record<string, CardDef>;
export type Profile = {
  version: 1;
  playerName: string;
  gold: number;
  dust: number;
  owned: Record<string, number>;
  decks: Deck[];
  activeDeckId: string;
  tutorialDone: boolean;
  freePacks: number;
  legendaryPity: number;
  packsOpened: number;
  dailyMissions: Mission[];
  weeklyMissions: Mission[];
  settings: Settings;
  firstWinDate: string | null;
  stats: { games: number; wins: number; turns: number; spells: number; minionsPlayed: number };
};

const starterOwned = (starterDeck as string[]).reduce<Record<string, number>>((acc, id) => {
  acc[id] = (acc[id] ?? 0) + 1;
  return acc;
}, {});

const makeMissions = (period: 'daily' | 'weekly'): Mission[] => period === 'daily' ? [
  { id: 'play-3', title: '연습 대전 3회 완료', progress: 0, goal: 3, gold: 30, dust: 10, claimed: false, period },
  { id: 'minions-12', title: '하수인 12기 소환', progress: 0, goal: 12, gold: 30, dust: 10, claimed: false, period },
  { id: 'spells-8', title: '주문 8회 사용', progress: 0, goal: 8, gold: 30, dust: 10, claimed: false, period },
] : [
  { id: 'wins-5', title: '대전 5회 승리', progress: 0, goal: 5, gold: 100, dust: 50, claimed: false, period },
  { id: 'plays-12', title: '대전 12회 완료', progress: 0, goal: 12, gold: 100, dust: 50, claimed: false, period },
  { id: 'packs-3', title: '카드 팩 3개 개봉', progress: 0, goal: 3, gold: 100, dust: 50, claimed: false, period },
];

export function createProfile(): Profile {
  return {
    version: 1,
    playerName: '견습 모험가',
    gold: 0,
    dust: 0,
    owned: { ...starterOwned },
    decks: [{ id: 'starter', name: '첫 원정대', cardIds: [...starterDeck] as string[] }],
    activeDeckId: 'starter',
    tutorialDone: false,
    freePacks: 0,
    legendaryPity: 0,
    packsOpened: 0,
    dailyMissions: makeMissions('daily'),
    weeklyMissions: makeMissions('weekly'),
    settings: { music: false, sound: true, voice: true, shake: true, skipAnimations: false, textScale: 1, highContrast: false },
    firstWinDate: null,
    stats: { games: 0, wins: 0, turns: 0, spells: 0, minionsPlayed: 0 },
  };
}

const SAVE_KEY = 'project4.save.v1';
export function loadProfile(): Profile {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return createProfile();
    const data = JSON.parse(raw) as Partial<Profile>;
    if (data.version !== 1 || !data.owned || !Array.isArray(data.decks)) return createProfile();
    const fallback = createProfile();
    return {
      ...fallback,
      ...data,
      owned: { ...starterOwned, ...data.owned },
      decks: data.decks.length ? data.decks : fallback.decks,
      settings: { ...fallback.settings, ...data.settings },
      stats: { ...fallback.stats, ...data.stats },
      dailyMissions: data.dailyMissions ?? fallback.dailyMissions,
      weeklyMissions: data.weeklyMissions ?? fallback.weeklyMissions,
    } as Profile;
  } catch {
    return createProfile();
  }
}
export function saveProfile(profile: Profile) {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(profile)); } catch { /* private browsing or storage quota */ }
}
export function restoreProfile(): Profile { return createProfile(); }
export function getActiveDeck(profile: Profile): Deck {
  return profile.decks.find((d) => d.id === profile.activeDeckId) ?? profile.decks[0];
}
export function getCard(id: string): CardDef | undefined { return tokenCards[id] ?? cards.find((c) => c.id === id); }
export function getAllCards(): CardDef[] { return cards as CardDef[]; }
export const rarityLabel: Record<string, string> = { common: '일반', rare: '희귀', epic: '영웅', legendary: '전설', token: '토큰' };
