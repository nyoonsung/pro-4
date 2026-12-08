import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const temp = mkdtempSync(join(tmpdir(), 'project4-engine-'));
try {
  execFileSync(process.execPath, [
    resolve(root, 'node_modules/typescript/bin/tsc'),
    'src/game/engine.ts', '--outDir', temp, '--module', 'commonjs', '--target', 'ES2022',
    '--resolveJsonModule', '--esModuleInterop', '--moduleResolution', 'node', '--skipLibCheck',
  ], { cwd: root, stdio: 'inherit' });
  const engine = createRequire(import.meta.url)(join(temp, 'game/engine.js'));
  const starterDeck = JSON.parse(readFileSync(resolve(root, 'src/data/starterDeck.json'), 'utf8'));
  const unit = (cardId, instanceId, row = 'front', slot = 0, attack = 2, health = 4) => ({
    instanceId, cardId, baseCardId: cardId, attack, maxHealth: health, damage: 0, row, slot,
    summonedTurn: 0, attacked: false, moved: false, shield: false, taunt: false,
    ranged: false, charge: false, stealth: false, temporaryAttack: 0, flags: {},
  });
  const matchWith = (cardId, seed = 0x1234) => {
    const state = engine.createMatch(Array(30).fill(cardId), seed);
    state.phase = 'play'; state.active = 0; state.turnNumber = 3;
    state.players[0].mana = 10; state.players[0].maxMana = 10; state.players[0].turnCount = 2;
    state.players[0].hand = [{ instanceId: 'h0', cardId }];
    state.players[0].board = Array(6).fill(null); state.players[1].board = Array(6).fill(null);
    return state;
  };
  const deckIsolation = engine.createMatch(Array(30).fill('C43'), 0x1234);
  assert([...deckIsolation.players[0].deck, ...deckIsolation.players[0].hand.map((card) => card.cardId)].every((id) => id === 'C43'));
  assert([...deckIsolation.players[1].deck, ...deckIsolation.players[1].hand.map((card) => card.cardId)].every((id) => starterDeck.includes(id)));
  assert([...deckIsolation.players[1].deck, ...deckIsolation.players[1].hand.map((card) => card.cardId)].some((id) => id !== 'C43'));
  let state; let next;
  state = matchWith('S03'); state.players[0].board[0] = unit('S01', 'ally');
  next = engine.playCard(state, 'h0', 'back', 0, 'ally');
  assert.equal(next.players[0].board[0].temporaryAttack, 1); assert(next.players[0].board[3]);
  state = matchWith('S03'); next = engine.playCard(state, 'h0', 'front', 0);
  assert(next.players[0].board[0]);
  state = matchWith('S11'); state.players[1].board[0] = unit('S01', 'enemy');
  next = engine.playCard(state, 'h0', 'front', 1, 'enemy');
  assert.equal(next.players[1].board[0].temporaryAttack, -1); assert(next.players[0].board[1]);
  state = matchWith('S11'); next = engine.playCard(state, 'h0', 'front', 0);
  assert(next.players[0].board[0]);
  state = matchWith('S12'); state.players[0].board[0] = unit('S01', 'wounded', 'front', 0, 2, 4); state.players[0].board[0].damage = 2;
  next = engine.playCard(state, 'h0', 'back', 0, 'wounded');
  assert.equal(next.players[0].board[0].damage, 0); assert(next.players[0].board[3]);
  state = matchWith('S12'); next = engine.playCard(state, 'h0', 'back', 0);
  assert(next.players[0].board[3]);
  state = matchWith('C36');
  next = engine.playCard(state, 'h0', undefined, undefined, 'hero');
  assert.equal(next.players[1].health, 29); assert.equal(state.players[1].health, 30);

  state = matchWith('C43'); state.players[1].board[0] = unit('S01', 'enemy');
  next = engine.playCard(state, 'h0', undefined, undefined, 'enemy');
  assert.equal(next.players[1].board[0].damage, 2); assert.equal(next.players[1].board[0].cannotAttackBeforeTurn, 4);
  next.active = 1; next.turnNumber = 4; assert.equal(engine.getLegalTargets(next, 'enemy').length, 0);
  next.turnNumber = 5; assert(engine.getLegalTargets(next, 'enemy').length > 0);

  state = matchWith('C40'); next = engine.playCard(state, 'h0');
  assert.equal(next.players[0].board.slice(0, 3).filter(Boolean).length, 2);
  assert.equal(next.players[0].board[0].cardId, 'TOKEN_APPRENTICE');
  state = matchWith('C41'); next = engine.playCard(state, 'h0');
  assert.equal(next.players[0].mana, 10); assert.equal(next.players[0].delayedPenalty, 1);

  state = matchWith('TOKEN_NOODLES'); state.players[0].board[0] = unit('L01', 'ally', 'front', 0, 2, 5);
  state.players[0].board[0].damage = 1; next = engine.playCard(state, 'h0', undefined, undefined, 'ally');
  assert.equal(next.players[0].board[0].damage, 0);
  state = matchWith('TOKEN_NOTES'); next = engine.playCard(state, 'h0');
  assert.equal(next.players[0].hand.length, 1); assert.equal(next.players[0].hand[0].cardId, 'TOKEN_NOTES');

  state = matchWith('S09'); state.active = 1; state.players[1].mana = 10;
  state.players[1].hand = [{ instanceId: 'fire', cardId: 'S09' }];
  state.players[0].board[0] = unit('L01', 'bm', 'front', 0, 2, 5);
  state.players[0].board[1] = unit('S01', 'ally', 'front', 1, 1, 3);
  next = engine.playCard(state, 'fire', undefined, undefined, 'bm');
  assert.equal(next.players[0].board[0].transformedFormId, 'L01_AWAKENED');
  assert.equal(next.players[0].board[0].attack, 4); assert.equal(next.players[0].board[1].temporaryAttack, 1);

  state = matchWith('L03'); state.players[0].board[0] = unit('L03', 'taewan', 'front', 0, 3, 2);
  state.players[0].board[0].summonedTurn = 1; state.active = 1; state.players[1].hand = [];
  next = engine.endTurn(state);
  assert.equal(next.players[0].board[0].transformedFormId, 'L03_READY');
  assert.match(engine.getUnitCard(next.players[0].board[0]).name, /준비 완료/);

  state = matchWith('L15'); next = engine.playCard(state, 'h0', 'back', 0);
  const shark = next.players[0].board[3]; shark.summonedTurn = 0;
  assert(engine.getLegalTargets(next, shark.instanceId).some((target) => target.id === 'hero'));
  next = engine.attack(next, shark.instanceId, 'hero'); assert.equal(next.players[0].board[3].shield, true);

  state = matchWith('L16'); state.players[0].board[0] = unit('L16', 'sejeong');
  state.players[0].hand = [{ instanceId: 'x', cardId: 'S01' }, { instanceId: 'y', cardId: 'S01' }];
  next = engine.endTurn(state); assert(next.players[0].hand.some((card) => card.cardId === 'TOKEN_NOTES'));

  let seed = 1; let coinMatch;
  for (; seed < 1000; seed += 1) { coinMatch = engine.createMatch(starterDeck, seed); if (coinMatch.firstPlayer === 1) break; }
  assert(seed < 1000); coinMatch = engine.finishMulligan(coinMatch, []); coinMatch = engine.runAiTurn(coinMatch);
  assert.equal(coinMatch.active, 0); assert.equal(coinMatch.phase, 'resource');
  assert(coinMatch.players[0].hand.some((card) => card.cardId === 'TOKEN_COIN'));
  coinMatch = engine.chooseResource(coinMatch, 'stable');
  const coin = coinMatch.players[0].hand.find((card) => card.cardId === 'TOKEN_COIN');
  const manaBefore = coinMatch.players[0].mana; coinMatch = engine.playCard(coinMatch, coin.instanceId);
  assert.equal(coinMatch.players[0].mana, manaBefore + 1);

  console.log('OK: S03/S11/S12 battlecry targets, target spells, C40/C41, healing/draw tokens, L01/L03 transforms, L15 rear attack, L16 token, and second-player coin.');
} finally {
  rmSync(temp, { recursive: true, force: true });
}
