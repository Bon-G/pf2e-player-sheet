import { ID, esc, getWallet, saveWallet, walletOwner, warn, confirm, karmaType, isKarmaItem } from "./core.js";
import { register, gm, enqueue } from "./rpc.js";
import { announce } from "./points.js";

/* 계정 보관함: 모듈 전용 아이템만 담는다 */

const categories = new Map([
  ["chatDesign", { id: "chatDesign", label: "채팅카드 디자인", equippable: true }],
  ["chatAnimation", { id: "chatAnimation", label: "채팅카드 애니메이션", equippable: true }],
  ["companion", { id: "companion", label: "동료", equippable: true }],
  ["archetype", { id: "archetype", label: "아키타입", equippable: false }],
  ["etc", { id: "etc", label: "기타", equippable: false }],
]);
export const getCategories = () => [...categories.values()];
export const getCategory = (id) => categories.get(id) ?? { id, label: id, equippable: false };
export function registerCategory({ id, label, equippable = false } = {}) {
  if (!id || !label) return false;
  categories.set(id, { id, label, equippable });
  return true;
}

export const accountFlag = (item) => item?.flags?.[ID]?.account;
export const accountItems = (user, category) =>
  (getWallet(user).account ?? []).filter((e) => !category || e.category === category);
/** 장착은 캐릭터 단위 (소환수는 주인을 따른다) */
const bearer = (actor) => (actor?.type === "familiar" ? actor.master : actor);
export function equippedItem(user, actor, category) {
  const key = getWallet(user).loadout?.[bearer(actor)?.id]?.[category];
  return accountItems(user, category).find((e) => e.key === key) ?? null;
}

async function addNow(userId, def) {
  const user = game.users.get(userId);
  const { category, name, key = def.name, img = "icons/svg/item-bag.svg", description = "", data = {} } = def;
  const quantity = Math.max(1, Math.trunc(def.quantity ?? 1));
  if (!user || !category || !name) return false;
  const wallet = getWallet(user);
  wallet.account ??= [];
  const same = wallet.account.find((e) => e.category === category && e.key === key);
  if (same) {
    // 장착형(디자인·애니메이션)은 종류당 하나만 갖는다
    if (!getCategory(category).equippable) same.quantity += quantity;
  } else wallet.account.push({ id: foundry.utils.randomID(), category, key, name, img, description, data, quantity });
  await saveWallet(user, wallet);
  return true;
}

/** GM 전용: 계정 아이템 지급 */
export function addAccountItem(userId, def) {
  if (!game.user.isGM) return warn("GM만 지급할 수 있습니다.");
  return enqueue(() => addNow(userId, def));
}

/** GM 전용: 계정 아이템 회수 (quantity를 생략하면 전부) */
export function removeAccountItem(userId, category, key, quantity = Infinity) {
  if (!game.user.isGM) return warn("GM만 삭제할 수 있습니다.");
  return enqueue(() => takeNow(userId, category, key, quantity));
}

async function takeNow(userId, category, key, quantity) {
  const user = game.users.get(userId);
  const wallet = getWallet(user);
  const entry = wallet.account?.find((e) => e.category === category && e.key === key);
  if (!entry || !(quantity > 0) || (Number.isFinite(quantity) && entry.quantity < quantity)) return false;
  entry.quantity -= Math.min(quantity, entry.quantity);
  if (entry.quantity < 1) {
    wallet.account = wallet.account.filter((e) => e !== entry);
    for (const slots of Object.values(wallet.loadout ?? {})) if (slots[category] === key) slots[category] = "";
  }
  await saveWallet(user, wallet);
  return true;
}

/** 요구를 받으면 확인 없이 자동으로 쓴다 (예: 관련 NPC가 아키타입을 요구) */
async function consume({ userId, category, key, quantity = 1, reason = "" }) {
  const user = game.users.get(userId);
  const entry = accountItems(user, category).find((e) => e.key === key);
  if (!entry || !(await takeNow(userId, category, key, quantity))) return { ok: false };
  await announce(user, `<strong>${esc(entry.name)}</strong> 사용${reason ? `: ${esc(reason)}` : ""}`);
  Hooks.callAll(`${ID}.accountItemUsed`, { user, entry, quantity, reason });
  return { ok: true };
}

export async function useAccountItem({ actor, userId, category, key, quantity = 1, reason } = {}) {
  const user = userId ? game.users.get(userId) : walletOwner(actor);
  if (!user || (!game.user.isGM && user.id !== game.user.id && !actor?.isOwner)) return false;
  return (await gm("consume", { userId: user.id, category, key, quantity, reason })).ok;
}

