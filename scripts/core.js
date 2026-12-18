export const ID = "pf2e-player-sheet";
export const HERO = "hero";

export const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
export const warn = (m) => ui.notifications.warn(m);
export const isActiveGM = () => game.users.activeGM?.id === game.user.id;
export const KARMA = "karma";
export const KARMA_DEFAULT = { id: KARMA, name: "인과", icon: "fa-solid fa-yin-yang", max: 0, reroll: false, rerollCost: 1, keep: "new", checkCost: 1, damageCost: 1 };
export const isKarma = (t) => t.id === KARMA || t.name === "인과";
export const karmaType = () => getTypes().find(isKarma);
export const KARMA_IMG = `modules/${ID}/assets/karma.png`;
export const karmaImg = () => game.settings.get(ID, "karmaImage") || KARMA_IMG;
export const isKarmaItem = (item) => !!item?.flags?.[ID]?.karma;
export const karmaItemData = (quantity = 1) => ({
  name: "인과",
  type: "equipment",
  img: karmaImg(),
  system: {
    quantity,
    bulk: { value: 0 },
    usage: { value: "worn" },
    description: { value: "<p>별빛이 고인 보랏빛 결정. 플레이어 시트에 끌어다 놓으면 인과 포인트가 됩니다.</p>" },
  },
  flags: { [ID]: { karma: true } },
});

export function getTypes() {
  const hero = { id: HERO, name: "영웅점", icon: "fa-solid fa-circle-h", max: game.settings.get(ID, "heroCap"), reroll: false, checkCost: 0, damageCost: 0 };
  return [hero, ...game.settings.get(ID, "types")];
}
export const getType = (key) => getTypes().find((t) => t.id === key || t.name === key || (key === "영웅 점수" && t.id === HERO));

export function getWallet(user) {
  const w = foundry.utils.deepClone(user?.getFlag(ID, "wallet") ?? {});
  w.points ??= {};
  w.items ??= [];
  return w;
}
export const balance = (user, typeId) => getWallet(user).points[typeId] ?? 0;
export const saveWallet = (user, wallet) => user.update({ [`flags.${ID}.wallet`]: { ...wallet, schema: 2 } });

/** 캐릭터가 어느 플레이어의 지갑을 쓰는지 결정 */
export function walletOwner(actor) {
  if (actor?.type === "familiar") actor = actor.master;
  if (actor?.type !== "character") return null;
  const players = game.users.filter((u) => !u.isGM);
  if (actor.getFlag(ID, "owner") === "none") return null;
  const fixed = players.find((u) => u.id === actor.getFlag(ID, "owner"));
  if (fixed) return fixed;
  return (
    players.find((u) => u.character?.id === actor.id) ??
    players.filter((u) => actor.ownership?.[u.id] === 3).sort((a, b) => a.id.localeCompare(b.id))[0] ??
    null
  );
}
export const charactersOf = (user) =>
  game.actors.filter((a) => a.type === "character" && walletOwner(a)?.id === user.id);

/** 이미 만들어진 인과 아이템(아이템 목록·캐릭터 소지품)의 그림을 현재 설정에 맞춘다 (GM 전용) */
export async function updateKarmaImages() {
  const img = karmaImg();
  const stale = (item) => isKarmaItem(item) && item.img !== img;
  for (const item of game.items.filter(stale)) await item.update({ img });
  for (const actor of game.actors) {
    const updates = actor.items.filter(stale).map((i) => ({ _id: i.id, img }));
    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  }
}

export const heroOf = (actor) => actor?.system?.resources?.heroPoints?.value ?? 0;
/** 플레이어의 캐릭터들이 지금 들고 있는 영웅점 합계 */
export const carriedHero = (user) => charactersOf(user).reduce((sum, a) => sum + heroOf(a), 0);

export const HERO_IMG = `modules/${ID}/assets/hero.png`;
export const heroImg = () => game.settings.get(ID, "heroImage") || HERO_IMG;
/** 포인트 종류의 그림 (없으면 null → 아이콘 사용) */
export const typeImg = (type) => (type.id === HERO ? heroImg() : isKarma(type) ? karmaImg() : null);

export async function confirm(title, content) {
  return !!(await foundry.applications.api.DialogV2.confirm({
    window: { title }, content, rejectClose: false, modal: false,
  }));
}
export const playerUsers = () => game.users.filter((u) => !u.isGM);
