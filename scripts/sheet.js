import { ID, HERO, esc, getTypes, isKarma, getWallet, charactersOf, walletOwner, playerUsers, warn, confirm, karmaImg, heroImg, typeImg, heroOf, carriedHero } from "./core.js";
import { grant } from "./points.js";
import { dropItem, equip, getCategories, getCategory, accountItems, equippedItem, addAccountItem, removeAccountItem, removeLegacy, withdrawLegacy } from "./items.js";
import { TRIGGERS } from "./auto.js";

const { ApplicationV2, DialogV2 } = foundry.applications.api;

class BaseApp extends ApplicationV2 {
  async _renderHTML() {
    const el = document.createElement("div");
    el.innerHTML = this.html();
    return el;
  }
  _replaceHTML(result, content) {
    content.replaceChildren(result);
  }
}

const dropData = (event) => foundry.applications.ux.TextEditor.implementation.getDragEventData(event);
function onDrop(element, handler) {
  if (!element || element.dataset.pwDrop) return;
  element.dataset.pwDrop = "1";
  element.addEventListener("dragover", (e) => e.preventDefault());
  element.addEventListener("drop", (e) => {
    e.preventDefault();
    handler(dropData(e), e).catch((err) => console.error(ID, err));
  });
}

/* ---------- 플레이어 시트 ---------- */

/** 캐릭터를 플레이어 시트에 등록 */
export async function registerCharacter(user, actor) {
  if (actor?.type !== "character" || actor.pack) return warn("월드에 있는 캐릭터만 등록할 수 있습니다.");
  const current = walletOwner(actor);
  if (game.user.isGM) {
    await actor.update({ [`flags.${ID}.owner`]: user.id, [`ownership.${user.id}`]: 3 });
    for (const other of playerUsers()) {
      if (other.id !== user.id && other.character?.id === actor.id) await other.update({ character: null });
    }
  } else {
    if (!actor.isOwner || (current && current.id !== user.id)) return warn("소유한 캐릭터만 등록할 수 있습니다. GM에게 요청하세요.");
    await actor.setFlag(ID, "owner", user.id);
  }
  if (!user.character) await user.update({ character: actor.id });
}

async function unregisterCharacter(user, actor) {
  if (!actor || !(await confirm("캐릭터 제외", `<p>${esc(actor.name)}을(를) ${esc(user.name)}의 목록에서 뺄까요? (캐릭터는 삭제되지 않습니다)</p>`))) return;
  if (user.character?.id === actor.id) await user.update({ character: null });
  await actor.setFlag(ID, "owner", "none");
}

export class PlayerSheet extends BaseApp {
  constructor(userId) {
    super({ id: `pw-sheet-${userId}` });
    this.userId = userId;
  }

  static DEFAULT_OPTIONS = {
    classes: ["pw", "pw-sheet"],
    window: { icon: "fa-solid fa-id-card", resizable: true },
    position: { width: 660, height: 820 },
    actions: {
      activate: function (_e, t) { return this.user.update({ character: t.dataset.actor }); },
      openActor: function (_e, t) {
        const actor = game.actors.get(t.dataset.actor);
        if (actor?.testUserPermission(game.user, "OBSERVER")) actor.sheet.render(true);
      },
      unregister: function (_e, t) { return unregisterCharacter(this.user, game.actors.get(t.dataset.actor)); },
      give: function (_e, t) { return grant(this.userId, t.dataset.type, Number(t.dataset.sign)); },
      equip: function (_e, t) { return this.equipActive(t.dataset.category, t.dataset.key); },
      unequip: function (_e, t) { return this.equipActive(t.dataset.category, ""); },
      create: function () { return createAccountItem(this.userId); },
      remove: async function (_e, t) {
        const { category, key, name } = t.dataset;
        if (await confirm("아이템 삭제", `<p>${esc(name)}을(를) 삭제할까요? 되돌릴 수 없습니다.</p>`)) await removeAccountItem(this.userId, category, key);
      },
      withdraw: function (_e, t) { return withdrawLegacy(this.user, t.dataset.entry); },
      removeLegacy: async function (_e, t) {
        if (await confirm("아이템 삭제", "<p>이 아이템을 삭제할까요? 되돌릴 수 없습니다.</p>")) await removeLegacy(this.userId, t.dataset.entry);
      },
    },
  };

