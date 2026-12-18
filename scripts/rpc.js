import { ID, isActiveGM } from "./core.js";

const handlers = new Map();
const pending = new Map();
let queue = Promise.resolve();

/** 지갑 쓰기는 GM 클라이언트에서 한 줄로 처리해 동시 차감 충돌을 막는다 */
export function enqueue(fn) {
  const run = queue.then(fn);
  queue = run.catch((err) => console.error(ID, err));
  return run;
}
export const register = (op, fn, { serial = true } = {}) => handlers.set(op, { fn, serial });

function run(op, data) {
  const h = handlers.get(op);
  if (!h) throw new Error(`${ID}: unknown op ${op}`);
  return h.serial ? enqueue(() => h.fn(data)) : h.fn(data);
}

export async function call(userId, op, data, timeout = 30000) {
  if (userId === game.user.id) return run(op, data);
  const rid = foundry.utils.randomID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(rid);
      reject(new Error("응답 시간 초과"));
    }, timeout);
    pending.set(rid, { resolve, reject, timer });
    game.socket.emit(`module.${ID}`, { kind: "req", rid, to: userId, from: game.user.id, op, data });
  });
}

export async function gm(op, data) {
  const target = isActiveGM() ? game.user : game.users.activeGM;
  if (!target) {
    ui.notifications.warn("접속 중인 GM이 있어야 지갑을 사용할 수 있습니다.");
    throw new Error("no active GM");
  }
  return call(target.id, op, data);
}

export function listen() {
  game.socket.on(`module.${ID}`, async (msg) => {
    if (msg.to !== game.user.id) return;
    if (msg.kind === "req") {
      const reply = { kind: "res", rid: msg.rid, to: msg.from };
      try {
        reply.result = await run(msg.op, msg.data);
      } catch (err) {
        console.error(ID, err);
        reply.error = err.message;
      }
      game.socket.emit(`module.${ID}`, reply);
    } else {
      const p = pending.get(msg.rid);
      if (!p) return;
      pending.delete(msg.rid);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error));
      else p.resolve(msg.result);
    }
  });
}
