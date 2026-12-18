import { ID, HERO, esc, getType, getWallet, saveWallet, balance, walletOwner, charactersOf, typeImg, heroOf, confirm, warn, isActiveGM } from "./core.js";
import { register, gm, call, enqueue } from "./rpc.js";

const clampTo = (type, n) => Math.max(0, type.max > 0 ? Math.min(n, type.max) : n);
const HP = "system.resources.heroPoints.value";
const LOGOUT_GRACE = 30000; // 새로고침·순간 끊김은 로그아웃으로 보지 않는다

/* ---------- GM 쪽 처리 ---------- */

/** GM 전용: 지급(+)·회수(-) */
export function grant(userId, typeId, delta) {
  if (!game.user.isGM) return warn("GM만 지급할 수 있습니다.");
  return enqueue(async () => {
    const user = game.users.get(userId);
    const type = getType(typeId);
    if (!user || !type || !Number.isInteger(delta)) return false;
    const wallet = getWallet(user);
    wallet.points[type.id] = clampTo(type, (wallet.points[type.id] ?? 0) + delta);
    await saveWallet(user, wallet);
    return true;
  });
}

export async function announce(user, text, options = {}) {
  await ChatMessage.create({ speaker: { alias: user.name }, content: `<p class="pw-card">${text}</p>`, ...options });
}

/** 로그아웃한 플레이어의 캐릭터 영웅점을 플레이어 시트로 옮긴다 */
export function storeHeroPoints(user) {
  return enqueue(async () => {
    if (!user || user.isGM || user.active) return 0;
    const type = getType(HERO);
    const wallet = getWallet(user);
    const moved = [];
    for (const actor of charactersOf(user)) {
      const have = heroOf(actor);
      const room = type.max > 0 ? Math.max(0, type.max - (wallet.points[HERO] ?? 0)) : have;
      const n = Math.min(have, room); // 상한을 넘는 몫은 캐릭터에 남긴다
      if (n < 1) continue;
      wallet.points[HERO] = (wallet.points[HERO] ?? 0) + n;
      await saveWallet(user, wallet);
      await actor.update({ [HP]: have - n });
      moved.push(`${esc(actor.name)} ${n}점`);
    }
    if (moved.length) {
      await announce(user, `영웅점을 플레이어 시트에 보관했습니다: ${moved.join(", ")}`, {
        whisper: game.users.filter((u) => u.isGM).map((u) => u.id),
      });
    }
    return moved.length;
  });
}
export async function storeOffline() {
  for (const user of game.users) if (!user.isGM && !user.active) await storeHeroPoints(user);
}

export async function spendNow({ userId, typeId, amount, reason }) {
  const user = game.users.get(userId);
  const type = getType(typeId);
  if (!user || !type || !Number.isInteger(amount) || amount < 1) return { ok: false };
  const wallet = getWallet(user);
  const have = wallet.points[type.id] ?? 0;
  if (have < amount) return { ok: false, have };
  wallet.points[type.id] = have - amount;
  await saveWallet(user, wallet);
  await announce(user, `${typeImg(type) ? `<img class="pw-gem-small" src="${esc(typeImg(type))}" alt=""> ` : ""}<strong>${esc(type.name)} ${amount}점</strong> 사용${reason ? `: ${esc(reason)}` : ""} (남은 ${have - amount}점)`);
  Hooks.callAll(`${ID}.spent`, { user, type, amount, reason });
  return { ok: true };
}

async function refund({ userId, typeId, amount }) {
  const user = game.users.get(userId);
  const type = getType(typeId);
  if (!user || !type) return;
  const wallet = getWallet(user);
  wallet.points[type.id] = clampTo(type, (wallet.points[type.id] ?? 0) + amount);
  await saveWallet(user, wallet);
  await announce(user, `${esc(type.name)} ${amount}점이 반환되었습니다.`);
}