  get user() {
    return game.users.get(this.userId);
  }
  get title() {
    return `${this.user?.name ?? ""} — 플레이어 시트`;
  }

  equipActive(category, key) {
    const actor = this.user?.character;
    if (!actor) return warn("활성 캐릭터를 먼저 선택하세요.");
    return equip(this.userId, actor.id, category, key);
  }

  html() {
    const user = this.user;
    if (!user) return "<p>플레이어를 찾을 수 없습니다.</p>";
    return `<header class="pw-id">
        <img class="pw-face" src="${esc(user.avatar)}" alt="">
        <div class="pw-id-main"><h2>${esc(user.name)}</h2>${this.pointsHtml(user)}</div>
      </header>
      ${this.charactersHtml(user)}
      ${this.loadoutHtml(user)}
      ${this.vaultHtml(user)}`;
  }

  /** ① 영웅점·인과 */
  pointsHtml(user) {
    const wallet = getWallet(user);
    const rows = getTypes().map((t) => {
      const value = wallet.points[t.id] ?? 0;
      const title = t.id === HERO ? `시트에 보관한 영웅점 ${value}점, 캐릭터가 가진 영웅점 ${carriedHero(user)}점` : `${t.name} ${value}점`;
      const img = typeImg(t);
      const step = (sign, label, verb) => `<button type="button" data-action="give" data-sign="${sign}" data-type="${esc(t.id)}" aria-label="${esc(t.name)} 1점 ${verb}">${label}</button>`;
      return `<li title="${esc(title)}">${img ? `<img src="${esc(img)}" alt="">` : `<i class="${esc(t.icon)}"></i>`}
        <span><strong>${value}</strong><span class="pw-label">${esc(t.name)}</span></span>
        ${game.user.isGM ? `<span class="pw-step">${step(1, "+", "지급")}${step(-1, "−", "차감")}</span>` : ""}</li>`;
    }).join("");
    return `<ul class="pw-points">${rows}</ul>`;
  }

  /** ② 활성 캐릭터와 캐릭터 목록 */
  charactersHtml(user) {
    const isGM = game.user.isGM;
    const active = user.character;
    const list = charactersOf(user).map((a) => `<div class="pw-char ${a.id === active?.id ? "active" : ""}">
        <button type="button" class="pw-portrait" data-action="activate" data-actor="${a.id}" title="활성 캐릭터로 선택"><img src="${esc(a.img)}" alt="${esc(a.name)}"></button>
        ${a.id === active?.id ? '<span class="pw-badge">활성</span>' : ""}<span class="pw-char-name">${esc(a.name)}</span>
        <span class="pw-char-tools">
          <span title="캐릭터가 가진 영웅점"><img src="${esc(heroImg())}" alt="영웅점"> ${heroOf(a)}</span>
          <a data-action="openActor" data-actor="${a.id}" title="캐릭터 시트 열기"><i class="fa-solid fa-scroll"></i></a>
          ${isGM ? `<a data-action="unregister" data-actor="${a.id}" title="목록에서 제외"><i class="fa-solid fa-xmark"></i></a>` : ""}
        </span></div>`).join("");
    return `<section class="pw-party">
      <div class="pw-chars">${list || '<p class="pw-none">캐릭터를 여기로 끌어다 놓으세요.</p>'}</div>
    </section>`;
  }

