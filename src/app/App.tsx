import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRightLeft, BookOpen, Check, ChevronDown, ChevronRight, Coins,
  Crown, Flame, Gem, Heart, HelpCircle, Layers3, LockKeyhole, Menu, Minus,
  PackageOpen, Plus, RefreshCw, ScrollText, Settings, Shield, ShoppingBag,
  Sparkles, Swords, Target, Timer, Trophy, Users, WandSparkles, X, Zap,
} from 'lucide-react';
import cards from '../data/cards.json';
import starterDeck from '../data/starterDeck.json';
import {
  createProfile, getActiveDeck, getAllCards, getCard as profileCard, loadProfile,
  rarityLabel, saveProfile, type CardDef, type Deck, type Mission, type Profile,
} from './profile';
import { craftCard, disenchantCard, openPack, packOdds } from '../game/economy';
import {
  attack, chooseResource, createMatch, endTurn, finishMulligan, getLegalSlots,
  getLegalTargets, getUnitCard, moveUnit, playCard, runAiTurn,
  type MatchState, type PlayerId, type Row, type Unit,
} from '../game/engine';

type View = 'home' | 'battle' | 'collection' | 'deck' | 'shop' | 'missions' | 'settings' | 'tutorial' | 'friend';
type Notice = { title: string; body?: string; tone?: 'good' | 'warn' | 'bad' };
type FriendRoom = { roomCode: string; token: string };
type FriendAction = { type: string; [key: string]: unknown };
const FRIEND_SERVER_BASE = 'https://pro-4-friend-server.nyoonsung0412.workers.dev';
const allCards = cards as CardDef[];
const rarityOrder: Record<string, number> = { legendary: 0, epic: 1, rare: 2, common: 3 };
const navItems: { id: View; label: string; icon: typeof Swords }[] = [
  { id: 'home', label: '대전', icon: Swords },
  { id: 'friend', label: '친선전', icon: Users },
  { id: 'collection', label: '컬렉션', icon: Layers3 },
  { id: 'deck', label: '덱 편집', icon: BookOpen },
  { id: 'shop', label: '상점', icon: ShoppingBag },
  { id: 'missions', label: '임무', icon: ScrollText },
];
const spellFriendlyIds = new Set(['S04', 'S05', 'S10', 'TOKEN_NOODLES', 'C37', 'C38', 'C39', 'C44', 'C45']);
const movementSpellIds = new Set(['S05', 'C39', 'C44']);
const spellEnemyIds = new Set(['S09', 'S17', 'C36', 'C43', 'C46', 'C47']);
const spellHeroTargetIds = new Set(['S17', 'C36', 'C47']);
const targetedBattlecryIds = new Set(['S03', 'S11', 'S12']);
const rarityCss = (r: string) => `rarity-${r}`;
const pluralNum = (n: number) => new Intl.NumberFormat('ko-KR').format(n);

