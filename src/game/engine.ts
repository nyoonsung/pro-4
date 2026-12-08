import cardData from '../data/cards.json';
import starterDeck from '../data/starterDeck.json';

export type PlayerId = 0 | 1;
export type Row = 'front' | 'back';
export type ResourceMode = 'stable' | 'burst' | 'bank';
export type CardType = 'minion' | 'spell';

export interface CardDefinition {
  id: string;
  name: string;
  rarity: string;
  type: CardType;
  cost: number;
  attack: number | null;
  health: number | null;
  rulesText: string;
  quote?: string;
  copies?: number;
  packable?: boolean;
  special?: boolean;
  [key: string]: unknown;
}

export interface HandCard {
  instanceId: string;
  cardId: string;
}

export interface Unit {
  instanceId: string;
  cardId: string;
  /** Original identity retained when a card transforms during combat. */
  baseCardId?: string;
  /** Transformed display form; original cardId remains stable for existing UI/profile lookups. */
  transformedFormId?: string;
  attack: number;
  maxHealth: number;
  damage: number;
  row: Row;
  slot: number;
  summonedTurn: number;
  attacked: boolean;
  moved: boolean;
  shield: boolean;
  taunt: boolean;
  ranged: boolean;
  charge: boolean;
  stealth: boolean;
  temporaryAttack: number;
  cannotAttackBeforeTurn?: number;
  /** Turn-scoped passive-use flags; kept on the unit to make transitions deterministic. */
  flags?: Record<string, boolean | number>;
  /** A one-turn maximum-mana bonus granted by certain cards. */
  nextTurnManaBonus?: number;
  positionAttackBonus?: number;
  positionHealthBonus?: number;
}

export interface PlayerState {
  health: number;
  mana: number;
  maxMana: number;
  deck: string[];
  hand: HandCard[];
  graveyard: string[];
  /** Front slots 0–2, then back slots 0–2. */
  board: Array<Unit | null>;
  fatigue: number;
  movedThisTurn: boolean;
  delayedPenalty: number;
  delayedBonus: number;
  turnCount: number;
  flags: Record<string, boolean>;
  nextSpellDiscount: number;
  maxManaBonusNextTurn: number;
}

export interface MatchState {
  players: [PlayerState, PlayerState];
  active: PlayerId;
  phase: 'mulligan' | 'resource' | 'play' | 'over';
  turnNumber: number;
  firstPlayer: PlayerId;
  winner: 'win' | 'loss' | 'draw' | null;
  log: string[];
  resourceMode: ResourceMode | null;
  /** Internal deterministic/session bookkeeping. */
  rngState: number;
  nextInstance: number;
  mulliganFinished: [boolean, boolean];
  globalFlags: Record<string, unknown>;
}

const CARD_DEFINITIONS = cardData as CardDefinition[];
const CARD_BY_ID = new Map(CARD_DEFINITIONS.map((card) => [card.id, card]));
const TRANSFORMED_CARDS: Record<string, { base: string; name: string; attack: number; health: number }> = {
  L01_AWAKENED: { base: 'L01', name: '각성의 병문', attack: 4, health: 5 },
  L03_READY: { base: 'L03', name: '5분 뒤 출발 태완 (준비 완료)', attack: 4, health: 3 },
  L04_FINAL: { base: 'L04', name: '최종화 태윤', attack: 4, health: 5 },
};
const TRANSFORMED_DEFINITIONS = new Map(Object.entries(TRANSFORMED_CARDS).map(([id, form]) => {
  const base = CARD_BY_ID.get(form.base)!;
  return [id, { ...base, id, name: form.name, attack: form.attack, health: form.health } as CardDefinition];
}));
const COIN_ID = 'TOKEN_COIN';
const COIN: CardDefinition = {
  id: COIN_ID, name: '반짝 파편', rarity: 'token', type: 'spell', cost: 0,
  attack: null, health: null, rulesText: '이번 턴 임시 자원 +1. 후공 첫 자기 턴에만 사용 가능.',
};
const TOKEN_DEFINITIONS: Record<string, CardDefinition> = {
  TOKEN_COIN: COIN,
  TOKEN_SPORE: { id: 'TOKEN_SPORE', name: '포자', rarity: 'token', type: 'minion', cost: 0, attack: 1, health: 1, rulesText: '효과 없음.' },
  TOKEN_APPRENTICE: { id: 'TOKEN_APPRENTICE', name: '견습병', rarity: 'token', type: 'minion', cost: 0, attack: 1, health: 1, rulesText: '효과 없음.' },
  TOKEN_NOODLES: { id: 'TOKEN_NOODLES', name: '야식 라면', rarity: 'token', type: 'spell', cost: 1, attack: null, health: null, rulesText: '아군 하나를 2 회복한다.' },
  TOKEN_NOTES: { id: 'TOKEN_NOTES', name: '야간 필기', rarity: 'token', type: 'spell', cost: 1, attack: null, health: null, rulesText: '카드 한 장을 뽑는다.' },
};

export function getCard(cardId: string): CardDefinition | undefined {
  return TOKEN_DEFINITIONS[cardId] ?? TRANSFORMED_DEFINITIONS.get(cardId) ?? CARD_BY_ID.get(cardId);
}

function baseCardId(unit: Unit): string {
  return unit.baseCardId ?? unit.cardId;
}

export function getUnitCard(unit: Unit): CardDefinition | undefined {
  return getCard(unit.transformedFormId ?? unit.cardId);
}

function cloneState(state: MatchState): MatchState {
  return {
    ...state,
    players: state.players.map((p) => ({
      ...p, deck: [...p.deck], hand: p.hand.map((c) => ({ ...c })),
      graveyard: [...p.graveyard],
      board: p.board.map((u) => u ? { ...u, flags: { ...(u.flags ?? {}) } } : null),
      flags: { ...p.flags },
    })) as [PlayerState, PlayerState],
    log: [...state.log], mulliganFinished: [...state.mulliganFinished],
    globalFlags: { ...state.globalFlags },
  };
}