  /** ③ 활성 캐릭터의 채팅카드 장착 칸 */
  loadoutHtml(user) {
    const actor = user.character;
    const slots = getCategories().filter((c) => c.equippable).map((c) => {
      const item = actor ? equippedItem(user, actor, c.id) : null;
      const design = c.id === "chatDesign";
      if (c.id === "companion") {
        return `<div class="pw-slotbox" data-slot="companion">
        <h3>${esc(c.label)}</h3>
        <div class="pw-preview pw-companion ${item ? "custom" : ""}">${item ? media(item.img, "pw-skin") : '<span class="pw-none">장착한 동료 없음</span>'}</div>
        <div class="pw-slot-foot"><span>${item ? esc(item.name) : "동료를 장착하지 않았습니다"}</span>
          ${item ? `<button type="button" data-action="unequip" data-category="companion">해제</button>` : ""}</div>
      </div>`;
      }
      return `<div class="pw-slotbox" data-slot="${esc(c.id)}">
        <h3>${esc(c.label)}</h3>
        <div class="pw-preview ${item ? "custom" : ""}">
          ${item ? media(item.img, design ? "pw-skin" : "pw-anim") : ""}
          <div class="pw-mock"><span class="pw-mock-head"><img src="${esc(actor?.img ?? user.avatar)}" alt="">${esc(actor?.name ?? user.name)}</span>
            <span class="pw-mock-title">지각 판정</span><span class="pw-mock-total">18</span></div>
        </div>
        <div class="pw-slot-foot"><span>${item ? esc(item.name) : design ? "기본 채팅카드" : "기본 채팅카드 (애니메이션 없음)"}</span>
          ${item ? `<button type="button" data-action="unequip" data-category="${esc(c.id)}">해제</button>` : ""}</div>
      </div>`;
    }).join("");
    return `<section class="pw-loadout">
      <h2>장착</h2>
      <div class="pw-slots">${slots}</div>
      <p class="pw-none">${actor ? `아래 목록에서 끌어다 놓으면 ${esc(actor.name)}에게 장착합니다. 칸마다 하나만 장착됩니다.` : "활성 캐릭터를 선택하면 장착할 수 있습니다."}</p>
    </section>`;
  }

  /** ④ 계정 아이템 목록 */
  vaultHtml(user) {
    const isGM = game.user.isGM;
    const actor = user.character;
    const order = getCategories().map((c) => c.id);
    const rank = (e) => (order.indexOf(e.category) + 1) || order.length + 1;
    const rows = accountItems(user).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).map((e) => {
      const category = getCategory(e.category);
      const on = category.equippable && actor && equippedItem(user, actor, e.category)?.key === e.key;
      const data = `data-category="${esc(e.category)}" data-key="${esc(e.key)}"`;
      return `<li class="pw-row ${on ? "equipped" : ""}" ${data} ${category.equippable ? 'draggable="true"' : ""}>
        ${media(e.img, "pw-banner")}
        <span class="pw-row-name"><strong>${esc(e.name)}</strong><small>${esc(category.label)}${e.quantity > 1 ? `, ${e.quantity}개` : ""}</small></span>
        ${category.equippable ? (on ? '<span class="pw-on">장착 중</span>' : `<button type="button" data-action="equip" ${data}>장착</button>`) : ""}
        ${isGM ? `<a data-action="remove" ${data} data-name="${esc(e.name)}" title="삭제"><i class="fa-solid fa-trash"></i></a>` : ""}</li>`;
    }).join("");

    const legacy = getWallet(user).items.map((e) => `<li class="pw-row"><img class="pw-banner" src="${esc(e.data.img)}" alt="">
      <span class="pw-row-name"><strong>${esc(e.data.name)}</strong><small>${e.quantity}개</small></span>
      <button type="button" data-action="withdraw" data-entry="${e.id}">꺼내기</button>
      ${isGM ? `<a data-action="removeLegacy" data-entry="${e.id}" title="삭제"><i class="fa-solid fa-trash"></i></a>` : ""}</li>`).join("");

