import { ID, karmaImg, walletOwner } from "./core.js";

export const OLD_ID = "pf2e-player-wallet";
const KEYS = ["types", "heroCap", "autoRules", "autoState", "karmaItemMade", "karmaImage"];
const OPTIONS = { pwSync: true, pwMigrate: true };

const oldSetting = (key) => {
  const doc = game.settings.storage.get("world").find((s) => s.key === `${OLD_ID}.${key}`);
  if (!doc) return undefined;
  if (typeof doc.value !== "string") return doc.value;
  try {
    return JSON.parse(doc.value);
  } catch {
    return doc.value;
  }
};

const newItemFlags = (data) => {
  const old = data?.flags?.[OLD_ID];
  if (old) data.flags[ID] = { ...old, ...data.flags[ID] };
  if (data?.img === `modules/${OLD_ID}/assets/karma.svg`) data.img = karmaImg();
  return data;
};

/** 1.x~2.x(pf2e-player-wallet)의 설정·점수·보관함·캐릭터 등록·인과 아이템을 새 ID로 옮긴다 (GM, 한 번) */
export async function migrate() {
  if (game.settings.get(ID, "migrated")) return true;
  if (game.modules.get(OLD_ID)?.active) {
    ui.notifications.error("예전 '플레이어 지갑' 모듈(pf2e-player-wallet)을 끈 뒤 새로고침해 주세요.", { permanent: true });
    return false;
  }
  for (const key of KEYS) {
    const value = oldSetting(key);
    if (value !== undefined) await game.settings.set(ID, key, value);
  }
  for (const actor of game.actors) {
    const old = actor.flags?.[OLD_ID];
    if (old) await actor.update({ [`flags.${ID}`]: { ...old, ...actor.flags[ID] } }, OPTIONS);
  }
  for (const user of game.users) {
    const old = user.flags?.[OLD_ID]?.wallet;
    if (!old || user.flags?.[ID]?.wallet) continue;
    const wallet = foundry.utils.deepClone(old);
    for (const entry of wallet.items ?? []) newItemFlags(entry.data);
    await user.update({ [`flags.${ID}.wallet`]: wallet });
  }
  const carried = [...game.actors].flatMap((a) => [...a.items]);
  for (const item of [...game.items, ...carried]) {
    const old = item.flags?.[OLD_ID];
    if (old) await item.update({ [`flags.${ID}`]: { ...old, ...item.flags[ID] } });
  }
  await game.settings.set(ID, "migrated", true);
  return true;
}

/** 3.1: 영웅점 동기화를 없애고, 기본 인과 그림을 교체한다 (GM, 한 번) */
export async function upgrade() {
  if (game.settings.get(ID, "dataVersion") >= 31) return;
  for (const actor of game.actors) {
    if (actor.type !== "character") continue;
    const user = walletOwner(actor);
    const stored = user?.flags?.[ID]?.wallet;
    // 예전에 동기화된 캐릭터의 점수는 시트 총량의 복사본이므로 비운다
    const copied = stored?.points?.hero !== undefined && (actor.flags?.[ID]?.merged || stored.schema !== 2);
    if (copied && actor.system.resources?.heroPoints?.value > 0) {
      await actor.update({ "system.resources.heroPoints.value": 0 });
    }
  }
  await game.settings.set(ID, "karmaImage", "");
  await game.settings.set(ID, "dataVersion", 31);
}

/** 3.2: 플레이어 단위 장착을 활성 캐릭터의 장착으로 옮긴다 (GM, 한 번) */
export async function upgradeLoadout() {
  if (game.settings.get(ID, "dataVersion") >= 32) return;
  for (const user of game.users) {
    const wallet = user.flags?.[ID]?.wallet;
    if (!wallet?.equipped || !user.character) continue;
    await user.update({ [`flags.${ID}.wallet.loadout`]: { ...wallet.loadout, [user.character.id]: wallet.equipped } });
  }
  await game.settings.set(ID, "dataVersion", 32);
}
