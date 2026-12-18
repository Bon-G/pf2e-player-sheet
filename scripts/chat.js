import { ID, esc, getTypes, getType, isKarma, balance, walletOwner, heroOf, warn, confirm } from "./core.js";
import { register, gm } from "./rpc.js";
import { spendNow } from "./points.js";

const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];
const DEGREE_LABEL = ["대실패", "실패", "성공", "대성공"];
const NOT_CHECKS = ["damage-roll", "damage-taken", "spell-cast", "self-effect"];

/** PF2e의 성공 단계 계산(자연 1/20, 단계 조정 포함) */
export function degreeOf(total, die, dc, adjustments) {
  let d = total - dc >= 10 ? 3 : dc - total >= 10 ? 0 : total >= dc ? 2 : 1;
  if (die === 20) d = Math.min(d + 1, 3);
  else if (die === 1) d = Math.max(d - 1, 0);
  for (const key of ["all", ...DEGREES]) {
    const { label, amount } = adjustments?.[key] ?? {};
    if (!amount || !label) continue;
    if ((d === 3 && amount === 1) || (d === 0 && amount === -1)) continue;
    if (key !== "all" && DEGREES.indexOf(key) !== d) continue;
    return typeof amount === "string" ? DEGREES.indexOf(amount) : Math.clamp(d + amount, 0, 3);
  }
  return d;
}

/** 목표 성공 단계에 도달하려면 더 필요한 값 (불가능하면 null) */
export function shortfall(total, die, dc, adjustments, target) {
  if (degreeOf(total, die, dc, adjustments) >= target) return null;
  for (let n = 1; n <= 60; n++) if (degreeOf(total + n, die, dc, adjustments) >= target) return n;
  return null;
}

function rollInfo(li) {
  const message = game.messages.get(li?.dataset.messageId);
  const roll = message?.rolls?.[0];
  if (!roll || !(game.user.isGM || message.actor?.isOwner)) return null;
  const context = message.flags?.pf2e?.context;
  const isDamage = !!roll.instances?.length;
  const die = roll.dice.find((d) => d.faces === 20);
  const isCheck = !isDamage && !!die && !!context?.type && !NOT_CHECKS.includes(context.type);
  if (!isDamage && !isCheck) return null;
  const user = walletOwner(message.actor);
  return user ? { message, roll, context, die, isDamage, user } : null;
}

const unitCost = (type, isDamage) => (isDamage ? type.damageCost : type.checkCost) ?? 0;

function dcHidden(message) {
  if (game.user.isGM) return false;
  const el = document.createElement("div");
  el.innerHTML = message.flavor ?? "";
  const block = el.querySelector(".target-dc-result");
  return !block || block.dataset.visibility === "gm" || !!block.querySelector("[data-visibility=gm]");
}

/** GM 쪽: 굴림에 값을 더하고 포인트 차감 */
async function boost({ messageId, userId, typeId, bonus }) {
  const message = game.messages.get(messageId);
  const type = getType(typeId);
  const roll = message?.rolls?.[0];
  if (!roll || !type || !Number.isInteger(bonus) || bonus < 1 || bonus > 999) return { ok: false };
  const isDamage = !!roll.instances?.length;
  const unit = unitCost(type, isDamage);
  if (unit < 1) return { ok: false, reason: "이 굴림에는 쓸 수 없는 포인트입니다." };
  const cost = bonus * unit;
  if (balance(game.users.get(userId), type.id) < cost) return { ok: false, reason: `${type.name}이(가) 부족합니다.` };
  if (isDamage && roll.instances[0].persistent) return { ok: false, reason: "지속 피해만 있는 굴림에는 더할 수 없습니다." };

  const oldTotal = roll.total;
  const previous = message.getFlag(ID, "boost") ?? { bonus: 0, cost: 0 };
  const sum = { bonus: previous.bonus + bonus, cost: previous.cost + cost };
  let json;
  if (isDamage) {
    // PF2e 피해 굴림 자체의 가산 기능을 써야 피해 적용에도 반영된다
    json = foundry.utils.deepClone(roll.alter(1, bonus).toJSON());
    json.options = foundry.utils.deepClone(roll.options);
  } else {
    json = foundry.utils.deepClone(roll.toJSON());
    json.terms.push(
      { class: "OperatorTerm", options: {}, evaluated: true, operator: "+" },
      { class: "NumericTerm", options: {}, evaluated: true, number: bonus },
    );
    json.total += bonus;
    json.formula = `${json.formula} + ${bonus}`;
    if (typeof json.options.totalModifier === "number") json.options.totalModifier += bonus;
  }

  const context = foundry.utils.deepClone(message.flags.pf2e?.context ?? {});
  const flavor = document.createElement("div");
  flavor.innerHTML = message.flavor ?? "";
  let result = "";
  if (!isDamage && Number.isFinite(context.dc?.value)) {
    const die = roll.dice.find((d) => d.faces === 20).total;
    const degree = degreeOf(json.total, die, context.dc.value, context.dosAdjustments);
    context.outcome = DEGREES[degree];
    json.options.degreeOfSuccess = degree;
    const old = flavor.querySelector(".target-dc-result .result");
    const prior = flavor.querySelector(".pw-mod [data-visibility=gm]");
    const gmOnly = !!prior || old?.dataset.visibility === "gm" || !!old?.querySelector("[data-visibility=gm]") || !!old?.closest("[data-visibility=gm]");
    result = `<span${gmOnly ? ' data-visibility="gm"' : ""}> → <strong>${DEGREE_LABEL[degree]}</strong></span>`;
    old?.remove();
  }
  flavor.querySelector(".pw-mod")?.remove();
  const line = document.createElement("div");
  line.innerHTML = `<div class="pw-mod">${esc(type.name)} ${sum.cost}점: +${sum.bonus}, 합계 <strong>${json.total}</strong>${result}</div>`;
  flavor.append(...(line.childNodes ?? [line]));

  const paid = await spendNow({ userId, typeId: type.id, amount: cost, reason: `${isDamage ? "피해" : "굴림"} +${bonus}` });
  if (!paid.ok) return paid;
  const rolls = [JSON.stringify(json), ...message.rolls.slice(1).map((r) => JSON.stringify(r.toJSON()))];
  const update = { rolls, flavor: flavor.innerHTML, [`flags.${ID}.boost`]: sum };
  if (!isDamage) update["flags.pf2e.context"] = context;
  if (message.content === String(oldTotal)) update.content = String(json.total);
  await message.update(update);
  if (message.flags.core?.initiativeRoll) {
    const combatant = game.combat?.combatants.find((c) => c.actorId === message.speaker.actor);
    if (combatant) await game.combat.setInitiative(combatant.id, json.total);
  }
  return { ok: true };
}

