import { ID, KARMA_DEFAULT, isKarma, isKarmaItem, karmaItemData, updateKarmaImages, getType, getTypes, balance, walletOwner, warn } from "./core.js";
import { listen } from "./rpc.js";
import { migrate, upgrade, upgradeLoadout } from "./migrate.js";
import { registerPoints, request, grant, storeOffline } from "./points.js";
import { registerChat } from "./chat.js";
import { registerItems, registerCategory, getCategories, accountItems, equippedItem, addAccountItem, removeAccountItem, useAccountItem, equip } from "./items.js";
import { registerAuto, startClock } from "./auto.js";
import { openWallet, openSheet, openList, refresh } from "./sheet.js";

Hooks.once("init", () => {
  const setting = (key, data) => game.settings.register(ID, key, { scope: "world", config: false, onChange: refresh, ...data });
  setting("types", { type: Array, default: [KARMA_DEFAULT] });
  setting("heroCap", { type: Number, default: 0 });
  setting("autoRules", { type: Array, default: [] });
  setting("karmaImage", {
    name: "인과 이미지", hint: "비워 두면 기본 보석을 씁니다. 시트와 인과 아이템에 함께 적용됩니다.",
    config: true, type: String, default: "", filePicker: "image",
    onChange: () => {
      refresh();
      if (game.users.activeGM?.id === game.user.id) updateKarmaImages();
    },
  });
  setting("heroImage", {
    name: "영웅점 이미지", hint: "비워 두면 기본 주화를 씁니다. 플레이어 시트에 적용됩니다.",
    config: true, type: String, default: "", filePicker: "image",
  });
  setting("dataVersion", { type: Number, default: 0, onChange: () => {} });
  setting("migrated", { type: Boolean, default: false, onChange: () => {} });
  setting("karmaItemMade", { type: Boolean, default: false, onChange: () => {} });
  setting("autoState", { type: Object, default: {}, onChange: () => {} });

  game.keybindings.register(ID, "open", {
    name: "플레이어 시트 열기",
    editable: [{ key: "KeyW", modifiers: ["Alt"] }],
    onDown: () => { openWallet(); return true; },
  });

  registerPoints();
  registerItems();
  registerChat();
  registerAuto();

  // 저널·설명문 안의 비용 버튼: @Wallet[이름|점수]{표시 문구}
  CONFIG.TextEditor.enrichers.push({
    pattern: /@Wallet\[([^|\]]+)\|(\d+)\](?:\{([^}]+)\})?/g,
    enricher: async ([, type, amount, label]) => {
      const a = document.createElement("a");
      a.className = "pw-cost";
      a.dataset.type = type;
      a.dataset.amount = amount;
      if (label) a.dataset.reason = label;
      const icon = document.createElement("i");
      icon.className = "fa-solid fa-wallet";
      a.append(icon, ` ${label ?? `${type} ${amount}점 사용`}`);
      return a;
    },
  });
});

Hooks.on("getSceneControlButtons", (controls) => {
  if (!controls.tokens) return;
  controls.tokens.tools.pwWallet = {
    name: "pwWallet", title: game.user.isGM ? "플레이어 목록" : "내 플레이어 시트",
    icon: "fa-solid fa-id-card", button: true, order: 90, onChange: () => openWallet(),
  };
});

Hooks.on("updateUser", (user, changes) => {
  if (changes.flags?.[ID]) Hooks.callAll(`${ID}.changed`, user);
});
for (const hook of ["updateUser", "createActor", "updateActor", "deleteActor"]) Hooks.on(hook, refresh);

/** 인과 포인트가 항상 존재하도록 보장 (1.0 설정에서 올라온 경우 포함) */
async function ensureKarma() {
  const types = foundry.utils.deepClone(game.settings.get(ID, "types"));
  const karma = types.find(isKarma);
  if (!karma) types.unshift(KARMA_DEFAULT);
  else if (karma.checkCost === undefined) Object.assign(karma, { checkCost: 1, damageCost: 1 });
  else return;
  await game.settings.set(ID, "types", types);
}

/** GM이 전리품 등으로 나눠 줄 수 있게 아이템 목록에 인과를 한 번 만든다 */
async function ensureKarmaItem() {
  if (game.settings.get(ID, "karmaItemMade")) return;
  if (!game.items.some(isKarmaItem)) await Item.implementation.create(karmaItemData());
  await game.settings.set(ID, "karmaItemMade", true);
}

Hooks.once("ready", async () => {
  if (game.system.id !== "pf2e") return;
  listen();

  document.body.addEventListener("click", (event) => {
    const link = event.target.closest?.("a.pw-cost");
    if (!link) return;
    event.preventDefault();
    const { type, amount, reason } = link.dataset;
    const actor = canvas.tokens?.controlled[0]?.actor ?? game.user.character;
    if (!actor) return warn("비용을 낼 캐릭터의 토큰을 선택하세요.");
    request({ actor, type, amount: Number(amount), reason });
  });

  game.modules.get(ID).api = {
    request,
    grant,
    registerCategory,
    getCategories,
    addAccountItem,
    removeAccountItem,
    useAccountItem,
    equip,
    getAccountItems: (userOrActor, category) => {
      const user = userOrActor?.documentName === "User" ? userOrActor : walletOwner(userOrActor);
      return user ? accountItems(user, category) : [];
    },
    getEquipped: (userOrActor, category) => {
      const user = userOrActor?.documentName === "User" ? userOrActor : walletOwner(userOrActor);
      if (!user) return null;
      const actor = userOrActor.documentName === "User" ? user.character : userOrActor;
      return equippedItem(user, actor, category);
    },
    getTypes,
    getType,
    walletOwner,
    getBalance: (userOrActor, type) => {
      const user = userOrActor?.documentName === "User" ? userOrActor : walletOwner(userOrActor);
      return user ? balance(user, getType(type)?.id) : 0;
    },
    registerType: async (def) => {
      if (!game.user.isGM || !def?.id || !def?.name || getType(def.id)) return false;
      const type = { icon: "fa-solid fa-star", max: 0, reroll: false, rerollCost: 1, keep: "new", checkCost: 0, damageCost: 0, ...def };
      await game.settings.set(ID, "types", [...game.settings.get(ID, "types"), type]);
      return true;
    },
    open: openWallet,
    openSheet,
    openList,
  };

  // 예전 데이터를 옮기기 전에는 동기화하지 않는다 (영웅점이 두 번 합산되는 것을 막음)
  if (game.users.activeGM?.id === game.user.id && (await migrate())) {
    await upgrade();
    await upgradeLoadout();
    await ensureKarma();
    await ensureKarmaItem();
    await updateKarmaImages();
    setTimeout(storeOffline, 10000);
  }
  startClock();
  Hooks.callAll(`${ID}.ready`, game.modules.get(ID).api);
});