/** 영웅점은 캐릭터 것을 먼저 쓰고, 모자란 만큼 플레이어 시트에서 쓴다 */
async function spendHero({ userId, actorId, amount, reason }) {
  const user = game.users.get(userId);
  const actor = game.actors.get(actorId);
  if (!user || !actor || !Number.isInteger(amount) || amount < 1) return { ok: false };
  const own = Math.min(heroOf(actor), amount);
  const rest = amount - own;
  if (rest && balance(user, HERO) < rest) return { ok: false };
  if (rest) {
    const paid = await spendNow({ userId, typeId: HERO, amount: rest, reason });
    if (!paid.ok) return paid;
  }
  if (own) await actor.update({ [HP]: heroOf(actor) - own });
  return { ok: true };
}

/** PF2e 재굴림 직전: 시트의 1점을 캐릭터에게 옮긴다 */
async function borrowHero({ userId, actorId }) {
  const user = game.users.get(userId);
  const actor = game.actors.get(actorId);
  if (!actor || heroOf(actor) > 0 || balance(user, HERO) < 1) return { ok: false };
  const wallet = getWallet(user);
  wallet.points[HERO] -= 1;
  await saveWallet(user, wallet);
  await actor.update({ [HP]: 1 });
  return { ok: true };
}

/** 재굴림이 실행되지 않았으면 되돌린다 */
async function returnHero({ userId, actorId }) {
  const user = game.users.get(userId);
  const actor = game.actors.get(actorId);
  if (!actor || heroOf(actor) < 1) return;
  await actor.update({ [HP]: heroOf(actor) - 1 });
  const wallet = getWallet(user);
  wallet.points[HERO] = (wallet.points[HERO] ?? 0) + 1;
  await saveWallet(user, wallet);
}

/* ---------- 플레이어 쪽 요청 ---------- */

/**
 * 상호작용 비용 요청. 확인 창을 띄운 뒤 차감한다. 차감되면 true.
 * GM이 호출하면 접속 중인 해당 플레이어에게 확인 창이 뜬다.
 */
export async function request({ actor, userId, type, amount = 1, reason = "" } = {}) {
  const user = userId ? game.users.get(userId) : walletOwner(actor);
  const def = getType(type);
  if (!user) return warn("지갑을 가진 플레이어가 없는 캐릭터입니다."), false;
  if (!def) return warn(`알 수 없는 포인트: ${type}`), false;
  if (!game.user.isGM && user.id !== game.user.id && !actor?.isOwner) return warn("다른 플레이어의 지갑입니다."), false;
  amount = Number(amount);
  if (!Number.isInteger(amount) || amount < 1) return false;
  const character = actor?.type === "familiar" ? actor.master : actor;
  const own = def.id === HERO ? heroOf(character) : 0;
  const stored = balance(user, def.id);
  if (own + stored < amount) return warn(`${def.name}이(가) 부족합니다. (필요 ${amount}, 보유 ${own + stored})`), false;

  const fromOwn = Math.min(own, amount);
  const split = def.id === HERO && character ? `<p>캐릭터 ${fromOwn}점, 플레이어 시트 ${amount - fromOwn}점</p>` : "";
  const payload = {
    title: `${def.name} 사용`,
    content: `<p>${esc(user.name)}의 <strong>${esc(def.name)} ${amount}점</strong>을 사용할까요? (보유 ${own + stored}점)</p>${split}${reason ? `<p>${esc(reason)}</p>` : ""}`,
  };
  const askPlayer = game.user.isGM && user.active && user.id !== game.user.id;
  try {
    const ok = askPlayer ? await call(user.id, "confirm", payload, 180000) : await confirm(payload.title, payload.content);
    if (!ok) return false;
    if (def.id === HERO && character) return (await gm("spendHero", { userId: user.id, actorId: character.id, amount, reason })).ok;
    return (await gm("spend", { userId: user.id, typeId: def.id, amount, reason })).ok;
  } catch (err) {
    console.error(ID, err);
    return false;
  }
}

export function registerPoints() {
  register("spend", spendNow);
  register("refund", refund);
  register("spendHero", spendHero);
  register("borrowHero", borrowHero);
  register("returnHero", returnHero);
  register("confirm", ({ title, content }) => confirm(title, content), { serial: false });

  Hooks.on("userConnected", (user, connected) => {
    if (connected || user.isGM || !isActiveGM()) return;
    setTimeout(() => storeHeroPoints(user), LOGOUT_GRACE);
  });
}