async function setEquipped({ userId, actorId, category, key }) {
  const user = game.users.get(userId);
  const actor = bearer(game.actors.get(actorId));
  const wallet = getWallet(user);
  if (!user || walletOwner(actor)?.id !== userId || !getCategory(category).equippable) return { ok: false };
  if (key && !wallet.account?.some((e) => e.category === category && e.key === key)) return { ok: false };
  wallet.loadout = { ...wallet.loadout, [actor.id]: { ...wallet.loadout?.[actor.id], [category]: key ?? "" } };
  await saveWallet(user, wallet);
  Hooks.callAll(`${ID}.equipped`, { user, actor, category, key: key ?? "" });
  return { ok: true };
}

export async function equip(userId, actorId, category, key) {
  if (!game.user.isGM && userId !== game.user.id) return false;
  return (await gm("equip", { userId, actorId, category, key })).ok;
}

/* ---------- 드래그 앤 드롭 ---------- */

async function receiveNow(userId, item) {
  if (isKarmaItem(item)) {
    const user = game.users.get(userId);
    const type = karmaType();
    const wallet = getWallet(user);
    const count = item.system?.quantity ?? 1;
    const total = (wallet.points[type.id] ?? 0) + count;
    if (type.max > 0 && total > type.max) return { ok: false, reason: "인과 최대 보유량을 넘습니다." };
    wallet.points[type.id] = total;
    await saveWallet(user, wallet);
    await announce(user, `<strong>${esc(type.name)} +${count}</strong> (보유 ${total})`);
    return { ok: true };
  }
  const account = accountFlag(item);
  await addNow(userId, {
    category: account.category ?? "etc",
    key: account.key ?? item.name,
    data: account.data,
    name: item.name,
    img: item.img,
    description: item.system?.description?.value ?? "",
    quantity: item.system?.quantity ?? 1,
  });
  return { ok: true };
}

/** GM 쪽: 캐릭터가 가진 인과·계정 아이템을 옮겨 받는다 */
async function deposit({ userId, itemUuid }) {
  const item = await fromUuid(itemUuid);
  if (!item?.actor || walletOwner(item.actor)?.id !== userId) return { ok: false, reason: "본인 캐릭터의 아이템만 넣을 수 있습니다." };
  if (!isKarmaItem(item) && !accountFlag(item)) return { ok: false, reason: "일반 아이템은 보관할 수 없습니다." };
  const res = await receiveNow(userId, item);
  if (res.ok) await item.delete();
  return res;
}

export async function dropItem(user, item) {
  if (!isKarmaItem(item) && !accountFlag(item)) return warn("일반 아이템은 보관할 수 없습니다. 모듈 전용 아이템만 넣을 수 있습니다.");
  if (game.user.isGM) {
    // 캐릭터가 가진 것은 복사하지 않고 옮긴다
    if (item.actor && !(await confirm("플레이어에게 옮기기", `<p>${esc(item.actor.name)}의 <strong>${esc(item.name)}</strong>을(를) ${esc(user.name)}에게 옮길까요?</p>`))) return;
    const res = await enqueue(() => receiveNow(user.id, item));
    if (!res.ok) return warn(res.reason);
    if (item.actor) await item.delete();
    return;
  }
  if (!item.actor) return warn("내 캐릭터의 아이템만 넣을 수 있습니다.");
  const res = await gm("deposit", { userId: user.id, itemUuid: item.uuid });
  if (!res.ok) warn(res.reason);
}

/* ---------- 이전 버전에서 보관한 일반 아이템 ---------- */

export function removeLegacy(userId, entryId) {
  if (!game.user.isGM) return;
  return enqueue(async () => {
    const user = game.users.get(userId);
    const wallet = getWallet(user);
    wallet.items = wallet.items.filter((e) => e.id !== entryId);
    await saveWallet(user, wallet);
  });
}

async function withdraw({ userId, entryId, actorId }) {
  const user = game.users.get(userId);
  const actor = game.actors.get(actorId);
  const wallet = getWallet(user);
  const entry = wallet.items.find((e) => e.id === entryId);
  if (!entry || walletOwner(actor)?.id !== userId) return { ok: false, reason: "꺼낼 수 없습니다." };
  const data = foundry.utils.deepClone(entry.data);
  if (data.type !== "effect") data.system.quantity = entry.quantity;
  await actor.createEmbeddedDocuments("Item", [data]);
  wallet.items = wallet.items.filter((e) => e.id !== entryId);
  await saveWallet(user, wallet);
  await announce(user, `<strong>${esc(entry.data.name)}</strong> 꺼냄: ${esc(actor.name)}`);
  return { ok: true };
}

export async function withdrawLegacy(user, entryId) {
  if (!user.character) return warn("활성 캐릭터를 먼저 선택하세요.");
  const res = await gm("withdraw", { userId: user.id, entryId, actorId: user.character.id });
  if (!res.ok) warn(res.reason);
}

export function registerItems() {
  register("consume", consume);
  register("equip", setEquipped);
  register("deposit", deposit);
  register("withdraw", withdraw);
}
