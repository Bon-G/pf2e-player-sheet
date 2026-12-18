import { ID, esc, getType, playerUsers, charactersOf, walletOwner, isActiveGM } from "./core.js";
import { grant } from "./points.js";

export const TRIGGERS = {
  worldTime: "게임 내 시간 경과 (시간)",
  realTime: "실제 플레이 시간 (분, 일시정지 제외)",
  combatEnd: "전투 종료",
};
const UNIT = { worldTime: 3600, realTime: 60 };

let chain = Promise.resolve();
const serial = (fn) => (chain = chain.then(fn).catch((err) => console.error(ID, err)));

async function give(rule, users) {
  const type = getType(rule.type);
  if (!type || !users.length || !rule.amount) return;
  for (const user of users) await grant(user.id, type.id, rule.amount);
  await ChatMessage.create({
    speaker: { alias: "자동 지급" },
    content: `<p class="pw-card"><strong>${esc(type.name)} ${rule.amount > 0 ? "+" : ""}${rule.amount}</strong> — ${users.map((u) => esc(u.name)).join(", ")}</p>`,
  });
}

const withCharacters = (users) => users.filter((u) => charactersOf(u).length);

/** 시간 조건 누적. 한 번에 여러 주기가 지나도 한 번만 지급한다(장기 휴식 대비) */
export function tick(trigger, seconds) {
  return serial(async () => {
    const state = foundry.utils.deepClone(game.settings.get(ID, "autoState"));
    let dirty = false;
    for (const rule of game.settings.get(ID, "autoRules")) {
      const interval = rule.every * UNIT[trigger];
      if (rule.trigger !== trigger || !(interval > 0)) continue;
      const total = (state[rule.id] ?? 0) + seconds;
      state[rule.id] = total % interval;
      dirty = true;
      if (total >= interval) {
        const users = trigger === "realTime" ? playerUsers().filter((u) => u.active) : playerUsers();
        await give(rule, withCharacters(users));
      }
    }
    if (dirty) await game.settings.set(ID, "autoState", state);
  });
}

export function onCombatEnd(combat) {
  return serial(async () => {
    const owners = new Set(Array.from(combat.combatants, (c) => walletOwner(c.actor)?.id).filter(Boolean));
    for (const rule of game.settings.get(ID, "autoRules")) {
      if (rule.trigger !== "combatEnd") continue;
      await give(rule, playerUsers().filter((u) => owners.has(u.id)));
    }
  });
}

export function registerAuto() {
  Hooks.on("updateWorldTime", (_time, delta) => {
    if (isActiveGM() && delta > 0) tick("worldTime", delta);
  });
  Hooks.on("deleteCombat", (combat) => {
    if (isActiveGM() && combat.round > 0) onCombatEnd(combat);
  });
}
export function startClock() {
  setInterval(() => {
    if (isActiveGM() && !game.paused) tick("realTime", 60);
  }, 60000);
}