    return `<section class="pw-vault">
      <div class="pw-vault-head"><h2>플레이어 아이템 목록</h2>${isGM ? '<button type="button" data-action="create">아이템 만들기</button>' : ""}</div>
      ${rows ? `<ul class="pw-rows">${rows}</ul>` : '<p class="pw-none">아직 아이템이 없습니다. GM이 지급하면 여기에 표시됩니다.</p>'}
      ${legacy ? `<h3>이전에 보관한 일반 아이템</h3><p class="pw-none">활성 캐릭터에게 꺼내 주세요. 새로 넣을 수는 없습니다.</p><ul class="pw-rows">${legacy}</ul>` : ""}</section>`;
  }

  _onRender() {
    const root = this.element;
    const slotBox = (category) => [...root.querySelectorAll(".pw-slotbox")].find((el) => el.dataset.slot === category);
    for (const row of root.querySelectorAll(".pw-row[draggable=true]")) {
      const { category, key } = row.dataset;
      row.addEventListener("dragstart", (e) => {
        e.dataTransfer.setData("text/plain", JSON.stringify({ type: "pwAccountItem", userId: this.userId, category, key }));
        slotBox(category)?.classList.add("target");
      });
      row.addEventListener("dragend", () => slotBox(category)?.classList.remove("target"));
    }
    onDrop(root.querySelector(".window-content") ?? root, async (data, event) => {
      if (data?.type === "pwAccountItem") {
        if (data.userId === this.userId && event.target.closest(".pw-loadout")) await this.equipActive(data.category, data.key);
        return;
      }
      if (data?.type === "Actor") return registerCharacter(this.user, await Actor.implementation.fromDropData(data));
      if (data?.type !== "Item") return;
      const item = await Item.implementation.fromDropData(data);
      if (item) await dropItem(this.user, item);
    });
  }
}

const isVideo = (src) => /\.(webm|mp4|m4v|ogv)(\?.*)?$/i.test(src ?? "");
const media = (src, cls) => isVideo(src)
  ? `<video class="${cls}" src="${esc(src)}" autoplay loop muted playsinline draggable="false"></video>`
  : `<img class="${cls}" src="${esc(src)}" alt="" draggable="false">`;

async function createAccountItem(userId) {
  const def = await DialogV2.prompt({
    window: { title: "아이템 만들기" },
    content: `<div class="form-group"><label>분류</label><select name="category">${getCategories().map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join("")}</select></div>
      <div class="form-group"><label>이름</label><input type="text" name="name"></div>
      <div class="form-group"><label>목록·미리보기 이미지 (가로형 권장)</label><file-picker name="img" type="imagevideo"></file-picker></div>
      <div class="form-group"><label>개수</label><input type="number" name="quantity" value="1" min="1"></div>`,
    ok: {
      label: "만들기",
      callback: (_e, b) => {
        const f = b.form.elements;
        return { category: f.category.value, name: f.name.value.trim(), img: f.img.value || undefined, quantity: Number(f.quantity.value) || 1 };
      },
    },
    rejectClose: false,
  });
  if (!def) return;
  if (!def.name) return warn("이름을 입력하세요.");
  await addAccountItem(userId, def);
}

/* ---------- GM 목록 ---------- */

export class PlayerList extends BaseApp {
  selected = new Set();
  bulk = { type: HERO, amount: 1 };

  static DEFAULT_OPTIONS = {
    id: "pw-list",
    classes: ["pw", "pw-list"],
    window: { title: "플레이어 목록", icon: "fa-solid fa-users", resizable: true },
    position: { width: 680, height: 480 },
    actions: {
      settings: () => openSettings(),
      open: (_e, t) => openSheet(t.dataset.user),
      give: (_e, t) => grant(t.dataset.user, t.dataset.type, Number(t.dataset.sign)),
      bulk: async function (_e, t) {
        if (!this.selected.size) return warn("플레이어를 선택하세요.");
        for (const id of this.selected) await grant(id, this.bulk.type, this.bulk.amount * Number(t.dataset.sign));
      },
    },
  };