function ArtPlate({ card, compact = false }: { card: CardDef; compact?: boolean }) {
  const icons = [Sparkles, Shield, Flame, WandSparkles, Swords, Crown, Gem, Target];
  const index = [...card.id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % icons.length;
  const Icon = icons[index];
  return <div className={`art-plate ${rarityCss(card.rarity)} ${compact ? 'art-compact' : ''}`} aria-hidden="true">
    <span className="art-orbit orbit-one" /><span className="art-orbit orbit-two" />
    <span className="art-rune rune-one">✦</span><span className="art-rune rune-two">◇</span>
    <Icon className="art-symbol" strokeWidth={1.2} />
    <span className="art-ground" />
  </div>;
}

function CardFace({ card, onClick, selected = false, disabled = false, size = 'normal', owned, costOverride }: {
  card: CardDef; onClick?: () => void; selected?: boolean; disabled?: boolean; size?: 'normal' | 'small' | 'detail'; owned?: number; costOverride?: number;
}) {
  return <button type="button" className={`card-face ${size === 'small' ? 'card-small' : ''} ${size === 'detail' ? 'card-detail' : ''} ${selected ? 'selected' : ''} ${disabled ? 'disabled' : ''} ${rarityCss(card.rarity)}`} onClick={onClick} disabled={disabled}>
    <div className="card-cost">{costOverride ?? card.cost}</div>
    <div className="card-rarity-line"><span className="rarity-mark">{card.rarity === 'legendary' ? '◆' : card.rarity === 'epic' ? '✦' : card.rarity === 'rare' ? '◇' : '•'}</span><span>{rarityLabel[card.rarity]}</span></div>
    <ArtPlate card={card} compact={size === 'small'} />
    <div className="card-title">{card.name}</div>
    <div className="card-rules">{card.rulesText}</div>
    {card.type === 'minion' && <div className="card-stats"><span>{card.attack}</span><span className="stat-health">{card.health}</span></div>}
    {owned !== undefined && <span className="owned-pill">보유 {owned}</span>}
  </button>;
}

function ResourceChoice({ previous, canBank, onChoose }: { previous: string; canBank: boolean; onChoose: (mode: 'stable' | 'burst' | 'bank') => void }) {
  return <div className="modal-backdrop"><div className="resource-modal panel">
    <div className="eyebrow"><Sparkles size={15} /> 턴 계획</div>
    <h2>이번 턴, 자원을 어떻게 굴릴까?</h2>
    {previous && <p className="previous-choice">지난 선택 효과 <b>{previous}</b>가 먼저 적용됐어.</p>}
    <div className="resource-options">
      <button className="resource-option" onClick={() => onChoose('stable')}><span className="resource-icon neutral"><Shield size={21} /></span><b>안정 운용</b><strong>기본 자원</strong><small>다음 턴 불이익도, 추가 이득도 없어.</small><em>무난함이 제일 무서울 때</em></button>
      <button className="resource-option burst" onClick={() => onChoose('burst')}><span className="resource-icon hot"><Flame size={21} /></span><b>몰아쓰기</b><strong>이번 턴 +2</strong><small>다음 자기 턴에 사용 가능 자원 -2.</small><em>지금 판을 뒤집고 싶으면</em></button>
      <button className="resource-option bank" disabled={!canBank} onClick={() => onChoose('bank')}><span className="resource-icon cool"><Gem size={21} /></span><b>비축</b><strong>지금 -1 · 다음 턴 +1</strong><small>{canBank ? '다음 턴에 임시 자원 1을 얻어.' : '지금 자원이 1 미만이라 선택할 수 없어.'}</small><em>다음 턴의 나에게 떠넘기기</em></button>
    </div>
  </div></div>;
}

function MulliganModal({ hand, selected, toggle, onConfirm, first }: { hand: { instanceId: string; cardId: string }[]; selected: number[]; toggle: (i: number) => void; onConfirm: () => void; first: boolean }) {
  return <div className="modal-backdrop"><div className="mulligan-modal panel">
    <div className="eyebrow"><RefreshCw size={14} /> 시작 손패</div><h2>멀리건 — 들고 갈 카드 골라</h2>
    <p>{first ? '선공이라 3장으로 시작해. 첫 자기 턴에는 카드를 뽑지 않아.' : '후공이라 4장과 반짝 파편을 받게 돼.'} 바꾸고 싶은 카드를 누르면 덱으로 돌아가고 같은 수를 다시 뽑아.</p>
    <div className="mulligan-cards">{hand.map((h, i) => { const card = profileCard(h.cardId)!; return <CardFace key={h.instanceId} card={card} selected={selected.includes(i)} onClick={() => toggle(i)} size="small" />; })}</div>
    <button className="button button-primary" onClick={onConfirm}>선택 완료 <ArrowRightLeft size={15} /> <span className="button-sub">{selected.length ? `${selected.length}장 교체` : '그대로 시작'}</span></button>
  </div></div>;
}

function UnitToken({ unit, selected, canAct, onClick, isTarget }: { unit: Unit; selected: boolean; canAct: boolean; onClick: () => void; isTarget: boolean }) {
  const card = (getUnitCard(unit) ?? profileCard(unit.cardId)) as CardDef | undefined;
  if (!card) return null;
  const hp = Math.max(0, unit.maxHealth - unit.damage);
  return <button type="button" onClick={(event) => { event.stopPropagation(); onClick(); }} className={`unit-token ${selected ? 'unit-selected' : ''} ${canAct ? 'unit-ready' : ''} ${isTarget ? 'unit-target' : ''} ${unit.stealth ? 'unit-stealth' : ''}`} title={card.rulesText}>
    <div className="unit-art"><ArtPlate card={card} compact /></div>
    {unit.taunt && <span className="unit-keyword"><Shield size={11} /> 도발</span>}
    {unit.ranged && <span className="unit-keyword ranged"><Target size={11} /> 원거리</span>}
    {canAct && <span className="unit-action-tag">공격 가능</span>}
    {unit.shield && <span className="unit-shield"><Shield size={13} fill="currentColor" /></span>}
    <strong className="unit-name">{card.name}</strong>
    <span className="unit-attack">{unit.attack}</span><span className={`unit-health ${hp <= 2 ? 'low-health' : ''}`}>{hp}</span>
    {unit.attacked && <span className="unit-exhausted">행동 완료</span>}
  </button>;
}

function App() {
  const [profile, setProfile] = useState<Profile>(() => loadProfile());
  const [view, setView] = useState<View>('home');
  const [match, setMatch] = useState<MatchState | null>(null);
  const [selectedHandId, setSelectedHandId] = useState<string | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
  const [spellTargetId, setSpellTargetId] = useState<string | null>(null);
  const [pendingMinionPlay, setPendingMinionPlay] = useState<{ instanceId: string; row: Row; slot: number } | null>(null);
  const [mulligan, setMulligan] = useState<number[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [packReveal, setPackReveal] = useState<{ cards: { id: string; name: string; rarity: string; isNew: boolean; shards: number; converted: boolean }[]; pityForced: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const [rarityFilter, setRarityFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [ownedFilter, setOwnedFilter] = useState(false);
  const [timer, setTimer] = useState(75);
  const [timerLive, setTimerLive] = useState(false);
  const [selectedDeckId, setSelectedDeckId] = useState<string | null>(null);
  const [tutorialStep, setTutorialStep] = useState(0);
  const [friendCode, setFriendCode] = useState('');
  const [friendRoom, setFriendRoom] = useState<FriendRoom | null>(() => {
    try { const raw = sessionStorage.getItem('project4.friendRoom'); return raw ? JSON.parse(raw) as FriendRoom : null; } catch { return null; }
  });
  const [friendStatus, setFriendStatus] = useState<'idle' | 'connecting' | 'waiting' | 'playing' | 'reconnecting' | 'error'>('idle');
  const [friendOpponentName, setFriendOpponentName] = useState('');
  const friendRoomRef = useRef<FriendRoom | null>(friendRoom);
  const friendSocketRef = useRef<WebSocket | null>(null);
  const friendRevisionRef = useRef(0);
  const friendReconnectRef = useRef<number | undefined>(undefined);
  const aiRanFor = useRef('');
  const battleStartedAt = useRef(0);
  const toastTimer = useRef<number | undefined>(undefined);

  useEffect(() => saveProfile(profile), [profile]);
  useEffect(() => () => window.clearTimeout(toastTimer.current), []);
  const activeDeck = getActiveDeck(profile);
  const totalOwned = Object.values(profile.owned).reduce((a, b) => a + b, 0);
  const totalCollection = allCards.filter((c) => c.packable).length;

  const toast = (title: string, body?: string, tone: Notice['tone'] = 'good') => {
    setNotice({ title, body, tone });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setNotice(null), 3200);
  };

  const connectFriendRoom = (room: FriendRoom) => {
    friendRoomRef.current = room;
    setFriendRoom(room);
    try { sessionStorage.setItem('project4.friendRoom', JSON.stringify(room)); } catch { /* session storage is optional */ }
    window.clearTimeout(friendReconnectRef.current);
    if (friendSocketRef.current) {
      friendSocketRef.current.onclose = null;
      friendSocketRef.current.close();
    }
    setFriendStatus('connecting');
    const socket = new WebSocket(`${FRIEND_SERVER_BASE.replace(/^https:/, 'wss:')}/api/friend/rooms/${room.roomCode}/ws`);
    friendSocketRef.current = socket;
    socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token: room.token }));
    socket.onmessage = (event) => {
      let message: Record<string, unknown>;
      try { message = JSON.parse(String(event.data)) as Record<string, unknown>; } catch { return; }
      if (message.type === 'room.state') {
        const names = Array.isArray(message.players) ? message.players as (string | null)[] : [];
        const seat = Number(message.seat) || 0;
        setFriendOpponentName(String(message.opponentName || names[1 - seat] || ''));
        setFriendStatus(message.status === 'playing' ? 'playing' : 'waiting');
      } else if (message.type === 'match.state' && message.match) {
        friendRevisionRef.current = Number(message.revision) || 0;
        setFriendOpponentName(String(message.opponentName || '친구'));
        setFriendStatus('playing');
        updateMatch(message.match as MatchState);
        setView('battle');
      } else if (message.type === 'action.rejected') {
        friendRevisionRef.current = Number(message.revision) || friendRevisionRef.current;
        toast('행동을 처리하지 못했어', String(message.reason || '상태를 다시 확인해.'), 'warn');
      } else if (message.type === 'error') {
        toast('친선전 연결 오류', String(message.message || '방에 다시 연결해줘.'), 'bad');
      }
    };
    socket.onclose = () => {
      if (friendRoomRef.current?.roomCode !== room.roomCode) return;
      setFriendStatus('reconnecting');
      friendReconnectRef.current = window.setTimeout(() => {
        if (friendRoomRef.current?.roomCode === room.roomCode) connectFriendRoom(room);
      }, 1800);
    };
    socket.onerror = () => setFriendStatus('reconnecting');
  };

  const disconnectFriendRoom = () => {
    friendRoomRef.current = null;
    window.clearTimeout(friendReconnectRef.current);
    if (friendSocketRef.current) { friendSocketRef.current.onclose = null; friendSocketRef.current.close(); }
    friendSocketRef.current = null;
    setFriendRoom(null); setFriendStatus('idle'); setFriendOpponentName(''); setMatch(null);
    try { sessionStorage.removeItem('project4.friendRoom'); } catch { /* session storage is optional */ }
  };

  const createFriendRoom = async () => {
    const deck = getActiveDeck(profile);
    if (!deck || deck.cardIds.length !== 30) { toast('덱을 확인해줘', '친선전 덱은 카드 30장이 필요해.', 'warn'); setView('deck'); return; }
    try {
      const response = await fetch(`${FRIEND_SERVER_BASE}/api/friend/rooms`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: profile.playerName, deckIds: deck.cardIds }) });
      const payload = await response.json() as { roomCode?: string; token?: string; error?: string };
      if (!response.ok || !payload.roomCode || !payload.token) throw new Error(payload.error || '방을 만들지 못했어.');
      const room = { roomCode: payload.roomCode, token: payload.token };
      setFriendCode(room.roomCode); setView('friend'); connectFriendRoom(room);
    } catch (error) { toast('방 생성 실패', error instanceof Error ? error.message : '잠시 후 다시 시도해줘.', 'bad'); }
  };

  const joinFriendRoom = async () => {
    const code = friendCode.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    const deck = getActiveDeck(profile);
    if (!code) { toast('초대 코드를 입력해줘', undefined, 'warn'); return; }
    if (!deck || deck.cardIds.length !== 30) { toast('덱을 확인해줘', '친선전 덱은 카드 30장이 필요해.', 'warn'); setView('deck'); return; }
    try {
      const response = await fetch(`${FRIEND_SERVER_BASE}/api/friend/rooms/${code}/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ displayName: profile.playerName, deckIds: deck.cardIds }) });
      const payload = await response.json() as { roomCode?: string; token?: string; error?: string };
      if (!response.ok || !payload.roomCode || !payload.token) throw new Error(payload.error || '방에 들어가지 못했어.');
      const room = { roomCode: payload.roomCode, token: payload.token };
      setFriendCode(room.roomCode); setView('friend'); connectFriendRoom(room);
    } catch (error) { toast('참여 실패', error instanceof Error ? error.message : '코드와 방 상태를 확인해줘.', 'bad'); }
  };

  const copyFriendCode = async () => {
    if (!friendRoomRef.current) return;
    try { await navigator.clipboard.writeText(friendRoomRef.current.roomCode); toast('초대 코드를 복사했어', '친구에게 코드를 보내면 돼.'); }
    catch { toast('초대 코드', friendRoomRef.current.roomCode); }
  };

  useEffect(() => {
    if (friendRoom && !friendSocketRef.current) connectFriendRoom(friendRoom);
    return () => window.clearTimeout(friendReconnectRef.current);
  }, []);

  const beginMatch = () => {
    const deck = getActiveDeck(profile);
    if (!deck || deck.cardIds.length !== 30) { toast('덱을 확인해줘', '대전하려면 덱이 정확히 30장이어야 해.', 'warn'); setView('deck'); return; }
    if (friendRoomRef.current) disconnectFriendRoom();
    const seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    const state = createMatch(deck.cardIds, seed);
    setMatch(state); setView('battle'); setSelectedHandId(null); setSelectedUnitId(null); setSpellTargetId(null); setPendingMinionPlay(null); setMulligan([]); setTimer(75); setTimerLive(false);
    battleStartedAt.current = Date.now(); aiRanFor.current = '';
  };

  const updateMatch = (next: MatchState) => {
    setMatch(next);
    setSelectedHandId(null); setSelectedUnitId(null); setSpellTargetId(null); setPendingMinionPlay(null);
    if (next.phase === 'play' && next.active === 0) { setTimer(75); setTimerLive(true); }
    else setTimerLive(false);
  };

  const sendFriendAction = (action: FriendAction): boolean => {
    if (!friendRoomRef.current) return false;
    const socket = friendSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) { toast('서버에 다시 연결하는 중이야', '연결이 돌아오면 다시 눌러줘.', 'warn'); return false; }
    const requestId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
    socket.send(JSON.stringify({ ...action, requestId, revision: friendRevisionRef.current }));
    return true;
  };

  useEffect(() => {
    if (friendRoomRef.current || !match || match.phase === 'over' || match.active !== 1) return;
    const key = `${match.turnNumber}:${match.active}:${match.phase}`;
    if (aiRanFor.current === key) return;
    aiRanFor.current = key;
    const id = window.setTimeout(() => updateMatch(runAiTurn(match)), 720);
    return () => window.clearTimeout(id);
  }, [match]);

  useEffect(() => {
    if (!timerLive || !match || match.phase !== 'play' || match.active !== 0) return;
    const id = window.setInterval(() => setTimer((t) => {
      if (t <= 1) { window.clearInterval(id); setTimerLive(false); return 0; }
      return t - 1;
    }), 1000);
    return () => window.clearInterval(id);
  }, [timerLive, match?.turnNumber, match?.phase, match?.active]);
  useEffect(() => {
    if (timer !== 0 || match?.phase !== 'play' || match.active !== 0) return;
    if (friendRoomRef.current) sendFriendAction({ type: 'endTurn' });
    else updateMatch(endTurn(match));
  }, [timer]);

  useEffect(() => {
    if (friendRoomRef.current || !match || match.phase !== 'over' || !match.winner) return;
    const won = match.winner === 'win';
    const elapsed = Date.now() - battleStartedAt.current;
    const reward = Math.floor(match.turnNumber / 2) >= 2 ? (won ? 15 : 10) : 0;
    setProfile((p) => {
      const day = new Date().toISOString().slice(0, 10);
      const firstWin = won && p.firstWinDate !== day;
      const next = structuredClone(p) as Profile;
      next.gold += reward + (firstWin ? 20 : 0);
      next.stats.games += 1;
      if (won) next.stats.wins += 1;
      next.stats.turns += match.turnNumber;
      next.firstWinDate = won ? day : next.firstWinDate;
      for (const m of next.dailyMissions) if (m.id === 'play-3') m.progress = Math.min(m.goal, m.progress + 1);
      for (const m of next.weeklyMissions) {
        if (m.id === 'plays-12') m.progress = Math.min(m.goal, m.progress + 1);
        if (m.id === 'wins-5' && won) m.progress = Math.min(m.goal, m.progress + 1);
      }
      return next;
    });
    if (elapsed < 1) return;
  }, [match?.phase]);

  const handleMulligan = () => {
    if (!match) return;
    if (friendRoomRef.current) {
      if (sendFriendAction({ type: 'mulligan', selectedIndexes: mulligan })) setMulligan([]);
      return;
    }
    const next = finishMulligan(match, mulligan);
    setMulligan([]);
    updateMatch(next);
    if (next.active === 0 && next.phase === 'resource') {
      // Human chooses resource mode from the turn-start panel.
    }
  };

  const hand = match?.players[0].hand ?? [];
  const playerBoard = match?.players[0].board ?? Array(6).fill(null);
  const enemyBoard = match?.players[1].board ?? Array(6).fill(null);
  const selectedHand = hand.find((c) => c.instanceId === selectedHandId);
  const selectedCardDef = selectedHand ? profileCard(selectedHand.cardId) : undefined;
  const pendingMinion = pendingMinionPlay && hand.find((c) => c.instanceId === pendingMinionPlay.instanceId);
  const pendingMinionDef = pendingMinion ? profileCard(pendingMinion.cardId) : undefined;
  const selectedMinionTargets: Unit[] = pendingMinionDef?.id === 'S11'
    ? enemyBoard.slice(0, 3).filter((unit): unit is Unit => unit !== null)
    : pendingMinionDef && ['S03', 'S12'].includes(pendingMinionDef.id)
      ? playerBoard.filter((unit): unit is Unit => unit !== null)
      : [];
  const playerMana = match?.players[0].mana ?? 0;
  const legalSlots = match && match.phase === 'play' && match.active === 0 ? getLegalSlots(match) : [];
  const selectedTargets = match && selectedUnitId && match.active === 0 ? getLegalTargets(match, selectedUnitId) : [];

  const onHandCard = (instanceId: string) => {
    if (!match || match.phase !== 'play' || match.active !== 0) return;
    if (pendingMinionPlay) {
      if (pendingMinionPlay.instanceId === instanceId) {
        setPendingMinionPlay(null); setSelectedHandId(null);
        toast('배치를 취소했어', '전투의 함성 대상을 다시 골라도 돼.', 'warn');
        return;
      }
      setPendingMinionPlay(null);
    }
    const item = hand.find((h) => h.instanceId === instanceId);
    const def = item && profileCard(item.cardId);
    const cost = def?.type === 'spell' && def.id !== 'TOKEN_COIN' ? Math.max(1, def.cost - match.players[0].nextSpellDiscount) : def?.cost ?? Infinity;
    if (!item || !def || cost > playerMana) { toast('자원이 부족해', '이번 턴에 쓸 수 있는 자원을 확인해.', 'warn'); return; }
    if (def.type === 'minion' && !playerBoard.some((u) => u === null)) { toast('전장이 가득 찼어', '빈 칸이 있어야 하수인을 낼 수 있어.', 'warn'); return; }
    setSelectedHandId(instanceId); setSelectedUnitId(null); setSpellTargetId(null);
    if (def.type === 'spell' && !spellFriendlyIds.has(def.id) && !movementSpellIds.has(def.id) && !spellEnemyIds.has(def.id)) {
      if (!def.rulesText.includes('대상') && !def.rulesText.includes('하나')) {
        if (friendRoomRef.current) {
          if (sendFriendAction({ type: 'playCard', instanceId })) setSelectedHandId(null);
          return;
        }
        const next = playCard(match, instanceId);
        if (next.log.length > match.log.length || next.log.at(-1) !== match.log.at(-1)) {
          updateMatch(next);
          setProfile((p) => ({ ...p, stats: { ...p.stats, spells: p.stats.spells + 1 } }));
          setSelectedHandId(null);
        }
      }
    }
  };

  const castSelectedSpell = (targetId?: string, row?: Row, slot?: number) => {
    if (!match || !selectedHand) return false;
    if (friendRoomRef.current) {
      const sent = sendFriendAction({ type: 'playCard', instanceId: selectedHand.instanceId, row, slot, targetId });
      if (sent) { setSelectedHandId(null); setSelectedUnitId(null); setSpellTargetId(null); }
      return sent;
    }
    const next = playCard(match, selectedHand.instanceId, row, slot, targetId);
    if (next.log.length === match.log.length && next.log.at(-1) === match.log.at(-1)) {
      toast('그 대상에는 쓸 수 없어', '카드 효과가 허용하는 대상과 빈 칸을 확인해.', 'warn');
      return false;
    }
    updateMatch(next);
    setProfile((p) => ({ ...p, stats: { ...p.stats, spells: p.stats.spells + 1 } }));
    setSelectedHandId(null); setSelectedUnitId(null); setSpellTargetId(null);
    return true;
  };

  const clickBoardSlot = (side: PlayerId, row: Row, slot: number) => {
    if (!match) return;
    if (match.phase !== 'play' || match.active !== 0) return;
    const index = row === 'front' ? slot : slot + 3;
    const unit = match.players[side].board[index];
    if (pendingMinionPlay) {
      if (unit && selectedMinionTargets.some((target) => target.instanceId === unit.instanceId)) {
        if (friendRoomRef.current) {
          if (sendFriendAction({ type: 'playCard', instanceId: pendingMinionPlay.instanceId, row: pendingMinionPlay.row, slot: pendingMinionPlay.slot, targetId: unit.instanceId })) {
            setPendingMinionPlay(null); setSelectedHandId(null);
          }
          return;
        }
        const next = playCard(match, pendingMinionPlay.instanceId, pendingMinionPlay.row, pendingMinionPlay.slot, unit.instanceId);
        if (next.log.length > match.log.length || next.log.at(-1) !== match.log.at(-1)) {
          updateMatch(next);
          setProfile((p) => ({ ...p, stats: { ...p.stats, minionsPlayed: p.stats.minionsPlayed + 1 } }));
        } else toast('그 대상에는 효과를 쓸 수 없어', '다른 표시된 하수인을 골라.', 'warn');
      } else toast('전투의 함성 대상을 골라', '테두리가 빛나는 하수인을 눌러.', 'warn');
      return;
    }
    if (selectedHand && selectedCardDef) {
      if (selectedCardDef.type === 'minion') {
        if (side !== 0) return;
        if (legalSlots.some((s) => s.row === row && s.slot === slot)) {
          const hasTarget = selectedCardDef.id === 'S03' && playerBoard.some(Boolean)
            || selectedCardDef.id === 'S11' && enemyBoard.slice(0, 3).some(Boolean)
            || selectedCardDef.id === 'S12' && playerBoard.some(Boolean);
          if (targetedBattlecryIds.has(selectedCardDef.id) && hasTarget) {
            setPendingMinionPlay({ instanceId: selectedHand.instanceId, row, slot });
            setSelectedHandId(null); setSelectedUnitId(null); setSpellTargetId(null);
            toast('전투의 함성 대상을 골라', '빛나는 테두리의 하수인을 눌러 효과를 정해.', 'good');
            return;
          }
          if (friendRoomRef.current) {
            if (sendFriendAction({ type: 'playCard', instanceId: selectedHand.instanceId, row, slot })) setSelectedHandId(null);
            return;
          }
          const next = playCard(match, selectedHand.instanceId, row, slot);
          updateMatch(next);
          if (next.log.length > match.log.length || next.log.at(-1) !== match.log.at(-1)) setProfile((p) => ({ ...p, stats: { ...p.stats, minionsPlayed: p.stats.minionsPlayed + 1 } }));
        }
        return;
      }
      if (selectedCardDef.type === 'spell' && movementSpellIds.has(selectedCardDef.id)) {
        if (side !== 0) return;
        if (spellTargetId && !unit) castSelectedSpell(spellTargetId, row, slot);
        else if (!spellTargetId && unit) {
          if (selectedCardDef.id === 'C39' && unit.row !== 'back') toast('후열 하수인을 골라', '후열에서 전열로 부르는 주문이야.', 'warn');
          else { setSpellTargetId(unit.instanceId); toast('이동할 위치를 골라', '반대 줄의 빈 슬롯을 눌러.', 'good'); }
        }
        return;
      }
      const friendlyTarget = spellFriendlyIds.has(selectedCardDef.id);
      if (selectedCardDef.type === 'spell' && unit && Number(side) === (friendlyTarget ? 0 : 1)) {
        castSelectedSpell(unit.instanceId);
        return;
      }
      if (selectedCardDef.type === 'spell') return;
    }
    if (side === 0 && unit) {
      if (selectedUnitId === unit.instanceId) { setSelectedUnitId(null); return; }
      if (selectedUnitId) {
        const legal = selectedTargets.some((t) => t.id === unit.instanceId);
        if (legal) {
          if (friendRoomRef.current) sendFriendAction({ type: 'attack', attackerId: selectedUnitId, targetId: unit.instanceId });
          else updateMatch(attack(match, selectedUnitId, unit.instanceId));
          return;
        }
      }
      if ((unit.summonedTurn !== match.turnNumber || unit.charge) && !unit.attacked && !unit.moved) setSelectedUnitId(unit.instanceId);
      else toast('아직 움직일 수 없어', '소환된 턴이거나 이미 행동을 마친 하수인이야.', 'warn');
    } else if (side === 1 && unit && selectedUnitId) {
      if (selectedTargets.some((t) => t.id === unit.instanceId)) {
        if (friendRoomRef.current) sendFriendAction({ type: 'attack', attackerId: selectedUnitId, targetId: unit.instanceId });
        else updateMatch(attack(match, selectedUnitId, unit.instanceId));
      }
    } else if (side === 0 && selectedUnitId && !unit) {
      const legal = legalSlots.some((s) => s.row === row && s.slot === slot);
      if (legal && selectedUnitId === spellTargetId) return;
      if (legal && match.players[0].movedThisTurn === false && movementSpellIds.has(selectedCardDef?.id ?? '')) {
        if (friendRoomRef.current) {
          if (sendFriendAction({ type: 'playCard', instanceId: selectedHand!.instanceId, row, slot, targetId: spellTargetId! })) setSpellTargetId(null);
          return;
        }
        const next = playCard(match, selectedHand!.instanceId, row, slot, spellTargetId!);
        updateMatch(next);
        setProfile((p) => ({ ...p, stats: { ...p.stats, spells: p.stats.spells + 1 } }));
      } else if (legal && selectedUnitId && match.players[0].movedThisTurn === false && !selectedHand) {
        if (friendRoomRef.current) sendFriendAction({ type: 'move', instanceId: selectedUnitId, row, slot });
        else updateMatch(moveUnit(match, selectedUnitId, row, slot));
      }
    }
  };

  const clickEnemyHero = () => {
    if (!match || match.phase !== 'play') return;
    if (selectedHand && selectedCardDef?.type === 'spell' && spellHeroTargetIds.has(selectedCardDef.id)) {
      castSelectedSpell('hero');
      return;
    }
    if (!selectedUnitId) return;
    if (selectedTargets.some((t) => t.id === 'hero')) {
      if (friendRoomRef.current) sendFriendAction({ type: 'attack', attackerId: selectedUnitId, targetId: 'hero' });
      else updateMatch(attack(match, selectedUnitId, 'hero'));
    }
  };

  const chooseMode = (mode: 'stable' | 'burst' | 'bank') => {
    if (!match) return;
    if (mode === 'bank' && match.players[0].mana < 1) return;
    if (friendRoomRef.current) sendFriendAction({ type: 'chooseResource', mode });
    else updateMatch(chooseResource(match, mode));
  };

  const endMyTurn = () => {
    if (!match || match.phase !== 'play' || match.active !== 0) return;
    if (friendRoomRef.current) sendFriendAction({ type: 'endTurn' });
    else updateMatch(endTurn(match));
  };

  const openTutorial = () => { setTutorialStep(0); setView('tutorial'); };
  const completeTutorial = () => {
    setProfile((p) => ({ ...p, tutorialDone: true, freePacks: p.freePacks + (p.tutorialDone ? 0 : 2) }));
    setView('home'); toast('튜토리얼 완료!', '무료 팩 2개와 기본 덱을 받았어. 상점에서 열어봐.', 'good');
  };

  const usePack = () => {
    const result = openPack(profile);
    if (!result) { toast('골드가 모자라', '팩 하나는 100골드야. 대전과 임무로 모아봐.', 'warn'); return; }
    setProfile(result.profile);
    setPackReveal({ cards: result.cards, pityForced: result.pityForced });
  };

  const claimMission = (period: 'daily' | 'weekly', id: string) => {
    setProfile((p) => {
      const key = period === 'daily' ? 'dailyMissions' : 'weeklyMissions';
      const next = structuredClone(p) as Profile;
      const item = next[key].find((m) => m.id === id);
      if (!item || item.claimed || item.progress < item.goal) return p;
      item.claimed = true; next.gold += item.gold; next.dust += item.dust;
      if (period === 'daily' && next.dailyMissions.every((m) => m.claimed || m.progress >= m.goal)) next.gold += 20;
      return next;
    });
  };

  const saveDeck = (deck: Deck) => setProfile((p) => ({ ...p, decks: p.decks.map((d) => d.id === deck.id ? deck : d) }));
  const adjustDeck = (cardId: string, delta: number) => {
    const deck = selectedDeckId ? profile.decks.find((d) => d.id === selectedDeckId) : getActiveDeck(profile);
    if (!deck) return;
    const current = deck.cardIds.filter((id) => id === cardId).length;
    const card = profileCard(cardId);
    if (!card) return;
    const max = card.rarity === 'legendary' ? 1 : 2;
    if (delta > 0 && (current >= max || current >= (profile.owned[cardId] ?? 0) || deck.cardIds.length >= 30)) return;
    if (delta < 0 && current <= 0) return;
    const nextIds = [...deck.cardIds];
    if (delta > 0) nextIds.push(cardId); else nextIds.splice(nextIds.lastIndexOf(cardId), 1);
    saveDeck({ ...deck, cardIds: nextIds });
  };

  const createDeck = () => {
    if (profile.decks.length >= 8) { toast('덱은 최대 8개까지 저장할 수 있어.', undefined, 'warn'); return; }
    const newDeck: Deck = { id: `deck-${Date.now()}`, name: `새 덱 ${profile.decks.length + 1}`, cardIds: [] };
    setProfile((p) => ({ ...p, decks: [...p.decks, newDeck] })); setSelectedDeckId(newDeck.id);
  };

  const filteredCards = useMemo(() => allCards.filter((c) => {
    if (search && !`${c.name} ${c.rulesText}`.toLowerCase().includes(search.toLowerCase())) return false;
    if (rarityFilter !== 'all' && c.rarity !== rarityFilter) return false;
    if (typeFilter !== 'all' && c.type !== typeFilter) return false;
    if (ownedFilter && !(profile.owned[c.id] > 0)) return false;
    return true;
  }).sort((a, b) => rarityOrder[a.rarity] - rarityOrder[b.rarity] || a.cost - b.cost || a.name.localeCompare(b.name, 'ko')), [search, rarityFilter, typeFilter, ownedFilter, profile.owned]);

  const getCardCount = (deck: Deck) => deck.cardIds.length;
  const costCurve = (deck: Deck) => Array.from({ length: 10 }, (_, i) => deck.cardIds.filter((id) => profileCard(id)?.cost === i).length);
  const active = match?.players[0];
  const opponent = match?.players[1];
  const playerHeroTargets = selectedTargets.some((x) => x.id === 'hero') || Boolean(selectedCardDef?.type === 'spell' && spellHeroTargetIds.has(selectedCardDef.id));
  const showResource = match?.phase === 'resource' && match.active === 0;
  const selectedMinion = active?.board.flat().find((u) => u?.instanceId === selectedUnitId) ?? null;

  const renderBoard = (side: PlayerId, row: Row) => {
    const slots = row === 'front' ? [0, 1, 2] : [3, 4, 5];
    const board = match?.players[side].board ?? [];
    return <div className={`lane lane-${row} ${side === 1 ? 'lane-enemy' : 'lane-player'}`}>
      <div className="lane-label"><span>{row === 'front' ? '전열' : '후열'}</span><small>{row === 'front' ? 'FRONT LINE' : 'SUPPORT LINE'}</small></div>
      <div className="board-slots">{slots.map((index) => {
        const unit = board[index];
        const isLegalPlaySlot = side === 0 && selectedCardDef?.type === 'minion' && legalSlots.some((s) => s.row === row && s.slot === index % 3);
        const isPendingPlaySlot = side === 0 && pendingMinionPlay?.row === row && pendingMinionPlay.slot === index % 3;
        const isMoveTarget = side === 0 && selectedUnitId && !selectedHand && legalSlots.some((s) => s.row === row && s.slot === index % 3);
        const isSpellMove = side === 0 && spellTargetId && movementSpellIds.has(selectedCardDef?.id ?? '') && legalSlots.some((s) => s.row === row && s.slot === index % 3);
        return <div key={`${side}-${index}`} className={`board-slot ${unit ? 'occupied' : 'empty'} ${isLegalPlaySlot || isMoveTarget || isSpellMove ? 'slot-legal' : ''} ${isPendingPlaySlot ? 'slot-pending' : ''} ${row === 'front' ? 'front-slot' : 'back-slot'}`} onClick={() => clickBoardSlot(side, row, index % 3)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') clickBoardSlot(side, row, index % 3); }}>
          {unit ? <UnitToken unit={unit} selected={selectedUnitId === unit.instanceId} canAct={side === 0 && match?.active === 0 && match.phase === 'play' && !unit.attacked && !unit.moved && unit.cannotAttackBeforeTurn !== match.turnNumber && (unit.summonedTurn !== match.turnNumber || unit.charge)} onClick={() => clickBoardSlot(side, row, index % 3)} isTarget={selectedTargets.some((t) => t.id === unit.instanceId) || selectedMinionTargets.some((t) => t.instanceId === unit.instanceId)} /> : <div className="slot-marker"><span>{isLegalPlaySlot ? <Plus size={16} /> : isMoveTarget || isSpellMove ? <ArrowRightLeft size={15} /> : <Sparkles size={12} />}</span>{isLegalPlaySlot && <small>소환 위치</small>}{(isMoveTarget || isSpellMove) && <small>이동 위치</small>}</div>}
        </div>;
      })}</div>
    </div>;
  };

  const renderBattle = () => {
    if (!match || !active || !opponent) return null;
    const timerPct = timer / 75 * 100;
    const actionPrompt = match.phase === 'mulligan'
      ? match.mulliganFinished[0] ? ['시작 준비 완료', '상대가 시작 카드를 고르는 중이야.'] : ['바꿀 카드를 골라', '바꾸고 싶은 카드를 누른 뒤 선택 완료를 눌러.']
      : match.phase === 'resource' && match.active === 0 ? ['이번 턴 자원 계획 선택', '안정 운용·몰아쓰기·비축 중 하나를 골라 턴을 시작해.']
      : match.phase === 'over' ? ['대전이 끝났어', '결과를 확인하고 메뉴나 다시하기를 선택해.']
      : match.active !== 0 ? ['상대 차례', '상대의 행동이 끝나면 전장이 자동으로 갱신돼.']
      : pendingMinionDef ? ['전투의 함성 대상 선택', '빛나는 테두리의 하수인을 눌러 효과 대상을 정해.']
      : selectedCardDef?.type === 'minion' ? ['소환 위치 선택', '내 전장의 빛나는 빈칸을 눌러 하수인을 배치해.']
      : selectedCardDef?.type === 'spell' ? ['주문 대상 선택', movementSpellIds.has(selectedCardDef.id) ? spellTargetId ? '반대 줄의 빛나는 빈칸을 눌러 이동을 마쳐.' : '이동시킬 아군을 누른 뒤, 반대 줄의 빛나는 빈칸을 눌러.' : spellFriendlyIds.has(selectedCardDef.id) ? '빛나는 아군 하수인을 눌러 회복·강화 효과를 적용해.' : spellHeroTargetIds.has(selectedCardDef.id) ? '빛나는 적 하수인이나 적 영웅을 눌러.' : '빛나는 적 하수인을 눌러 주문 효과를 적용해.']
      : selectedMinion ? ['공격 또는 이동 선택', '빛나는 적을 눌러 공격하거나, 한 번만 전열·후열을 바꿔.']
      : ['카드를 내거나 공격해', '손패에서 카드를 고르거나 초록 테두리의 내 하수인으로 공격해.'];
    const effectCard = selectedCardDef ?? pendingMinionDef ?? (selectedMinion ? getUnitCard(selectedMinion) as CardDef | undefined : undefined);
    const effectCost = effectCard?.type === 'spell' && selectedCardDef && effectCard.id !== 'TOKEN_COIN'
      ? Math.max(1, effectCard.cost - active.nextSpellDiscount) : effectCard?.cost ?? 0;
    const effectAttack = selectedMinion && !selectedCardDef ? selectedMinion.attack : effectCard?.attack;
    const effectHealth = selectedMinion && !selectedCardDef ? Math.max(0, selectedMinion.maxHealth - selectedMinion.damage) : effectCard?.health;
    return <div className="battle-layout">
      <div className="battle-topbar">
        <button className="icon-button battle-back" onClick={() => { if (match.phase === 'over') { if (friendRoomRef.current) { disconnectFriendRoom(); setView('friend'); } else { setMatch(null); setView('home'); } } else toast('대전 중이야', '항복은 결과창에서 선택할 수 있어.', 'warn'); }} aria-label="뒤로"> <ArrowLeft size={18} /> </button>
        <div className="match-title"><span className="live-dot" /> {friendRoom ? '친선전' : '연습 대전'} <span className="turn-chip">{match.turnNumber} 턴</span></div>
        <div className={`turn-clock ${timer <= 15 ? 'timer-warning' : ''}`}><Timer size={15} /><span>{match.active === 0 ? timer : friendRoom ? '상대' : 'AI'}</span></div>
      </div>
      <section className={`battle-quick-guide ${effectCard ? 'has-effect-preview' : ''}`} aria-label="현재 할 일과 카드 효과" role="status">
        <div className="battle-action-summary"><span className="battle-action-icon"><Target size={19}/></span><div><small>지금 할 일</small><b>{actionPrompt[0]}</b><p>{actionPrompt[1]}</p></div></div>
        {effectCard ? <div className="battle-effect-preview"><span className="effect-cost">{effectCost}</span><div className="effect-copy"><small>{pendingMinionDef ? '전투의 함성 대상 선택 중 · 카드 효과' : selectedCardDef ? '선택한 카드 · 효과' : '선택한 하수인 · 카드 효과'}</small><b>{effectCard.name}</b><p>{effectCard.rulesText}</p></div>{effectCard.type === 'minion' && <div className="effect-stats"><span>{effectAttack ?? '—'}</span><small>공격</small><i>·</i><b>{effectHealth ?? '—'}</b><small>체력</small></div>}</div> : <div className="battle-rule-key"><span><Heart size={15}/> 상대 체력 0 = 승리</span><span><i className="key-ready"/> 초록 테두리 = 공격 가능</span><span><i className="key-place"/> 빛나는 칸 = 배치 위치</span></div>}
      </section>
      {friendRoom && ((match.phase === 'mulligan' && match.mulliganFinished[0]) || (match.active !== 0 && match.phase !== 'over')) && <div className="battle-waiting-banner"><span className="live-dot"/><b>{match.phase === 'mulligan' ? '멀리건을 마쳤어. 친구를 기다리는 중' : match.phase === 'resource' ? `${friendOpponentName || '친구'}가 이번 턴 자원을 고르는 중` : `${friendOpponentName || '친구'}의 차례야`}</b><small>상대가 행동하면 전장이 자동으로 갱신돼.</small></div>}
      <div className="battle-table">
        <div className={`player-strip enemy-strip ${playerHeroTargets ? 'hero-is-target' : ''}`} onClick={clickEnemyHero} role="button" tabIndex={playerHeroTargets ? 0 : -1} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') clickEnemyHero(); }}>
          <div className="avatar avatar-enemy"><span>{friendRoom ? (friendOpponentName.slice(0, 1) || '친') : '?'}</span></div><div className="hero-copy"><b>{friendRoom ? friendOpponentName || '친구' : '기본 AI'}</b><small>{friendRoom ? '초대 친선전 상대' : '오늘도 카드가 먼저 나감'}</small></div>
          <div className="hero-health"><Heart size={17} fill="currentColor" /><small className="stat-label">체력</small><b>{opponent.health}</b><small>/ 30</small></div>
          <div className="mana-cluster"><small className="stat-label">자원</small><span>{opponent.mana}</span><i>/</i><b>{opponent.maxMana}</b><Zap size={15} /></div>
          <div className="deck-count"><Layers3 size={14} /><span>{opponent.deck.length}</span><small>덱</small></div>
          <div className="back-cards">{Array.from({ length: Math.min(5, opponent.hand.length) }, (_, i) => <span key={i} className="mini-card-back">✦</span>)}<small>손패 {opponent.hand.length}</small></div>
        </div>
        {renderBoard(1, 'back')}
        {renderBoard(1, 'front')}
        <div className="battle-midline"><span>✦</span><span className="midline-text">별빛 결투장</span><span>✦</span></div>
        {renderBoard(0, 'front')}
        {renderBoard(0, 'back')}
        <div className="player-strip self-strip">
          <div className="avatar avatar-self"><span>나</span></div><div className="hero-copy"><b>{profile.playerName}</b><small>견습 모험가</small></div>
          <div className="hero-health"><Heart size={17} fill="currentColor" /><small className="stat-label">체력</small><b>{active.health}</b><small>/ 30</small></div>
          <div className="mana-cluster"><small className="stat-label">자원</small><span>{active.mana}</span><i>/</i><b>{active.maxMana}</b><Zap size={15} /></div>
          <div className="deck-count"><Layers3 size={14} /><span>{active.deck.length}</span><small>덱</small></div>
          <button className="end-turn-button" onClick={endMyTurn} disabled={match.active !== 0 || match.phase !== 'play'}>턴 종료 <ChevronRight size={16} /></button>
        </div>
      </div>
      <div className="battle-bottom">
        <div className="hand-header"><div><span className="eyebrow">내 손패</span><b>{hand.length} <small>/ 10</small></b></div><div className="hand-hint">카드를 고르면 위에 효과 전문이 표시돼 · 비용보다 자원이 부족한 카드는 낼 수 없어</div><div className="battle-log"><Sparkles size={13}/>{match.log.slice(-1)[0] ?? '첫 수를 기다리는 중…'}</div></div>
        <div className="hand-row">{hand.map((item) => {
          const card = profileCard(item.cardId);
          if (!card) return null;
          const cost = card.type === 'spell' && card.id !== 'TOKEN_COIN' ? Math.max(1, card.cost - active.nextSpellDiscount) : card.cost;
          const playable = match.active === 0 && match.phase === 'play' && cost <= active.mana;
          return <CardFace key={item.instanceId} card={card} size="small" costOverride={cost} selected={selectedHandId === item.instanceId} disabled={!playable} onClick={() => onHandCard(item.instanceId)} />;
        })}</div>
        <div className="battle-footer"><div className="turn-progress"><span style={{ width: `${timerPct}%` }} className={timer <= 15 ? 'low-time' : ''} /></div><div className="footer-notes"><span><Shield size={12} /> 전열은 먼저 공격을 받아</span><span><Target size={12} /> 원거리는 후열도 노릴 수 있어</span><span><ArrowRightLeft size={12} /> 이동은 턴마다 한 번</span></div><button className="surrender-button" onClick={() => { if (friendRoomRef.current) sendFriendAction({ type: 'surrender' }); else setMatch({ ...match, phase: 'over', winner: 'loss', log: [...match.log, '항복했습니다.'] }); }}>항복</button></div>
      </div>
      {match.phase === 'mulligan' && !match.mulliganFinished[0] && <MulliganModal hand={hand} selected={mulligan} toggle={(i) => setMulligan((s) => s.includes(i) ? s.filter((n) => n !== i) : [...s, i])} onConfirm={handleMulligan} first={match.firstPlayer === 0} />}
      {showResource && <ResourceChoice previous={match.players[0].delayedPenalty ? `자원 -${match.players[0].delayedPenalty}` : match.players[0].delayedBonus ? `임시 자원 +${match.players[0].delayedBonus}` : ''} canBank={active.mana >= 1} onChoose={chooseMode} />}
      {match.phase === 'over' && <div className="modal-backdrop"><div className="result-modal panel"><div className={`result-mark ${match.winner === 'win' ? 'victory' : match.winner === 'draw' ? '' : 'defeat'}`}>{match.winner === 'win' ? <Trophy size={29} /> : match.winner === 'draw' ? <Sparkles size={29} /> : <Swords size={29} />}</div><div className="eyebrow">대전 결과</div><h2>{match.winner === 'win' ? '전장을 지켰다!' : match.winner === 'draw' ? '동시 탈진… 무승부' : '이번 판은 여기까지'}</h2><p>{friendRoom ? '친선전은 골드·임무 보상에 반영되지 않아.' : match.winner === 'win' ? '오늘 첫 승 보너스와 임무 진행도를 확인해봐.' : '덱을 조금 바꾸고 다시 붙어도 좋아.'}</p><div className="result-stats"><span><Heart size={15} /> 내 체력 <b>{active.health}</b></span><span><Heart size={15} /> 상대 체력 <b>{opponent.health}</b></span><span><Timer size={15} /> 진행 <b>{match.turnNumber} 턴</b></span></div><div className="modal-actions"><button className="button button-quiet" onClick={() => { if (friendRoomRef.current) { disconnectFriendRoom(); setView('friend'); } else { setMatch(null); setView('home'); } }}>메뉴로</button><button className="button button-primary" onClick={() => { if (friendRoomRef.current) { disconnectFriendRoom(); setView('friend'); } else beginMatch(); }}>{friendRoom ? '대기실로' : '다시하기'} <RefreshCw size={15} /></button></div></div></div>}
    </div>;
  };

  const renderHome = () => <div className="home-page">
    <div className="home-hero panel">
      <div className="hero-glow glow-left"/><div className="hero-glow glow-right"/>
      <div className="hero-text"><div className="eyebrow"><Sparkles size={14} /> PROJECT 04 · FRIENDS & FANTASY</div><h1>별빛 결투장에<br/><em>초대장이 도착했다.</em></h1><p>전열을 세우고, 후열을 꾸리고, 이번 턴의 자원 계획을 고르자.<br/>이상한 친구들과 더 이상한 생물들이 네 명령만 기다리고 있어.</p><div className="hero-actions"><button className="button button-primary button-large" onClick={beginMatch}><Swords size={18} /> 연습 대전 <span className="button-sub">AI와 한 판</span></button><button className="button button-glass" onClick={() => setView('friend')}><Users size={17} /> 친구 초대</button></div><div className="hero-tags"><span><Shield size={12}/> 전열·후열 전술</span><span><Zap size={12}/> 매 턴 자원 선택</span><span><WandSparkles size={12}/> 카드 변형</span></div></div>
      <div className="hero-art" aria-hidden="true"><img className="hero-illustration" src="/pro-4/images/friend-duel-arena.webp" alt="" /></div>
      <div className="hero-index">01 <span>/</span> 04</div>
    </div>
    <section className="home-guide panel" aria-labelledby="home-guide-title">
      <div className="home-guide-heading"><div><div className="eyebrow"><HelpCircle size={15} /> QUICK GUIDE · 처음이라면</div><h2 id="home-guide-title">이 네 가지만 알면 바로 시작할 수 있어</h2></div><button className="button button-quiet" onClick={openTutorial}>자세한 규칙 <ChevronRight size={15} /></button></div>
      <div className="home-guide-grid">
        <div className="home-guide-item"><span className="guide-icon guide-win"><Heart size={20} /></span><span><b>승리 목표</b><small>카드로 상대 영웅의 체력을 0으로 만들기</small></span></div>
        <div className="home-guide-item"><span className="guide-icon guide-resource"><Zap size={20} /></span><span><b>자원과 카드</b><small>파란 숫자는 비용. 매 턴 자원 계획을 고른 뒤 카드를 내기</small></span></div>
        <div className="home-guide-item"><span className="guide-icon guide-lines"><Shield size={20} /></span><span><b>전열과 후열</b><small>전열은 먼저 맞고, 후열은 안전하게 지원하기</small></span></div>
        <div className="home-guide-item"><span className="guide-icon guide-stats"><Swords size={20} /></span><span><b>하수인 숫자</b><small>노란 숫자는 공격력, 빨간 숫자는 남은 체력</small></span></div>
      </div>
    </section>
    <div className="home-lower">
      <div className="panel battle-card"><div className="panel-heading"><div><div className="eyebrow">PLAY · 01</div><h2>첫 원정대를 출격시켜</h2></div><span className="status-pill"><span/> 덱 준비 완료</span></div><p>기본 덱은 전열 방어, 후열 지원, 단일 제거를 익히도록 구성됐어. 한 판 하고 나면 팩을 열 골드와 임무 진행도가 기다려.</p><div className="deck-preview">{activeDeck.cardIds.slice(0, 8).map((id, i) => { const c = profileCard(id)!; return <div key={`${id}-${i}`} className={`preview-chip ${rarityCss(c.rarity)}`} title={c.name}><span>{c.cost}</span>{c.name}</div>; })}<button className="text-link" onClick={() => setView('deck')}>덱 보기 <ChevronRight size={13}/></button></div><div className="battle-card-bottom"><span>{activeDeck.cardIds.length}/30장</span><span>평균 비용 {(activeDeck.cardIds.reduce((n, id) => n + (profileCard(id)?.cost ?? 0), 0) / Math.max(1, activeDeck.cardIds.length)).toFixed(1)}</span><button className="button button-small button-primary" onClick={beginMatch}>출격 <ArrowRightLeft size={14}/></button></div></div>
      <div className="panel daily-card"><div className="panel-heading"><div><div className="eyebrow">TODAY · 보상</div><h2>오늘의 임무</h2></div><button className="circle-button" onClick={() => setView('missions')}><ChevronRight size={15}/></button></div>{profile.dailyMissions.slice(0, 2).map((m) => <div className="mission-line" key={m.id}><span className={`mission-check ${m.progress >= m.goal ? 'complete' : ''}`}>{m.progress >= m.goal ? <Check size={12}/> : null}</span><div><b>{m.title}</b><small>{m.progress}/{m.goal} 완료</small></div><em><Coins size={12}/>{m.gold}</em></div>)}<button className="daily-claim" onClick={() => setView('missions')}>보상 확인 <ArrowRightLeft size={13}/></button></div>
    </div>
    <div className="feature-row"><button className="feature-tile" onClick={() => setView('collection')}><Layers3 size={18}/><span><b>컬렉션</b><small>{Object.keys(profile.owned).filter((id) => profile.owned[id] > 0).length}/{allCards.length}종 수집</small></span><ChevronRight size={15}/></button><button className="feature-tile" onClick={() => setView('shop')}><PackageOpen size={18}/><span><b>카드 팩</b><small>{profile.freePacks ? `무료 ${profile.freePacks}팩` : `100골드 · 전설 천장 ${profile.legendaryPity}/10`}</small></span><ChevronRight size={15}/></button><button className="feature-tile" onClick={openTutorial}><HelpCircle size={18}/><span><b>처음이면?</b><small>전투 규칙 빠르게 익히기</small></span><ChevronRight size={15}/></button></div>
  </div>;

  const renderCollection = () => <div className="content-page">
    <div className="page-heading"><div><div className="eyebrow">YOUR COLLECTION · {totalCollection} PACK CARDS</div><h1>도감 보관소</h1><p>카드는 덱 선택지를 늘려. 복제 제한과 제작 비용을 확인하고 필요한 카드만 챙겨.</p></div><div className="collection-count"><b>{Object.keys(profile.owned).filter((id) => profile.owned[id] > 0).length}</b><span>/ {allCards.length}종 발견</span></div></div>
    <div className="filter-bar panel"><label className="search-box"><span>⌕</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="카드 이름이나 효과 검색" /></label><select value={rarityFilter} onChange={(e) => setRarityFilter(e.target.value)}><option value="all">모든 희귀도</option><option value="common">일반</option><option value="rare">희귀</option><option value="epic">영웅</option><option value="legendary">전설</option></select><select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}><option value="all">모든 종류</option><option value="minion">하수인</option><option value="spell">주문</option></select><button className={`filter-toggle ${ownedFilter ? 'on' : ''}`} onClick={() => setOwnedFilter(!ownedFilter)}><Check size={13}/> 보유 카드만</button><span className="filter-total">{filteredCards.length}장</span></div>
    <div className="collection-grid">{filteredCards.map((card) => <div className="collection-item" key={card.id}><CardFace card={card} size="small" owned={profile.owned[card.id] ?? 0} onClick={() => toast(card.name, card.rulesText, 'good')} /><div className="collection-actions">{card.packable && <><button title="제작" disabled={(profile.owned[card.id] ?? 0) >= (card.rarity === 'legendary' ? 1 : 2) || profile.dust < ({ common:40,rare:100,epic:300,legendary:1000 } as Record<string,number>)[card.rarity]} onClick={() => { const n = craftCard(profile, card.id); if (n) { setProfile(n); toast(`${card.name} 제작 완료`, undefined, 'good'); } }}><Plus size={12}/></button><button title="분해" disabled={(profile.owned[card.id] ?? 0) <= 0 || (profile.owned[card.id] ?? 0) <= (starterDeck as string[]).filter((id) => id === card.id).length} onClick={() => { const n = disenchantCard(profile, card.id); if (n) { setProfile(n); toast(`${card.name} 분해 완료`, '제작 조각을 얻었어.', 'good'); } }}><Minus size={12}/></button></>}</div></div>)}</div>
  </div>;

  const renderDeck = () => {
    const deck = profile.decks.find((d) => d.id === selectedDeckId) ?? activeDeck;
    const counts = deck.cardIds.reduce<Record<string, number>>((acc, id) => { acc[id] = (acc[id] ?? 0) + 1; return acc; }, {});
    const deckCards = Object.entries(counts).map(([id, count]) => ({ card: profileCard(id)!, count })).filter((x) => x.card).sort((a,b) => a.card.cost - b.card.cost || a.card.name.localeCompare(b.card.name,'ko'));
    const curve = costCurve(deck);
    const maxCurve = Math.max(1, ...curve);
    const avg = deck.cardIds.reduce((n,id) => n + (profileCard(id)?.cost ?? 0),0) / Math.max(1,deck.cardIds.length);
    const minions = deck.cardIds.filter((id) => profileCard(id)?.type === 'minion').length;
    const specials = deck.cardIds.filter((id) => profileCard(id)?.special).length;
    return <div className="content-page deck-page">
      <div className="page-heading"><div><div className="eyebrow">DECK LAB · 30 CARDS</div><h1>전술 편성실</h1><p>카드를 눌러 넣고 빼. 보유 사본·전설 한도·친구 특수 카드 5장 제한을 지켜야 해.</p></div><button className="button button-primary" onClick={createDeck}><Plus size={15}/> 새 덱</button></div>
      <div className="deck-tabs">{profile.decks.map((d) => <button key={d.id} className={d.id === deck.id ? 'active' : ''} onClick={() => setSelectedDeckId(d.id)}><span>{d.name}</span><small>{d.cardIds.length}/30</small>{d.id === profile.activeDeckId && <em>선택됨</em>}</button>)}</div>
      <div className="deck-editor-grid">
        <section className="deck-list panel"><div className="panel-heading"><div><div className="eyebrow">CURRENT DECK</div><input className="deck-name-input" value={deck.name} onChange={(e) => saveDeck({ ...deck, name: e.target.value.slice(0,24) })} aria-label="덱 이름" /></div><button className={`select-deck ${deck.id === profile.activeDeckId ? 'is-active' : ''}`} onClick={() => setProfile((p) => ({ ...p, activeDeckId: deck.id }))}>{deck.id === profile.activeDeckId ? '사용 중' : '대전 덱으로 선택'}</button></div><div className="deck-progress"><span style={{ width: `${Math.min(100, deck.cardIds.length / 30 * 100)}%` }} /></div><div className="deck-count-label"><b>{deck.cardIds.length}<small>/30</small></b><span>{deck.cardIds.length === 30 ? '출격 가능' : `카드 ${30 - deck.cardIds.length}장 더 필요`}</span></div><div className="deck-card-list">{deckCards.length ? deckCards.map(({card,count}) => <button className="deck-card-row" key={card.id} onClick={() => adjustDeck(card.id,-1)}><span className="deck-cost">{card.cost}</span><span className={`deck-rarity-dot ${rarityCss(card.rarity)}`}/><span className="deck-card-name">{card.name}</span><span className="deck-copy-count">{count}</span><Minus size={12}/></button>) : <div className="empty-state"><Layers3 size={25}/><b>아직 덱에 카드가 없어</b><small>오른쪽 보유 카드에서 추가해.</small></div>}</div><div className="deck-summary"><div><span>평균 비용</span><b>{avg.toFixed(1)}</b></div><div><span>하수인</span><b>{minions}</b></div><div><span>주문</span><b>{deck.cardIds.length-minions}</b></div><div><span>특수 전설</span><b>{specials}/5</b></div></div><div className="mana-curve"><span className="eyebrow">비용 곡선</span><div className="curve-bars">{curve.map((n,i) => <div className="curve-column" key={i}><b>{n || ''}</b><span style={{height:`${Math.max(4,n/maxCurve*42)}px`}}/><small>{i === 9 ? '10+' : i}</small></div>)}</div></div></section>
        <section className="available-cards"><div className="available-heading"><div><div className="eyebrow">AVAILABLE CARDS</div><b>보유 카드</b></div><span>{totalOwned}장</span></div><label className="search-box compact"><span>⌕</span><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="카드 검색" /></label><div className="available-list">{filteredCards.filter((c) => (profile.owned[c.id] ?? 0) > 0).map((card) => { const count=deck.cardIds.filter((id)=>id===card.id).length; const cap=card.rarity==='legendary'?1:2; const canAdd=count<cap && count<(profile.owned[card.id]??0) && deck.cardIds.length<30; return <button className={`available-card ${!canAdd ? 'at-limit' : ''}`} key={card.id} onClick={() => adjustDeck(card.id,1)} disabled={!canAdd}><span className="available-cost">{card.cost}</span><span className={`deck-rarity-dot ${rarityCss(card.rarity)}`}/><span className="available-name">{card.name}</span><small>{count}/{Math.min(cap,profile.owned[card.id]??0)}</small><Plus size={13}/></button>; })}</div></section>
      </div>
    </div>;
  };

  const renderShop = () => <div className="content-page shop-page">
    <div className="page-heading"><div><div className="eyebrow">THE STARDUST MARKET · NO REAL-MONEY PURCHASES</div><h1>별가루 상점</h1><p>대전과 임무로 모은 골드만 사용해. 현금 결제나 유료 전용 카드는 없어.</p></div><div className="currency-pair"><span><Coins size={17}/><b>{pluralNum(profile.gold)}</b><small>골드</small></span><span><Gem size={17}/><b>{pluralNum(profile.dust)}</b><small>조각</small></span></div></div>
    <div className="shop-layout"><section className="pack-showcase panel"><div className="pack-aura"><div className="pack-box"><div className="pack-emblem"><Sparkles size={37}/></div><span>별무리</span><b>전설 팩</b><small>COLLECTOR'S PACK</small></div><span className="pack-spark spark-1">✦</span><span className="pack-spark spark-2">◇</span><span className="pack-spark spark-3">✦</span></div><div className="pack-info"><div className="eyebrow">5장 · 희귀 이상 1장 보장</div><h2>별무리 수집 팩</h2><p>스타터 카드 21종은 팩에서 나오지 않아. 아직 없는 카드를 우선으로 주고, 같은 팩에서 중복도 막아.</p><div className="pack-odds"><div><span>일반</span><b>{packOdds().firstFour[0]}%</b><small>1~4번</small></div><div><span>희귀</span><b>{packOdds().firstFour[1]}%</b><small>1~4번</small></div><div><span>영웅</span><b>{packOdds().firstFour[2]}%</b><small>1~4번</small></div><div><span>전설</span><b>{packOdds().firstFour[3]}%</b><small>1~4번</small></div></div><div className="guarantee-row"><div><Crown size={15}/><span>전설 천장</span><b>{profile.legendaryPity}/10</b></div><div className="pity-progress">{Array.from({length:10},(_,i)=><i key={i} className={i<profile.legendaryPity?'filled':''}/>)}</div><small>전설 없이 9팩을 열면 다음 팩에서 전설 1장 보장</small></div><button className="button button-primary pack-open-button" onClick={usePack} disabled={!profile.freePacks && profile.gold<100}><PackageOpen size={17}/>{profile.freePacks ? `무료 팩 열기 · ${profile.freePacks}개 남음` : '100 골드로 팩 열기'}<span className="button-sub">개봉 연출은 건너뛸 수 있어</span></button></div></section>
      <div className="shop-side"><section className="panel shards-panel"><div className="eyebrow">CRAFTING BENCH</div><h3><Gem size={16}/> 조각으로 카드 제작</h3><p>컬렉션에서 원하는 팩 카드를 골라 제작해. 마지막 보유 사본은 분해할 수 없어.</p><div className="shard-costs">{[['일반','40'],['희귀','100'],['영웅','300'],['전설','1,000']].map(([name,cost])=><span key={name}><b>{name}</b><em>{cost}</em></span>)}</div><button className="button button-quiet" onClick={() => setView('collection')}>제작할 카드 찾기 <ChevronRight size={14}/></button></section><section className="panel no-pay-panel"><LockKeyhole size={18}/><div><b>골드만 쓰는 수집</b><p>팩은 플레이로 얻는 골드로만 구매 가능. 거래·현금 결제·유료 전용 카드는 제공하지 않아.</p></div></section></div></div>
    {packReveal && <div className="modal-backdrop"><div className="pack-reveal-modal panel"><button className="modal-close" onClick={() => setPackReveal(null)} aria-label="닫기"><X size={17}/></button><div className="eyebrow"><Sparkles size={14}/> NEW DISCOVERIES</div><h2>{packReveal.pityForced ? '천장이 터졌다!' : '팩을 열었다!'}</h2><p>카드 5장이 컬렉션에 추가됐어.</p><div className="revealed-cards">{packReveal.cards.map((c,i)=>{const def=profileCard(c.id);return <div key={`${c.id}-${i}`} className={`revealed-card ${rarityCss(c.rarity)} ${c.rarity==='legendary'?'legendary-reveal':''}`}><span className="revealed-slot">SLOT 0{i+1}</span>{def && <ArtPlate card={def} compact/>}<b>{c.name}</b><span>{rarityLabel[c.rarity] ?? c.rarity}</span>{c.isNew&&<em>신규</em>}{c.shards>0&&<small>+{c.shards} 조각</small>}</div>;})}</div><button className="button button-primary" onClick={() => setPackReveal(null)}>컬렉션에 담기 <Check size={15}/></button></div></div>}
  </div>;

  const renderMissions = () => <div className="content-page missions-page"><div className="page-heading"><div><div className="eyebrow">QUEST BOARD · KEEP IT WEIRD</div><h1>임무 게시판</h1><p>완료 후 직접 보상을 받아. 골드와 조각은 모두 무료 플레이 진행으로만 모아.</p></div><div className="quest-stamp"><ScrollText size={20}/><b>오늘의<br/>기록</b></div></div><div className="mission-columns">{(['daily','weekly'] as const).map((period)=><section className="mission-column panel" key={period}><div className="panel-heading"><div><div className="eyebrow">{period==='daily'?'DAILY CONTRACTS':'WEEKLY CONTRACTS'}</div><h2>{period==='daily'?'일일 임무':'주간 임무'}</h2></div><span className="reset-chip">{period==='daily'?'매일 초기화':'매주 초기화'}</span></div><div className="mission-list">{(period==='daily'?profile.dailyMissions:profile.weeklyMissions).map((m)=><MissionRow key={m.id} mission={m} onClaim={()=>claimMission(period,m.id)}/>)}</div>{period==='daily'&&<div className="daily-bonus"><Sparkles size={14}/> 일일 임무 3개 모두 수령하면 보너스 <b>+20 골드</b></div>}</section>)}</div></div>;

  const friendStatusLabel = friendStatus === 'connecting' ? '서버에 접속 중' : friendStatus === 'waiting' ? '친구 참가 대기 중' : friendStatus === 'playing' ? '친선전 연결됨' : friendStatus === 'reconnecting' ? '연결 복구 중' : friendStatus === 'error' ? '연결을 확인해줘' : '초대 코드로 비공개 대전';
  const renderFriend = () => <div className="content-page friend-page">
    <section className="friend-hero panel">
      <img className="friend-hero-image" src="/pro-4/images/friend-duel-arena.webp" alt="수정빛 결투장이 펼쳐진 밤의 성채" />
      <div className="friend-hero-copy"><div className="eyebrow"><Users size={15}/> FRIENDLY DUEL · 초대 전용</div><h1>친구와 한 판,<br/><em>별빛 결투장에서.</em></h1><p>방을 만들고 코드를 공유하거나, 친구가 보낸 코드로 바로 합류해. 각자 고른 30장 덱으로 실시간 대전을 시작해.</p></div>
      {friendRoom && <aside className="friend-room-card"><div className={`status-pill ${friendStatus === 'reconnecting' ? 'status-offline' : ''}`}><span/>{friendStatusLabel}</div><small>친구에게 보낼 초대 코드</small><strong className="friend-room-code">{friendRoom.roomCode}</strong><div className="friend-room-actions"><button className="button button-primary" onClick={copyFriendCode}><Check size={15}/> 코드 복사</button><button className="button button-quiet" onClick={() => { disconnectFriendRoom(); toast('대기실에서 나왔어.'); }}>나가기</button></div><p>{friendOpponentName ? `${friendOpponentName} 님과 연결됐어.` : '친구가 코드를 입력하면 같은 방에서 대전이 시작돼.'}</p></aside>}
    </section>
    {!friendRoom && <div className="friend-actions-grid">
      <section className="friend-action-card panel"><div className="friend-step-number">01</div><div className="eyebrow">HOST A DUEL</div><h2>방 만들기</h2><p>현재 선택한 덱으로 초대 코드를 발급해. 친구 한 명이 참여하면 대전이 시작돼.</p><div className="friend-selected-deck"><BookOpen size={17}/><span><b>{activeDeck.name}</b><small>{activeDeck.cardIds.length}/30장 · 내 친선전 덱</small></span><button className="text-link" onClick={() => setView('deck')}>덱 바꾸기 <ChevronRight size={13}/></button></div><button className="button button-primary friend-action-button" onClick={createFriendRoom}><Swords size={17}/> 친선전 방 만들기 <ArrowRightLeft size={15}/></button></section>
      <section className="friend-action-card panel"><div className="friend-step-number">02</div><div className="eyebrow">JOIN A DUEL</div><h2>초대 코드로 참여</h2><p>친구가 만든 8자리 코드를 입력해. 같은 덱 조건을 확인한 뒤 방에 연결할게.</p><label className="friend-code-label" htmlFor="friend-room-code">초대 코드</label><div className="friend-join-form"><input id="friend-room-code" autoComplete="off" maxLength={8} placeholder="예: 7K3M9Q2A" value={friendCode} onChange={(event) => setFriendCode(event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8))} onKeyDown={(event) => { if (event.key === 'Enter') joinFriendRoom(); }} /><button className="button button-primary" onClick={joinFriendRoom} disabled={friendCode.replace(/[^A-Z0-9]/g, '').length !== 8}>참여하기 <ChevronRight size={16}/></button></div></section>
    </div>}
    <div className="friend-info-row"><div><Shield size={17}/><span><b>초대 전용</b><small>코드를 아는 친구만 입장</small></span></div><div><LockKeyhole size={17}/><span><b>서버 판정</b><small>카드·공격 행동을 서버가 검증</small></span></div><div><HelpCircle size={17}/><span><b>친선전은 보상 제외</b><small>연습 대전 보상과 분리</small></span></div></div>
  </div>;

  const renderTutorial = () => {
    const steps = [
      {title:'전열을 먼저 세워', copy:'전열은 상대의 일반 공격을 받아내. 도발 하수인이 살아 있으면 상대는 그 하수인만 공격할 수 있어.', icon:Shield},
      {title:'후열은 지원을 맡아', copy:'후열은 기본적으로 공격할 수 없어. 원거리가 있으면 적 전열이 남아 있어도 후열을 공격할 수 있어.', icon:Target},
      {title:'턴마다 자원 계획을 골라', copy:'안정은 그대로, 몰아쓰기는 지금 +2 대신 다음 턴 -2, 비축은 지금 -1 대신 다음 턴 +1이야.', icon:Zap},
      {title:'공격은 동시에 해결돼', copy:'한 하수인이 공격하면 대상도 반격해. 소환된 턴엔 보통 공격하지 못하고, 돌진이 예외야.', icon:Swords},
      {title:'골드로 팩을 열어', copy:'튜토리얼을 끝내면 무료 팩 2개를 받아. 팩마다 5장, 다섯 번째는 희귀 이상이 보장돼.', icon:PackageOpen},
    ];
    const StepIcon = steps[tutorialStep].icon;
    return <div className="tutorial-page"><button className="back-link" onClick={()=>setView('home')}><ArrowLeft size={15}/> 메뉴로</button><div className="tutorial-card panel"><div className="tutorial-art"><span className="tutorial-orbit"/><StepIcon size={54} strokeWidth={1.2}/><span className="tutorial-step-count">0{tutorialStep+1} / 05</span></div><div className="tutorial-copy"><div className="eyebrow">FIELD MANUAL · {String(tutorialStep+1).padStart(2,'0')}</div><h1>{steps[tutorialStep].title}</h1><p>{steps[tutorialStep].copy}</p><div className="tutorial-dots">{steps.map((_,i)=><button key={i} className={i===tutorialStep?'active':''} onClick={()=>setTutorialStep(i)} aria-label={`${i+1}단계`}/>)}</div><div className="tutorial-controls">{tutorialStep>0&&<button className="button button-quiet" onClick={()=>setTutorialStep(tutorialStep-1)}>이전</button>}{tutorialStep<steps.length-1?<button className="button button-primary" onClick={()=>setTutorialStep(tutorialStep+1)}>다음 <ChevronRight size={15}/></button>:<button className="button button-primary" onClick={completeTutorial}>튜토리얼 완료 <Check size={15}/></button>}</div></div></div></div>;
  };

  const renderSettings = () => <div className="content-page settings-page"><div className="page-heading"><div><div className="eyebrow">PREFERENCES · LOCAL SAVE</div><h1>설정</h1><p>브라우저에 저장되는 개인 환경 설정이야.</p></div><Settings size={22}/></div><div className="settings-list panel">{([
      ['sound','효과음','버튼·카드 사용 효과음'],['voice','음성 대사','친구 특수 카드 등장 대사'],['shake','화면 흔들림','강한 효과 연출'],['skipAnimations','연출 건너뛰기','팩 공개 애니메이션 간소화'],['highContrast','고대비 표시','상태와 카드 테두리 대비 강화'],
    ] as [keyof Profile['settings'],string,string][]).map(([key,label,desc])=><label className="setting-row" key={key}><span><b>{label}</b><small>{desc}</small></span><input type="checkbox" checked={Boolean(profile.settings[key])} onChange={(e)=>setProfile((p)=>({...p,settings:{...p.settings,[key]:e.target.checked}}))}/></label>)}<label className="setting-row"><span><b>글자 크기</b><small>작은 화면에서 카드 문장을 더 크게</small></span><input type="range" min="0.9" max="1.2" step="0.05" value={profile.settings.textScale} onChange={(e)=>setProfile((p)=>({...p,settings:{...p.settings,textScale:Number(e.target.value)}}))}/></label><label className="setting-row"><span><b>플레이어 이름</b><small>이 브라우저 로컬 프로필에만 저장</small></span><input className="name-input" value={profile.playerName} maxLength={18} onChange={(e)=>setProfile((p)=>({...p,playerName:e.target.value||'견습 모험가'}))}/></label><div className="setting-row reset-row"><span><b>저장 데이터 복구</b><small>로컬 프로필을 초기화하고 기본 덱으로 돌아가</small></span><button className="button button-danger" onClick={()=>{if(window.confirm('저장한 카드·덱·골드가 모두 초기화돼. 계속할까?')){setProfile(createProfile());toast('기본 프로필로 복구했어.','브라우저의 이전 저장 데이터는 덮어썼어.','warn');}}}>초기화</button></div></div><p className="privacy-note"><LockKeyhole size={14}/> 로그인 계정이나 서버는 없어. 프로필은 이 브라우저의 localStorage에 저장돼.</p></div>;

  const body = view === 'battle' ? renderBattle() : view === 'collection' ? renderCollection() : view === 'deck' ? renderDeck() : view === 'shop' ? renderShop() : view === 'missions' ? renderMissions() : view === 'friend' ? renderFriend() : view === 'tutorial' ? renderTutorial() : view === 'settings' ? renderSettings() : renderHome();

  if (view === 'battle') return <main className="app-shell battle-shell">{body}{notice&&<Toast notice={notice} onClose={()=>setNotice(null)}/>}</main>;
  if (view === 'tutorial') return <main className="app-shell tutorial-shell">{body}{notice&&<Toast notice={notice} onClose={()=>setNotice(null)}/>}</main>;
  return <main className="app-shell">
    <aside className="sidebar"><div className="brand-lockup" onClick={()=>setView('home')} role="button" tabIndex={0}><div className="brand-mark"><Swords size={18}/><span>✦</span></div><div><b>프로젝트 4</b><small>별빛 결투장</small></div><button className="sidebar-menu" aria-label="메뉴"><Menu size={16}/></button></div><div className="nav-caption">전장</div><nav className="main-nav">{navItems.map(({id,label,icon:Icon})=><button key={id} className={`nav-item ${view===id?'active':''}`} onClick={()=>setView(id)}><Icon size={17}/><span>{label}</span>{id==='friend'&&<span className="nav-dot"/>}{id==='shop'&&profile.freePacks>0&&<em>{profile.freePacks}</em>}</button>)}</nav><div className="sidebar-spacer"/><div className="sidebar-bottom"><button className={`nav-item ${view==='settings'?'active':''}`} onClick={()=>setView('settings')}><Settings size={16}/><span>설정</span></button><button className="profile-mini" onClick={()=>setView('settings')}><div className="avatar avatar-mini">나</div><span><b>{profile.playerName}</b><small>견습 모험가</small></span><ChevronRight size={13}/></button><div className="save-status"><span/> 브라우저에 저장 중</div></div></aside>
    <section className="app-main"><header className="topbar"><div className="mobile-brand"><div className="brand-mark"><Swords size={16}/></div><b>프로젝트 4</b></div><div className="breadcrumb"><span>별빛 결투장</span><ChevronRight size={13}/><b>{navItems.find((x)=>x.id===view)?.label ?? (view==='settings'?'설정':'대전')}</b></div><div className="topbar-right"><button className="currency-chip" onClick={()=>setView('shop')}><Coins size={15}/><b>{pluralNum(profile.gold)}</b><small>골드</small><Plus size={12}/></button><button className="currency-chip dust-chip" onClick={()=>setView('collection')}><Gem size={15}/><b>{pluralNum(profile.dust)}</b><small>조각</small></button><button className="top-avatar" onClick={()=>setView('settings')}>나</button></div></header><div className="page-content">{body}</div><footer className="app-footer"><span>프로젝트 4 <i>·</i> 별빛 결투장</span><span>122종 카드 데이터 <i>·</i> 개인 저장</span><button onClick={openTutorial}><HelpCircle size={12}/> 플레이 방법</button></footer></section>
    {notice&&<Toast notice={notice} onClose={()=>setNotice(null)}/>}
  </main>;
}

export default App;

function MissionRow({ mission, onClaim }: { mission: Mission; onClaim: () => void }) {
  const progress = Math.min(100, mission.progress / mission.goal * 100);
  return <div className={`mission-row ${mission.claimed?'mission-claimed':''}`}><div className="mission-icon">{mission.claimed?<Check size={15}/>:<ScrollText size={15}/>}</div><div className="mission-main"><b>{mission.title}</b><div className="mission-progress"><span style={{width:`${progress}%`}}/></div><small>{mission.progress}/{mission.goal} 완료</small></div><div className="mission-rewards"><span><Coins size={12}/>{mission.gold}</span><span><Gem size={12}/>{mission.dust}</span></div><button className="button button-claim" disabled={mission.progress<mission.goal||mission.claimed} onClick={onClaim}>{mission.claimed?'수령 완료':mission.progress>=mission.goal?'받기':'진행 중'}</button></div>;
}
function Toast({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  return <div className={`toast toast-${notice.tone ?? 'good'}`} role="status"><span className="toast-mark">{notice.tone==='warn'?<HelpCircle size={15}/>:notice.tone==='bad'?<X size={15}/>:<Check size={15}/>}</span><span><b>{notice.title}</b>{notice.body&&<small>{notice.body}</small>}</span><button onClick={onClose} aria-label="알림 닫기"><X size={14}/></button></div>;
}