function random(state: MatchState): number {
  // Mulberry32: fully specified 32-bit PRNG, stored in state for pure repeatable transitions.
  let t = (state.rngState += 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  state.rngState >>>= 0;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function shuffle<T>(items: T[], state: MatchState): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random(state) * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function pushLog(state: MatchState, message: string): void {
  state.log.push(message);
  if (state.log.length > 300) state.log.splice(0, state.log.length - 300);
}

function boardUnits(player: PlayerState): Unit[] {
  return player.board.filter((unit): unit is Unit => unit !== null);
}

function slotIndex(row: Row, slot: number): number {
  return (row === 'front' ? 0 : 3) + slot;
}

function playerName(id: PlayerId): string { return id === 0 ? '플레이어' : 'AI'; }
function other(id: PlayerId): PlayerId { return id === 0 ? 1 : 0; }

function createInstance(state: MatchState, cardId: string): HandCard {
  state.nextInstance += 1;
  return { instanceId: `card-${state.nextInstance}`, cardId };
}

function addToHand(state: MatchState, owner: PlayerId, cardId: string): boolean {
  const player = state.players[owner];
  const card = createInstance(state, cardId);
  if (player.hand.length >= 10) {
    player.graveyard.push(cardId);
    pushLog(state, `${playerName(owner)}의 손패가 가득 차 ${getCard(cardId)?.name ?? cardId}을(를) 버렸습니다.`);
    return false;
  }
  player.hand.push(card);
  return true;
}

function draw(state: MatchState, owner: PlayerId): void {
  const player = state.players[owner];
  if (player.deck.length === 0) {
    player.fatigue += 1;
    damageHero(state, owner, player.fatigue);
    pushLog(state, `${playerName(owner)} 탈진 피해 ${player.fatigue}.`);
    return;
  }
  const cardId = player.deck.shift()!;
  addToHand(state, owner, cardId);
  if (player.hand.length <= 10 && !player.graveyard.includes(cardId)) {
    pushLog(state, `${playerName(owner)} 카드 한 장을 뽑았습니다.`);
  }
}

function finishIfHeroesDefeated(state: MatchState): void {
  const p0Dead = state.players[0].health <= 0;
  const p1Dead = state.players[1].health <= 0;
  if (p0Dead && p1Dead) { state.winner = 'draw'; state.phase = 'over'; }
  else if (p1Dead) { state.winner = 'win'; state.phase = 'over'; }
  else if (p0Dead) { state.winner = 'loss'; state.phase = 'over'; }
}

function damageHero(state: MatchState, owner: PlayerId, amount: number): void {
  if (amount <= 0 || state.phase === 'over') return;
  state.players[owner].health -= amount;
  finishIfHeroesDefeated(state);
}

function currentHealth(unit: Unit): number { return unit.maxHealth - unit.damage; }

function transformUnit(unit: Unit, transformedId: string): void {
  const form = TRANSFORMED_CARDS[transformedId];
  if (!form) return;
  unit.baseCardId = form.base;
  unit.transformedFormId = transformedId;
  unit.attack = form.attack;
  unit.maxHealth = form.health;
}

function applyL01Roar(state: MatchState, owner: PlayerId, unit: Unit): void {
  const allies = boardUnits(state.players[owner]).filter((ally) => ally.instanceId !== unit.instanceId
    && (unit.row === 'front'
      ? ally.row === 'front'
      : ally.row === unit.row && Math.abs(ally.slot - unit.slot) === 1));
  for (const ally of allies) ally.temporaryAttack += 1;
}

function effectiveAttack(state: MatchState, owner: PlayerId, unit: Unit): number {
  let attackValue = unit.attack + unit.temporaryAttack;
  const id = baseCardId(unit);
  if (id === 'S07' && state.players[owner].hand.length <= 2) attackValue += 1;
  if (id === 'C14' && currentHealth(unit) >= unit.maxHealth) attackValue += 1;
  // Rear support aura; there are no stacked copies of this bonus in the starter set.
  if (unit.row === 'front') {
    const supported = state.players[owner].board.some((ally) => ally?.row === 'back' && ally.slot === unit.slot && baseCardId(ally) === 'C11');
    if (supported) attackValue += 1;
  }
  for (const ally of boardUnits(state.players[owner])) {
    if (baseCardId(ally) !== 'L11') continue;
    if (ally.row === 'front' && unit.row === 'front' && Math.abs(ally.slot - unit.slot) === 1) attackValue += 1;
    if (ally.row === 'back' && unit.row === 'front' && ally.slot === unit.slot) attackValue += 2;
  }
  return Math.max(0, attackValue);
}

function damageReduction(state: MatchState, owner: PlayerId, unit: Unit): number {
  let reduction = 0;
  const id = baseCardId(unit);
  if ((id === 'S06' || id === 'L08') && unit.row === 'front' && !unit.flags?.reducedOnceThisTurn) reduction += 1;
  // C19 protects adjacent same-row allies while itself is in front.
  if (unit.row === 'front') {
    const p = state.players[owner];
    const neighboring = [unit.slot - 1, unit.slot + 1].some((slot) => slot >= 0 && slot < 3 && p.board[slot]?.cardId === 'C19');
    if (neighboring) reduction += 1;
  }
  return reduction;
}

function applyUnitDamage(state: MatchState, owner: PlayerId, unit: Unit, amount: number): number {
  if (amount <= 0) return 0;
  if (unit.stealth) unit.stealth = false;
  if (unit.shield) { unit.shield = false; return 0; }
  let reduced = amount;
  const reduction = damageReduction(state, owner, unit);
  if (reduction > 0) {
    reduced = Math.max(0, amount - reduction);
    const id = baseCardId(unit);
    if ((id === 'S06' || id === 'L08') && unit.row === 'front' && !unit.flags?.reducedOnceThisTurn) {
      unit.flags = { ...(unit.flags ?? {}), reducedOnceThisTurn: true };
    }
  }
  unit.damage += reduced;
  const id = baseCardId(unit);
  const damageTriggers = Number(unit.flags?.survivedDamageTriggersThisTurn) || 0;
  if (reduced > 0 && currentHealth(unit) > 0 && id === 'L08' && damageTriggers < 2) {
    unit.attack += 1;
    unit.flags = { ...(unit.flags ?? {}), survivedDamageTriggersThisTurn: damageTriggers + 1 };
  }
  if (id === 'L01' && !unit.flags?.awakened && currentHealth(unit) > 0 && currentHealth(unit) <= 3) {
    transformUnit(unit, 'L01_AWAKENED');
    unit.flags = { ...(unit.flags ?? {}), awakened: true };
    pushLog(state, '병문이 각성의 병문으로 변형되었습니다.');
    const ownerId = unitOwnerAndUnit(state, unit.instanceId)?.owner;
    if (ownerId !== undefined) applyL01Roar(state, ownerId, unit);
  }
  return reduced;
}

function unitOwnerAndUnit(state: MatchState, instanceId: string): { owner: PlayerId; unit: Unit } | undefined {
  for (const owner of [0, 1] as const) {
    const unit = boardUnits(state.players[owner]).find((u) => u.instanceId === instanceId);
    if (unit) return { owner, unit };
  }
  return undefined;
}

function resolveDeaths(state: MatchState): void {
  let guard = 0;
  while (guard++ < 100) {
    const orderedOwners: PlayerId[] = [state.active, other(state.active)];
    let found = false;
    for (const owner of orderedOwners) {
      const player = state.players[owner];
      const deadIndex = player.board.findIndex((unit) => unit !== null && currentHealth(unit) <= 0);
      if (deadIndex < 0) continue;
      found = true;
      const dead = player.board[deadIndex]!;
      player.board[deadIndex] = null;
      player.graveyard.push(dead.cardId);
      pushLog(state, `${getUnitCard(dead)?.name ?? dead.cardId} 파괴.`);
      if (dead.cardId === 'S14') damageHero(state, other(owner), 1);
      if (dead.cardId === 'C13') {
        const tokenSlot = deadIndex;
        const token: Unit = {
          instanceId: `token-${++state.nextInstance}`, cardId: 'TOKEN_SPORE', attack: 1, maxHealth: 1,
          damage: 0, row: tokenSlot < 3 ? 'front' : 'back', slot: tokenSlot % 3,
          summonedTurn: state.turnNumber, attacked: false, moved: false, shield: false,
          taunt: false, ranged: false, charge: false, stealth: false, temporaryAttack: 0,
        };
        player.board[tokenSlot] = token;
        pushLog(state, '포자 소환.');
      }
      finishIfHeroesDefeated(state);
      break;
    }
    if (!found) break;
  }
  finishIfHeroesDefeated(state);
}

function refreshPositionEffects(unit: Unit): void {
  unit.attack -= unit.positionAttackBonus ?? 0;
  unit.maxHealth -= unit.positionHealthBonus ?? 0;
  unit.positionAttackBonus = 0;
  unit.positionHealthBonus = 0;
  const id = baseCardId(unit);
  if (unit.row === 'front') {
    if (id === 'C05' || id === 'C25') unit.positionAttackBonus = 1;
    if (id === 'L02') unit.positionAttackBonus = 1;
    if (id === 'C01') unit.positionHealthBonus = 1;
  } else if (id === 'C25') unit.positionHealthBonus = 1;
  unit.attack += unit.positionAttackBonus;
  unit.maxHealth += unit.positionHealthBonus;
  if (id === 'S01' || id === 'C08' || id === 'C22' || id === 'C33' || id === 'L13') unit.taunt = unit.row === 'front';
  if (id === 'C03' || id === 'L12') unit.ranged = unit.row === 'back';
  else unit.ranged = getCard(unit.cardId)?.rulesText.includes('원거리') ?? false;
  if (id === 'L15') unit.stealth = unit.row === 'back';
}

function makeUnit(state: MatchState, handCard: HandCard, _owner: PlayerId, row: Row, slot: number): Unit {
  const card = getCard(handCard.cardId)!;
  const unit: Unit = {
    instanceId: handCard.instanceId, cardId: handCard.cardId, baseCardId: handCard.cardId,
    attack: card.attack ?? 0, maxHealth: card.health ?? 1, damage: 0,
    row, slot, summonedTurn: state.turnNumber, attacked: false, moved: false,
    shield: false, taunt: card.rulesText.includes('도발') && !card.rulesText.includes('전열'),
    ranged: card.rulesText.includes('원거리'), charge: card.rulesText.includes('돌진'),
    stealth: card.rulesText.includes('잠행'), temporaryAttack: 0, flags: {},
    positionAttackBonus: 0, positionHealthBonus: 0,
  };
  refreshPositionEffects(unit);
  return unit;
}

function randomUnit(state: MatchState, candidates: Unit[]): Unit | undefined {
  if (!candidates.length) return undefined;
  return candidates[Math.floor(random(state) * candidates.length)];
}

function healUnit(state: MatchState, owner: PlayerId, unit: Unit, amount: number): void {
  const before = currentHealth(unit);
  unit.damage = Math.max(0, unit.damage - amount);
  if (currentHealth(unit) > before) {
    const p = state.players[owner];
    for (const ally of boardUnits(p)) {
      if (ally.cardId === 'C06' && !ally.flags?.healedOnceThisTurn) {
        ally.maxHealth += 1;
        ally.flags = { ...(ally.flags ?? {}), healedOnceThisTurn: true };
      }
    }
  }
}

function applySummonEffect(state: MatchState, owner: PlayerId, unit: Unit, targetId?: string): void {
  const enemy = other(owner);
  const allies = boardUnits(state.players[owner]).filter((u) => u.instanceId !== unit.instanceId);
  const enemies = boardUnits(state.players[enemy]);
  switch (unit.cardId) {
    case 'L01': applyL01Roar(state, owner, unit); break;
    case 'L04':
      if ((Number(state.globalFlags[`spellsPlayed_${owner}`]) || 0) >= 2) {
        transformUnit(unit, 'L04_FINAL');
        unit.flags = { ...(unit.flags ?? {}), transformed: true };
      }
      break;
    case 'L05': {
      const top = state.players[owner].deck.shift();
      if (top) {
        pushLog(state, `${playerName(owner)} 덱 맨 위 ${getCard(top)?.name ?? top} 공개.`);
        if (getCard(top)?.type === 'spell') addToHand(state, owner, top);
        else {
          state.players[owner].deck.push(top);
          if (getCard(top)?.type === 'minion') unit.maxHealth += 2;
        }
      }
      break;
    }
    case 'L07': if (state.players[owner].hand.length <= 2) draw(state, owner); break;
    case 'L14': {
      const firstTarget = randomUnit(state, boardUnits(state.players[owner]));
      if (firstTarget) healUnit(state, owner, firstTarget, 2);
      const attackTarget = unit.row === 'front'
        ? randomUnit(state, boardUnits(state.players[owner]))
        : firstTarget;
      if (attackTarget) attackTarget.temporaryAttack += 1;
      break;
    }
    case 'S02': state.players[owner].nextSpellDiscount += 1; break;
    case 'L10':
      addToHand(state, owner, 'TOKEN_NOODLES');
      if (unit.row === 'back') draw(state, owner);
      break;
    case 'S03': {
      const target = allies.find((ally) => ally.instanceId === targetId);
      if (target) target.temporaryAttack += 1;
      break;
    }
    case 'S08': {
      const p = state.players[owner];
      const top = p.deck.shift();
      if (top) {
        if (getCard(top)?.type === 'spell') addToHand(state, owner, top);
        else p.deck.push(top);
      }
      break;
    }
    case 'S11': {
      const candidates = enemies.filter((u) => u.row === 'front');
      const target = candidates.find((enemyUnit) => enemyUnit.instanceId === targetId);
      if (target) target.temporaryAttack -= 1;
      break;
    }
    case 'S12': {
      const target = boardUnits(state.players[owner]).find((ally) => ally.instanceId === targetId);
      if (target) healUnit(state, owner, target, unit.row === 'back' ? 3 : 2);
      break;
    }
    case 'S20': {
      const target = randomUnit(state, enemies);
      if (target) { applyUnitDamage(state, enemy, target, 2); resolveDeaths(state); }
      break;
    }
    case 'S21': draw(state, owner); break;
    case 'C02': if (!state.players[enemy].board.slice(0, 3).some(Boolean)) unit.attack += 1; break;
    case 'C04': state.players[owner].mana += 1; break;
    case 'C09': {
      const machine = allies.find((u) => getCard(u.cardId)?.rulesText.includes('기계'));
      if (machine) healUnit(state, owner, machine, 1);
      break;
    }
    case 'C13': break;
    case 'C18': {
      const p = state.players[owner];
      const top = p.deck[0];
      if (top && getCard(top)?.type === 'minion') { p.deck.shift(); addToHand(state, owner, top); }
      break;
    }
    case 'C20': {
      const target = randomUnit(state, allies);
      if (target) healUnit(state, owner, target, 2);
      break;
    }
    case 'C23': {
      const target = randomUnit(state, enemies);
      if (target) target.temporaryAttack -= 1;
      break;
    }
    case 'C29': unit.nextTurnManaBonus = 1; break;
    case 'C30': for (const target of boardUnits(state.players[owner]).filter((u) => u.row === 'back')) healUnit(state, owner, target, 1); break;
    case 'C31': {
      const target = randomUnit(state, enemies.filter((u) => u.row === 'back'));
      if (target) applyUnitDamage(state, enemy, target, 1);
      break;
    }
    default: break;
  }
  resolveDeaths(state);
}

function legalSpellTarget(state: MatchState, owner: PlayerId, cardId: string, targetId?: string): Unit | undefined {
  if (!targetId) return undefined;
  const found = unitOwnerAndUnit(state, targetId);
  if (!found) return undefined;
  const friendly = found.owner === owner;
  if (['S04', 'S05', 'S10', 'TOKEN_NOODLES', 'C37', 'C38', 'C39', 'C44', 'C45'].includes(cardId)) return friendly ? found.unit : undefined;
  if (['S09', 'C36', 'C43', 'C46', 'C47'].includes(cardId)) return !friendly ? found.unit : undefined;
  if (cardId === 'S17') {
    if (friendly) return undefined;
    if (state.players[owner].board.slice(3, 6).every((u) => !u)) return found.unit;
    return found.unit;
  }
  return undefined;
}

function canPlayCard(state: MatchState, owner: PlayerId, handCard: HandCard, row?: Row, slot?: number, targetId?: string): boolean {
  const card = getCard(handCard.cardId);
  if (!card) return false;
  const player = state.players[owner];
  if (card.type === 'minion') {
    if (row === undefined || slot === undefined || slot < 0 || slot >= 3 || player.board[slotIndex(row, slot)] !== null) return false;
    const allies = boardUnits(player);
    const enemies = boardUnits(state.players[other(owner)]);
    const target = targetId ? unitOwnerAndUnit(state, targetId) : undefined;
    if (handCard.cardId === 'S03' && allies.some((u) => u.instanceId !== targetId) && (!target || target.owner !== owner || target.unit.instanceId === targetId && !allies.some((u) => u.instanceId !== targetId))) return false;
    if (handCard.cardId === 'S11' && enemies.some((u) => u.row === 'front') && (!target || target.owner === owner || target.unit.row !== 'front')) return false;
    if (handCard.cardId === 'S12' && allies.length > 0 && (!target || target.owner !== owner)) return false;
    return true;
  }
  switch (handCard.cardId) {
    case 'S04': case 'S10': case 'TOKEN_NOODLES': case 'C37': case 'C38': case 'C45': return !!legalSpellTarget(state, owner, handCard.cardId, targetId);
    case 'S05': {
      const target = legalSpellTarget(state, owner, 'S05', targetId);
      return !!target && row !== undefined && slot !== undefined && slot >= 0 && slot < 3 && target.row !== row && player.board[slotIndex(row, slot)] === null;
    }
    case 'C39': {
      const target = legalSpellTarget(state, owner, 'C39', targetId);
      return !!target && target.row === 'back' && row === 'front' && slot !== undefined && slot >= 0 && slot < 3 && player.board[slotIndex('front', slot)] === null;
    }
    case 'C44': {
      const target = legalSpellTarget(state, owner, 'C44', targetId);
      return !!target && row !== undefined && slot !== undefined && target.row !== row && slot >= 0 && slot < 3 && player.board[slotIndex(row, slot)] === null;
    }
    case 'S09': return !!legalSpellTarget(state, owner, handCard.cardId, targetId);
    case 'C36': case 'C47': return targetId === 'hero' || !!legalSpellTarget(state, owner, handCard.cardId, targetId);
    case 'C43': return !!legalSpellTarget(state, owner, handCard.cardId, targetId);
    case 'C46': return state.players[owner].board.slice(0, 3).some(Boolean) && !!legalSpellTarget(state, owner, handCard.cardId, targetId);
    case 'S17': {
      if (targetId === 'hero') return !player.board.slice(3, 6).every((u) => !u);
      const target = legalSpellTarget(state, owner, handCard.cardId, targetId);
      if (!target) return false;
      return !player.board.slice(3, 6).every((u) => !u) || !target.stealth;
    }
    case 'C40': return player.board.slice(0, 3).some((unit) => !unit);
    case COIN_ID: return owner !== state.firstPlayer && player.turnCount === 1;
    default: return true;
  }
}

function spellCost(state: MatchState, owner: PlayerId, cardId: string, base: number): number {
  const player = state.players[owner];
  if (cardId === COIN_ID) return 0;
  const discount = player.nextSpellDiscount;
  return Math.max(1, base - discount);
}

function applySpell(state: MatchState, owner: PlayerId, cardId: string, targetId?: string, row?: Row, slot?: number): void {
  const player = state.players[owner];
  const enemy = other(owner);
  const target = legalSpellTarget(state, owner, cardId, targetId);
  switch (cardId) {
    case COIN_ID: player.mana += 1; break;
    case 'S04': if (target) target.shield = true; break;
    case 'S05': if (target && row && slot !== undefined) {
      const origin = slotIndex(target.row, target.slot);
      const destination = slotIndex(row, slot);
      player.board[origin] = null;
      player.board[destination] = target;
      target.row = row; target.slot = slot; target.moved = true;
      refreshPositionEffects(target);
    } break;
    case 'S09': if (target) applyUnitDamage(state, enemy, target, 2); break;
    case 'S10': if (target) healUnit(state, owner, target, 3); break;
    case 'S17': if (targetId === 'hero') damageHero(state, enemy, 3); else if (target) applyUnitDamage(state, enemy, target, 3); break;
    case 'C36': {
      const amount = player.flags.usedSpellThisTurn ? 2 : 1;
      if (targetId === 'hero') damageHero(state, enemy, amount);
      else if (target) applyUnitDamage(state, enemy, target, amount);
      break;
    }
    case 'C37': if (target) target.temporaryAttack += 2; break;
    case 'C38': if (target) healUnit(state, owner, target, 2); break;
    case 'C39': if (target && slot !== undefined) {
      player.board[slotIndex(target.row, target.slot)] = null;
      player.board[slotIndex('front', slot)] = target;
      target.row = 'front'; target.slot = slot; target.moved = true; target.temporaryAttack += 1;
      refreshPositionEffects(target);
    } break;
    case 'C40': {
      let created = 0;
      for (let frontSlot = 0; frontSlot < 3 && created < 2; frontSlot += 1) {
        const index = slotIndex('front', frontSlot);
        if (player.board[index]) continue;
        const handCard = createInstance(state, 'TOKEN_APPRENTICE');
        player.board[index] = makeUnit(state, handCard, owner, 'front', frontSlot);
        pushLog(state, '견습병 소환.');
        created += 1;
      }
      break;
    }
    case 'C41': player.mana += 2; player.delayedPenalty += 1; break;
    case 'C42': {
      draw(state, owner);
      if (player.board.slice(3, 6).some(Boolean)) {
        draw(state, owner);
        if (player.hand.length) {
          const index = player.hand.reduce((best, item, i) => (getCard(item.cardId)?.cost ?? 0) > (getCard(player.hand[best].cardId)?.cost ?? 0) ? i : best, 0);
          const [returned] = player.hand.splice(index, 1);
          player.deck.push(returned.cardId);
          pushLog(state, `${getCard(returned.cardId)?.name ?? returned.cardId}을(를) 덱 맨 아래로 보냈습니다.`);
        }
      }
      break;
    }
    case 'C43': if (target) { applyUnitDamage(state, enemy, target, 2); target.cannotAttackBeforeTurn = state.turnNumber + 1; } break;
    case 'C44': if (target && row && slot !== undefined) {
      player.board[slotIndex(target.row, target.slot)] = null;
      player.board[slotIndex(row, slot)] = target;
      target.row = row; target.slot = slot; target.moved = true; target.attacked = true;
      refreshPositionEffects(target);
      draw(state, owner);
    } break;
    case 'C45': if (target) target.shield = true; break;
    case 'C46': if (target) applyUnitDamage(state, enemy, target, 3); break;
    case 'C47': {
      if (targetId === 'hero') damageHero(state, enemy, 3);
      else if (target) applyUnitDamage(state, enemy, target, target.row === 'back' ? 4 : 3);
      break;
    }
    case 'C48': for (const ally of boardUnits(player).filter((unit) => unit.row === 'front')) healUnit(state, owner, ally, 2); break;
    case 'C49': {
      const amount = player.board.slice(3, 6).filter(Boolean).length >= 2 ? 2 : 1;
      for (const victim of boardUnits(state.players[enemy])) applyUnitDamage(state, enemy, victim, amount);
      break;
    }
    case 'C50': draw(state, owner); draw(state, owner); player.mana = Math.max(0, player.mana - 1); break;
    case 'TOKEN_NOODLES': {
      if (target) healUnit(state, owner, target, 2);
      break;
    }
    case 'TOKEN_NOTES': draw(state, owner); break;
    default: break;
  }
  if (cardId !== COIN_ID) player.nextSpellDiscount = 0;
  player.flags.usedSpellThisTurn = true;
  const spellsPlayedKey = `spellsPlayed_${owner}`;
  const spellsPlayed = (Number(state.globalFlags[spellsPlayedKey]) || 0) + 1;
  state.globalFlags[spellsPlayedKey] = spellsPlayed;
  if (spellsPlayed >= 2) {
    for (const unit of boardUnits(player)) {
      if (baseCardId(unit) === 'L04' && !unit.flags?.transformed) {
        transformUnit(unit, 'L04_FINAL');
        unit.flags = { ...(unit.flags ?? {}), transformed: true };
        pushLog(state, '태윤이 최종화 태윤으로 변형되었습니다.');
      }
    }
  }
  // A few straightforward spell-triggered effects are shared by non-starter cards.
  for (const unit of boardUnits(player)) {
    if (unit.cardId === 'C24' && !unit.flags?.drewForSpellThisTurn) {
      unit.flags = { ...(unit.flags ?? {}), drewForSpellThisTurn: true };
      draw(state, owner);
    }
    if (unit.cardId === 'C26' && !unit.flags?.dealtForSpellThisTurn) {
      unit.flags = { ...(unit.flags ?? {}), dealtForSpellThisTurn: true };
      const victim = randomUnit(state, boardUnits(state.players[enemy]));
      if (victim) applyUnitDamage(state, enemy, victim, 1);
    }
  }
  resolveDeaths(state);
}

function beginTurn(state: MatchState, owner: PlayerId, initial = false): void {
  const player = state.players[owner];
  state.active = owner;
  state.turnNumber += 1;
  player.turnCount += 1;
  player.maxMana = Math.min(10, player.maxMana + 1);
  if (player.maxManaBonusNextTurn > 0) {
    player.maxMana = Math.min(10, player.maxMana + player.maxManaBonusNextTurn);
    player.maxManaBonusNextTurn = 0;
  }
  player.mana = player.maxMana;
  if (player.delayedPenalty) {
    player.mana = Math.max(0, player.mana - player.delayedPenalty);
    player.delayedPenalty = 0;
  }
  if (player.delayedBonus) {
    player.mana += player.delayedBonus;
    player.delayedBonus = 0;
  }
  player.movedThisTurn = false;
  player.flags = { usedSpellThisTurn: false };
  for (const unit of boardUnits(player)) {
    unit.attacked = false; unit.moved = false;
    unit.flags = { ...(unit.flags ?? {}), reducedOnceThisTurn: false, survivedDamageTriggersThisTurn: 0,
      healedOnceThisTurn: false, drewForSpellThisTurn: false, dealtForSpellThisTurn: false, extraAttackUsedThisTurn: false };
    if (baseCardId(unit) === 'L03' && !unit.flags.transformed && unit.summonedTurn < state.turnNumber) {
      transformUnit(unit, 'L03_READY');
      unit.flags = { ...(unit.flags ?? {}), transformed: true };
      pushLog(state, '태완이 준비 완료 상태로 변형되었습니다.');
    }
    if (baseCardId(unit) === 'L06') {
      const attackNext = typeof unit.flags.growthAttackNext === 'boolean' ? unit.flags.growthAttackNext : unit.row === 'front';
      if (attackNext) unit.attack += 1;
      else unit.maxHealth += 1;
      unit.flags = { ...(unit.flags ?? {}), growthAttackNext: !attackNext };
    }
    if (unit.nextTurnManaBonus) {
      const beforeBonus = player.maxMana;
      player.maxMana = Math.min(10, player.maxMana + unit.nextTurnManaBonus);
      player.mana += player.maxMana - beforeBonus;
      unit.nextTurnManaBonus = 0;
    }
  }
  state.resourceMode = null;
  state.phase = 'resource';
  if (!initial && player.turnCount > 1) state.globalFlags.pendingDrawFor = owner;
  if (owner !== state.firstPlayer && player.turnCount === 1) addToHand(state, owner, COIN_ID);
  pushLog(state, `${playerName(owner)}의 ${player.turnCount}번째 턴 시작.`);
}

export function createMatch(deckIds: string[], seed = 0x4a17c3, aiDeckIds: string[] = starterDeck as string[]): MatchState {
  const normalizedSeed = Number.isFinite(seed) ? (seed >>> 0) : 0x4a17c3;
  const newPlayer = (): PlayerState => ({
    health: 30, mana: 0, maxMana: 0, deck: [], hand: [], graveyard: [],
    board: Array(6).fill(null), fatigue: 0, movedThisTurn: false,
    delayedPenalty: 0, delayedBonus: 0, turnCount: 0, flags: {},
    nextSpellDiscount: 0, maxManaBonusNextTurn: 0,
  });
  const state: MatchState = {
    players: [newPlayer(), newPlayer()],
    active: 0, phase: 'mulligan', turnNumber: 0, firstPlayer: 0,
    winner: null, log: [], resourceMode: null,
    rngState: normalizedSeed || 0x6d2b79f5, nextInstance: 0,
    mulliganFinished: [false, false], globalFlags: {},
  };
  state.firstPlayer = random(state) < 0.5 ? 0 : 1;
  for (const owner of [0, 1] as const) {
    const sourceDeck = owner === 0 ? deckIds : aiDeckIds;
    state.players[owner].deck = shuffle(sourceDeck, state);
    const count = owner === state.firstPlayer ? 3 : 4;
    for (let i = 0; i < count; i += 1) {
      const cardId = state.players[owner].deck.shift();
      if (cardId) addToHand(state, owner, cardId);
    }
  }
  state.active = 0; // The human's mulligan is presented first; AI keeps its opening hand.
  pushLog(state, `${playerName(state.firstPlayer)} 선공.`);
  return state;
}

export function finishMulliganForSeat(input: MatchState, seat: PlayerId, selectedHandIndexes: number[]): MatchState {
  const state = cloneState(input);
  if (state.phase !== 'mulligan' || state.mulliganFinished[seat]) return state;
  const player = state.players[seat];
  const indices = [...new Set(selectedHandIndexes)].filter((i) => Number.isInteger(i) && i >= 0 && i < player.hand.length).sort((a, b) => b - a);
  const replacements: string[] = [];
  for (const index of indices) {
    const [old] = player.hand.splice(index, 1);
    player.deck.push(old.cardId);
    const replacement = player.deck.shift();
    if (replacement) replacements.push(replacement);
  }
  player.deck = shuffle(player.deck, state);
  for (const cardId of replacements) addToHand(state, seat, cardId);
  state.mulliganFinished[seat] = true;
  pushLog(state, `${playerName(seat)} 멀리건 완료.`);
  if (state.mulliganFinished[0] && state.mulliganFinished[1]) beginTurn(state, state.firstPlayer, true);
  return state;
}

export function finishMulligan(input: MatchState, selectedHandIndexes: number[]): MatchState {
  if (input.phase !== 'mulligan' || input.mulliganFinished[0]) return cloneState(input);
  let state = finishMulliganForSeat(input, 0, selectedHandIndexes);
  state = finishMulliganForSeat(state, 1, []); // The basic AI keeps its legal opening hand.
  if (state.active === 1 && state.phase === 'resource') return chooseResource(state, aiResourceMode(state));
  return state;
}

export function chooseResource(input: MatchState, mode: ResourceMode): MatchState {
  const state = cloneState(input);
  if (state.phase !== 'resource' || state.winner !== null || !(['stable', 'burst', 'bank'] as string[]).includes(mode)) return state;
  const player = state.players[state.active];
  if (mode === 'bank' && player.mana < 1) return state;
  if (mode === 'burst') { player.mana += 2; player.delayedPenalty = 2; }
  else if (mode === 'bank') { player.mana -= 1; player.delayedBonus = 1; }
  state.resourceMode = mode;
  state.phase = 'play';
  pushLog(state, `${playerName(state.active)} 자원 선택: ${mode}.`);
  if (state.globalFlags.pendingDrawFor === state.active) {
    delete state.globalFlags.pendingDrawFor;
    draw(state, state.active);
  }
  return state;
}

export function getLegalSlots(state: MatchState): Array<{ row: Row; slot: number }> {
  if (state.phase !== 'play' || state.winner !== null) return [];
  const board = state.players[state.active].board;
  const slots: Array<{ row: Row; slot: number }> = [];
  for (const row of ['front', 'back'] as const) for (let slot = 0; slot < 3; slot += 1) {
    if (!board[slotIndex(row, slot)]) slots.push({ row, slot });
  }
  return slots;
}

export function playCard(input: MatchState, instanceId: string, row?: Row, slot?: number, targetInstanceId?: string): MatchState {
  const state = cloneState(input);
  if (state.phase !== 'play' || state.winner !== null) return state;
  const owner = state.active;
  const player = state.players[owner];
  const handIndex = player.hand.findIndex((card) => card.instanceId === instanceId);
  if (handIndex < 0) return state;
  const handCard = player.hand[handIndex];
  const card = getCard(handCard.cardId);
  if (!card) return state;
  const cost = card.type === 'spell' ? spellCost(state, owner, card.id, card.cost) : card.cost;
  if (player.mana < cost || !canPlayCard(state, owner, handCard, row, slot, targetInstanceId)) return state;
  player.mana -= cost;
  player.hand.splice(handIndex, 1);
  if (card.type === 'minion') {
    const unit = makeUnit(state, handCard, owner, row!, slot!);
    player.board[slotIndex(row!, slot!)] = unit;
    pushLog(state, `${playerName(owner)} ${card.name} 소환.`);
    applySummonEffect(state, owner, unit, targetInstanceId);
  } else {
    player.graveyard.push(card.id);
    pushLog(state, `${playerName(owner)} ${card.name} 사용.`);
    applySpell(state, owner, card.id, targetInstanceId, row, slot);
  }
  return state;
}

function enemyTaunts(state: MatchState, owner: PlayerId): Unit[] {
  return boardUnits(state.players[other(owner)]).filter((unit) => hasTaunt(state, other(owner), unit));
}

function hasTaunt(state: MatchState, owner: PlayerId, unit: Unit): boolean {
  if (unit.taunt || baseCardId(unit) === 'L13' && unit.row === 'front') return true;
  return unit.row === 'front' && baseCardId(state.players[owner].board[unit.slot + 3] ?? unit) === 'L13';
}

function legalAttackTargetsForUnit(state: MatchState, owner: PlayerId, attacker: Unit): Array<Unit | 'hero'> {
  const enemies = boardUnits(state.players[other(owner)]);
  const taunts = enemies.filter((unit) => hasTaunt(state, other(owner), unit));
  if (taunts.length) return taunts.filter((u) => !u.stealth);
  const front = enemies.filter((unit) => unit.row === 'front' && !unit.stealth);
  const back = enemies.filter((unit) => unit.row === 'back' && !unit.stealth);
  if (attacker.row === 'back' && !attacker.ranged && baseCardId(attacker) !== 'L15') return [];
  const hasFront = enemies.some((unit) => unit.row === 'front');
  const hasBack = enemies.some((unit) => unit.row === 'back');
  if (hasFront) return attacker.ranged ? [...front, ...back] : front;
  if (hasBack) return back;
  if (attacker.cardId === 'C17' && attacker.summonedTurn === state.turnNumber) return [];
  return ['hero'];
}

export function getLegalTargets(state: MatchState, attackerInstanceId: string): Array<{ id: string; label: string }> {
  if (state.phase !== 'play' || state.winner !== null) return [];
  const found = unitOwnerAndUnit(state, attackerInstanceId);
  if (!found || found.owner !== state.active) return [];
  const { unit } = found;
  if (unit.attacked || unit.moved || unit.cannotAttackBeforeTurn === state.turnNumber || (unit.summonedTurn === state.turnNumber && !unit.charge)) return [];
  if (unit.row === 'back' && !unit.ranged && baseCardId(unit) !== 'L15') return [];
  return legalAttackTargetsForUnit(state, state.active, unit).map((target) => target === 'hero'
    ? { id: 'hero', label: '상대 영웅' }
    : { id: target.instanceId, label: getUnitCard(target)?.name ?? target.cardId });
}

function attackValid(state: MatchState, attackerId: string, targetId: string): boolean {
  return getLegalTargets(state, attackerId).some((target) => target.id === targetId);
}

export function attack(input: MatchState, attackerInstanceId: string, targetInstanceId: string | 'hero'): MatchState {
  const state = cloneState(input);
  if (state.phase !== 'play' || state.winner !== null || !attackValid(state, attackerInstanceId, targetInstanceId)) return state;
  const attackerFound = unitOwnerAndUnit(state, attackerInstanceId)!;
  const attackerOwner = attackerFound.owner;
  const defenderOwner = other(attackerOwner);
  const attacker = attackerFound.unit;
  const attackerDamage = effectiveAttack(state, attackerOwner, attacker);
  attacker.attacked = true;
  attacker.stealth = false;
  if (targetInstanceId === 'hero') {
    damageHero(state, defenderOwner, attackerDamage);
    if (baseCardId(attacker) === 'L15') {
      if (attacker.row === 'back') attacker.shield = true;
      else healUnit(state, attackerOwner, attacker, 1);
    }
    pushLog(state, `${getUnitCard(attacker)?.name ?? attacker.cardId}이(가) 상대 영웅을 공격.`);
    return state;
  }
  const targetFound = unitOwnerAndUnit(state, targetInstanceId);
  if (!targetFound) return state;
  const target = targetFound.unit;
  const defenderDamage = effectiveAttack(state, defenderOwner, target);
  // Compute both strikes before death resolution so combat damage is simultaneous.
  applyUnitDamage(state, defenderOwner, target, attackerDamage);
  const targetKilledByStrike = currentHealth(target) <= 0;
  applyUnitDamage(state, attackerOwner, attacker, defenderDamage);
  if (target.cardId === 'S19' || (target.cardId === 'C28' && target.row === 'front')) {
    applyUnitDamage(state, attackerOwner, attacker, 1);
  }
  resolveDeaths(state);
  const survivingAttacker = unitOwnerAndUnit(state, attackerInstanceId)?.unit;
  if (survivingAttacker && baseCardId(survivingAttacker) === 'L15') {
    if (survivingAttacker.row === 'back') survivingAttacker.shield = true;
    else healUnit(state, attackerOwner, survivingAttacker, 1);
  }
  if (survivingAttacker && targetKilledByStrike && baseCardId(survivingAttacker) === 'L12'
      && survivingAttacker.row === 'front' && !survivingAttacker.flags?.extraAttackUsedThisTurn) {
    survivingAttacker.attacked = false;
    survivingAttacker.flags = { ...(survivingAttacker.flags ?? {}), extraAttackUsedThisTurn: true };
    pushLog(state, '원호가 적을 처치해 한 번 더 공격할 수 있습니다.');
  }
  pushLog(state, `${getUnitCard(attacker)?.name ?? attacker.cardId}이(가) ${getUnitCard(target)?.name ?? target.cardId}을(를) 공격.`);
  return state;
}

export function moveUnit(input: MatchState, instanceId: string, row: Row, slot: number): MatchState {
  const state = cloneState(input);
  if (state.phase !== 'play' || state.winner !== null || !Number.isInteger(slot) || slot < 0 || slot > 2) return state;
  const owner = state.active;
  const player = state.players[owner];
  const found = unitOwnerAndUnit(state, instanceId);
  if (!found || found.owner !== owner || player.movedThisTurn || found.unit.moved || found.unit.attacked || found.unit.summonedTurn === state.turnNumber) return state;
  const unit = found.unit;
  const destination = slotIndex(row, slot);
  if (unit.row === row && unit.slot === slot || player.board[destination]) return state;
  player.board[slotIndex(unit.row, unit.slot)] = null;
  player.board[destination] = unit;
  unit.row = row; unit.slot = slot; unit.moved = true;
  refreshPositionEffects(unit);
  player.movedThisTurn = true;
  if (unit.cardId === 'C10') unit.maxHealth += 1;
  if (unit.cardId === 'C27' || boardUnits(player).some((u) => u.cardId === 'C27')) {
    const front = boardUnits(player).filter((u) => u.row === 'front');
    const target = randomUnit(state, front);
    if (target) healUnit(state, owner, target, 1);
  }
  if (row === 'front' && unit.cardId === 'S16') unit.temporaryAttack += 1;
  if (row === 'front' && unit.cardId === 'C34') unit.charge = true;
  resolveDeaths(state);
  pushLog(state, `${getUnitCard(unit)?.name ?? unit.cardId} 이동.`);
  return state;
}

function cleanupTurn(state: MatchState, owner: PlayerId): void {
  const player = state.players[owner];
  // Resolve end-of-turn effects in deterministic front-left to back-right board order.
  for (let index = 0; index < 6; index += 1) {
    const unit = player.board[index];
    if (!unit) continue;
    if (baseCardId(unit) === 'L02' && unit.row === 'back') {
      draw(state, owner);
      if (player.hand.length) {
        const discardIndex = Math.floor(random(state) * player.hand.length);
        const [returned] = player.hand.splice(discardIndex, 1);
        player.deck.push(returned.cardId);
        pushLog(state, `${getCard(returned.cardId)?.name ?? returned.cardId}을(를) 덱 맨 아래로 보냈습니다.`);
      }
    }
    if (baseCardId(unit) === 'L09') {
      const candidates = boardUnits(player).filter((ally) => ally.instanceId !== unit.instanceId);
      const target = candidates.sort((a, b) => currentHealth(a) - currentHealth(b))[0];
      if (target) healUnit(state, owner, target, 2);
    }
    if (unit.cardId === 'S15' && unit.row === 'back') {
      const front = player.board[unit.slot];
      if (front) healUnit(state, owner, front, 1);
    }
    if (unit.cardId === 'S16' && unit.row === 'back') healUnit(state, owner, unit, 1);
    if (unit.cardId === 'C16' && player.flags.usedSpellThisTurn) healUnit(state, owner, unit, 1);
    if (unit.cardId === 'L16' && player.hand.length <= 3) addToHand(state, owner, 'TOKEN_NOTES');
    if (unit.cardId === 'C21' && unit.row === 'back') {
      const front = player.board[unit.slot];
      if (front) front.temporaryAttack += 1;
    }
    if (unit.cardId === 'C33' && unit.row === 'front') {
      const back = player.board[unit.slot + 3];
      if (back) back.shield = true;
    }
  }
  resolveDeaths(state);
  // Temporary bonuses/debuffs and an unused coin expire with the current turn.
  for (const side of [0, 1] as const) {
    for (const unit of boardUnits(state.players[side])) unit.temporaryAttack = 0;
  }
  const coinIndex = player.hand.findIndex((card) => card.cardId === COIN_ID);
  if (coinIndex >= 0) {
    player.hand.splice(coinIndex, 1);
    player.graveyard.push(COIN_ID);
    pushLog(state, '사용하지 않은 반짝 파편이 사라졌습니다.');
  }
  player.nextSpellDiscount = 0;
}

function endTurnInternal(input: MatchState, automateAi: boolean): MatchState {
  const state = cloneState(input);
  if (state.phase !== 'play' || state.winner !== null) return state;
  const ending = state.active;
  cleanupTurn(state, ending);
  if (state.winner !== null) return state;
  const next = other(ending);
  beginTurn(state, next, false);
  if (automateAi && next === 1) return chooseResource(state, aiResourceMode(state));
  return state;
}

export function endTurn(input: MatchState): MatchState { return endTurnInternal(input, true); }

/** PvP server transition: begins the other player's resource phase without AI automation. */
export function endTurnForPvP(input: MatchState): MatchState { return endTurnInternal(input, false); }

function aiResourceMode(state: MatchState): ResourceMode {
  const p = state.players[1];
  if (p.mana >= 4 && p.hand.some((c) => (getCard(c.cardId)?.cost ?? 99) > p.mana && (getCard(c.cardId)?.cost ?? 99) <= p.mana + 2)) return 'burst';
  if (p.mana >= 3 && p.hand.length <= 3) return 'bank';
  return 'stable';
}

function aiPlayCandidate(state: MatchState): MatchState | undefined {
  const p = state.players[1];
  const hand = [...p.hand];
  // Remove enemy taunts before investing in board development; otherwise prefer a useful affordable minion.
  const taunts = enemyTaunts(state, 1);
  if (taunts.length) {
    for (const card of hand) {
      const def = getCard(card.cardId);
      if (!def || def.type !== 'spell' || !['S09', 'S17'].includes(card.cardId) || p.mana < spellCost(state, 1, def.id, def.cost)) continue;
      const target = taunts.find((u) => currentHealth(u) <= (card.cardId === 'S09' ? 2 : 3)) ?? taunts[0];
      const after = playCard(state, card.instanceId, undefined, undefined, target.instanceId);
      if (after !== state && after.players[1].hand.length < p.hand.length) return after;
    }
  }
  const playable = hand.map((card) => ({ card, def: getCard(card.cardId) }))
    .filter((x): x is { card: HandCard; def: CardDefinition } => !!x.def)
    .filter(({ card, def }) => p.mana >= (def.type === 'spell' ? spellCost(state, 1, def.id, def.cost) : def.cost))
    .sort((a, b) => b.def.cost - a.def.cost);
  for (const { card, def } of playable) {
    if (def.type === 'minion') {
      const slots = getLegalSlots(state);
      if (!slots.length) continue;
      const preferredRow: Row = def.rulesText.includes('도발') ? 'front' : 'back';
      const place = slots.find((s) => s.row === preferredRow) ?? slots[0];
      let summonTarget: Unit | undefined;
      if (card.cardId === 'S03') summonTarget = boardUnits(p).sort((a, b) => effectiveAttack(state, 1, b) - effectiveAttack(state, 1, a))[0];
      if (card.cardId === 'S11') summonTarget = boardUnits(state.players[0]).filter((u) => u.row === 'front').sort((a, b) => effectiveAttack(state, 0, b) - effectiveAttack(state, 0, a))[0];
      if (card.cardId === 'S12') summonTarget = boardUnits(p).filter((u) => u.damage > 0).sort((a, b) => b.damage - a.damage)[0] ?? boardUnits(p)[0];
      const next = playCard(state, card.instanceId, place.row, place.slot, summonTarget?.instanceId);
      if (next.players[1].hand.length < p.hand.length) return next;
    } else if (card.cardId === 'S09' || card.cardId === 'S17') {
      const targets = boardUnits(state.players[0]).filter((u) => card.cardId !== 'S17' || !p.board.slice(3, 6).every((x) => !x));
      const target = targets.sort((a, b) => currentHealth(a) - currentHealth(b))[0];
      if (!target && !(card.cardId === 'S17' && p.board.slice(3, 6).some(Boolean))) continue;
      const targetId = target?.instanceId ?? (card.cardId === 'S17' ? 'hero' : undefined);
      const next = playCard(state, card.instanceId, undefined, undefined, targetId);
      if (next.players[1].hand.length < p.hand.length) return next;
    } else if (card.cardId === 'S04' || card.cardId === 'S10' || card.cardId === 'TOKEN_NOODLES') {
      const damaged = boardUnits(p).filter((u) => card.cardId === 'S04' ? !u.shield : u.damage > 0).sort((a, b) => b.damage - a.damage)[0];
      if (!damaged) continue;
      const next = playCard(state, card.instanceId, undefined, undefined, damaged.instanceId);
      if (next.players[1].hand.length < p.hand.length) return next;
    } else {
      const next = playCard(state, card.instanceId);
      if (next.players[1].hand.length < p.hand.length) return next;
    }
  }
  return undefined;
}

export function runAiTurn(input: MatchState): MatchState {
  let state = cloneState(input);
  if (state.active !== 1 || state.phase === 'over' || state.phase === 'mulligan') return state;
  if (state.phase === 'resource') state = chooseResource(state, aiResourceMode(state));
  if (state.phase !== 'play') return state;
  // Hard action cap ensures deterministic termination even if new effects create extra legal actions.
  for (let action = 0; action < 60 && state.active === 1 && state.phase === 'play' && state.winner === null; action += 1) {
    const attackers = boardUnits(state.players[1]).filter((u) => getLegalTargets(state, u.instanceId).length > 0);
    let acted = false;
    for (const unit of attackers) {
      const targets = getLegalTargets(state, unit.instanceId);
      const hero = targets.find((t) => t.id === 'hero');
      const lethal = hero && state.players[0].health <= effectiveAttack(state, 1, unit);
      const chosen = lethal ? hero : targets.find((t) => t.id !== 'hero' && enemyTaunts(state, 1).some((taunt) => taunt.instanceId === t.id)) ?? targets.find((t) => t.id !== 'hero') ?? hero;
      if (!chosen) continue;
      const next = attack(state, unit.instanceId, chosen.id);
      if (next.players[1].board.some((u) => u?.instanceId === unit.instanceId && u.attacked) || next.players[0].health < state.players[0].health) {
        state = next; acted = true; break;
      }
    }
    if (acted) continue;
    const played = aiPlayCandidate(state);
    if (played) { state = played; continue; }
    // After cards, use any still-legal attacks (e.g. newly summoned charge units).
    const ready = boardUnits(state.players[1]).find((u) => getLegalTargets(state, u.instanceId).length);
    if (ready) {
      const targets = getLegalTargets(state, ready.instanceId);
      const target = targets.find((t) => t.id === 'hero' && state.players[0].health <= effectiveAttack(state, 1, ready))
        ?? targets.find((t) => t.id !== 'hero') ?? targets[0];
      if (target) { state = attack(state, ready.instanceId, target.id); continue; }
    }
    // One free move, only if it can improve a non-ranged back-row unit's future attack position.
    if (!state.players[1].movedThisTurn) {
      const moveable = boardUnits(state.players[1]).find((u) => !u.attacked && !u.moved && u.summonedTurn !== state.turnNumber && u.row === 'back' && !u.ranged);
      const openFront = getLegalSlots(state).find((s) => s.row === 'front');
      if (moveable && openFront) { state = moveUnit(state, moveable.instanceId, openFront.row, openFront.slot); continue; }
    }
    break;
  }
  if (state.active === 1 && state.phase === 'play' && state.winner === null) state = endTurn(state);
  return state;
}