  html() {
    const types = getTypes();
    const shown = types.filter((t) => t.id === HERO || isKarma(t));
    const extra = types.filter((t) => !shown.includes(t));
    const columns = [...shown, ...extra];
    const rows = playerUsers().map((u) => {
      const wallet = getWallet(u);
      return `<tr>
        <td><input type="checkbox" class="pick" data-user="${u.id}" ${this.selected.has(u.id) ? "checked" : ""}></td>
        <td><a data-action="open" data-user="${u.id}" class="pw-name"><img src="${esc(u.avatar)}" alt=""><span>${esc(u.name)}<small>${esc(u.character?.name ?? "활성 캐릭터 없음")}</small></span></a></td>
        ${columns.map((t) => `<td class="pw-num"><div class="pw-stepper"><button type="button" data-action="give" data-sign="-1" data-user="${u.id}" data-type="${esc(t.id)}" aria-label="${esc(t.name)} 1점 차감">−</button>
          <strong>${wallet.points[t.id] ?? 0}</strong>
          <button type="button" data-action="give" data-sign="1" data-user="${u.id}" data-type="${esc(t.id)}" aria-label="${esc(t.name)} 1점 지급">+</button></div></td>`).join("")}
      </tr>`;
    }).join("");
    const all = playerUsers().length > 0 && playerUsers().every((u) => this.selected.has(u.id));
    return `<div class="pw-top"><button type="button" data-action="settings" title="설정"><i class="fa-solid fa-gear"></i> 설정</button></div>
      <table><thead><tr><th><input type="checkbox" class="all" title="전체 선택" ${all ? "checked" : ""}></th><th>플레이어</th>${columns.map((t) => `<th><span class="pw-th">${typeImg(t) ? `<img class="pw-coin" src="${esc(typeImg(t))}" alt="">` : ""}<span>${esc(t.name)}</span></span></th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>
      <footer class="pw-bulk"><span>선택한 플레이어에게</span>
        <select name="type">${types.map((t) => `<option value="${esc(t.id)}" ${this.bulk.type === t.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
        <input type="number" name="amount" min="1" value="${this.bulk.amount}">
        <button type="button" data-action="bulk" data-sign="1">지급</button>
        <button type="button" data-action="bulk" data-sign="-1">차감</button></footer>`;
  }

  _onRender() {
    const root = this.element;
    root.querySelector("input.all")?.addEventListener("change", (e) => {
      this.selected = new Set(e.target.checked ? playerUsers().map((u) => u.id) : []);
      this.render();
    });
    for (const box of root.querySelectorAll("input.pick")) {
      box.addEventListener("change", () => this.selected[box.checked ? "add" : "delete"](box.dataset.user));
    }
    root.querySelector("select[name=type]").addEventListener("change", (e) => { this.bulk.type = e.target.value; });
    root.querySelector("input[name=amount]").addEventListener("change", (e) => { this.bulk.amount = Math.max(1, Math.trunc(Number(e.target.value)) || 1); });
  }
}

/* ---------- 설정 팝업 ---------- */

const int = (v, min = 0) => Math.max(min, Math.trunc(Number(v)) || 0);
const set = (key, value) => game.settings.set(ID, key, value);
const rulesCopy = () => foundry.utils.deepClone(game.settings.get(ID, "autoRules"));

export class SettingsApp extends BaseApp {
  static DEFAULT_OPTIONS = {
    id: "pw-settings",
    classes: ["pw", "pw-settings"],
    window: { title: "플레이어 시트 설정", icon: "fa-solid fa-gear", resizable: true },
    position: { width: 560, height: 560 },
    actions: {
      pickImage: () => new foundry.applications.apps.FilePicker.implementation({
        type: "image", current: karmaImg(), callback: (path) => set("karmaImage", path),
      }).browse(),
      resetImage: () => set("karmaImage", ""),
      pickHero: () => new foundry.applications.apps.FilePicker.implementation({
        type: "image", current: heroImg(), callback: (path) => set("heroImage", path),
      }).browse(),
      resetHero: () => set("heroImage", ""),
      addRule: () => set("autoRules", [...rulesCopy(), { id: foundry.utils.randomID(), trigger: "combatEnd", every: 1, type: HERO, amount: 1 }]),
      deleteRule: (_e, t) => set("autoRules", rulesCopy().filter((r) => r.id !== t.dataset.rule)),
      addType: () => editType(),
      editType: (_e, t) => editType(t.dataset.type),
      deleteType: (_e, t) => deleteType(t.dataset.type),
    },
  };

  html() {
    const types = getTypes();
    const custom = types.filter((t) => t.id !== HERO);
    const costs = custom.map((t) => `<tr><td>${esc(t.name)}</td>
      <td><input type="number" min="0" class="cost" data-type="${esc(t.id)}" data-key="checkCost" value="${t.checkCost ?? 0}"></td>
      <td><input type="number" min="0" class="cost" data-type="${esc(t.id)}" data-key="damageCost" value="${t.damageCost ?? 0}"></td>
      <td><a data-action="editType" data-type="${esc(t.id)}" title="편집"><i class="fa-solid fa-pen"></i></a>
      ${isKarma(t) ? "" : `<a data-action="deleteType" data-type="${esc(t.id)}" title="삭제"><i class="fa-solid fa-trash"></i></a>`}</td></tr>`).join("");
    const rules = game.settings.get(ID, "autoRules").map((r) => `<li data-rule="${r.id}">
      <select data-key="trigger">${Object.entries(TRIGGERS).map(([k, l]) => `<option value="${k}" ${r.trigger === k ? "selected" : ""}>${l}</option>`).join("")}</select>
      ${r.trigger === "combatEnd" ? "" : `<input type="number" min="1" data-key="every" value="${r.every}" title="주기">`}
      <select data-key="type">${types.map((t) => `<option value="${esc(t.id)}" ${r.type === t.id ? "selected" : ""}>${esc(t.name)}</option>`).join("")}</select>
      <input type="number" data-key="amount" value="${r.amount}" title="지급량">
      <a data-action="deleteRule" data-rule="${r.id}" title="삭제"><i class="fa-solid fa-trash"></i></a></li>`).join("");
    return `<h3>영웅점 이미지</h3>
      <div class="pw-image"><img class="pw-gem" src="${esc(heroImg())}" alt="">
        <button type="button" data-action="pickHero">이미지 선택</button>
        <button type="button" data-action="resetHero">기본 주화로</button></div>
      <h3>인과 이미지</h3>
      <div class="pw-image"><img class="pw-gem" src="${esc(karmaImg())}" alt="">
        <button type="button" data-action="pickImage">이미지 선택</button>
        <button type="button" data-action="resetImage">기본 보석으로</button></div>
      <h3>굴림 값 +1에 드는 포인트</h3>
      <table><thead><tr><th>포인트</th><th>판정</th><th>피해</th><th></th></tr></thead><tbody>${costs}</tbody></table>
      <p class="pw-hint">0이면 해당 굴림에 쓸 수 없습니다.</p><button type="button" data-action="addType">포인트 종류 추가</button>
      <h3>자동 지급</h3><ul class="pw-rules">${rules || "<li>규칙 없음</li>"}</ul><button type="button" data-action="addRule">규칙 추가</button>
      <h3>기타</h3>
      <div class="form-group"><label>시트에 보관할 영웅점 상한 (0=없음)</label><input type="number" min="0" name="heroCap" value="${game.settings.get(ID, "heroCap")}"></div>`;
  }

  _onRender() {
    const root = this.element;
    for (const input of root.querySelectorAll("input.cost")) {
      input.addEventListener("change", () => {
        const types = foundry.utils.deepClone(game.settings.get(ID, "types"));
        const type = types.find((t) => t.id === input.dataset.type);
        if (type) type[input.dataset.key] = int(input.value);
        set("types", types);
      });
    }
    for (const field of root.querySelectorAll(".pw-rules [data-key]")) {
      field.addEventListener("change", () => {
        const rules = rulesCopy();
        const rule = rules.find((r) => r.id === field.closest("li").dataset.rule);
        const key = field.dataset.key;
        rule[key] = key === "every" ? int(field.value, 1) : key === "amount" ? Math.trunc(Number(field.value)) || 0 : field.value;
        if (key === "trigger") rule.every = field.value === "realTime" ? 60 : 1;
        set("autoRules", rules);
      });
    }
    root.querySelector("[name=heroCap]").addEventListener("change", async (e) => {
      await set("heroCap", int(e.target.value));
      const cap = game.settings.get(ID, "heroCap");
      for (const user of playerUsers()) {
        const have = getWallet(user).points[HERO] ?? 0;
        if (cap > 0 && have > cap) await grant(user.id, HERO, cap - have);
      }
    });
  }
}

async function editType(id) {
  const types = foundry.utils.deepClone(game.settings.get(ID, "types"));
  const t = types.find((x) => x.id === id) ?? { name: "", icon: "fa-solid fa-star", max: 0, reroll: false, rerollCost: 1, keep: "new", checkCost: 0, damageCost: 0 };
  const field = (label, name, value, type = "text") => `<div class="form-group"><label>${label}</label><input type="${type}" name="${name}" value="${esc(value)}"></div>`;
  const result = await DialogV2.prompt({
    window: { title: id ? "포인트 편집" : "포인트 추가" },
    content: `${field("이름", "name", t.name)}${field("아이콘 (Font Awesome)", "icon", t.icon)}${field("최대 보유 (0=무제한)", "max", t.max, "number")}
      <div class="form-group"><label>다시 굴리기 허용</label><input type="checkbox" name="reroll" ${t.reroll ? "checked" : ""}></div>
      ${field("다시 굴리기 비용", "rerollCost", t.rerollCost, "number")}
      <div class="form-group"><label>남길 결과</label><select name="keep">${[["new", "새 결과"], ["higher", "높은 값"], ["lower", "낮은 값"]].map(([v, l]) => `<option value="${v}" ${t.keep === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>`,
    ok: {
      label: "저장",
      callback: (_e, b) => {
        const f = b.form.elements;
        return {
          name: f.name.value.trim(), icon: f.icon.value.trim() || "fa-solid fa-star", max: int(f.max.value),
          reroll: f.reroll.checked, rerollCost: int(f.rerollCost.value, 1), keep: f.keep.value,
        };
      },
    },
    rejectClose: false,
  });
  if (!result?.name) return;
  if (id) Object.assign(t, result);
  else types.push({ ...t, ...result, id: foundry.utils.randomID() });
  await set("types", types);
}

async function deleteType(id) {
  const types = game.settings.get(ID, "types");
  const type = types.find((t) => t.id === id);
  if (type && !isKarma(type) && (await confirm("포인트 삭제", `<p>${esc(type.name)}을(를) 삭제할까요?</p>`))) {
    await set("types", types.filter((t) => t.id !== id));
  }
}

/* ---------- 열기 ---------- */

const sheets = new Map();
let list;
let settings;
export function openSheet(userId) {
  const id = game.user.isGM ? userId : game.user.id;
  if (!id || game.users.get(id)?.isGM) return openList();
  if (!sheets.has(id)) sheets.set(id, new PlayerSheet(id));
  return sheets.get(id).render({ force: true });
}
export const openList = () => (game.user.isGM ? (list ??= new PlayerList()).render({ force: true }) : openSheet());
export const openSettings = () => (game.user.isGM ? (settings ??= new SettingsApp()).render({ force: true }) : null);
export const openWallet = () => (game.user.isGM ? openList() : openSheet());
export function refresh() {
  for (const app of [list, settings, ...sheets.values()]) if (app?.rendered) app.render();
}