async function openBoostDialog({ message, roll, context, die, isDamage, user }) {
  const types = getTypes().filter((t) => unitCost(t, isDamage) > 0 && balance(user, t.id) >= unitCost(t, isDamage));
  if (!types.length) return warn("사용할 수 있는 인과가 부족합니다.");
  types.sort((a, b) => isKarma(b) - isKarma(a));

  let info = `<p>현재 ${isDamage ? "피해" : "합계"}: <strong>${roll.total}</strong></p>`;
  let suggested = 1;
  if (!isDamage && Number.isFinite(context.dc?.value) && !dcHidden(message)) {
    const need = (target) => shortfall(roll.total, die.total, context.dc.value, context.dosAdjustments, target);
    const success = need(2);
    const critical = need(3);
    if (success) info += `<p>성공까지 <strong>+${success}</strong></p>`;
    if (critical) info += `<p>대성공까지 <strong>+${critical}</strong></p>`;
    suggested = success ?? critical ?? 1;
  }

  const picked = await foundry.applications.api.DialogV2.prompt({
    window: { title: `${user.name} — 포인트 사용` },
    content: `${info}
      <div class="form-group"><label>포인트</label><select name="type">${types.map((t) => `<option value="${esc(t.id)}">${esc(t.name)} (보유 ${balance(user, t.id)}, +1당 ${unitCost(t, isDamage)})</option>`).join("")}</select></div>
      <div class="form-group"><label>올릴 값</label><input type="number" name="bonus" value="${suggested}" min="1" step="1"></div>
      <p class="pw-cost-preview"></p>`,
    render: (_event, dialog) => {
      const root = dialog.element;
      const show = () => {
        const type = getType(root.querySelector("[name=type]").value);
        const cost = Math.max(0, Math.trunc(Number(root.querySelector("[name=bonus]").value)) || 0) * unitCost(type, isDamage);
        root.querySelector(".pw-cost-preview").textContent = `소모: ${type.name} ${cost}점 / 보유 ${balance(user, type.id)}점`;
      };
      root.querySelector("[name=type]").addEventListener("change", show);
      root.querySelector("[name=bonus]").addEventListener("input", show);
      show();
    },
    ok: { label: "사용", callback: (_e, b) => ({ typeId: b.form.elements.type.value, bonus: Number(b.form.elements.bonus.value) }) },
    rejectClose: false,
  });
  if (!picked) return;
  if (!Number.isInteger(picked.bonus) || picked.bonus < 1) return warn("1 이상의 정수를 입력하세요.");
  const res = await gm("boost", { messageId: message.id, userId: user.id, ...picked });
  if (!res.ok) warn(res.reason ?? "포인트가 부족합니다.");
}

const rerollTypes = (user) => getTypes().filter((t) => t.reroll && balance(user, t.id) >= t.rerollCost);

