import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const cards = JSON.parse(readFileSync(new URL('../src/data/cards.json', import.meta.url), 'utf8'));
const starter = JSON.parse(readFileSync(new URL('../src/data/starterDeck.json', import.meta.url), 'utf8'));
const expected = { S: 21, C: 50, R: 25, E: 10, L: 16 };
const counts = Object.fromEntries(Object.keys(expected).map((prefix) => [prefix, cards.filter((c) => c.id.startsWith(prefix)).length]));
assert.deepEqual(counts, expected, '카드 세트별 카드 수가 명세와 다릅니다.');
assert.equal(cards.length, 122, '전체 카드 정의는 122종이어야 합니다.');
assert.equal(new Set(cards.map((c) => c.id)).size, cards.length, '카드 ID가 중복되었습니다.');
assert.equal(starter.length, 30, '스타터 덱은 30장이어야 합니다.');
assert.equal(new Set(starter).size, 21, '스타터 덱은 21종이어야 합니다.');
for (const id of starter) assert(cards.some((c) => c.id === id && !c.packable), `스타터 카드 누락: ${id}`);
for (const card of cards) {
  assert(card.name && card.rulesText, `이름 또는 효과 문구 누락: ${card.id}`);
  assert(['common', 'rare', 'epic', 'legendary'].includes(card.rarity), `희귀도 오류: ${card.id}`);
  assert(card.type === 'spell' || (Number.isInteger(card.attack) && Number.isInteger(card.health)), `능력치 오류: ${card.id}`);
  if (card.special) assert(card.rarity === 'legendary' && card.quote, `특수 전설 대사 누락: ${card.id}`);
}
console.log(`OK: ${cards.length}종 카드 (${Object.entries(counts).map(([k,v]) => `${k}:${v}`).join(', ')}), 스타터 ${starter.length}장/${new Set(starter).size}종`);