async function openRerollDialog({ message, user }) {
  const types = rerollTypes(user);
  const typeId = await foundry.applications.api.DialogV2.prompt({
    window: { title: `${user.name} — 다시 굴리기` },
    content: `<div class="form-group"><label>포인트</label><select name="type">${types.map((t) => `<option value="${esc(t.id)}">${esc(t.name)} ${t.rerollCost}점 (보유 ${balance(user, t.id)})</option>`).join("")}</select></div>`,
    ok: { label: "다시 굴리기", callback: (_e, b) => b.form.elements.type.value },
    rejectClose: false,
  });
  const type = typeId && getType(typeId);
  if (!type) return;
  const amount = type.rerollCost;
  const paid = await gm("spend", { userId: user.id, typeId, amount, reason: "다시 굴리기" });
  if (!paid.ok) return warn("포인트가 부족합니다.");
  const messageId = message.id;
  try {
    await game.pf2e.Check.rerollFromMessage(message, { keep: type.keep });
  } finally {
    // 재굴림에 성공하면 원래 메시지는 삭제된다
    if (game.messages.has(messageId)) await gm("refund", { userId: user.id, typeId, amount });
  }
}

const heroActor = (message) => (message?.actor?.type === "familiar" ? message.actor.master : message?.actor);

/** 캐릭터에 영웅점이 없어서 플레이어 시트의 점수를 쓸 수 있는 굴림인지 */
function sheetHeroInfo(li) {
  const info = rollInfo(li);
  if (!info || info.isDamage || !info.message.isRerollable || !(game.user.isGM || info.message.isAuthor)) return null;
  const actor = heroActor(info.message);
  return actor && heroOf(actor) === 0 && balance(info.user, "hero") > 0 ? { ...info, actor } : null;
}

async function rerollFromSheet({ message, user, actor }) {
  if (!game.users.activeGM) return warn("접속 중인 GM이 있어야 영웅점을 쓸 수 있습니다.");
  const ok = await confirm("영웅점 재굴림", `<p>${esc(actor.name)}에게 영웅점이 없습니다. ${esc(user.name)}의 시트에서 1점을 써서 다시 굴릴까요? (보관 ${balance(user, "hero")}점)</p>`);
  if (!ok) return;
  const ids = { userId: user.id, actorId: actor.id };
  if (!(await gm("borrowHero", ids)).ok) return warn("보관한 영웅점이 없습니다.");
  const messageId = message.id;
  try {
    await game.pf2e.Check.rerollFromMessage(message, { resource: "hero-points", keep: "new" });
  } finally {
    if (game.messages.has(messageId)) await gm("returnHero", ids);
  }
}

/** PF2e 기본 영웅점 재굴림 앞에 확인 창을 끼워 넣는다 */
function wrapHeroEntry(entry) {
  const key = entry.onClick ? "onClick" : "callback";
  const original = entry[key];
  entry[key] = async (...args) => {
    const li = args.find((a) => a instanceof HTMLElement) ?? args[0]?.[0];
    const user = walletOwner(game.messages.get(li?.dataset.messageId)?.actor);
    if (user) {
      if (!game.users.activeGM) return warn("접속 중인 GM이 있어야 영웅점을 쓸 수 있습니다.");
      const ok = await confirm("영웅점 재굴림", `<p>영웅점 1점을 사용해 다시 굴릴까요?</p>`);
      if (!ok) return;
    }
    return original(...args);
  };
}

export function registerChat() {
  register("boost", boost);
  Hooks.on("getChatMessageContextOptions", (_app, options) => {
    const hero = options.find((o) => (o.label ?? o.name) === "PF2E.RerollMenu.HeroPoint");
    if (hero) wrapHeroEntry(hero);
    const run = (fn) => (_event, li) => {
      const info = rollInfo(li);
      if (info) fn(info).catch((err) => console.error(ID, err));
    };
    options.push(
      {
        label: "영웅점 재굴림 (플레이어 시트)",
        icon: "fa-solid fa-circle-h",
        visible: (li) => !!sheetHeroInfo(li),
        onClick: (_event, li) => {
          const info = sheetHeroInfo(li);
          if (info) rerollFromSheet(info).catch((err) => console.error(ID, err));
        },
      },
      {
        label: "인과 사용",
        icon: "fa-solid fa-yin-yang",
        visible: (li) => {
          const info = rollInfo(li);
          return !!info && getTypes().some((t) => unitCost(t, info.isDamage) > 0 && balance(info.user, t.id) > 0);
        },
        onClick: run(openBoostDialog),
      },
      {
        label: "플레이어 포인트로 다시 굴리기",
        icon: "fa-solid fa-wallet",
        visible: (li) => {
          const info = rollInfo(li);
          return !!info && !info.isDamage && info.message.isRerollable && (game.user.isGM || info.message.isAuthor) && rerollTypes(info.user).length > 0;
        },
        onClick: run(openRerollDialog),
      },
    );
  });
}
