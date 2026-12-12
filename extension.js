// API 가계부 — 마리나라에서 쓴 API 비용을 계좌별로 적고 보여 주는 확장
// 답장·에이전트·다른 확장·기억서재가 쓴 토큰을 그때의 단가와 환율로 계산해 기록한다.
"use strict";

const AKB_VERSION = "1.3.5";
let akbDisposed = false;
const akbCleanups = [];
const onCleanup = (fn) => akbCleanups.push(fn);

/* ───────────── 작은 도구 ───────────── */

function h(tag, props, ...children) {
  const [name, ...classes] = tag.split(".");
  const node = document.createElement(name || "div");
  if (classes.length) node.className = classes.join(" ");
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "style" && typeof value === "object") Object.assign(node.style, value);
    else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === "html") node.innerHTML = value;
    else if (key === "text") node.textContent = value;
    else if (value === true) node.setAttribute(key, "");
    else node.setAttribute(key, String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const SVG = {
  wallet: '<path d="M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4m0 4v3a1 1 0 0 1-1 1H5a2 2 0 0 1-2-2V6"/><path d="M21 12h-4a2 2 0 0 0 0 4h4v-4Z"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z"/><path d="M9 8h6M9 12h6"/>',
  dots: '<circle cx="6" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18" cy="12" r="1.2"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12Z"/>',
  agent: '<rect x="5" y="8" width="14" height="11" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01"/>',
  art: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  track: '<path d="M4 19V5M4 19h16M8 15l4-4 3 3 5-6"/>',
  memory: '<path d="M4 5a2 2 0 0 1 2-2h12v16H6a2 2 0 0 0-2 2V5Z"/><path d="M8 7h6"/>',
  ext: '<path d="M9 3h6v4a2 2 0 1 0 4 0h2v6h-2a2 2 0 1 0 0 4h2v4h-6v-2a2 2 0 1 0-4 0v2H3v-6h2a2 2 0 1 0 0-4H3V3h6Z"/>',
  pen: '<path d="M4 20h4L19 9l-4-4L4 16v4ZM13.5 6.5l4 4"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/>',
};
function icon(name, size = 18) {
  const span = document.createElement("span");
  span.className = "akb-ic";
  span.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${SVG[name] || ""}</svg>`;
  return span;
}

const pad2 = (n) => String(n).padStart(2, "0");
const dayKey = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};
const monthKey = (t = Date.now()) => dayKey(t).slice(0, 7);
const dayStart = (key) => {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d).getTime();
};
const WEEK = ["일", "월", "화", "수", "목", "금", "토"];
// 반올림한 값이 0이면 "-0"이 아니라 "0"
const num = (n) => (Math.round(Number(n) || 0) || 0).toLocaleString("ko-KR");
// 원화: 10원보다 작으면 소수 한 자리(7.2원), 0.1원보다 작으면 "0.1원 미만"
function won(n) {
  const v = Number(n) || 0;
  if (v === 0) return "0원";
  const sign = v < 0 ? "-" : "";
  const a = Math.abs(v);
  if (a < 0.1) return `${sign}0.1원 미만`;
  if (a < 10) {
    const r = Math.round(a * 10) / 10;
    if (r >= 10) return `${sign}10원`;
    return `${sign}${String(r.toFixed(1)).replace(/\.0$/, "")}원`;
  }
  return `${sign}${num(a)}원`;
}
// 달러: 아주 작으면 "<$0.0001", 음수는 "-$0.500"
function usd(n) {
  const v = Number(n) || 0;
  if (v === 0) return "$0";
  const sign = v < 0 ? "-" : "";
  const a = Math.abs(v);
  if (a < 0.0001) return `${sign}<$0.0001`;
  if (a < 0.01) return `${sign}$${a.toFixed(4)}`;
  if (a < 1) return `${sign}$${a.toFixed(3)}`;
  return `${sign}$${a.toFixed(2)}`;
}
function money(amount, currency) {
  if (currency === "USD") return usd(amount);
  if (currency === "CNY") return `¥${(Number(amount) || 0).toFixed(2)}`;
  return won(amount);
}
function timeText(t) {
  const d = new Date(t);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function dateText(t, withWeek = false) {
  const d = new Date(t);
  return `${d.getMonth() + 1}월 ${d.getDate()}일${withWeek ? ` ${WEEK[d.getDay()]}요일` : ""}`;
}
function agoText(t) {
  if (!t) return "확인 전";
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return "방금";
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return `${Math.floor(s / 86400)}일 전`;
}
function hostOf(url) {
  try {
    return new URL(url, location.href).host.toLowerCase();
  } catch {
    return "";
  }
}
// 연결 주소처럼 "https://…"로 시작하는 것만 주소로 본다(빈 주소가 이 페이지 주소로 읽히지 않게).
const absHost = (url) => (/^[a-z][a-z0-9+.-]*:\/\//i.test(String(url || "").trim()) ? hostOf(String(url).trim()) : "");
// 받침에 맞춰 조사를 붙인다(예: 대화 기록이, 캐릭터 카드가)
// 숫자는 읽는 소리로 본다: 0(영)·3(삼)·6(육)은 받침, 1(일)·7(칠)·8(팔)은 ㄹ 받침, 2·4·5·9는 받침 없음.
// "으로/로"는 ㄹ 받침이면 "로"(예: 서울로, 1로).
function josa(word, withFinal, without) {
  const ch = String(word || "").trim().slice(-1);
  const code = ch.charCodeAt(0) - 0xac00;
  let final; // 0: 받침 없음, 8: ㄹ, 그 밖: 다른 받침
  if (/[0-9]/.test(ch)) final = { 0: 21, 1: 8, 3: 16, 6: 1, 7: 8, 8: 8 }[ch] || 0;
  else if (code >= 0 && code <= 11171) final = code % 28;
  else return `${word}${without}`;
  if (final === 8 && withFinal === "으로") return `${word}${without}`;
  return `${word}${final ? withFinal : without}`;
}
const uid = () => Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const isPhone = () => window.matchMedia("(max-width: 639px)").matches;

function safe(name, fn) {
  return function guarded(...args) {
    try {
      return fn.apply(this, args);
    } catch (error) {
      marinara.log.warn(`[API 가계부] ${name}`, error);
      return undefined;
    }
  };
}

/* ───────────── 계좌 종류와 기본 단가 ───────────── */

// 단가는 100만 토큰당 달러. 기준일을 함께 적어 둔다.
const PRICE_DATE = "2026-12-02";
// 캐시(이미 읽은 부분 할인)를 못 받은 턴을 부르는 말
const MISS_WORD = "캐시 미스";
const TYPES = {
  vertex: {
    label: "버텍스",
    mark: "V",
    color: "#2944a8",
    auto: false,
    hosts: ["aiplatform.googleapis.com"],
    providers: ["google_vertex"],
    prices: () => [
      { id: uid(), label: "카본, 아르곤", match: ["carbon", "argon"], region: "global", in: 4, cache: 0.2, out: 20, cw: 0 },
      { id: uid(), label: "카본, 아르곤", match: ["carbon", "argon"], region: "regional", in: 4.4, cache: 0.22, out: 22, cw: 0 },
      { id: uid(), label: "네온", match: ["neon"], region: "global", in: 3, cache: 0.15, out: 15, cw: 0 },
      { id: uid(), label: "네온", match: ["neon"], region: "regional", in: 3.3, cache: 0.165, out: 16.5, cw: 0 },
    ],
  },
  deepseek: {
    label: "딥시크",
    mark: "D",
    color: "#2e8bc0",
    auto: true,
    hosts: ["api.deepseek.com"],
    providers: ["deepseek"],
    // 피크 시간(UTC 평일 01–04시, 06–10시)에는 두 배. 그 밖에는 아래 값.
    prices: () => [
      { id: uid(), label: "deepseek-flash", match: ["flash", "deepseek-chat"], in: 0.15, cache: 0.003, out: 0.6, cw: 0, peak: 2 },
      { id: uid(), label: "deepseek-v4-pro", match: ["v4-pro", "pro", "reasoner"], in: 0.66, cache: 0.022, out: 1.98, cw: 0, peak: 2 },
    ],
  },
  openrouter: {
    label: "오픈라우터",
    mark: "O",
    color: "#7a5cc7",
    auto: true,
    hosts: ["openrouter.ai"],
    providers: ["openrouter"],
    prices: () => [],
  },
  nanogpt: {
    label: "나노GPT",
    mark: "N",
    color: "#d0782f",
    auto: true,
    hosts: ["nano-gpt.com", "api.nano-gpt.com"],
    providers: ["nanogpt"],
    prices: () => [],
  },
  newapi: {
    label: "기타 사이트",
    mark: "+",
    color: "#8a94a3",
    auto: true,
    hosts: [],
    providers: [],
    prices: () => [],
  },
  copilot: {
    label: "깃허브 코파일럿",
    mark: "C",
    color: "#24292f",
    auto: true,
    hosts: [],
    providers: [],
    prices: () => [],
  },
};
const TYPE_ORDER = ["vertex", "deepseek", "openrouter", "nanogpt", "copilot", "newapi"];

const KIND = {
  chat: { label: "답장 쓰기", icon: "chat", color: "#2944a8" },
  art: { label: "삽화", icon: "art", color: "#d0782f" },
  agent: { label: "에이전트", icon: "agent", color: "#1f9d74" },
  memory: { label: "기억서재", icon: "memory", color: "#c39a2c" },
  ext: { label: "다른 확장", icon: "ext", color: "#8a94a3" },
  gap: { label: "가계부에 안 잡힌 사용", icon: "dots", color: "#5e6876" },
};

/* ───────────── 저장되는 상태 ───────────── */

// 기록 한 줄: [시각, 계좌, 종류, 모델, 입력(캐시 포함), 캐시읽기, 캐시쓰기, 출력, 생각, 달러, 원, 키, 채팅방, 메시지, 이름, 턴, 기타]
const E = { t: 0, acct: 1, kind: 2, model: 3, inp: 4, cache: 5, cw: 6, out: 7, think: 8, usd: 9, krw: 10, key: 11, chat: 12, msg: 13, label: 14, turn: 15, x: 16 };
const KEEP_DAYS = 62; // 이보다 오래된 기록은 날짜별 합계로 줄인다
const MAX_ENTRIES = 4000;
const MAX_LOG_BYTES = 650000; // 저장소 한도(1MB) 안에 넉넉히

const state = {
  loaded: false,
  cfg: null,
  log: [],
  keys: new Set(),
  days: {}, // 날짜별 합계 { "2026-10-01": { 계좌: [원, 달러, 호출, 아낀원] } }
  fixes: [], // 잔액 수정 [{t, acct, calc, actual}]
  mem: null, // 기억서재 마지막으로 본 합계 { day, calls, input, output }
  chats: {}, // 채팅방 이름 { id: name }
  dirty: new Set(),
};

function defaultCfg() {
  return {
    v: 1,
    setup: false,
    installedAt: Date.now(),
    accounts: [],
    fx: { mode: "auto", usd: 1410, cny: 194, at: 0 },
    budget: { month: 0, day: 0 },
    alertPct: 20,
    alerted: {},
    menubar: true, // 메뉴줄 지갑 아이콘
    foldInput: true,
    rest: null, // 어느 계좌에도 안 맞는 연결이 갈 계좌
    // logFloor: 이 시각(ms)까지의 지난 답장은 다시 적지 않는다(줄인 기록·모두 지운 기록이 되살아나지 않게). 처음 필요할 때만 생긴다.
  };
}

function newAccount(type) {
  const base = TYPES[type] || TYPES.newapi;
  return {
    id: uid(),
    type,
    name: base.label,
    mode: base.auto ? "auto" : "manual",
    currency: type === "vertex" ? "KRW" : "USD",
    key: "",
    baseUrl: type === "newapi" ? "" : "",
    region: "global",
    start: 0,
    expiry: "",
    anchor: null, // { amount, at } 직접 적은 잔액
    auto: null, // { balance, currency, at, error }
    prices: base.prices(),
    copilot: type === "copilot" ? { user: "", allowance: 300 } : undefined,
    created: Date.now(),
  };
}

const acctById = (id) => state.cfg?.accounts.find((a) => a.id === id) || null;

/* ───────────── 저장과 기기 사이 맞추기 ───────────── */
// PC·모바일 같은 여러 기기가 한 저장소를 같이 쓴다.
// 저장할 때마다 서버의 최신본을 먼저 읽고, "마지막으로 서버와 맞춘 내용(base)"과 비교해서
// 이 기기에서 바꾼 것만 최신본 위에 고쳐 쓴다. 기기 시계는 쓰지 않고, 저장 모양도 예전 그대로다.
// 1.3.5: 저장할 때마다 "저장 번호(rev)"를 이어 붙인다. 두 기기가 거의 동시에 저장해서 한쪽이 덮였으면,
// 덮인 기기는 다음 맞추기에서 서버 번호 목록에 자기 번호가 없는 걸 보고, 둘이 같이 읽었던 판을 기준으로 다시 합친다.

const AKB_VER = AKB_VERSION;
const sync = { base: null, current: null, again: false, fails: 0, retry: 0, warn: null, warnAt: 0, listeners: new Set(), snaps: new Map(), verify: 0 };
const REV_KEEP = 30; // 서버에 남기는 저장 번호 수
const SNAP_KEEP = 8; // 이 기기가 기억하는 판 수

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// 내용이 같은지 (값이 undefined인 칸은 없는 것으로 본다)
function same(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!same(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!same(a[k], b[k])) return false;
  return true;
}

// 목록 안의 항목을 알아보는 이름: 계좌·크레딧·단가 줄은 id, 잔액 수정은 시각+계좌, 글자 목록은 글자 그대로
function idOf(item) {
  if (isObj(item)) {
    if (item.id != null) return `i:${item.id}`;
    if (item.t != null) return `t:${item.t}:${item.acct ?? ""}:${item.credit ?? ""}`;
    return null;
  }
  return typeof item === "string" ? `s:${item}` : null;
}
const idList = (arr) => Array.isArray(arr) && arr.every((x) => idOf(x) !== null);
const byId = (arr) => new Map((arr || []).map((x) => [idOf(x), x]));

// base → local(이 기기), base → remote(서버 최신본). 둘 다 바꾼 칸은 안쪽까지 들어가서 합친다.
function merge3(base, local, remote, pick) {
  if (same(local, base)) return clone(remote); // 이 기기에선 안 바꿈
  if (same(remote, base) || same(local, remote)) return clone(local); // 다른 기기에선 안 바꿈
  // 한쪽이 지웠으면 지운 쪽을 따른다(지운 게 되살아나지 않게)
  if (local === undefined || remote === undefined) return undefined;
  if (isObj(local) && isObj(remote)) {
    const b = isObj(base) ? base : {};
    const out = {};
    for (const k of new Set([...Object.keys(remote), ...Object.keys(local)])) {
      const v = merge3(b[k], local[k], remote[k], pick);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (idList(local) && idList(remote) && (base === undefined || idList(base))) {
    const B = byId(base), L = byId(local), R = byId(remote);
    const out = [];
    for (const r of remote) {
      const id = idOf(r);
      if (!L.has(id)) {
        if (!B.has(id)) out.push(clone(r)); // 다른 기기에서 새로 넣음
        continue; // 이 기기에서 지움
      }
      out.push(merge3(B.get(id), L.get(id), r, pick));
    }
    for (const l of local) {
      const id = idOf(l);
      if (!R.has(id) && !B.has(id)) out.push(clone(l)); // 이 기기에서 새로 넣음 (다른 기기에서 지운 건 빼고)
    }
    return out;
  }
  return clone(pick ? pick(local, remote) : local); // 같은 칸을 둘 다 고침 → 지금 저장하는 이 기기
}

// 예전 버전(1.3.2 이하)이 오래된 설정으로 통째로 덮어썼을 때: 이 기기 것을 지키고, 그쪽에서 새로 넣은 것만 받는다.
function keepLocal(base, local, remote) {
  if (local === undefined) return base !== undefined ? undefined : clone(remote);
  if (isObj(local) && isObj(remote)) {
    const b = isObj(base) ? base : {};
    const out = {};
    for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
      const v = keepLocal(b[k], local[k], remote[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  if (idList(local) && idList(remote) && local.some(isObj)) {
    const B = byId(Array.isArray(base) ? base : []), R = byId(remote);
    const out = local.map((l) => (R.has(idOf(l)) ? keepLocal(B.get(idOf(l)), l, R.get(idOf(l))) : clone(l)));
    for (const r of remote) if (!out.some((x) => idOf(x) === idOf(r)) && !B.has(idOf(r))) out.push(clone(r));
    return out;
  }
  return clone(local);
}

// 합친 결과를 지금 쓰는 객체에 그대로 덮는다(열려 있는 설정 창이 붙잡고 있는 계좌·크레딧이 끊기지 않게).
function applyInPlace(target, src) {
  for (const k of Object.keys(target)) if (src[k] === undefined) delete target[k];
  for (const [k, v] of Object.entries(src)) {
    const cur = target[k];
    if (isObj(cur) && isObj(v)) applyInPlace(cur, v);
    else if (Array.isArray(cur) && Array.isArray(v) && v.some(isObj) && idList(v) && idList(cur)) {
      const old = byId(cur.filter(isObj));
      const next = v.map((item) => {
        const keep = isObj(item) ? old.get(idOf(item)) : null;
        if (keep) {
          applyInPlace(keep, item);
          return keep;
        }
        return item;
      });
      cur.splice(0, cur.length, ...next);
    } else if (!same(cur, v)) target[k] = v;
  }
}

// 사용 기록: 키로 합친다. 이 기기나 다른 기기에서 지운(오래돼서 줄인, 전부 지운) 기록은 되살리지 않는다.
function mergeLog(baseKeys, local, remote) {
  const L = new Map(local.map((e) => [e[E.key], e]));
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(remote) ? remote : []) {
    if (!Array.isArray(r) || seen.has(r[E.key])) continue;
    seen.add(r[E.key]);
    const l = L.get(r[E.key]);
    if (!l) {
      if (!baseKeys?.has(r[E.key])) out.push(r);
      continue;
    }
    // 단가를 나중에 적어 다시 계산한 줄이 있으면 그쪽을 남긴다
    const lp = l[E.usd] >= 0;
    const rp = r[E.usd] >= 0;
    out.push(lp !== rp ? (lp ? l : r) : same(l, r) ? r : l);
  }
  for (const l of local) {
    if (seen.has(l[E.key])) continue;
    seen.add(l[E.key]);
    if (!baseKeys?.has(l[E.key])) out.push(l); // 이 기기에서 새로 생긴 기록
  }
  return out.sort((a, b) => a[E.t] - b[E.t]);
}

// 기억서재 합계: 날마다 칸마다 큰 값(어느 기기든 더 최근에 본 값)
function mergeMem(local, remote) {
  if (!isObj(remote)) return local ? clone(local) : null;
  if (!isObj(local)) return clone(remote);
  const out = {};
  for (const day of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    const a = isObj(local[day]) ? local[day] : {};
    const b = isObj(remote[day]) ? remote[day] : {};
    out[day] = {};
    for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) out[day][f] = Math.max(Number(a[f]) || 0, Number(b[f]) || 0);
  }
  const keep = Object.keys(out).sort().slice(-15);
  return Object.fromEntries(keep.map((k) => [k, out[k]]));
}
// 날짜별 합계 한 칸을 두 기기가 다르게 줄였으면 기록을 더 많이 담은 쪽
const pickDayRow = (l, r) => (Array.isArray(l) && Array.isArray(r) && (Number(r[2]) || 0) > (Number(l[2]) || 0) ? r : l);

function snapshot() {
  return {
    cfg: clone(state.cfg),
    days: clone(state.days),
    fixes: clone(state.fixes),
    chats: clone(state.chats),
    mem: clone(state.mem),
    logKeys: new Set(state.log.map((e) => e[E.key])),
  };
}

function fixCfgShape() {
  const d = defaultCfg();
  for (const k of Object.keys(d)) if (state.cfg[k] === undefined) state.cfg[k] = d[k];
  // 빠진 칸만 채운다. 객체를 새로 만들면 열려 있는 설정 화면이 붙잡은 환율·한도 객체와 끊겨서, 그 뒤에 고친 값이 저장되지 않는다.
  for (const k of ["fx", "budget"]) {
    if (!isObj(state.cfg[k])) state.cfg[k] = d[k];
    else for (const [f, v] of Object.entries(d[k])) if (state.cfg[k][f] === undefined) state.cfg[k][f] = v;
  }
  if (!Array.isArray(state.cfg.accounts)) state.cfg.accounts = [];
}

// 저장 번호: 서버에 남은 목록, 이 기기가 기억하는 판
// 번호가 아직 없는 저장소(1.3.4 이하가 쓴 것)는 "0"번 판 하나가 있는 것으로 본다. 그래야 1.3.5로 처음 저장하는 순간 겹쳐도 되살릴 수 있다.
const revChain = (raw) => {
  const chain = isObj(raw?.rev) && Array.isArray(raw.rev.chain) ? raw.rev.chain.filter((x) => typeof x === "string") : [];
  return chain.length ? chain : ["0"];
};
function rawSnap(raw) {
  return {
    cfg: clone(raw.cfg),
    days: clone(raw.days),
    fixes: clone(raw.fixes),
    chats: clone(raw.chats),
    mem: clone(raw.mem),
    logKeys: new Set((Array.isArray(raw.log) ? raw.log : []).filter(Array.isArray).map((e) => e[E.key])),
  };
}
function rememberSnap(id, snap) {
  if (!id) return;
  sync.snaps.delete(id);
  sync.snaps.set(id, snap);
  while (sync.snaps.size > SNAP_KEEP) sync.snaps.delete(sync.snaps.keys().next().value);
}
// 합칠 때 기준으로 쓸 판: 서버 번호 목록에서 이 기기가 기억하는 가장 최근 판(둘이 같이 본 마지막 판).
// 모르면(번호가 없는 예전 버전이 쓴 저장소 등) 예전처럼 마지막으로 맞춘 판.
function pickBase(raw) {
  const chain = revChain(raw);
  for (let i = chain.length - 1; i >= 0; i--) if (sync.snaps.has(chain[i])) return sync.snaps.get(chain[i]);
  return sync.base;
}

async function loadState() {
  let raw = {};
  let ok = false;
  try {
    raw = (await marinara.storage.get()) || {};
    ok = true;
  } catch (error) {
    marinara.log.warn("[API 가계부] 저장소를 못 읽었어요", error);
  }
  state.cfg = Object.assign(defaultCfg(), isObj(raw.cfg) ? raw.cfg : {});
  fixCfgShape();
  state.log = Array.isArray(raw.log) ? raw.log.filter(Array.isArray) : [];
  state.keys = new Set(state.log.map((e) => e[E.key]));
  state.days = isObj(raw.days) ? raw.days : {};
  state.fixes = Array.isArray(raw.fixes) ? raw.fixes : [];
  state.mem = raw.mem || null;
  state.chats = isObj(raw.chats) ? raw.chats : {};
  state.loaded = true;
  if (ok) {
    sync.base = {
      cfg: clone(raw.cfg),
      days: clone(raw.days),
      fixes: clone(raw.fixes),
      chats: clone(raw.chats),
      mem: clone(raw.mem),
      logKeys: new Set(state.log.map((e) => e[E.key])),
    };
    rememberSnap(revChain(raw).at(-1), sync.base);
  } else marinara.setTimeout(() => syncNow(), 3000); // 못 읽었으면 조금 뒤 다시 읽는다
}

// 데이터가 바뀔 때마다 1씩 늘어나는 번호(화면의 계산 결과를 기억해 둘 때 열쇠에 넣는다)
let dataRev = 0;

let saveTimer = 0;
function markDirty(...keys) {
  dataRev++;
  for (const key of keys) state.dirty.add(key);
  if (saveTimer) return;
  saveTimer = marinara.setTimeout(() => {
    saveTimer = 0;
    syncNow();
  }, 2500);
}

// 지난 답장을 다시 적지 않을 경계 시각을 올린다(내리지는 않는다). 모두 지우기·백업 불러오기에서 부른다.
function raiseLogFloor(t = Date.now()) {
  const v = Math.max(Number(state.cfg?.logFloor) || 0, Number(t) || 0);
  if (state.cfg) state.cfg.logFloor = v;
  markDirty("cfg");
  return v;
}
// 기록 묶음의 짧은 표시: 줄 수, 금액이 있는 줄 수, 달러 합계(다른 기기가 다시 계산한 것도 알아보게)
function logSig(log) {
  let priced = 0;
  let sum = 0;
  for (const e of log) if (e[E.usd] >= 0) (priced++, (sum += Number(e[E.usd]) || 0));
  return `${log.length}:${priced}:${Math.round(sum * 1e6)}`;
}

// 서버와 맞추기. 이미 하는 중이면 끝난 뒤 한 번 더 한다.
function syncNow(force = false) {
  if (sync.current) {
    sync.again = true;
    return sync.current;
  }
  sync.current = runSync(force)
    .catch((error) => (marinara.log.warn("[API 가계부] 맞추기 실패", error), false))
    .finally(() => {
      sync.current = null;
      if (sync.again && !akbDisposed) {
        sync.again = false;
        syncNow();
      }
    });
  return sync.current;
}
const saveNow = syncNow;

async function runSync(force) {
  if ((akbDisposed && !force) || !state.loaded) return false;
  const hadDirty = state.dirty.size > 0;
  let remote;
  try {
    remote = (await marinara.storage.get()) || {};
  } catch (error) {
    // 서버를 못 읽었으면 덮어쓰지 않는다(옛날 것으로 덮을 수 있으니까)
    syncFailed(error, hadDirty);
    return false;
  }
  // ── 여기부터 저장 요청 전까지는 기다림 없이 한 번에 처리 ──
  state.dirty.clear();
  const before = { cfg: clone(state.cfg), fixes: clone(state.fixes), days: clone(state.days), chats: clone(state.chats), sig: logSig(state.log) };
  const localFloor = Number(state.cfg.logFloor) || 0;
  const base = sync.base ? pickBase(remote) : null;
  const chain = revChain(remote);
  let oldWriter = false;
  if (!base) {
    // 처음에 저장소를 못 읽었던 기기: 서버 것을 그대로 받고, 그 사이 생긴 기록만 더한다.
    if (isObj(remote.cfg)) applyInPlace(state.cfg, clone(remote.cfg));
    if (isObj(remote.days)) state.days = clone(remote.days);
    if (Array.isArray(remote.fixes)) state.fixes = clone(remote.fixes);
    if (isObj(remote.chats)) state.chats = { ...clone(remote.chats), ...state.chats };
    state.mem = mergeMem(state.mem, remote.mem);
    state.log = mergeLog(null, state.log, remote.log);
  } else {
    // 예전 버전 가계부가 열린 기기가 통째로 덮어썼는지: 1.3.3은 저장할 때 writer를 남긴다.
    oldWriter = isObj(remote.cfg) && !!base.cfg?.writer && !remote.cfg.writer;
    const merged = oldWriter ? keepLocal(base.cfg, state.cfg, remote.cfg) : merge3(base.cfg, state.cfg, remote.cfg);
    if (isObj(merged)) applyInPlace(state.cfg, merged);
    const days = merge3(base.days, state.days, remote.days, pickDayRow);
    state.days = isObj(days) ? days : {};
    const fixes = merge3(base.fixes, state.fixes, remote.fixes);
    state.fixes = Array.isArray(fixes) ? fixes : [];
    const chats = merge3(base.chats, state.chats, remote.chats);
    state.chats = isObj(chats) ? chats : {};
    state.mem = mergeMem(state.mem, remote.mem);
    state.log = mergeLog(base.logKeys, state.log, remote.log);
  }
  fixCfgShape();
  // 경계 시각은 두 기기 중 큰 값(합칠 때 어느 쪽이 이기든 내려가지 않게)
  const floor = Math.max(localFloor, Number(remote.cfg?.logFloor) || 0, Number(state.cfg.logFloor) || 0);
  if (floor > 0) state.cfg.logFloor = floor;
  compactLog();
  state.dirty.delete("days");
  state.keys = new Set(state.log.map((e) => e[E.key]));
  state.cfg.writer = AKB_VER;
  if (state.cfg.v == null) state.cfg.v = 1;

  const patch = {};
  const remoteLog = Array.isArray(remote.log) ? remote.log : [];
  if (state.log.length !== remoteLog.length || state.log.some((e, i) => e !== remoteLog[i])) patch.log = state.log;
  for (const key of ["cfg", "days", "fixes", "chats", "mem"]) if (!same(state[key], remote[key])) patch[key] = state[key];
  const snap = snapshot();
  const changedHere =
    !same(before.cfg, snap.cfg) || !same(before.fixes, snap.fixes) || !same(before.days, snap.days) || !same(before.chats, snap.chats) || before.sig !== logSig(state.log);

  if (oldWriter) noteOldWriter();
  if (changedHere) syncChanged();
  if (!Object.keys(patch).length) {
    sync.base = snap;
    rememberSnap(chain.at(-1), snap);
    syncOk();
    return true;
  }
  patch.v = 1;
  // 이번 저장 번호를 이어 붙인다(저장할 때마다 함께 보낸다)
  const revId = uid();
  patch.rev = { chain: [...chain, revId].slice(-REV_KEEP) };
  rememberSnap(chain.at(-1), rawSnap(remote)); // 이번에 읽은 판: 덮였을 때 기준이 된다
  try {
    await marinara.storage.patch(patch);
    sync.base = snap;
    rememberSnap(revId, snap);
    syncOk();
    // 거의 동시에 다른 기기가 덮어썼는지 잠시 뒤 한 번 더 확인한다(덮였으면 그때 다시 합쳐 저장)
    if (!akbDisposed) {
      if (sync.verify) marinara.clearTimeout?.(sync.verify);
      sync.verify = marinara.setTimeout(() => ((sync.verify = 0), syncNow()), 4000);
    }
    return true;
  } catch (error) {
    for (const key of Object.keys(patch)) if (key !== "v") state.dirty.add(key);
    syncFailed(error, true);
    return false;
  }
}

function syncOk() {
  sync.fails = 0;
  if (sync.retry) (marinara.clearTimeout?.(sync.retry), (sync.retry = 0));
  if (sync.warn === "save") {
    sync.warn = null;
    syncChanged();
  } else if (sync.warn === "old" && Date.now() - sync.warnAt > 10 * 60000) {
    sync.warn = null;
    syncChanged();
  }
}

// 저장을 못 했을 때: 잠시 뒤 다시 하고, 세 번 넘게 못 하면 가계부 창에 알린다.
function syncFailed(error, hadWork) {
  marinara.log.warn("[API 가계부] 저장하지 못했어요", error);
  if (!hadWork || akbDisposed) return;
  state.dirty.add("cfg");
  sync.fails++;
  if (sync.fails >= 3 && sync.warn !== "save") {
    sync.warn = "save";
    sync.warnAt = Date.now();
    syncChanged();
  }
  if (!sync.retry) {
    const wait = Math.min(60000, 5000 * 2 ** Math.min(sync.fails - 1, 4));
    sync.retry = marinara.setTimeout(() => {
      sync.retry = 0;
      syncNow();
    }, wait);
  }
}

function noteOldWriter() {
  const first = sync.warn !== "old";
  sync.warn = "old";
  sync.warnAt = Date.now();
  if (first) showToast("다른 기기에 예전 가계부가 열려 있어요", "그 기기에서 마리나라를 새로고침해 주세요. 지워질 뻔한 설정은 이 기기 것으로 되살려 뒀어요.");
  syncChanged();
}

function syncChanged() {
  for (const fn of sync.listeners) safe("맞춘 뒤 새로 그리기", fn)();
}

// 오래된 기록은 날짜별 합계로 줄여서 저장소(1MB)를 넘지 않게 한다.
function compactLog() {
  const cutoff = Date.now() - KEEP_DAYS * 86400000;
  let removeUntil = 0;
  while (removeUntil < state.log.length && (state.log[removeUntil][E.t] < cutoff || state.log.length - removeUntil > MAX_ENTRIES)) removeUntil++;
  // 그래도 크면 오래된 것부터 15%씩 더 줄인다.
  if (JSON.stringify(state.log).length > MAX_LOG_BYTES) removeUntil = Math.max(removeUntil, Math.ceil(state.log.length * 0.15));
  if (!removeUntil) return;
  let floor = Number(state.cfg?.logFloor) || 0;
  for (const entry of state.log.slice(0, removeUntil)) {
    const day = dayKey(entry[E.t]);
    const bucket = (state.days[day] ||= {});
    const row = (bucket[entry[E.acct] || "-"] ||= [0, 0, 0, 0]);
    // 단가가 없던 줄(달러 -1)은 호출 수만 센다
    if (entry[E.usd] >= 0) {
      row[0] += Math.max(0, Number(entry[E.krw]) || 0);
      row[1] += Number(entry[E.usd]) || 0;
      row[3] += savedKrw(entry) || 0;
    }
    row[2] += 1;
    state.keys.delete(entry[E.key]);
    floor = Math.max(floor, Number(entry[E.t]) || 0);
  }
  // 줄인 답장을 채팅방을 다시 열 때 또 적지 않도록 경계 시각을 올린다
  if (state.cfg && floor > 0) state.cfg.logFloor = floor;
  state.log.splice(0, removeUntil);
  state.dirty.add("days");
}
/* ───────────── 마리나라 서버에 묻기 ───────────── */

const API_HEADERS = { "x-marinara-csrf": "1" };
const ownFetch = (...args) => (typeof marinara.fetch === "function" ? marinara.fetch(...args) : window.fetch(...args));

async function api(path, { method = "GET", body } = {}) {
  const init = { method, credentials: "same-origin", cache: "no-store", headers: { ...API_HEADERS } };
  if (body !== undefined) {
    init.headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const response = await ownFetch(path, init);
  if (!response.ok) throw Error(`${path} ${response.status}`);
  return response.json();
}

const cache = { connections: null, connAt: 0, agents: null, agentAt: 0, chatConn: new Map(), orModels: null, orAt: 0, orLoading: null, groups: null, groupAt: 0 };

async function connections(force = false) {
  if (!force && cache.connections && Date.now() - cache.connAt < 5 * 60000) return cache.connections;
  try {
    const list = await api("/api/connections");
    cache.connections = Array.isArray(list) ? list : [];
    cache.connAt = Date.now();
  } catch (error) {
    marinara.log.warn("[API 가계부] 연결 목록을 못 읽었어요", error);
    cache.connections ||= [];
  }
  return cache.connections;
}

async function agentConfigs() {
  if (cache.agents && Date.now() - cache.agentAt < 5 * 60000) return cache.agents;
  try {
    const list = await api("/api/agents");
    cache.agents = Array.isArray(list) ? list : Array.isArray(list?.agents) ? list.agents : [];
    cache.agentAt = Date.now();
  } catch {
    cache.agents ||= [];
  }
  return cache.agents;
}

async function chatInfo(chatId, fresh = false) {
  if (!chatId) return null;
  const hit = cache.chatConn.get(chatId);
  if (hit && !fresh && Date.now() - hit.at < 60000) return hit;
  try {
    const chat = await api(`/api/chats/${encodeURIComponent(chatId)}`);
    let meta = chat?.metadata || {};
    if (typeof meta === "string") {
      try {
        meta = JSON.parse(meta);
      } catch {
        meta = {};
      }
    }
    const pick = (v) => (typeof v === "string" && v.trim() ? v.trim() : null);
    const info = {
      at: Date.now(),
      connectionId: chat?.connectionId || null,
      name: chat?.name || "",
      // 채팅방 일러스트레이터 설정에서 고른 연결 (마리나라는 이걸 에이전트 설정보다 먼저 씀)
      illustratorConn: pick(meta.illustratorPromptConnectionId),
      // 채팅방 생성 설정에 Service Tier 가 있으면(비어 있음 포함) 연결 설정보다 먼저 쓴다
      tier: "serviceTier" in storedParams(meta.chatParameters) ? storedParams(meta.chatParameters).serviceTier ?? null : undefined,
    };
    cache.chatConn.set(chatId, info);
    if (info.name && state.chats[chatId] !== info.name) {
      state.chats[chatId] = info.name;
      markDirty("chats");
    }
    return info;
  } catch {
    return null;
  }
}

async function connectionById(id) {
  const list = await connections();
  return list.find((c) => c.id === id) || list.find((c) => c.name === id) || null;
}
async function agentDefaultConnection() {
  const list = await connections();
  return list.find((c) => c.defaultForAgents) || null;
}
const LOCAL_CONN = /^__(local|utility)_sidecar__$/;
async function defaultConnection() {
  const list = await connections();
  return list.find((c) => c.isDefault && c.provider !== "image_generation") || null;
}

/* ───────────── 계좌 고르기 ───────────── */

function accountHosts(account) {
  const hosts = [...(TYPES[account.type]?.hosts || [])];
  const own = absHost(account.baseUrl || "");
  if (own) hosts.push(own);
  return hosts;
}

/* ───────────── 마리나라 연결 묶음(같은 키를 쓰는 모델 묶음) ───────────── */

async function marinaraGroups(force = false) {
  if (!force && cache.groups && Date.now() - cache.groupAt < 60000) return cache.groups;
  try {
    const list = await api("/api/connection-accounts");
    cache.groups = Array.isArray(list) ? list : Array.isArray(list?.accounts) ? list.accounts : [];
    cache.groupAt = Date.now();
  } catch {
    cache.groups ||= [];
  }
  return cache.groups;
}

const groupOwner = (groupId) => (state.cfg?.accounts || []).find((a) => (a.groups || []).includes(groupId)) || null;

function groupFitsAccount(account, group) {
  const host = absHost(group.baseUrl || "");
  if (host && accountHosts(account).some((x) => host === x || host.endsWith(`.${x}`))) return true;
  return (TYPES[account.type]?.providers || []).includes(group.provider);
}

// 계좌마다 처음 한 번, 주소·종류가 맞는 마리나라 묶음을 자동으로 묶는다(설정에서 바꿀 수 있음).
async function autoBindGroups() {
  if (!state.cfg?.setup) return;
  const pending = state.cfg.accounts.filter((a) => a.type !== "copilot" && !Array.isArray(a.groups));
  if (!pending.length) return;
  const groups = await marinaraGroups(true);
  if (!groups.length && !cache.groupAt) return; // 목록을 못 받았으면 다음에
  for (const account of pending) account.groups = groups.filter((g) => !groupOwner(g.id) && groupFitsAccount(account, g)).map((g) => g.id);
  markDirty("cfg");
  notifyChange();
}

function setGroupOwner(groupId, acctId, on) {
  for (const account of state.cfg.accounts) {
    const list = (account.groups || []).filter((id) => id !== groupId);
    if (on && account.id === acctId) list.push(groupId);
    if (Array.isArray(account.groups) || list.length) account.groups = list;
  }
  markDirty("cfg");
  notifyChange();
}

// 연결 하나가 어느 계좌의 돈을 쓰는지: 먼저 마리나라 묶음, 그다음 연결 주소(또는 종류), 안 맞으면 "나머지 연결" 계좌.
function accountForConnection(conn) {
  const accounts = (state.cfg?.accounts || []).filter((a) => a.type !== "copilot");
  if (conn?.accountId) {
    const owner = groupOwner(conn.accountId);
    if (owner) return owner.id;
  }
  if (conn) {
    const host = absHost(conn.baseUrl || "");
    const byHost = host && accounts.find((a) => accountHosts(a).some((x) => host === x || host.endsWith(`.${x}`)));
    if (byHost) return byHost.id;
    const byProvider = accounts.find((a) => (TYPES[a.type]?.providers || []).includes(conn.provider));
    if (byProvider) return byProvider.id;
  }
  const rest = acctById(state.cfg?.rest);
  return rest && rest.type !== "copilot" ? rest.id : null;
}

function accountForHost(url) {
  const host = absHost(url);
  if (!host) return null;
  const hit = (state.cfg?.accounts || []).find((a) => accountHosts(a).some((x) => host === x || host.endsWith(`.${x}`)));
  return hit?.id || null;
}

/* ───────────── 속도·가격 등급 (Service Tier: Flex / Priority) ───────────── */

function storedParams(v) {
  if (!v) return {};
  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof v === "object" ? v : {};
}
const TIER_TYPES = new Set(["openrouter", "nanogpt"]);
const tierSupported = (account) => !!account && TIER_TYPES.has(account.type);

// 이 호출이 어느 등급으로 갔는지. 마리나라와 같은 순서: 채팅방 설정 → 연결 설정 → 기본.
function tierFor(account, conn, chat) {
  if (!tierSupported(account)) return null;
  const mode = account.tier?.mode || "auto";
  let tier = null;
  if (mode === "flex" || mode === "priority") tier = mode;
  else if (mode === "auto") tier = chat && chat.tier !== undefined ? chat.tier : (storedParams(conn?.defaultParameters).serviceTier ?? null);
  return tier === "flex" || tier === "priority" ? tier : null;
}
function tierMult(account, tier) {
  if (tier === "flex") return clamp(Number(account?.tier?.flex ?? 50) || 0, 0, 1000) / 100;
  if (tier === "priority") {
    const p = Number(account?.tier?.priority);
    return Number.isFinite(p) && p > 0 ? p / 100 : 1;
  }
  return 1;
}
const TIER_LABEL = { flex: "Flex", priority: "Priority" };
const tierNote = (e) => (e?.[E.x]?.tier ? ` · ${TIER_LABEL[e[E.x].tier]} ${Math.round((e[E.x].tm ?? 1) * 100)}%` : "");

/* ───────────── 단가와 환율 ───────────── */

function isDeepseekPeak(t) {
  const d = new Date(t);
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return false;
  const hour = d.getUTCHours();
  return (hour >= 1 && hour < 4) || (hour >= 6 && hour < 10);
}

// 단가 줄 하나가 모델 이름에 얼마나 길게 맞는지(0이면 안 맞음).
// 자동·정확 줄(exact/auto)은 이름이 똑같을 때만 맞는다(앞에 "회사/"가 붙은 것은 허용). 그래야 gpt-4o 줄이 gpt-4o-mini에 쓰이지 않는다.
// 직접 적은 줄은 예전처럼 이름 일부가 맞으면 된다.
function rowMatchLen(row, m) {
  const strict = !!(row.exact || row.auto);
  return Math.max(
    0,
    ...(row.match || []).map((w) => {
      const word = String(w || "").toLowerCase();
      if (!word) return 0;
      const hit = strict ? m === word || m.endsWith(`/${word}`) : m.includes(word);
      return hit ? word.length : 0;
    }),
  );
}

// 이 모델 값으로 쓰일 단가 줄(이름 일부가 가장 길게 맞는 줄). 단가표 화면도 같은 규칙을 쓴다.
function matchRow(account, model) {
  if (!account) return null;
  const m = normModel(model);
  let best = 0;
  let rows = [];
  for (const row of account.prices || []) {
    if (row.draft || row.region === "regional") continue;
    const len = rowMatchLen(row, m);
    if (!len) continue;
    if (len > best) (best = len), (rows = [row]);
    else if (len === best) rows.push(row);
  }
  return rows.find((r) => r.exact || r.auto) || rows[0] || null;
}

function priceFor(account, model, t) {
  if (!account) return null;
  const m = normModel(model);
  // 모델 이름에 들어 있는 글자가 가장 길게 맞는 줄을 쓴다 (flash 보다 flash-lite 가 먼저). 규칙은 matchRow와 같다.
  let row = matchRow(account, model);
  if (!row && account.type === "openrouter") row = openRouterPrice(m);
  if (!row) return null;
  let mult = row.peak && isDeepseekPeak(t) ? row.peak : 1;
  if (account.type === "vertex" && account.region === "regional") mult *= 1.1;
  return { in: row.in * mult, cache: row.cache * mult, out: row.out * mult, cw: (row.cw || 0) * mult, label: row.label, region: row.region, auto: !!row.auto };
}

const normModel = (model) => String(model || "").trim().toLowerCase().replace(/^models\//, "");

function openRouterPrice(model) {
  const list = cache.orModels;
  if (!list) return null;
  const hit = list.find((x) => x.id.toLowerCase() === model) || list.find((x) => model.endsWith(x.id.toLowerCase()));
  if (!hit?.pricing) return null;
  // 가격표의 "-1"(그때그때 다른 값, 예: openrouter/auto)이나 음수는 단가가 없는 것으로 본다.
  const per = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? n * 1e6 : null;
  };
  const input = per(hit.pricing.prompt);
  const output = per(hit.pricing.completion);
  if (input === null || output === null) return null;
  return { label: hit.id, in: input, cache: per(hit.pricing.input_cache_read) ?? input, out: output, cw: per(hit.pricing.input_cache_write) ?? 0 };
}

// 오픈라우터 공개 가격표(키 없이 받을 수 있음). 하루에 한 번 새로 받는다.
async function loadOpenRouterModels(force = false) {
  if (!force && cache.orModels && Date.now() - cache.orAt < 20 * 3600000) return false;
  if (cache.orLoading) return cache.orLoading;
  cache.orLoading = (async () => {
    try {
      const response = await ownFetch("https://openrouter.ai/api/v1/models");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const json = await response.json();
      const list = Array.isArray(json?.data) ? json.data.map((x) => ({ id: String(x.id || ""), pricing: x.pricing })).filter((x) => x.id && x.pricing) : [];
      if (!list.length) throw new Error("빈 가격표");
      cache.orModels = list;
      cache.orAt = Date.now();
      state.cfg.priceSrc = { at: cache.orAt, error: null };
      markDirty("cfg");
      // 가격표가 오기 전에 적은 오픈라우터 기록은 "단가 없음"으로 남아 있다 → 지금 단가로 다시 계산
      for (const account of state.cfg.accounts || []) if (account.type === "openrouter") repriceMissing(account.id);
      return true;
    } catch (error) {
      state.cfg.priceSrc = { ...(state.cfg.priceSrc || {}), error: String(error?.message || error) };
      return false;
    } finally {
      cache.orLoading = null;
    }
  })();
  return cache.orLoading;
}

/* ───────────── 단가 자동 찾기 ───────────── */

const PROVIDER_HINT = { vertex: "google/", deepseek: "deepseek/" };
const baseId = (id) => (id.includes("/") ? id.slice(id.lastIndexOf("/") + 1) : id);

// 모델 이름으로 가격표에서 찾는다. 날짜·preview 같은 꼬리는 떼어 보며 찾는다.
function catalogLookup(model, type) {
  const list = (cache.orModels || []).filter((x) => !x.id.includes(":"));
  if (!list.length) return null;
  const m = normModel(model);
  const exact = list.find((x) => x.id.toLowerCase() === m);
  if (exact) return exact;
  const hint = PROVIDER_HINT[type] || "";
  let name = baseId(m);
  for (let i = 0; i < 4 && name; i++) {
    const hits = list.filter((x) => baseId(x.id.toLowerCase()) === name);
    if (hits.length) return hits.find((x) => hint && x.id.toLowerCase().startsWith(hint)) || hits[0];
    const next = name.replace(/-(preview|exp|experimental|latest|\d{2,}[\d-]*)$/, "");
    if (next === name) break;
    name = next;
  }
  return null;
}

function pricesFromCatalog(pricing) {
  const per = (v) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 1e6 * 10000) / 10000 : 0;
  };
  const input = per(pricing.prompt);
  return { in: input, cache: pricing.input_cache_read != null ? per(pricing.input_cache_read) : input, out: per(pricing.completion), cw: per(pricing.input_cache_write) };
}

const autoTried = new Map();
async function ensurePrice(account, model) {
  if (!account || account.type === "copilot" || !model || !state.cfg?.setup) return false;
  // 단가가 이미 있으면(가격표가 늦게 왔거나 다른 기기에서 적은 경우) 못 낸 기록을 다시 계산한다
  if (priceFor(account, model, Date.now())) return (repriceMissing(account.id), "have");
  const m = normModel(model);
  const key = `${account.id}|${m}`;
  if (Date.now() - (autoTried.get(key) || 0) < 3 * 3600000) return false;
  autoTried.set(key, Date.now());
  await loadOpenRouterModels();
  if (priceFor(account, model, Date.now())) return (repriceMissing(account.id), "have");
  const hit = catalogLookup(m, account.type);
  if (!hit) {
    account.missing = [m, ...(account.missing || []).filter((x) => x !== m)].slice(0, 12);
    markDirty("cfg");
    notifyChange();
    return false;
  }
  account.prices ||= [];
  account.prices.push({ id: uid(), label: m, match: [m], exact: true, auto: true, src: hit.id, at: Date.now(), ...pricesFromCatalog(hit.pricing) });
  account.missing = (account.missing || []).filter((x) => x !== m);
  markDirty("cfg");
  repriceMissing(account.id);
  return "added";
}

// 단가가 없어서 금액을 못 낸 기록을 지금 단가로 다시 계산한다 (토큰은 다 남아 있다).
function repriceMissing(acctId) {
  let changed = 0;
  for (const entry of state.log) {
    if (entry[E.acct] !== acctId || entry[E.usd] >= 0) continue;
    const account = acctById(acctId);
    const dollars = costOf({ account, model: entry[E.model], inp: entry[E.inp], cache: entry[E.cache], cw: entry[E.cw], out: entry[E.out], t: entry[E.t], mult: entry[E.x]?.tm ?? 1 });
    if (dollars === null) continue;
    entry[E.usd] = Math.round(dollars * 1e6) / 1e6;
    entry[E.krw] = Math.round(dollars * state.cfg.fx.usd * 100) / 100;
    changed++;
  }
  if (changed) {
    markDirty("log");
    notifyChange();
  }
  return changed;
}

// 자동으로 만든 줄은 가격표가 바뀌면 따라 바꾼다 (직접 고친 줄은 그대로).
function refreshAutoPrices() {
  if (!cache.orModels) return;
  let changed = false;
  for (const account of state.cfg.accounts || []) {
    for (const row of account.prices || []) {
      if (!row.auto || row.manual) continue;
      const hit = cache.orModels.find((x) => x.id === row.src) || catalogLookup(row.label, account.type);
      if (!hit) continue;
      const next = pricesFromCatalog(hit.pricing);
      if (["in", "cache", "out", "cw"].some((k) => row[k] !== next[k])) {
        Object.assign(row, next, { at: Date.now() });
        changed = true;
      }
    }
  }
  if (changed) markDirty("cfg");
}

async function autoPriceAll(force = false) {
  if (!state.cfg?.setup) return;
  if (force) autoTried.clear();
  const fresh = await loadOpenRouterModels(force);
  if (fresh) refreshAutoPrices();
  const seen = new Set();
  for (const entry of state.log) {
    if (entry[E.usd] >= 0 || !entry[E.model]) continue;
    const key = `${entry[E.acct]}|${normModel(entry[E.model])}`;
    if (seen.has(key)) continue;
    seen.add(key);
    await ensurePrice(acctById(entry[E.acct]), entry[E.model]);
  }
}

const rateFor = (currency) => (currency === "USD" ? state.cfg.fx.usd : currency === "CNY" ? state.cfg.fx.cny : 1);
const krwToAccount = (krw, account) => (account?.currency && account.currency !== "KRW" ? krw / rateFor(account.currency) : krw);

// 자동 환율: 키 없는 공개 환율(Frankfurter). 받아 온 값 어디에 있든 KRW·CNY 숫자를 찾아낸다.
function findRate(json, code) {
  let found = null;
  const walk = (value, depth) => {
    if (found !== null || depth > 6 || !value || typeof value !== "object") return;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object") {
          const q = String(item.quote || item.currency || item.symbol || "").toUpperCase();
          if (q === code && Number.isFinite(Number(item.rate ?? item.value))) {
            found = Number(item.rate ?? item.value);
            return;
          }
        }
        walk(item, depth + 1);
      }
      return;
    }
    for (const [key, v] of Object.entries(value)) {
      if (key.toUpperCase() === code && Number.isFinite(Number(v)) && typeof v !== "object") {
        found = Number(v);
        return;
      }
    }
    for (const v of Object.values(value)) walk(v, depth + 1);
  };
  walk(json, 0);
  return found;
}

async function refreshFx(force = false) {
  const fx = state.cfg.fx;
  if (fx.mode !== "auto") return false;
  if (!force && Date.now() - (fx.at || 0) < 6 * 3600000) return false;
  const urls = [
    "https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW,CNY",
    "https://api.frankfurter.dev/v2/rates?base=usd&quotes=krw,cny",
    "https://api.frankfurter.app/latest?from=USD&to=KRW,CNY",
  ];
  for (const url of urls) {
    try {
      const response = await ownFetch(url);
      if (!response.ok) continue;
      const json = await response.json();
      const krw = findRate(json, "KRW");
      const cny = findRate(json, "CNY");
      if (krw > 100) {
        fx.usd = Math.round(krw * 100) / 100;
        if (cny > 0) fx.cny = Math.round((krw / cny) * 100) / 100;
        fx.at = Date.now();
        fx.error = "";
        markDirty("cfg");
        return true;
      }
    } catch {
      /* 다음 주소로 */
    }
  }
  fx.error = "환율을 받아오지 못했어요";
  return false;
}

/* ───────────── 기록 남기기 ───────────── */

function costOf({ account, model, inp, cache: cached, cw, out, t, mult = 1 }) {
  const price = priceFor(account, model, t);
  if (!price) return null;
  const fresh = Math.max(0, inp - cached - cw);
  // 캐시 쓰기 단가가 없으면(0) 캐시 쓰기 토큰은 보통 입력 단가로 센다(공짜로 빠지지 않게)
  const cwPrice = Number(price.cw) > 0 ? price.cw : price.in;
  return ((fresh * price.in + cached * price.cache + cw * cwPrice + out * price.out) / 1e6) * mult;
}

function savedKrw(entry) {
  const account = acctById(entry[E.acct]);
  const price = priceFor(account, entry[E.model], entry[E.t]);
  if (!price || !entry[E.cache]) return 0;
  const rate = entry[E.usd] > 0 && entry[E.krw] > 0 ? entry[E.krw] / entry[E.usd] : state.cfg.fx.usd;
  return ((entry[E.cache] * (price.in - price.cache)) / 1e6) * rate * (entry[E.x]?.tm ?? 1);
}

const listeners = new Set();
let notifyTimer = 0;
function notifyChange() {
  dataRev++;
  if (notifyTimer) return;
  notifyTimer = requestAnimationFrame(() => {
    notifyTimer = 0;
    for (const fn of listeners) safe("화면 새로 그리기", fn)();
  });
}

function record(e) {
  if (!state.loaded || !e.key || state.keys.has(e.key)) return null;
  const account = acctById(e.acct);
  const t = e.t || Date.now();
  const inp = Math.max(0, Math.round(e.inp || 0));
  const cached = Math.max(0, Math.round(e.cache || 0));
  const cw = Math.max(0, Math.round(e.cw || 0));
  const out = Math.max(0, Math.round(e.out || 0));
  const tier = e.tier === "flex" || e.tier === "priority" ? e.tier : null;
  const mult = tier ? tierMult(account, tier) : 1;
  if (tier) e.x = { ...(e.x || {}), tier, tm: mult };
  const dollars = costOf({ account, model: e.model, inp, cache: cached, cw, out, t, mult });
  const entry = [
    t,
    e.acct || null,
    e.kind || "chat",
    String(e.model || ""),
    inp,
    cached,
    cw,
    out,
    Math.max(0, Math.round(e.think || 0)),
    dollars === null ? -1 : Math.round(dollars * 1e6) / 1e6,
    dollars === null ? 0 : Math.round(dollars * state.cfg.fx.usd * 100) / 100,
    e.key,
    e.chat || null,
    e.msg || null,
    e.label || "",
    e.turn || null,
    e.x || null,
  ];
  state.log.push(entry);
  state.keys.add(e.key);
  markDirty("log");
  notifyChange();
  checkAlerts(e.acct);
  if (dollars === null && account) ensurePrice(account, e.model).catch(() => {});
  return entry;
}

// 같은 키의 기록이 있으면 토큰을 최신 값으로 바꾸고 금액을 다시 계산한다(스트림 하나를 한 줄로). 없으면 새로 적는다.
function upsertUsage(key, usage, meta) {
  let entry = null;
  for (let i = state.log.length - 1; i >= 0; i--) if (state.log[i][E.key] === key) (entry = state.log[i]), (i = -1);
  const tokens = {
    inp: Math.max(0, Math.round(usage.inp || 0)),
    cache: Math.max(0, Math.round(usage.cache || 0)),
    cw: Math.max(0, Math.round(usage.cw || 0)),
    out: Math.max(0, Math.round(usage.out || 0)),
    think: Math.max(0, Math.round(usage.think || 0)),
  };
  if (!entry) return state.keys.has(key) ? null : record({ key, model: usage.model, ...tokens, ...meta });
  const model = usage.model || entry[E.model];
  if (entry[E.inp] === tokens.inp && entry[E.cache] === tokens.cache && entry[E.cw] === tokens.cw && entry[E.out] === tokens.out && entry[E.think] === tokens.think && entry[E.model] === model) return entry;
  entry[E.model] = String(model || "");
  entry[E.inp] = tokens.inp;
  entry[E.cache] = tokens.cache;
  entry[E.cw] = tokens.cw;
  entry[E.out] = tokens.out;
  entry[E.think] = tokens.think;
  const dollars = costOf({ account: acctById(entry[E.acct]), model, inp: tokens.inp, cache: tokens.cache, cw: tokens.cw, out: tokens.out, t: entry[E.t], mult: entry[E.x]?.tm ?? 1 });
  entry[E.usd] = dollars === null ? -1 : Math.round(dollars * 1e6) / 1e6;
  entry[E.krw] = dollars === null ? 0 : Math.round(dollars * state.cfg.fx.usd * 100) / 100;
  markDirty("log");
  notifyChange();
  return entry;
}

function outTokens(info) {
  const total = Number(info.tokensCompletion) || 0;
  const visible = Number(info.tokensVisibleCompletion);
  const reasoning = Number(info.tokensReasoning) || 0;
  if (Number.isFinite(visible) && visible > 0 && visible + reasoning > total) return visible + reasoning;
  return total;
}

// 마리나라는 메시지의 extra 를 글(JSON 문자열)로 보낼 때가 있다. 둘 다 읽는다.
function extraOf(message) {
  const x = message?.extra;
  if (!x) return {};
  if (typeof x === "string") {
    try {
      const parsed = JSON.parse(x);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return typeof x === "object" && !Array.isArray(x) ? x : {};
}

// 실시간으로 못 잡은 답장을 나중에 채울 때, 그 무렵 같은 채팅에서 돈 에이전트·기억서재 묶음에 붙인다.
function guessTurn(chatId, created) {
  if (!chatId || !created) return null;
  const taken = new Set(state.log.filter((e) => e[E.kind] === "chat" && e[E.turn]).map((e) => e[E.turn]));
  let best = null;
  let bestGap = 5 * 60000;
  for (const e of state.log) {
    const turn = e[E.turn];
    if (!turn || taken.has(turn) || (e[E.chat] && e[E.chat] !== chatId)) continue;
    const gap = Math.abs(e[E.t] - created);
    if (gap < bestGap) (best = turn), (bestGap = gap);
  }
  return best;
}

async function recordChatMessage(message, ctx = {}) {
  const info = extraOf(message).generationInfo;
  if (!info || typeof info !== "object" || message.role !== "assistant") return;
  const key = `m:${message.id}:${message.activeSwipeIndex ?? 0}`;
  activeSwipe.set(message.id, message.activeSwipeIndex ?? 0);
  if (state.keys.has(key)) return;
  if (!ctx.live && (Date.parse(message.createdAt || "") || Infinity) <= (Number(state.cfg?.logFloor) || 0)) return;
  const chatId = message.chatId || ctx.chatId || null;
  // 실시간 답장은 채팅방 정보를 새로 받는다(방금 연결을 바꿨을 수 있어서)
  const chat = chatId ? await chatInfo(chatId, !!ctx.live && (cache.chatConn.get(chatId)?.at || 0) < (ctx.at || 0)) : null;
  let conn = null;
  if (ctx.connectionId) conn = await connectionById(ctx.connectionId);
  if (!conn && chat?.connectionId) conn = await connectionById(chat.connectionId);
  if (!conn) conn = await defaultConnection();
  const acct = accountForConnection(conn);
  const reasoning = Number(info.tokensReasoning) || 0;
  const created = Date.parse(message.createdAt || "") || Date.now();
  if (!ctx.live && created < Date.now() - KEEP_DAYS * 86400000) return;
  // 날짜별 합계로 줄였거나 모두 지운 때까지의 지난 답장은 다시 적지 않는다
  if (!ctx.live && created <= (Number(state.cfg?.logFloor) || 0)) return;
  record({
    key,
    t: ctx.live ? Date.now() : created,
    acct,
    tier: tierFor(acctById(acct), conn, chat),
    kind: "chat",
    model: info.model || conn?.model || "",
    inp: Number(info.tokensPrompt) || 0,
    cache: Number(info.tokensCachedPrompt) || 0,
    cw: Number(info.tokensCacheWritePrompt) || 0,
    out: outTokens(info),
    think: reasoning,
    chat: chatId,
    msg: message.id,
    label: "",
    turn: ctx.turn || (ctx.live ? null : guessTurn(chatId, created)),
    x: { s: message.activeSwipeIndex ?? 0, d: info.durationMs ?? null, f: info.finishReason ?? null, r: info.requestCount ?? null, c: info.tokensContext ?? null, b: !ctx.live },
  });
}

function agentKind(agents) {
  const text = agents.map((a) => `${a.type || ""} ${a.name || ""}`).join(" ").toLowerCase();
  if (/illustr|image|삽화|그림|scene.?art|picture/.test(text)) return "art";
  return "agent";
}

async function recordAgentProgress(event, ctx) {
  if (!event || event.stage !== "received") return;
  const inp = Number(event.promptTokens) || 0;
  const out = Number(event.completionTokens) || 0;
  if (!inp && !out) return;
  const key = `a:${event.callId || `${ctx.turn || ctx.id}:${event.elapsedMs}`}`;
  if (state.keys.has(key)) return;
  const agents = Array.isArray(event.agents) ? event.agents : [];
  // 마리나라가 에이전트 연결을 고르는 순서를 그대로 따른다.
  //  삽화가: 채팅방 일러스트레이터 설정 → 에이전트 설정 → (에이전트 설정이 있을 때만) 에이전트 기본 연결 → 답장 연결
  //  그 밖: 에이전트 설정 → 에이전트 기본 연결 → 답장 연결
  const chat = ctx.chatId ? await chatInfo(ctx.chatId) : null;
  const configs = await agentConfigs();
  let conn = null;
  let local = false;
  for (const agent of agents) {
    const config = configs.find((c) => c.id === agent.id) || configs.find((c) => c.type === agent.type);
    const own = config?.connectionId || null;
    const wanted = agent.type === "illustrator" ? chat?.illustratorConn || own : own;
    if (wanted && LOCAL_CONN.test(wanted)) {
      local = true;
      break;
    }
    if (wanted) conn = await connectionById(wanted);
    if (!conn && (agent.type !== "illustrator" || (own && !chat?.illustratorConn))) conn = await agentDefaultConnection();
    if (conn) break;
  }
  if (local) return; // 내 컴퓨터 모델은 돈이 안 나간다.
  if (!conn && ctx.connectionId) conn = await connectionById(ctx.connectionId);
  if (!conn && chat?.connectionId) conn = await connectionById(chat.connectionId);
  if (!conn) conn = await defaultConnection();
  record({
    key,
    acct: accountForConnection(conn),
    tier: tierFor(acctById(accountForConnection(conn)), conn, chat),
    kind: agentKind(agents),
    model: conn?.model || "",
    inp,
    out,
    chat: ctx.chatId || null,
    label: agents.map((a) => a.name || a.type).filter(Boolean).join(", ") || "에이전트",
    turn: ctx.turn || null,
  });
}

/* ───────────── 오가는 통신 살펴보기 ───────────── */

const OWN_PATHS = /\/api\/(connections|agents|chats\/[^/]+(\/messages|\/peek-prompt)?|memory-module\/status|personal-extensions)(\?|$|\/)/;
const turns = new Map(); // 진행 중인 답장 요청
let lastTurn = null;

function parseBody(init) {
  try {
    if (typeof init?.body === "string") return JSON.parse(init.body);
  } catch {
    /* 무시 */
  }
  return null;
}

function usageOf(json) {
  if (!json || typeof json !== "object") return null;
  const u = json.usage || json.usageMetadata || json.data?.usage;
  if (!u || typeof u !== "object") return null;
  const n = (v) => {
    const x = Number(v);
    return Number.isFinite(x) && x > 0 ? x : 0;
  };
  const model = json.model || json.modelVersion || json.message?.model || "";
  // 앤트로픽 모양: input_tokens에는 캐시 읽기·쓰기가 빠져 있다 → 더해서 "입력(캐시 포함)"으로 맞춘다
  if (u.input_tokens != null && ("cache_read_input_tokens" in u || "cache_creation_input_tokens" in u)) {
    const cache = n(u.cache_read_input_tokens);
    const cw = n(u.cache_creation_input_tokens);
    return { inp: n(u.input_tokens) + cache + cw, out: n(u.output_tokens), cache, cw, think: 0, model };
  }
  const inp = Number(u.prompt_tokens ?? u.input_tokens ?? u.promptTokens ?? u.promptTokenCount ?? NaN);
  const out = Number(u.completion_tokens ?? u.output_tokens ?? u.completionTokens ?? u.candidatesTokenCount ?? NaN);
  if (!Number.isFinite(inp) && !Number.isFinite(out)) return null;
  // 오픈AI(prompt_tokens_details)·오픈AI 새 방식(input_tokens_details)·딥시크(prompt_cache_hit_tokens)·제미나이: 입력에 캐시가 들어 있다
  const cached = n(u.prompt_tokens_details?.cached_tokens ?? u.input_tokens_details?.cached_tokens ?? u.prompt_cache_hit_tokens ?? u.cachedContentTokenCount ?? u.cachedTokens);
  const cw = n(u.prompt_tokens_details?.cache_write_tokens);
  const think = n(u.completion_tokens_details?.reasoning_tokens ?? u.output_tokens_details?.reasoning_tokens ?? u.thoughtsTokenCount);
  return { inp: n(inp), out: n(out) + (u.thoughtsTokenCount ? think : 0), cache: cached, cw, think, model };
}

async function readSse(response, onEvent) {
  const reader = response.body?.getReader?.();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let cut;
    while ((cut = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, cut);
      buffer = buffer.slice(cut).replace(/^\r?\n\r?\n/, "");
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      if (!data || data === "[DONE]") continue;
      try {
        await onEvent(JSON.parse(data));
      } catch {
        /* 다른 모양의 이벤트는 넘긴다 */
      }
    }
  }
}

// 답장마다 지금 화면에 보이는 리롤 번호. 마리나라가 주고받는 메시지 정보에서 알아 둔다.
const activeSwipe = new Map();
function noteSwipes(json, chatId = null) {
  const list = Array.isArray(json) ? json : Array.isArray(json?.messages) ? json.messages : json && typeof json === "object" ? [json] : [];
  let changed = false;
  for (const message of list) {
    // 마리나라가 화면에 띄우려고 받아 온 답장 정보로, 가계부에 없는 답장을 채운다(설치 전 답장 포함).
    if (message?.role === "assistant" && state.cfg?.setup) recordChatMessage({ ...message, chatId: message.chatId || chatId }, { chatId: message.chatId || chatId }).catch(() => {});
    if (!message?.id || !Number.isInteger(message.activeSwipeIndex)) continue;
    if (activeSwipe.get(message.id) !== message.activeSwipeIndex) {
      activeSwipe.set(message.id, message.activeSwipeIndex);
      changed = true;
    }
  }
  if (changed) notifyChange();
}

function watchResponse(url, init, response) {
  const method = String(init?.method || "GET").toUpperCase();
  const sameOrigin = hostOf(url) === location.host;
  const path = sameOrigin ? new URL(url, location.href).pathname : "";
  const type = response.headers.get("content-type") || "";
  if (sameOrigin && type.includes("json") && /^\/api\/chats\/[^/]+\/messages(\/[^/]+\/(active-swipe|swipes)(\/.*)?)?$/.test(path)) {
    try {
      response
        .clone()
        .json()
        .then((json) => safe("리롤 번호", noteSwipes)(json, decodeURIComponent(path.split("/")[3] || "") || null))
        .catch(() => {});
    } catch {
      /* 무시 */
    }
    if (method === "GET") return;
  }
  if (sameOrigin && OWN_PATHS.test(path) && method === "GET") return;
  const body = parseBody(init);

  if (type.includes("text/event-stream")) {
    const turn = { id: `g${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, at: Date.now(), chatId: body?.chatId || currentChatId(), connectionId: body?.connectionId || null, path };
    // 바깥 사이트로 가는 스트림(다른 확장)은 답장 턴이 아니다: "마지막 답장 턴"으로 삼지 않는다
    const external = !sameOrigin;
    if (!external) {
      turns.set(turn.id, turn);
      while (turns.size > 50) turns.delete(turns.keys().next().value); // 오래된 것은 버린다
      lastTurn = turn;
    }
    const extKey = `x:${turn.id}`; // 바깥 스트림 하나 = 기록 한 줄
    let extUsage = null; // 앤트로픽 스트림: message_start의 usage에 message_delta 값을 덮어 가며 모은다
    let copy;
    try {
      copy = response.clone();
    } catch {
      return;
    }
    readSse(copy, async (event) => {
      if (!event || typeof event !== "object") return;
      if (event.type === "agent_progress") await recordAgentProgress(event.data, { ...turn, turn: turn.id });
      else if (event.type === "message_saved" && event.data?.role === "assistant") {
        if (typeof event.remainingContent === "string") return; // 장면에서 나뉜 앞부분은 비용 정보가 없다
        await recordChatMessage(event.data, { ...turn, turn: turn.id, live: true });
      } else if (external) {
        // 제미나이는 조각마다 지금까지의 합계를, 앤트로픽은 시작·끝에 나눠서 보낸다 → 같은 줄을 최신 값으로 고쳐 쓴다
        let usage = null;
        if (event.type === "message_start" && isObj(event.message?.usage)) {
          extUsage = { ...event.message.usage };
          turn.model = event.message.model || "";
          usage = usageOf({ usage: extUsage, model: turn.model });
        } else if (event.type === "message_delta" && isObj(event.usage) && extUsage) {
          for (const [k, v] of Object.entries(event.usage)) if (v !== null && v !== undefined) extUsage[k] = v;
          usage = usageOf({ usage: extUsage, model: turn.model });
        } else if (!event.type) usage = usageOf(event);
        if (usage) upsertUsage(extKey, usage, { acct: accountForHost(url), kind: "ext", label: hostOf(url), turn: turn.id });
      }
    })
      .catch(() => {})
      .finally(() => {
        turn.doneAt = Date.now();
        if (!external) memoryAfter(turn); // 기억서재는 마리나라 답장 뒤에만 돈다
        balanceSoon();
      });
    return;
  }

  if (method !== "POST" || !type.includes("json")) return;
  if (sameOrigin && OWN_PATHS.test(path)) return;
  let copy;
  try {
    copy = response.clone();
  } catch {
    return;
  }
  copy
    .json()
    .then((json) => {
      const usage = usageOf(json);
      if (!usage) return;
      const acct = sameOrigin ? null : accountForHost(url);
      record({
        key: `x:${path || hostOf(url)}:${Date.now()}:${usage.inp}:${usage.out}`,
        acct: acct || (sameOrigin ? accountForConnection(null) : null),
        kind: "ext",
        model: usage.model,
        inp: usage.inp,
        cache: usage.cache,
        cw: usage.cw,
        out: usage.out,
        think: usage.think,
        label: sameOrigin ? path.replace(/^\/api\//, "") : hostOf(url),
        chat: currentChatId(),
        turn: lastTurn && Date.now() - (lastTurn.doneAt || lastTurn.at) < 120000 ? lastTurn.id : null,
      });
    })
    .catch(() => {});
}

let realFetch = null;
function installFetchWatch() {
  if (realFetch) return;
  realFetch = window.fetch;
  const original = realFetch; // 다른 확장이 우리 위에 또 감싸 두었어도, 꺼진 뒤엔 원래 fetch로 그대로 넘긴다
  const watched = function watchedFetch(input, init) {
    if (!realFetch || akbDisposed) return original.call(this, input, init); // 꺼진 뒤: 살펴보지 않고 그대로
    try {
      const method = String(init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
      const href = typeof input === "string" ? input : input?.url || "";
      if (method === "POST" && /\/api\/generate(\/|\?|$)/.test(href) && state.cfg?.setup) memoryBeforeSend();
    } catch {
      /* 무시 */
    }
    const promise = realFetch.call(this, input, init);
    try {
      const url = typeof input === "string" ? input : input?.url || String(input);
      const merged = init || (input instanceof Request ? { method: input.method } : undefined);
      promise.then((response) => safe("통신 살펴보기", watchResponse)(url, merged, response)).catch(() => {});
    } catch {
      /* 살펴보기 실패는 원래 요청에 영향을 주지 않는다 */
    }
    return promise;
  };
  window.fetch = watched;
  onCleanup(() => {
    if (window.fetch === watched) window.fetch = original;
    realFetch = null;
  });
}

/* ───────────── 지난 답장 채우기 ───────────── */

// 이 기기에서 놓친 답장(다른 기기에서 보낸 답장, 연결이 끊긴 답장)을 채팅방을 열 때 채운다.
const backfilled = new Map();
async function backfillChat(chatId) {
  if (!chatId || !state.cfg?.setup) return;
  if (Date.now() - (backfilled.get(chatId) || 0) < 90000) return;
  backfilled.set(chatId, Date.now());
  try {
    const messages = await api(`/api/chats/${encodeURIComponent(chatId)}/messages?limit=40`);
    const since = Math.max(Date.now() - KEEP_DAYS * 86400000, Number(state.cfg?.logFloor) || 0);
    const list = Array.isArray(messages) ? messages : Array.isArray(messages?.messages) ? messages.messages : [];
    for (const message of list) {
      const created = Date.parse(message?.createdAt || "") || 0;
      if (created <= since) continue;
      await recordChatMessage({ ...message, chatId }, { chatId });
    }
  } catch {
    /* 다음에 다시 */
  }
}

/* ───────────── 턴 묶기 ───────────── */

// 한 턴 = 답장 한 번(리롤 하나)과 그때 같이 돈 에이전트·삽화·기억서재·다른 확장.
const groupKeyOf = (e) => e[E.turn] || (e[E.msg] ? `m:${e[E.msg]}:${e[E.x]?.s ?? 0}` : null);

function turnGroups(entries) {
  const groups = new Map();
  const loose = [];
  for (const e of entries) {
    const key = groupKeyOf(e);
    if (!key) {
      loose.push(e);
      continue;
    }
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key, entries: [], main: null, t: 0, krw: 0, unpriced: 0, chat: null }));
    g.entries.push(e);
    if (e[E.kind] === "chat" && (!g.main || e[E.t] > g.main[E.t])) g.main = e;
    g.t = Math.max(g.t, e[E.t]);
    g.chat ||= e[E.chat];
    if (e[E.usd] < 0) g.unpriced++;
    else g.krw += e[E.krw];
  }
  // 답장 기록이 없는 묶음(예: 답장 전에 끊긴 요청)은 따로 모은다.
  const out = [];
  for (const g of groups.values()) {
    if (g.main) out.push(g);
    else loose.push(...g.entries);
  }
  return { groups: out, loose };
}

// 이 채팅의 평소 턴 금액(최근 30턴의 가운데 값)과 견줘 본다.
const baseMemo = { len: -1, map: new Map() };
function chatBaseline(chatId) {
  if (!chatId) return 0;
  if (baseMemo.len !== state.log.length) (baseMemo.len = state.log.length), baseMemo.map.clear();
  if (baseMemo.map.has(chatId)) return baseMemo.map.get(chatId);
  const turnIds = new Set(state.log.filter((e) => e[E.chat] === chatId && e[E.turn]).map((e) => e[E.turn]));
  const { groups } = turnGroups(state.log.filter((e) => e[E.chat] === chatId || (e[E.turn] && turnIds.has(e[E.turn]))));
  const totals = groups
    .filter((g) => g.chat === chatId && !g.unpriced && g.krw > 0)
    .sort((a, b) => b.t - a.t)
    .slice(0, 30)
    .map((g) => g.krw)
    .sort((a, b) => a - b);
  const mid = totals.length >= 3 ? totals[Math.floor(totals.length / 2)] : 0;
  baseMemo.map.set(chatId, mid);
  return mid;
}

// lo(평소보다 쌈) · mid(비슷) · hi(비쌈). 비교할 턴이 모자라면 mid.
function turnLevel(g) {
  const base = chatBaseline(g.chat);
  const ratio = base > 0 && g.krw > 0 ? g.krw / base : 1;
  const missCache = !!g.main && !g.main[E.cache] && g.main[E.inp] > 2000;
  if (g.unpriced) return { level: "mid", ratio: 1, missCache, partial: true };
  return { level: ratio >= 1.3 ? "hi" : ratio <= 0.75 ? "lo" : "mid", ratio, missCache };
}
const LEVEL_COLOR = { lo: "#1d9a6c", mid: "#9aa0ad", hi: "#d9772b" };

// 화면에 보이는 답장(지금 리롤)의 턴 묶음
function turnForMessage(msgId) {
  const chats = state.log.filter((e) => e[E.msg] === msgId && e[E.kind] === "chat");
  if (!chats.length) return null;
  const swipe = activeSwipe.get(msgId);
  const main = (swipe != null && chats.filter((e) => (e[E.x]?.s ?? 0) === swipe).pop()) || chats.reduce((a, b) => (b[E.t] > a[E.t] ? b : a));
  const key = groupKeyOf(main);
  const { groups } = turnGroups(state.log.filter((e) => groupKeyOf(e) === key));
  return groups[0] || null;
}

/* ───────────── 기억서재 ───────────── */

const mem = { available: null, before: null, conn: undefined, connAt: 0, syncing: false };

async function memoryStatus() {
  if (mem.available === false && Date.now() - (mem.checkedAt || 0) < 10 * 60000) return null;
  try {
    const status = await api("/api/memory-module/status");
    mem.available = true;
    mem.checkedAt = Date.now();
    return status;
  } catch {
    mem.available = false;
    mem.checkedAt = Date.now();
    return null;
  }
}

function memoryToday(status) {
  const days = status?.usage?.days || {};
  const keys = Object.keys(days).sort();
  const day = keys[keys.length - 1] || null;
  return { day, days, totals: day ? days[day] : { calls: 0, input: 0, output: 0, estimated: 0 } };
}

async function memoryConnection(status) {
  const wanted = status?.settings?.connection;
  if (!wanted) return null;
  return connectionById(wanted);
}

// 기억서재가 오늘 쓴 합계가 늘어난 만큼을 한 줄로 기록한다. 하루가 바뀌면 전날 남은 몫도 마저 적는다.
async function syncMemory(turn = null) {
  if (mem.syncing || !state.cfg?.setup) return;
  mem.syncing = true;
  try {
    const status = await memoryStatus();
    if (!status) return;
    const { days } = memoryToday(status);
    const conn = await memoryConnection(status);
    const acct = accountForConnection(conn);
    const model = conn?.model || "";
    // 다른 기기가 이미 적은 몫을 또 적지 않게, 계산 직전에 서버의 최신 합계와 맞춘다.
    // 이미 하던 맞추기는 그 전에 읽은 것일 수 있어서, 이 뒤에 새로 시작한 맞추기가 끝날 때까지 기다린다(몇 번만).
    let fresh = await syncNow();
    for (let i = 0; i < 3 && (sync.current || sync.again); i++) fresh = await (sync.current || syncNow());
    if (fresh === false) return; // 서버를 못 읽었으면 이번엔 적지 않는다(두 번 세지 않게)
    const seen = state.mem || null;
    const all = {};
    for (const [day, totals] of Object.entries(days)) all[day] = { calls: totals.calls || 0, input: totals.input || 0, output: totals.output || 0, estimated: totals.estimated || 0 };
    // 맞추기(mergeMem)와 같이 최근 15일만 기억한다(안 그러면 빠진 날을 다음에 새로 쓴 양으로 셈)
    const next = Object.fromEntries(Object.keys(all).sort().slice(-15).map((k) => [k, all[k]]));
    if (!seen) {
      state.mem = next; // 처음엔 지금까지 쓴 양을 기준으로만 잡는다
      markDirty("mem");
      return;
    }
    const today = dayKey();
    for (const [day, now] of Object.entries(next)) {
      const before = seen[day] || { calls: 0, input: 0, output: 0, estimated: 0 };
      const calls = now.calls - before.calls;
      const inp = now.input - before.input;
      const out = now.output - before.output;
      if (calls <= 0 && inp <= 0 && out <= 0) continue;
      // 지난날 남은 몫은 그날 끝(23:59:59.999)에 적는다(자정 넘어 적어도 오늘로 잡히지 않게)
      const pastDay = /^\d{4}-\d{2}-\d{2}$/.test(day) && day < today;
      record({
        key: `k:${day}:${now.calls}:${now.input}`,
        t: pastDay ? dayStart(dayKey(dayStart(day) + 36 * 3600000)) - 1 : undefined,
        acct,
        tier: tierFor(acctById(acct), conn, null),
        kind: "memory",
        model,
        inp: Math.max(0, inp),
        out: Math.max(0, out),
        chat: turn?.chatId || null,
        label: `기억서재, ${Math.max(0, calls)}번 호출`,
        turn: turn?.id || null,
        x: { calls: Math.max(0, calls), est: now.estimated - (before.estimated || 0) > 0 ? 1 : 0, day },
      });
    }
    state.mem = next;
    markDirty("mem");
    syncNow(); // 바로 저장해서 다른 기기가 같은 몫을 다시 세지 않게
  } finally {
    mem.syncing = false;
  }
}

// 답장 요청을 보내기 직전: 그 전까지 늘어난 기억서재 몫은 앞 턴(3분 안에 끝났으면) 것으로 적는다.
function memoryBeforeSend() {
  const prev = lastTurn && Date.now() - (lastTurn.doneAt || lastTurn.at) < 180000 ? lastTurn : null;
  syncMemory(prev).catch(() => {});
}
function memoryAfter(turn) {
  // 답장 뒤 기억 정리는 조금 늦게 끝나기도 해서 두 번 확인한다.
  marinara.setTimeout(() => syncMemory(turn).catch(() => {}), 9000);
  marinara.setTimeout(() => syncMemory(turn).catch(() => {}), 40000);
}

/* ───────────── 잔액 자동 확인 ───────────── */

let balanceTimer = 0;
function balanceSoon() {
  if (balanceTimer) return;
  balanceTimer = marinara.setTimeout(() => {
    balanceTimer = 0;
    refreshBalances(false).catch(() => {});
  }, 20000);
}

// 마리나라가 잔액을 대신 확인해 주는 묶음(딥시크·오픈라우터·나노GPT·LinkAPI 등)이면 그걸 쓴다.
async function marinaraBalance(account, force) {
  if (!(account.groups || []).length) return null;
  const groups = await marinaraGroups();
  const group = groups.find((g) => account.groups.includes(g.id) && g.balanceSource);
  if (!group) return null;
  const answer = await api(`/api/connection-accounts/${encodeURIComponent(group.id)}/balance${force ? "?refresh=true" : ""}`);
  const b = answer?.balance;
  if (!b) throw Error("마리나라의 잔액 확인이 꺼져 있어요. 마리나라 연결(Connections) 화면에서 「Prices, plan badges and balances」를 켜 주세요");
  if (b.left === null || b.left === undefined) throw Error("이 키는 한도가 없어서 남은 금액을 알 수 없어요");
  const unit = String(b.unit || "USD").toUpperCase();
  return { balance: Number(b.left) || 0, currency: unit === "CNY" ? "CNY" : unit === "KRW" ? "KRW" : "USD", via: group.name || "마리나라", granted: Number(b.granted) || null };
}

async function fetchBalance(account, force = false) {
  const viaMarinara = await marinaraBalance(account, force).catch((error) => {
    if (account.key) return null; // 내 키가 있으면 직접 묻기로 넘어간다
    throw error;
  });
  if (viaMarinara) return viaMarinara;
  const key = String(account.key || "").trim();
  if (!key && account.type !== "copilot") throw Error("마리나라 연결 묶음이나 API 키가 있어야 잔액을 확인할 수 있어요");
  const bearer = { Authorization: `Bearer ${key}` };
  if (account.type === "deepseek") {
    const r = await ownFetch("https://api.deepseek.com/user/balance", { headers: { ...bearer, Accept: "application/json" } });
    if (!r.ok) throw Error(`딥시크 ${r.status}`);
    const j = await r.json();
    const infos = Array.isArray(j?.balance_infos) ? j.balance_infos : [];
    const info = infos.find((i) => i.currency === "USD") || infos[0];
    if (!info) throw Error("잔액 정보가 없어요");
    return { balance: Number(info.total_balance) || 0, currency: info.currency === "CNY" ? "CNY" : "USD" };
  }
  if (account.type === "openrouter") {
    const r = await ownFetch("https://openrouter.ai/api/v1/credits", { headers: bearer });
    if (!r.ok) throw Error(r.status === 401 || r.status === 403 ? "관리용 키(Management key)가 필요해요" : `오픈라우터 ${r.status}`);
    const j = await r.json();
    const d = j?.data || j;
    return { balance: (Number(d.total_credits) || 0) - (Number(d.total_usage) || 0), currency: "USD" };
  }
  if (account.type === "nanogpt") {
    const r = await ownFetch("https://nano-gpt.com/api/check-balance", { method: "POST", headers: { "x-api-key": key } });
    if (!r.ok) throw Error(`나노GPT ${r.status}`);
    const j = await r.json();
    return { balance: Number(j?.usd_balance) || 0, currency: "USD" };
  }
  if (account.type === "newapi") {
    // New API 계열: 오픈AI 예전 방식의 사용량 창구를 그대로 지원한다.
    const base = String(account.baseUrl || "").replace(/\/+$/, "").replace(/\/v1$/, "");
    if (!base) throw Error("사이트 주소가 없어요");
    const sub = await ownFetch(`${base}/v1/dashboard/billing/subscription`, { headers: bearer });
    if (!sub.ok) throw Error(`잔액 창구 ${sub.status}`);
    const sj = await sub.json();
    const limit = Number(sj?.hard_limit_usd ?? sj?.system_hard_limit_usd);
    if (!Number.isFinite(limit)) throw Error("잔액 정보가 없어요");
    const end = new Date();
    const start = new Date(end.getTime() - 99 * 86400000);
    const fmt = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    let used = 0;
    try {
      const u = await ownFetch(`${base}/v1/dashboard/billing/usage?start_date=${fmt(start)}&end_date=${fmt(new Date(end.getTime() + 86400000))}`, { headers: bearer });
      if (u.ok) used = (Number((await u.json())?.total_usage) || 0) / 100;
    } catch {
      /* 사용량 없이 한도만 */
    }
    // 한도가 1억 달러처럼 크면 "무제한 키"라서 잔액이 아니다.
    if (limit > 1e7) throw Error("이 키는 한도가 없어서 잔액을 알 수 없어요");
    return { balance: Math.max(0, limit - used), currency: "USD" };
  }
  if (account.type === "copilot") return fetchCopilot(account);
  throw Error("자동 확인을 지원하지 않아요");
}

async function fetchCopilot(account) {
  const user = String(account.copilot?.user || "").trim();
  if (!user) throw Error("깃허브 아이디가 없어요");
  const now = new Date();
  const url = (extra = "") => `https://api.github.com/users/${encodeURIComponent(user)}/settings/billing/premium_request/usage?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}${extra}`;
  const headers = { Authorization: `Bearer ${String(account.key || "").trim()}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const r = await ownFetch(url(), { headers });
  if (!r.ok) throw Error(r.status === 403 || r.status === 401 ? "토큰 권한(Plan 읽기)을 확인해 주세요" : `깃허브 ${r.status}`);
  const j = await r.json();
  const items = (Array.isArray(j?.usageItems) ? j.usageItems : []).filter((i) => /copilot/i.test(`${i.product} ${i.sku}`));
  const used = items.reduce((n, i) => n + (Number(i.grossQuantity) || 0), 0);
  const models = {};
  for (const i of items) models[i.model || "기타"] = (models[i.model || "기타"] || 0) + (Number(i.grossQuantity) || 0);
  // 최근 7일 하루치는 한 번에 하나씩 묻는다(오늘만 매번 새로).
  const daily = account.copilotDays || {};
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const k = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    if (daily[k] !== undefined && i > 0) continue;
    try {
      const dr = await ownFetch(
        `https://api.github.com/users/${encodeURIComponent(user)}/settings/billing/premium_request/usage?year=${d.getUTCFullYear()}&month=${d.getUTCMonth() + 1}&day=${d.getUTCDate()}`,
        { headers },
      );
      if (dr.ok) {
        const dj = await dr.json();
        daily[k] = (dj?.usageItems || []).filter((x) => /copilot/i.test(`${x.product} ${x.sku}`)).reduce((n, x) => n + (Number(x.grossQuantity) || 0), 0);
      }
    } catch {
      /* 그날은 건너뛴다 */
    }
  }
  const keys = Object.keys(daily).sort().slice(-14);
  account.copilotDays = Object.fromEntries(keys.map((k) => [k, daily[k]]));
  return { balance: Math.max(0, (Number(account.copilot?.allowance) || 0) - used), used, models, currency: "REQ" };
}

let refreshing = false;
async function refreshBalances(force) {
  if (refreshing || !state.cfg?.setup) return;
  refreshing = true;
  try {
    // 묻는 사이에 맞추기가 계좌 목록을 고쳐 쓸 수 있어서 사본을 돌고, 그새 지워진 계좌는 건너뛴다
    const alive = (account) => state.cfg.accounts.includes(account);
    for (const account of [...state.cfg.accounts]) {
      if (!alive(account)) continue;
      if (account.mode !== "auto" || (!account.key && !(account.groups || []).length)) continue;
      if (!force && account.auto?.at && Date.now() - account.auto.at < 2 * 60000) continue;
      try {
        const result = await fetchBalance(account, force);
        if (!alive(account)) continue;
        // 처음 받은 금액은 계좌 통화로 바꿔 적는다(잔액 알림이 같은 통화로 비교하게)
        if (result.granted && !account.start) account.start = result.currency && result.currency !== (account.currency || "KRW") ? krwToAccount(toKrw(result.granted, result.currency), account) : result.granted;
        account.auto = { ...result, at: Date.now(), error: "" };
      } catch (error) {
        if (!alive(account)) continue;
        const message = String(error?.message || error);
        account.auto = { ...(account.auto || {}), at: Date.now(), error: /Failed to fetch|NetworkError|Load failed/i.test(message) ? "사이트가 브라우저에서 잔액 묻는 걸 막아 뒀어요" : message };
      }
      checkAlerts(account.id);
    }
    markDirty("cfg");
    notifyChange();
  } finally {
    refreshing = false;
  }
}

/* ───────────── 잔액 계산 ───────────── */

function entriesFor(acctId) {
  return acctId ? state.log.filter((e) => e[E.acct] === acctId) : state.log;
}

// 직접 적는 계좌: 마지막으로 적은 잔액에서, 그 뒤에 쓴 돈을 뺀다.
function balanceOf(account) {
  if (!account) return null;
  if (account.mode === "auto") {
    if (!account.auto || account.auto.balance === undefined) return null;
    return { amount: account.auto.balance, currency: account.auto.currency || account.currency, at: account.auto.at, auto: true, error: account.auto.error };
  }
  if (isPool(account)) return poolBalance(account);
  if (!account.anchor) return null;
  const spent = spentSince(account.id, account.anchor.at, (krw) => krwToAccount(krw, account));
  return { amount: account.anchor.amount - spent, currency: account.currency, at: Date.now(), auto: false };
}

// since(ms) 뒤에 이 계좌에서 쓴 돈. 기록과 날짜별 합계(줄인 오래된 기록)를 함께 더한다.
// since가 든 날의 합계는 그날 since 뒤에 남은 시간 비율만큼만 넣는다(그 안의 정확한 시각은 줄일 때 사라졌다).
// conv(krw, entry)로 금액을 바꿔 더한다(예: 계좌 통화로). entry는 날짜별 합계일 때 없다.
// creditId: 기록 x.credit에 크레딧 id가 붙은 줄만 센다. 지금은 어떤 기록에도 크레딧 id가 붙지 않고(크레딧 나누기는 비율로 함),
// 날짜별 합계는 크레딧별로 나뉘어 있지 않아서, creditId를 주면 날짜별 합계는 넣지 않는다.
function spentSince(acctId, since, conv = (krw) => krw, creditId) {
  const from = Number(since) || 0;
  const byCredit = creditId !== undefined && creditId !== null;
  let sum = 0;
  for (const e of state.log) {
    if (e[E.acct] !== acctId || !(e[E.t] > from) || !(e[E.usd] >= 0)) continue;
    if (byCredit && e[E.x]?.credit !== creditId) continue;
    sum += conv(Number(e[E.krw]) || 0, e);
  }
  if (byCredit) return sum;
  const sinceDay = dayKey(from);
  for (const [day, bucket] of Object.entries(state.days || {})) {
    if (day < sinceDay) continue;
    const row = bucket?.[acctId];
    if (!Array.isArray(row)) continue;
    let krw = Number(row[0]) || 0;
    if (day === sinceDay) {
      const start = dayStart(day);
      const end = dayStart(dayKey(start + 36 * 3600000));
      krw *= clamp((end - from) / (end - start || 86400000), 0, 1);
    }
    if (krw) sum += conv(krw);
  }
  return sum;
}

const toKrw = (amount, currency) => (currency === "USD" ? amount * state.cfg.fx.usd : currency === "CNY" ? amount * state.cfg.fx.cny : amount);

function spentKrw(acctId, from, to) {
  let sum = 0;
  for (const e of state.log) {
    if (e[E.t] < from || e[E.t] >= to || e[E.usd] < 0) continue;
    if (acctId && e[E.acct] !== acctId) continue;
    sum += e[E.krw];
  }
  // 줄여 둔 오래된 날짜도 더한다
  for (const [day, bucket] of Object.entries(state.days)) {
    const t = dayStart(day);
    if (t < from || t >= to) continue;
    for (const [id, row] of Object.entries(bucket)) if (!acctId || id === acctId) sum += row[0];
  }
  return sum;
}

// 하루 평균(최근 7일)으로 언제 바닥나는지
function burnInfo(account) {
  const bal = balanceOf(account);
  if (!bal) return null;
  const week = spentKrw(account.id, Date.now() - 7 * 86400000, Date.now() + 1);
  const perDay = week / 7;
  const balKrw = toKrw(bal.amount, bal.currency);
  const days = perDay > 0 ? balKrw / perDay : null;
  return { perDay, days, empty: days !== null ? Date.now() + days * 86400000 : null, balKrw };
}

/* ───────────── 알림 ───────────── */

function checkAlerts(acctId) {
  const account = acctById(acctId);
  if (!account || !state.cfg.alertPct || account.type === "copilot") return;
  const bal = balanceOf(account);
  const start = isPool(account) ? poolStart(account) : Number(account.start) || 0;
  if (!bal || start <= 0) return;
  // 처음 금액(start)은 계좌 통화다. 자동 잔액이 다른 통화(예: 딥시크 위안)로 오면 계좌 통화로 바꿔서 비교한다.
  const balCur = bal.currency || account.currency;
  const amount = balCur && balCur !== "REQ" && balCur !== (account.currency || "KRW") ? krwToAccount(toKrw(bal.amount, balCur), account) : bal.amount;
  const pct = (amount / start) * 100;
  const stamp = `${account.id}:${state.cfg.alertPct}:${start}`;
  if (pct > state.cfg.alertPct) {
    if (state.cfg.alerted[stamp]) {
      delete state.cfg.alerted[stamp];
      markDirty("cfg");
    }
    return;
  }
  if (state.cfg.alerted[stamp]) return;
  state.cfg.alerted[stamp] = Date.now();
  markDirty("cfg");
  const burn = burnInfo(account);
  showToast(
    `${account.name} 잔액이 ${Math.max(0, Math.round(pct))}% 남았어요`,
    `${money(bal.amount, bal.currency)} 남았어요.${burn?.empty ? ` 지금 속도면 ${dateText(burn.empty)}쯤 다 써요.` : ""}`,
  );
}
/* ───────────── 화면 공통 ───────────── */

function currentChatId() {
  const node = document.querySelector("[data-chat-id]");
  return node?.dataset?.chatId || lastTurn?.chatId || null;
}

const ui = { open: false, acct: "all", tab: "ledger", month: monthKey(), day: null, pages: 1, root: null, sheet: null };

function chatName(id) {
  if (!id) return "채팅방";
  return state.chats[id] || "채팅방";
}

function kindOf(e) {
  return KIND[e[E.kind]] ? e[E.kind] : "chat";
}

// 그 날 다음 날 0시 (서머타임이 있는 곳에서도 하루 끝이 맞게 +24시간 대신 날짜로 센다)
function nextDayStart(key) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d + 1).getTime();
}

// 원화를 잔액 통화로 (원·달러·위안)
const krwIn = (krw, currency) => krw / rateFor(currency);
// 계좌 통화로 적은 금액(처음 받은 크레딧 등)을 잔액 통화로
const toBalCur = (amount, from, to) => (from === to ? amount : krwIn(toKrw(amount, from), to));

function accountBadge(account, size = 38) {
  const type = TYPES[account?.type] || TYPES.newapi;
  return h("span.akb-logo", { style: { background: type.color, width: `${size}px`, height: `${size}px` } }, account?.type === "newapi" ? (account.name || "+").slice(0, 1).toUpperCase() : type.mark);
}

function showToast(title, text) {
  if (akbDisposed) return; // 정리된 뒤에는 띄우지 않는다(닫는 타이머가 없어서 남아 버린다)
  const node = h("div.akb-toast", { role: "status" }, h("span.akb-toast-ic", null, icon("wallet", 18)), h("span", null, h("b", null, title), h("small", null, text)));
  document.body.append(node);
  requestAnimationFrame(() => node.classList.add("is-in"));
  const close = () => {
    node.classList.remove("is-in");
    marinara.setTimeout(() => node.remove(), 300);
  };
  node.addEventListener("click", close);
  marinara.setTimeout(close, 9000);
}

function tokensText(e) {
  return `${num(e[E.inp])} → ${num(e[E.out])} 토큰`;
}

// 별명 대신 실제로 호출된 모델 이름 그대로 (앞의 "models/"만 뗀다)
function shortModel(model) {
  return String(model || "").trim().replace(/^models\//, "") || "모델 모름";
}

/* ───────────── 가계부 창 ───────────── */

function openLedger(acct) {
  if (!ui.open) {
    // 새로 열 때는 이번 달 달력부터 (열려 있는 동안 넘겨 본 달은 그대로 둔다)
    ui.month = monthKey();
    ui.day = null;
  }
  if (acct) ui.acct = acct;
  if (!state.cfg.setup) ui.tab = "onboard";
  else if (ui.tab === "onboard") ui.tab = "ledger";
  ui.open = true;
  renderPanel();
  syncNow(); // 다른 기기에서 바꾼 설정을 받아 온다(바뀐 게 있으면 다시 그린다)
  refreshFx(false).then((changed) => changed && notifyChange());
  refreshBalances(false).catch(() => {});
  loadOpenRouterModels().catch(() => {});
  syncMemory(null).catch(() => {});
}

function closeLedger() {
  ui.open = false;
  ui.root?.remove();
  ui.root = null;
  ui.sheet?.remove();
  ui.sheet = null;
}

// 뒤에서 일어난 변화(기록·가격·잔액)로 다시 그릴 때는 모아서 한 번만, 스크롤·입력 중이면 끝날 때까지 기다린다.
let softTimer = null;
function softRender(delay = 250) {
  if (!ui.open) return;
  if (softTimer) clearTimeout(softTimer);
  softTimer = setTimeout(() => {
    softTimer = null;
    if (!ui.open) return;
    const busy = Date.now() - (ui.scrollAt || 0) < 1500 || document.activeElement?.closest?.(".akb-panel input, .akb-panel textarea, .akb-panel select") || ui.sheet;
    if (busy) return softRender(800);
    renderPanel();
  }, delay);
}

// 그리는 도중에 또 그리라는 요청이 오면(입력칸이 사라지며 생기는 blur 등) 끝난 뒤 한 번 더 그린다.
let panelDrawing = false;
function renderPanel() {
  if (!ui.open) return;
  if (panelDrawing) return void queueMicrotask(renderPanel);
  panelDrawing = true;
  try {
    drawPanel();
  } finally {
    panelDrawing = false;
  }
}
function drawPanel() {
  if (softTimer) (clearTimeout(softTimer), (softTimer = null));
  // 같은 화면을 다시 그릴 때는 보던 자리 그대로
  const view = `${ui.tab}|${ui.acct}`;
  const liveBody = ui.root?.querySelector(".akb-body");
  const scroll = ui.view === view ? (liveBody ? liveBody.scrollTop : ui.scrollY || 0) : 0;
  ui.view = view;
  const panel = h("section.akb-panel", { role: "dialog", "aria-label": "API 가계부" });
  if (ui.tab === "onboard") panel.append(onboardView());
  else {
    panel.append(...[panelHead(), syncNote(), accountTabs()].filter(Boolean)); // 알림이 없으면(null) 아무것도 안 붙인다
    const body = h("div.akb-body");
    const account = ui.acct === "all" ? null : acctById(ui.acct);
    if (account?.type === "copilot") body.append(copilotHero(account));
    else body.append(account ? accountHero(account) : allHero());
    body.append(segTabs());
    const content = h("div.akb-content");
    if (ui.tab === "cal") content.append(account?.type === "copilot" ? copilotCalendar(account) : calendarView(account));
    else if (ui.tab === "settings") content.append(account ? accountSettings(account) : commonSettings());
    else content.append(account?.type === "copilot" ? copilotLedger(account) : ledgerView(account));
    body.append(content);
    panel.append(body);
    body.addEventListener(
      "scroll",
      () => {
        ui.scrollY = body.scrollTop;
        ui.scrollAt = Date.now();
      },
      { passive: true },
    );
  }
  const root = h("div.akb-overlay", { onClick: (event) => event.target === root && closeLedger() }, panel);
  if (ui.root) ui.root.replaceWith(root);
  else document.body.append(root);
  ui.root = root;
  const body = root.querySelector(".akb-body");
  if (body && scroll) {
    body.scrollTop = scroll; // 붙인 바로 그 자리에서 맞춘다 (한 프레임 늦게 맞추면 연달아 그릴 때 맨 위로 튄다)
    ui.scrollY = body.scrollTop;
  }
}

function panelHead() {
  return h(
    "header.akb-head",
    null,
    h("h2", null, "API 가계부"),
    h("button.akb-x", { type: "button", "aria-label": "닫기", onClick: closeLedger }, icon("x", 16)),
  );
}

// 저장이 계속 안 되거나, 예전 버전이 열린 기기가 설정을 덮어썼을 때만 보이는 알림
function syncNote() {
  if (sync.warn === "save")
    return h("div.akb-syncnote", { role: "alert" }, icon("alert", 16), h("span", null, h("b", null, "바꾼 내용을 저장하지 못하고 있어요"), h("small", null, "인터넷 연결을 확인해 주세요. 연결되면 저절로 다시 저장해요. 그 전에 이 창이나 마리나라를 닫으면 바꾼 내용이 사라질 수 있어요.")));
  if (sync.warn === "old")
    return h("div.akb-syncnote", { role: "status" }, icon("alert", 16), h("span", null, h("b", null, "다른 기기에 예전 가계부가 열려 있어요"), h("small", null, "모든 기기(PC·휴대폰)에서 마리나라를 한 번씩 새로고침해 주세요. 지워질 뻔한 설정은 이 기기 것으로 되살려 뒀어요.")));
  return null;
}

function accountTabs() {
  const wrap = h("div.akb-acctabs", { role: "tablist" });
  const tab = (id, label, color) =>
    h(
      "button.akb-acctab" + (ui.acct === id ? ".is-on" : ""),
      {
        type: "button",
        role: "tab",
        "aria-selected": String(ui.acct === id),
        onClick: () => {
          ui.acct = id;
          if (ui.tab === "settings" || ui.tab === "cal" || ui.tab === "ledger") ui.pages = 1;
          renderPanel();
        },
      },
      color ? h("span.akb-dot", { style: { background: color } }) : null,
      label,
    );
  wrap.append(tab("all", "전체"));
  for (const account of state.cfg.accounts) wrap.append(tab(account.id, account.name, TYPES[account.type]?.color));
  wrap.append(
    h("button.akb-acctab.is-add", { type: "button", onClick: () => openAccountSheet(null) }, icon("plus", 14), "계좌"),
  );
  return wrap;
}

function segTabs() {
  const seg = h("div.akb-seg", { role: "tablist" });
  for (const [id, label] of [
    ["ledger", "가계부"],
    ["cal", "달력"],
    ["settings", "설정"],
  ]) {
    seg.append(
      h(
        "button" + (ui.tab === id ? ".is-on" : ""),
        {
          type: "button",
          role: "tab",
          "aria-selected": String(ui.tab === id),
          onClick: () => {
            ui.tab = id;
            renderPanel();
          },
        },
        label,
      ),
    );
  }
  return seg;
}

/* ───── 잔액 머리 ───── */

function allHero() {
  const from = dayStart(`${monthKey()}-01`);
  const month = spentKrw(null, from, Date.now() + 1);
  const hero = h("div.akb-hero");
  hero.append(h("p.akb-k", null, "이번 달 모든 계좌에서 나간 돈"), h("div.akb-amount", null, num(month), h("span", null, "원")), h("p.akb-sub", null, `${usd(month / state.cfg.fx.usd)}`));
  const list = h("div.akb-wlist");
  for (const account of state.cfg.accounts) {
    const bal = account.type === "copilot" ? null : balanceOf(account);
    let sub;
    if (account.type === "copilot") sub = account.auto?.error ? h("small.akb-bad", null, account.auto.error) : h("small", null, account.auto?.at ? `요청 횟수, ${agoText(account.auto.at)} 확인` : "확인 전");
    else if (account.mode === "auto") sub = account.auto?.error ? h("small.akb-bad", null, account.auto.error) : h("small.akb-good", null, `잔액 자동 확인, ${agoText(account.auto?.at)}`);
    else sub = h("small", null, account.anchor ? `직접 적은 잔액에서 계산, ${dateText(account.anchor.at)} 수정` : "잔액을 아직 안 적었어요");
    const monthSpent = spentKrw(account.id, from, Date.now() + 1);
    let right;
    if (account.type === "copilot") right = h("span.akb-r", null, h("b", null, account.auto?.balance !== undefined ? `${num(account.auto.balance)}번` : "—"), h("small", null, "남은 요청"));
    else
      right = h(
        "span.akb-r",
        null,
        h("b", null, bal ? money(bal.amount, bal.currency) : "—"),
        h("small", null, `${bal && bal.currency !== "KRW" ? `약 ${won(toKrw(bal.amount, bal.currency))}, ` : ""}이번 달 ${won(monthSpent)}`),
      );
    list.append(
      h("button.akb-wl", { type: "button", onClick: () => openLedger(account.id) }, accountBadge(account), h("span.akb-wl-t", null, h("b", null, account.name), sub), right),
    );
  }
  if (!state.cfg.accounts.length) list.append(h("p.akb-empty", null, "계좌가 없어요. 위의 「+ 계좌」로 추가해 주세요."));
  hero.append(list);
  return hero;
}

function accountHero(account) {
  const hero = h("div.akb-hero");
  const bal = balanceOf(account);
  const top = h("div.akb-hero-top");
  if (account.mode === "auto") {
    const a = account.auto;
    top.append(
      h("span.akb-synced" + (a?.error ? ".is-bad" : ""), null, h("i"), a?.error ? "확인 못 함" : `${agoText(a?.at)} 확인`),
      h("button.akb-linkbtn", { type: "button", onClick: () => refreshBalances(true).then(renderPanel) }, icon("refresh", 14), "다시 확인"),
    );
  } else if (isPool(account)) {
    top.append(h("span.akb-pooltag", null, `크레딧 ${account.credits.length}개 · ${SPLIT_LABEL[splitMode(account)]}${splitMode(account) === "monitor" ? "로" : "으로"} 나눔`));
  } else {
    top.append(h("button.akb-btn", { type: "button", onClick: () => openFixSheet(account) }, icon("pen", 15), "잔액 수정"));
  }
  hero.append(top);
  if (!bal) {
    hero.append(
      h("div.akb-amount.is-empty", null, "—"),
      h("p.akb-sub", null, account.mode === "auto" ? (account.auto?.error ? account.auto.error : account.key ? "아직 확인하지 못했어요" : "설정에서 API 키를 넣어 주세요") : isPool(account) ? "크레딧마다 「수정」으로 지금 남은 금액을 적어 주세요" : "「잔액 수정」으로 지금 남은 금액을 적어 주세요"),
    );
    if (isPool(account)) hero.append(creditCards(account));
    return hero;
  }
  const cur = bal.currency;
  const amountNode = cur === "KRW" ? h("div.akb-amount", null, num(bal.amount), h("span", null, "원")) : h("div.akb-amount", null, money(bal.amount, cur));
  if (isPool(account)) {
    hero.append(amountNode, h("p.akb-sub", null, poolSub(account, bal)), burnChart(account, bal), ...[gapNotice(account)].filter(Boolean), creditCards(account));
    return hero;
  }
  const start = Number(account.start) || 0;
  // 처음 받은 크레딧은 계좌 통화로 적혀 있어서, 잔액 통화(자동 확인은 위안·원일 수 있음)로 바꿔서 나눈다
  const startBal = toBalCur(start, account.currency, cur);
  const parts = [];
  if (cur !== "KRW") parts.push(`약 ${won(toKrw(bal.amount, cur))}`);
  else parts.push(usd(bal.amount / state.cfg.fx.usd));
  if (start > 0 && startBal > 0) parts.push(`처음 ${money(start, account.currency)} 중 ${Math.max(0, Math.round((bal.amount / startBal) * 100))}% 남았어요`);
  if (account.mode === "auto" && account.auto?.error) parts.push(`마지막 확인 실패: ${account.auto.error}`);
  hero.append(amountNode, h("p.akb-sub", null, parts.join(", ")));
  hero.append(burnChart(account, bal));
  const gap = gapNotice(account);
  if (gap) hero.append(gap);
  return hero;
}

// 잔액이 줄어든 모습(실선)과 지금 속도로 쓰면 바닥나는 날(점선), 만료일(빨간 줄)
function burnChart(account, bal) {
  const now = Date.now();
  const poolAnchor = isPool(account) ? Math.min(...account.credits.map((c) => c.anchor?.at || Infinity)) : null;
  const startT = Math.max(now - 30 * 86400000, Math.min(...[isPool(account) ? (Number.isFinite(poolAnchor) ? poolAnchor : null) : account.anchor?.at, account.created, ...entriesFor(account.id).slice(0, 1).map((e) => e[E.t])].filter(Boolean), now - 7 * 86400000));
  const burn = burnInfo(account);
  const spent = bal.amount <= 0; // 잔액을 다 썼으면 바닥나는 날(지난 날짜)과 예상 점선을 그리지 않는다
  // 크레딧이 여러 개면 마지막 크레딧이 끝나는 날
  const lastPool = isPool(account) ? Math.max(...account.credits.map((c) => (c.expiry ? expiryEnd(c) : 0))) : 0;
  const expiryT = isPool(account) ? (lastPool > 0 ? lastPool : null) : account.expiry ? new Date(`${account.expiry}T23:59:59`).getTime() : null;
  const emptyT = !spent && burn?.empty && burn.empty < now + 400 * 86400000 ? burn.empty : null;
  const endT = Math.max(now + 3 * 86400000, emptyT ? Math.min(emptyT, now + 120 * 86400000) : 0, expiryT && expiryT < now + 400 * 86400000 ? expiryT : 0);
  const steps = 24;
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const t = startT + ((now - startT) * i) / steps;
    const later = krwIn(spentKrw(account.id, t, now + 1), bal.currency); // 잔액과 같은 통화로
    pts.push([t, bal.amount + later]);
  }
  const top = Math.max(...pts.map((p) => p[1]), toBalCur(Number(account.start) || 0, account.currency, bal.currency), 1);
  const W = 700;
  const H = 110;
  const x = (t) => ((t - startT) / (endT - startT)) * W;
  const y = (v) => H - 4 - (clamp(v, 0, top) / top) * (H - 10);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(p[0]).toFixed(1)} ${y(p[1]).toFixed(1)}`).join(" ");
  const area = `${line} L${x(now).toFixed(1)} ${H} L${x(startT).toFixed(1)} ${H}Z`;
  const projEnd = emptyT ? Math.min(emptyT, endT) : endT;
  const projVal = emptyT ? (projEnd >= emptyT ? 0 : bal.amount * (1 - (projEnd - now) / (emptyT - now))) : bal.amount;
  const svg = `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id="akbFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--akb-pen)" stop-opacity=".14"/><stop offset="1" stop-color="var(--akb-pen)" stop-opacity="0"/></linearGradient></defs>
    <line x1="0" y1="${H - 1}" x2="${W}" y2="${H - 1}" stroke="var(--akb-hair)" vector-effect="non-scaling-stroke"/>
    <path d="${area}" fill="url(#akbFill)"/>
    <path d="${line}" fill="none" stroke="var(--akb-pen)" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
    <path d="M${x(now).toFixed(1)} ${y(bal.amount).toFixed(1)} L${x(projEnd).toFixed(1)} ${y(projVal).toFixed(1)}" fill="none" stroke="var(--akb-pen)" stroke-width="1.6" stroke-dasharray="5 5" vector-effect="non-scaling-stroke"/>
    ${expiryT && expiryT <= endT ? `<line x1="${x(expiryT).toFixed(1)}" y1="0" x2="${x(expiryT).toFixed(1)}" y2="${H}" stroke="var(--akb-warn)" stroke-width="1.6" vector-effect="non-scaling-stroke"/>` : ""}
  </svg>`;
  const wrap = h("div.akb-burn");
  wrap.innerHTML = svg;
  wrap.append(h("i.akb-now", { style: { left: `${(x(now) / W) * 100}%`, top: `${y(bal.amount) - 5}px` } }));
  const foot = h("div.akb-burn-foot");
  const nowPct = (x(now) / W) * 100;
  if (nowPct > 24) foot.append(h("span", { style: { left: "0" } }, dateText(startT)));
  foot.append(h("span", { style: { left: `${nowPct}%`, transform: nowPct > 8 ? "translateX(-50%)" : "none" } }, "오늘"));
  if (expiryT && expiryT <= endT) foot.append(h("span", { style: { right: "0" } }, `${dateText(expiryT)} 만료`));
  wrap.append(foot);
  let note;
  if (spent) note = "잔액을 다 썼어요.";
  else if (emptyT) {
    const daysLeft = Math.max(0, Math.round((emptyT - now) / 86400000));
    note = `지금 속도면 ${dateText(emptyT)}쯤 다 써요 (${daysLeft}일).`;
    if (expiryT) {
      const gap = Math.round((expiryT - emptyT) / 86400000);
      note += gap > 0 ? ` 만료보다 ${gap}일 빨라요.` : ` 이 속도면 만료일(${dateText(expiryT)})까지 다 못 쓰고 약 ${Math.abs(gap)}일 치가 남아요.`;
    }
  } else note = "최근 7일 동안 쓴 돈이 없어서 언제 바닥날지 아직 몰라요.";
  if (!spent && expiryT && expiryT > now) note += ` 만료까지 D-${Math.ceil((expiryT - now) / 86400000)}.`;
  wrap.append(h("p.akb-burn-note", null, note));
  return wrap;
}

/* ───── 가계부 탭 ───── */

function monthRange(key = monthKey()) {
  const from = dayStart(`${key}-01`);
  const [y, m] = key.split("-").map(Number);
  return [from, new Date(y, m, 1).getTime()];
}

function statsRow(acctId) {
  const today = dayStart(dayKey());
  const [from] = monthRange();
  const todayEntries = state.log.filter((e) => e[E.t] >= today && (!acctId || e[E.acct] === acctId));
  const monthEntries = state.log.filter((e) => e[E.t] >= from && (!acctId || e[E.acct] === acctId));
  const saved = monthEntries.reduce((n, e) => n + savedKrw(e), 0);
  const todayKrw = spentKrw(acctId, today, Date.now() + 1);
  const monthKrw = spentKrw(acctId, from, Date.now() + 1);
  return h(
    "div.akb-stats",
    null,
    h("div", null, h("p", null, "오늘"), h("strong", null, won(todayKrw)), h("small", null, `${usd(todayKrw / state.cfg.fx.usd)}, ${todayEntries.length}번 호출`)),
    h("div", null, h("p", null, "이번 달"), h("strong", null, won(monthKrw)), h("small", null, usd(monthKrw / state.cfg.fx.usd))),
    h("div", null, h("p", null, "캐시로 아낀 돈"), h("strong.akb-green", null, won(saved)), h("small", null, "이번 달")),
  );
}

function budgetBar(acctId) {
  const limit = Number(state.cfg.budget.month) || 0;
  if (!limit || acctId) return null;
  const [from, to] = monthRange();
  const spent = spentKrw(null, from, Date.now() + 1);
  const daysPassed = Math.max(1, (Date.now() - from) / 86400000);
  const rest = Math.max(0, (to - Date.now()) / 86400000);
  const projected = (spent / daysPassed) * rest;
  const m = new Date().getMonth() + 1;
  return h(
    "div.akb-budget",
    null,
    h("div.akb-budget-top", null, h("span", null, `${m}월 한도 ${won(limit)}`), h("span", null, h("b", null, won(spent)), spent > limit ? ` 썼어요, ${won(spent - limit)} 넘었어요` : ` 썼어요, ${won(limit - spent)} 남음`)),
    h(
      "div.akb-budget-bar" + (spent > limit ? ".is-over" : ""),
      null,
      h("i", { style: { width: `${clamp((spent / limit) * 100, 0, 100)}%` } }),
      h("u", { style: { width: `${clamp((projected / limit) * 100, 0, 100 - clamp((spent / limit) * 100, 0, 100))}%` } }),
    ),
    h("p.akb-hint", null, "빗금은 지금 속도로 이달 말까지 더 쓸 돈이에요"),
  );
}

function kindSplit(acctId) {
  const [from] = monthRange();
  const sums = {};
  let total = 0;
  for (const e of state.log) {
    if (e[E.t] < from || e[E.usd] < 0 || (acctId && e[E.acct] !== acctId)) continue;
    sums[kindOf(e)] = (sums[kindOf(e)] || 0) + e[E.krw];
    total += e[E.krw];
  }
  if (total <= 0) return null;
  const bar = h("div.akb-split-bar");
  const keys = h("div.akb-split-keys");
  for (const [kind, meta] of Object.entries(KIND)) {
    if (!sums[kind]) continue;
    const pct = (sums[kind] / total) * 100;
    bar.append(h("i", { style: { width: `${pct}%`, background: meta.color } }));
    keys.append(h("span", null, h("i", { style: { background: meta.color } }), `${kind === "chat" ? "채팅 답장" : meta.label} ${Math.round(pct)}%`));
  }
  return h("div.akb-split", null, bar, keys);
}

function chatRanking(acctId) {
  const [from] = monthRange();
  const sums = new Map();
  for (const e of state.log) {
    if (e[E.t] < from || !e[E.chat] || e[E.usd] < 0 || (acctId && e[E.acct] !== acctId)) continue;
    sums.set(e[E.chat], (sums.get(e[E.chat]) || 0) + e[E.krw]);
  }
  const rows = [...sums.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  if (!rows.length) return null;
  const max = rows[0][1] || 1;
  const box = h("div.akb-rank", null, h("p.akb-sec-h", null, h("b", null, "이번 달 채팅방 순위")));
  rows.forEach(([chat, krw], i) => {
    box.append(h("div.akb-rank-row", null, h("span.akb-rank-n", null, String(i + 1)), h("span.akb-rank-name", null, chatName(chat)), h("span.akb-rank-bar", null, h("i", { style: { width: `${(krw / max) * 100}%` } })), h("b", null, won(krw))));
  });
  return box;
}

function entryRow(e) {
  const kind = kindOf(e);
  const meta = KIND[kind];
  const account = acctById(e[E.acct]);
  let title = e[E.label] || meta.label;
  if (kind === "chat") title = chatName(e[E.chat]);
  const sub = [];
  if (kind !== "memory" && kind !== "chat" && e[E.label]) sub.push(meta.label);
  sub.push(`${shortModel(e[E.model])} ${tokensText(e)}${tierNote(e)}`);
  const parts = [h("span", null, sub.join(", "))];
  if (kind === "chat" && e[E.inp] > 2000) {
    if (e[E.cache] > 0) parts.push(h("span.akb-hit", null, `, 캐시 ${num(e[E.cache])}`));
    else if (account && priceFor(account, e[E.model], e[E.t])?.cache !== undefined) parts.push(h("span.akb-miss", null, `, ${MISS_WORD}`));
  }
  if (!account) parts.push(h("span.akb-miss", null, ", 계좌 없음"));
  else if (e[E.usd] < 0) parts.push(h("span.akb-miss", null, ", 단가 없음"));
  const clickable = kind === "chat" && e[E.msg];
  const row = h(
    clickable ? "button.akb-row.is-click" : "div.akb-row",
    clickable ? { type: "button", onClick: () => openReceipt(e[E.msg], e[E.chat]) } : null,
    h("span.akb-rowic", { style: { color: meta.color, background: `color-mix(in srgb, ${meta.color} 12%, white)` } }, icon(meta.icon, 17)),
    h("span.akb-row-t", null, h("b", null, title), h("small", null, timeText(e[E.t]), " · ", ...parts)),
    h("span.akb-row-m", null, h("b", null, e[E.usd] < 0 ? "—" : won(e[E.krw])), h("small", null, e[E.usd] < 0 ? "" : usd(e[E.usd]))),
  );
  return row;
}

// 한 턴 = 한 줄. 누르면 그 답장의 영수증.
function turnTags(g) {
  const count = (kind) => g.entries.filter((e) => kindOf(e) === kind);
  const tags = [h("span.akb-tag.is-chat", null, "답장")];
  if (count("art").length) tags.push(h("span.akb-tag.is-art", null, "삽화"));
  const agents = count("agent").reduce((n, e) => n + Math.max(1, String(e[E.label] || "").split(", ").filter(Boolean).length), 0);
  if (agents) tags.push(h("span.akb-tag.is-agent", null, `에이전트 ${agents}개`));
  const mems = count("memory");
  if (mems.length) tags.push(h("span.akb-tag.is-memory", null, `기억서재 ${mems.reduce((n, e) => n + (e[E.x]?.calls || 1), 0)}번`));
  const tiered = g.entries.find((e) => e[E.x]?.tier);
  if (tiered) tags.push(h("span.akb-tag.is-tier", null, TIER_LABEL[tiered[E.x].tier]));
  const exts = count("ext");
  if (exts.length) tags.push(h("span.akb-tag.is-ext", null, `다른 확장 ${exts.length}번`));
  return tags;
}

function amountCell(g) {
  const allUnpriced = g.unpriced && g.unpriced === g.entries.length;
  if (allUnpriced) {
    const e = g.entries.find((x) => x[E.usd] < 0);
    return h(
      "span.akb-row-m",
      null,
      h("b.akb-bad", null, "단가 없음"),
      h("button.akb-mini-link", { type: "button", onClick: (event) => (event.stopPropagation(), writePrice(e[E.acct], e[E.model])) }, "단가 적기"),
    );
  }
  const { level } = turnLevel(g);
  const dollars = g.entries.reduce((n, e) => n + (e[E.usd] > 0 ? e[E.usd] : 0), 0);
  return h(
    "span.akb-row-m",
    null,
    h("b", null, h("i.akb-lv", { style: { background: LEVEL_COLOR[level] } }), won(g.krw)),
    g.unpriced ? h("small.akb-bad", null, "일부 단가 없음") : h("small", null, usd(dollars)),
  );
}

function turnRow(g) {
  const main = g.main;
  return h(
    "button.akb-row.is-click.is-turn",
    { type: "button", onClick: () => openReceipt(main[E.msg], main[E.chat], main[E.key]) },
    h("span.akb-rowic", { style: { color: KIND.chat.color, background: `color-mix(in srgb, ${KIND.chat.color} 12%, white)` } }, icon("chat", 17)),
    h("span.akb-row-t", null, h("b", null, chatName(g.chat)), h("small", null, `${timeText(main[E.t])} · ${shortModel(main[E.model])}`), h("span.akb-tags", null, ...turnTags(g))),
    amountCell(g),
  );
}

function looseRow(dayK, entries) {
  const open = ui.looseOpen?.has(dayK);
  const krw = entries.reduce((n, e) => n + (e[E.usd] < 0 ? 0 : e[E.krw]), 0);
  const unpriced = entries.some((e) => e[E.usd] < 0);
  const head = h(
    "button.akb-row.is-click.is-loose",
    {
      type: "button",
      "aria-expanded": open ? "true" : "false",
      onClick: () => {
        ui.looseOpen ||= new Set();
        if (open) ui.looseOpen.delete(dayK);
        else ui.looseOpen.add(dayK);
        renderPanel();
      },
    },
    h("span.akb-rowic.is-loose", null, icon("dots", 17)),
    h("span.akb-row-t", null, h("b", null, "답장 밖에서 쓴 돈"), h("small", null, `어느 답장에도 안 묶인 호출 · ${entries.length}번`)),
    h("span.akb-row-m", null, h("b", null, won(krw)), unpriced ? h("small.akb-bad", null, "일부 단가 없음") : h("small", null, open ? "접기" : "펼치기")),
  );
  if (!open) return [head];
  return [head, h("div.akb-loose", null, ...entries.sort((a, b) => b[E.t] - a[E.t]).slice(0, 60).map(entryRow))];
}

function fixRow(fix) {
  const diff = fix.actual - fix.calc;
  const account = acctById(fix.acct);
  return h(
    "div.akb-row",
    null,
    h("span.akb-rowic.is-fix", null, icon("pen", 17)),
    h("span.akb-row-t", null, h("b", null, fix.name ? `${fix.name} 잔액 수정` : "잔액 수정"), h("small", null, `${timeText(fix.t)} · 계산 ${money(fix.calc, account?.currency)}, 실제 ${money(fix.actual, account?.currency)}`)),
    h("span.akb-row-m", null, h("b.akb-muted", null, `${diff >= 0 ? "+" : "−"}${money(Math.abs(diff), account?.currency)}`), h("small", null, account?.name || "")),
  );
}

function ledgerView(account) {
  const acctId = account?.id || null;
  const box = h("div.akb-ledger");
  box.append(statsRow(acctId));
  const budget = budgetBar(acctId);
  if (budget) box.append(budget);
  const split = kindSplit(acctId);
  if (split) box.append(split);
  const rank = chatRanking(acctId);
  if (rank) box.append(rank);

  const entries = state.log.filter((e) => !acctId || e[E.acct] === acctId);
  const fixes = state.fixes.filter((f) => !acctId || f.acct === acctId);
  const days = new Map();
  const add = (k, item) => {
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(item);
  };
  const { groups, loose } = turnGroups(entries);
  for (const g of groups) add(dayKey(g.t), { t: g.t, node: () => turnRow(g), krw: g.krw });
  const looseByDay = new Map();
  for (const e of loose) {
    const k = dayKey(e[E.t]);
    if (!looseByDay.has(k)) looseByDay.set(k, []);
    looseByDay.get(k).push(e);
  }
  for (const [k, list] of looseByDay) add(k, { t: Math.max(...list.map((e) => e[E.t])), node: () => looseRow(k, list), krw: list.reduce((n, e) => n + (e[E.usd] < 0 ? 0 : e[E.krw]), 0) });
  for (const f of fixes) {
    const k = dayKey(f.t);
    if (!days.has(k)) days.set(k, []);
    days.get(k).push({ t: f.t, node: () => fixRow(f), krw: 0 });
  }
  const keys = [...days.keys()].sort().reverse();
  if (!keys.length) {
    box.append(h("p.akb-empty", null, "아직 기록이 없어요. 채팅을 하면 여기에 쌓여요."));
    return box;
  }
  const shown = keys.slice(0, ui.pages * 7);
  const todayKey = dayKey();
  const yesterday = dayKey(Date.now() - 86400000);
  for (const k of shown) {
    const items = days.get(k).sort((a, b) => b.t - a.t);
    const total = items.reduce((n, i) => n + i.krw, 0);
    const label = k === todayKey ? `오늘, ${dateText(dayStart(k))}` : k === yesterday ? `어제, ${dateText(dayStart(k))}` : dateText(dayStart(k), true);
    box.append(h("div.akb-day-h", null, h("span", null, label), h("span", null, won(total))));
    const list = h("div.akb-rows");
    for (const item of items.slice(0, 80)) list.append(...[item.node()].flat());
    if (items.length > 80) list.append(h("p.akb-hint", null, `이 날 기록 ${items.length - 80}개 더 있음`));
    box.append(list);
  }
  if (keys.length > shown.length)
    box.append(
      h(
        "button.akb-more",
        {
          type: "button",
          onClick: () => {
            ui.pages += 1;
            renderPanel();
          },
        },
        "이전 기록 더 보기",
      ),
    );
  box.append(h("p.akb-foot", null, "채팅, 에이전트, 다른 확장, 기억서재의 토큰 수에 그때의 단가와 환율을 곱해 계산해요. 브라우저를 닫아 둔 동안 서버에서만 돈 호출은 빠질 수 있으니, 가끔 잔액 수정으로 맞춰 주세요."));
  return box;
}

/* ───── 달력 탭 ───── */

function dayTotals(acctId, key) {
  const [y, m] = key.split("-").map(Number);
  const count = new Date(y, m, 0).getDate();
  const out = [];
  for (let d = 1; d <= count; d++) {
    const k = `${key}-${pad2(d)}`;
    const from = dayStart(k);
    const to = nextDayStart(k);
    let krw = 0;
    let inp = 0;
    let cached = 0;
    for (const e of state.log) {
      if (e[E.t] < from || e[E.t] >= to || (acctId && e[E.acct] !== acctId)) continue;
      if (e[E.usd] >= 0) krw += e[E.krw];
      if (e[E.kind] === "chat") {
        inp += e[E.inp];
        cached += e[E.cache];
      }
    }
    for (const [id, row] of Object.entries(state.days[k] || {})) if (!acctId || id === acctId) krw += row[0];
    out.push({ k, d, krw, cachePct: inp > 0 ? Math.round((cached / inp) * 100) : null });
  }
  return out;
}

function calendarView(account) {
  const acctId = account?.id || null;
  const key = ui.month;
  const [y, m] = key.split("-").map(Number);
  const days = dayTotals(acctId, key);
  const total = days.reduce((n, d) => n + d.krw, 0);
  const max = Math.max(...days.map((d) => d.krw), 1);
  const dayLimit = Number(state.cfg.budget.day) || 0;
  const shift = (delta) => {
    const d = new Date(y, m - 1 + delta, 1);
    ui.month = monthKey(d.getTime());
    ui.day = null;
    renderPanel();
  };
  const box = h("div.akb-cal");
  box.append(
    h(
      "div.akb-cal-top",
      null,
      h("h3", null, `${y}년 ${m}월`),
      h("p", null, "합계 ", h("b", null, won(total)), `, ${usd(total / state.cfg.fx.usd)}`),
      h("div.akb-cal-nav", null, h("button", { type: "button", "aria-label": "이전 달", onClick: () => shift(-1) }, icon("left", 16)), h("button", { type: "button", "aria-label": "다음 달", onClick: () => shift(1) }, icon("right", 16))),
    ),
  );
  const grid = h("div.akb-grid");
  WEEK.forEach((w, i) => grid.append(h("div.akb-wk" + (i === 0 ? ".is-sun" : ""), null, w)));
  const first = new Date(y, m - 1, 1).getDay();
  for (let i = 0; i < first; i++) grid.append(h("div.akb-d.is-pad"));
  const todayK = dayKey();
  for (const d of days) {
    const level = d.krw <= 0 ? 0 : d.krw / max < 0.25 ? 1 : d.krw / max < 0.5 ? 2 : d.krw / max < 0.8 ? 3 : 4;
    const cls = [`h${level}`];
    if (d.k === todayK) cls.push("is-today");
    if (ui.day === d.k) cls.push("is-sel");
    if (dayLimit && d.krw > dayLimit) cls.push("is-over");
    grid.append(
      h(
        `button.akb-d.${cls.join(".")}`,
        {
          type: "button",
          onClick: () => {
            ui.day = ui.day === d.k ? null : d.k;
            renderPanel();
          },
        },
        h("span.akb-n", null, String(d.d)),
        d.cachePct !== null ? h("span.akb-c" + (d.cachePct < 50 ? ".is-low" : ""), null, `캐시 ${d.cachePct}%`) : null,
        h("span.akb-v", null, d.krw > 0 ? h("span", null, num(d.krw), h("span.akb-u", null, "원")) : "—"),
      ),
    );
  }
  box.append(grid);
  box.append(
    h(
      "div.akb-legend",
      null,
      dayLimit ? h("span.akb-legend-over", null, h("i"), `하루 한도(${won(dayLimit)})를 넘은 날`) : null,
      h("span.akb-legend-heat", null, "적게 ", h("i.h1"), h("i.h2"), h("i.h3"), h("i.h4"), " 많이"),
    ),
  );
  if (ui.day) box.append(dayDetail(acctId, ui.day));
  return box;
}

function dayDetail(acctId, key) {
  const from = dayStart(key);
  const to = nextDayStart(key);
  const entries = state.log.filter((e) => e[E.t] >= from && e[E.t] < to && (!acctId || e[E.acct] === acctId));
  // 날짜별 합계로 줄여 둔 몫(달력 칸에도 들어가 있다)
  let packed = 0;
  let packedSaved = 0;
  for (const [id, row] of Object.entries(state.days[key] || {})) {
    if (acctId && id !== acctId) continue;
    packed += Number(row[0]) || 0;
    packedSaved += Number(row[3]) || 0;
  }
  const total = entries.reduce((n, e) => n + (e[E.usd] < 0 ? 0 : e[E.krw]), 0) + packed;
  const byChat = new Map();
  const byKind = {};
  let saved = packedSaved;
  for (const e of entries) {
    const krw = e[E.usd] < 0 ? 0 : e[E.krw];
    saved += savedKrw(e);
    if (e[E.kind] === "chat") byChat.set(e[E.chat], (byChat.get(e[E.chat]) || 0) + krw);
    else byKind[kindOf(e)] = (byKind[kindOf(e)] || 0) + krw;
  }
  const box = h("div.akb-dd");
  box.append(h("div.akb-dd-top", null, h("h4", null, dateText(from, true)), h("strong", null, won(total), h("small", null, usd(total / state.cfg.fx.usd)))));
  const list = h("ul");
  for (const [chat, krw] of [...byChat.entries()].sort((a, b) => b[1] - a[1])) list.append(h("li", null, h("span", null, chatName(chat)), h("b", null, won(krw))));
  for (const [kind, krw] of Object.entries(byKind)) list.append(h("li", null, h("span", null, KIND[kind].label), h("b", null, won(krw))));
  if (packed > 0) list.append(h("li", null, h("span", null, "오래된 날이라 합계만 남아 있어요"), h("b", null, won(packed))));
  list.append(h("li", null, h("span", null, "캐시로 아낀 돈"), h("b.akb-green", null, won(saved))));
  if (!entries.length && !packed) list.append(h("li", null, h("span", null, "이 날은 기록이 없어요"), h("b", null, "")));
  box.append(list);
  return box;
}

/* ───── 코파일럿 ───── */

function copilotHero(account) {
  const hero = h("div.akb-hero");
  const a = account.auto;
  hero.append(
    h(
      "div.akb-hero-top",
      null,
      h("span.akb-synced" + (a?.error ? ".is-bad" : ""), null, h("i"), a?.error ? "확인 못 함" : `${agoText(a?.at)} 확인`),
      h("button.akb-linkbtn", { type: "button", onClick: () => refreshBalances(true).then(renderPanel) }, icon("refresh", 14), "다시 확인"),
    ),
  );
  const allowance = Number(account.copilot?.allowance) || 0;
  if (!a || a.used === undefined) {
    hero.append(h("div.akb-amount.is-empty", null, "—"), h("p.akb-sub", null, a?.error || "설정에서 깃허브 아이디와 토큰을 넣어 주세요"));
    return hero;
  }
  const left = Math.max(0, allowance - a.used);
  hero.append(h("div.akb-amount", null, `${num(left)}번`, h("span", null, `/ ${num(allowance)}번`)), h("p.akb-sub", null, "이번 달 프리미엄 요청이 이만큼 남았어요"));
  const pct = allowance ? clamp((a.used / allowance) * 100, 0, 100) : 0;
  hero.append(h("div.akb-meter", null, h("i", { style: { width: `${pct}%` } })), h("div.akb-meter-k", null, h("span", null, `${num(a.used)}번 씀`), h("span", null, `${num(left)}번 남음`)));
  const now = new Date();
  const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  const daysLeft = Math.ceil((reset.getTime() - Date.now()) / 86400000);
  hero.append(h("p.akb-burn-note", null, h("b", null, `${reset.getMonth() + 1}월 ${reset.getDate()}일 ${WEEK[reset.getDay()]}요일 ${reset.getHours() < 12 ? "오전" : "오후"} ${reset.getHours() % 12 || 12}시`), `에 다시 채워져요. ${daysLeft}일 남았어요.`));
  return hero;
}

function copilotLedger(account) {
  const box = h("div.akb-ledger");
  const daily = account.copilotDays || {};
  const keys = Object.keys(daily).sort().slice(-7);
  if (keys.length) {
    const max = Math.max(...keys.map((k) => daily[k]), 1);
    const bars = h("div.akb-weekbars");
    const today = new Date();
    const todayK = `${today.getUTCFullYear()}-${pad2(today.getUTCMonth() + 1)}-${pad2(today.getUTCDate())}`;
    for (const k of keys)
      bars.append(h("div" + (k === todayK ? ".is-today" : ""), null, h("u", null, String(daily[k])), h("i", { style: { height: `${Math.max(4, (daily[k] / max) * 100)}%` } }), h("em", null, k === todayK ? "오늘" : `${Number(k.slice(5, 7))}/${Number(k.slice(8))}`)));
    box.append(h("p.akb-sec-h", null, h("b", null, "최근 7일")), bars);
  }
  const models = account.auto?.models || {};
  const rows = Object.entries(models).sort((a, b) => b[1] - a[1]);
  if (rows.length) {
    box.append(h("p.akb-sec-h", null, h("b", null, "모델별 (이번 달)")));
    const list = h("div.akb-rows");
    for (const [model, count] of rows) list.append(h("div.akb-row", null, h("span.akb-rowic", null, icon("agent", 17)), h("span.akb-row-t", null, h("b", null, model)), h("span.akb-row-m", null, h("b", null, `${num(count)}번`))));
    box.append(list);
  }
  if (!keys.length && !rows.length) box.append(h("p.akb-empty", null, "아직 확인한 기록이 없어요."));
  box.append(h("p.akb-foot", null, "코파일럿은 돈이 아니라 요청 횟수라서, 다른 계좌의 지출 합계에는 들어가지 않아요."));
  return box;
}

function copilotCalendar(account) {
  return h("div.akb-ledger", null, h("p.akb-empty", null, "코파일럿은 깃허브가 알려 주는 최근 7일 기록만 볼 수 있어요. 「가계부」 탭에서 확인해 주세요."));
}
/* ───── 설정 탭 ───── */

function field(label, hint, control) {
  return h("div.akb-field", null, h("label", null, label, hint ? h("small", null, hint) : null), control);
}

function chips(options, value, onPick) {
  const box = h("span.akb-chips");
  for (const [id, label] of options)
    box.append(
      h(
        "button" + (value === id ? ".is-on" : ""),
        {
          type: "button",
          onClick: () => onPick(id),
        },
        label,
      ),
    );
  return box;
}

// 숫자 칸 글을 읽는다. 쉼표·빈칸은 떼고 읽는다("50,000" → 50000). 비었으면 null, 숫자가 아니면 NaN.
function parseNum(text) {
  const t = String(text ?? "").replace(/[,\s]/g, "");
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
}

// clearable: 비우면 0(안 씀)으로. 아니면 비우거나 잘못 적었을 때 원래 값으로 돌려놓는다. min 보다 작은 값도 받지 않는다.
function numberInput(value, onChange, unit, { placeholder = "", min = 0, clearable = false } = {}) {
  const shown = (v) => (v || v === 0 ? String(v) : "");
  let last = value;
  // 쉼표를 받으려고 글자 칸으로 둔다(숫자 칸은 쉼표가 들어가면 값이 비어 버린다)
  const input = h("input", { type: "text", inputmode: "decimal", value: shown(value), placeholder, autocomplete: "off" });
  input.addEventListener("change", () => {
    const v = parseNum(input.value);
    if (v === null && clearable) {
      last = 0;
      input.value = "";
      return onChange(0);
    }
    if (v === null || Number.isNaN(v) || (min !== null && v < min)) {
      input.value = shown(last); // 받지 않고 원래 값으로
      return;
    }
    last = v;
    onChange(v);
  });
  return h("span.akb-inp", null, input, unit ? h("em", null, unit) : null);
}

function textInput(value, onChange, { type = "text", placeholder = "" } = {}) {
  const input = h("input", { type, value: value || "", placeholder, autocomplete: "off", spellcheck: "false" });
  input.addEventListener("change", () => onChange(input.value.trim()));
  return h("span.akb-inp.is-left", null, input);
}

function switchBox(on, onChange) {
  return h("button.akb-switch" + (on ? ".is-on" : ""), { type: "button", role: "switch", "aria-checked": String(on), onClick: () => onChange(!on) });
}

function saveCfg() {
  markDirty("cfg");
  notifyChange();
}

function commonSettings() {
  const cfg = state.cfg;
  const box = h("div.akb-settings");
  const fx = cfg.fx;
  const rates = h(
    "div.akb-rates",
    null,
    h("div", null, h("span", null, "1달러"), fx.mode === "auto" ? h("b", null, won(fx.usd)) : numberInput(fx.usd, (v) => ((fx.usd = v || fx.usd), saveCfg()), "원")),
    h("div", null, h("span", null, "1위안 (딥시크)"), fx.mode === "auto" ? h("b", null, won(fx.cny)) : numberInput(fx.cny, (v) => ((fx.cny = v || fx.cny), saveCfg()), "원")),
  );
  box.append(
    h(
      "section.akb-sec",
      null,
      h("h3", null, "환율"),
      field("환율", fx.mode === "auto" ? "자동이면 하루에 몇 번 새로 받아와요" : "직접 적은 값으로 계산해요", chips([["auto", "자동"], ["manual", "직접 적기"]], fx.mode, (v) => ((fx.mode = v), saveCfg(), v === "auto" && refreshFx(true).then(renderPanel), renderPanel()))),
      rates,
      fx.mode === "auto"
        ? h(
            "div.akb-meta",
            null,
            h("span", null, fx.error ? fx.error : fx.at ? `${dateText(fx.at)} ${timeText(fx.at)}에 받아옴` : "아직 받아오지 않았어요"),
            h("button.akb-linkbtn", { type: "button", onClick: () => refreshFx(true).then(renderPanel) }, "지금 다시 받기"),
          )
        : null,
      h("p.akb-hint", null, "기록 한 줄마다 그때의 환율로 원화를 적어 둬서, 환율이 바뀌어도 지난 금액은 그대로예요. 실제 결제 환율과는 조금 다를 수 있어요."),
    ),
  );
  box.append(
    h(
      "section.akb-sec",
      null,
      h("h3", null, "예산과 알림"),
      field("한 달 한도", "가계부 위에 막대로 보여요. 0이면 안 써요", numberInput(cfg.budget.month, (v) => ((cfg.budget.month = v), saveCfg()), "원", { clearable: true })),
      field("하루 한도", "넘은 날은 달력에 빨간 테두리가 생겨요", numberInput(cfg.budget.day, (v) => ((cfg.budget.day = v), saveCfg()), "원", { clearable: true })),
      field("잔액이 이만큼 남으면 알려 주기", "처음 받은 크레딧을 적은 계좌만 알려요", numberInput(cfg.alertPct, (v) => ((cfg.alertPct = clamp(v, 0, 100)), saveCfg()), "%", { clearable: true })),
    ),
  );
  box.append(
    h(
      "section.akb-sec",
      null,
      h("h3", null, "보기"),
      field("메뉴줄에 지갑 아이콘 두기", "마우스를 올리면 남은 금액이 보여요", switchBox(cfg.menubar !== false, (v) => ((cfg.menubar = v), saveCfg(), renderPanel(), syncMenubar()))),
      field(
        "나머지 연결은 이 계좌로",
        "주소로 계좌를 못 찾은 연결(프록시 등)의 비용이 이 계좌에서 빠져요",
        (() => {
          const select = h("select", null, h("option", { value: "" }, "안 넣음"), ...cfg.accounts.filter((a) => a.type !== "copilot").map((a) => h("option", { value: a.id, selected: cfg.rest === a.id }, a.name)));
          select.addEventListener("change", () => {
            cfg.rest = select.value || null;
            saveCfg();
          });
          return h("span.akb-inp.is-left", null, select);
        })(),
      ),
    ),
  );
  box.append(
    h(
      "section.akb-sec",
      null,
      h("h3", null, "기록"),
      h(
        "div.akb-textbtns",
        null,
        h("button", { type: "button", onClick: exportBackup }, "백업 파일로 저장"),
        h("button", { type: "button", onClick: importBackup }, "백업 불러오기"),
        h("button.is-danger", { type: "button", onClick: clearAll }, "기록 모두 지우기"),
      ),
      h("p.akb-hint", null, `단가 기준일 ${PRICE_DATE}. API 가계부 ${AKB_VERSION}`),
    ),
  );
  return box;
}

function matchedConnections(account) {
  const list = cache.connections || [];
  return list.filter((c) => c.provider !== "image_generation" && accountForConnection(c) === account.id);
}

/* ───── 마리나라 연결 묶음 칸 ───── */
function groupSection(account) {
  const sec = h("section.akb-sec", null, h("h3", null, "이 계좌에 묶을 마리나라 연결"), h("p.akb-hint", null, "마리나라의 연결(같은 키를 쓰는 모델 묶음)을 골라요. 고른 묶음 안의 모델은 채팅·에이전트·삽화·기억서재 어디에 쓰여도 이 계좌에서 빠져요."));
  if (!cache.groups && !groupSection.asked) (groupSection.asked = true), marinaraGroups().then(() => softRender());
  if (!cache.connections && !groupSection.askedC) (groupSection.askedC = true), connections().then(() => softRender());
  const groups = cache.groups || [];
  if (!groups.length) sec.append(h("p.akb-hint", null, cache.groups ? "마리나라에 등록된 연결 묶음이 아직 없어요." : "마리나라 연결 목록을 읽는 중…"));
  for (const g of groups) {
    const on = (account.groups || []).includes(g.id);
    const owner = groupOwner(g.id);
    const models = [...new Set((cache.connections || []).filter((c) => c.accountId === g.id).map((c) => c.model || c.name).filter(Boolean))];
    const note = on
      ? g.balanceSource
        ? "잔액은 마리나라가 확인해 줘요"
        : account.mode === "manual"
          ? "잔액은 직접 적어요"
          : ""
      : owner
        ? `지금 「${owner.name}」 계좌에 묶여 있어요`
        : "아직 어느 계좌에도 안 묶였어요";
    sec.append(
      h(
        "button.akb-grp" + (on ? ".is-on" : ""),
        { type: "button", "aria-pressed": on ? "true" : "false", onClick: () => (setGroupOwner(g.id, account.id, !on), renderPanel()) },
        h("span.akb-grp-top", null, h("i.akb-ck", null, on ? icon("check", 12) : null), h("b", null, g.name || g.provider), h("small", null, absHost(g.baseUrl || "") || g.provider || ""), g.apiKeyLast4 ? h("em.akb-key", null, `키 …${g.apiKeyLast4}`) : null),
        models.length ? h("span.akb-grp-models", null, ...models.slice(0, 12).map((m) => h("span", null, m))) : null,
        note ? h("small.akb-grp-note" + (on && g.balanceSource ? ".is-ok" : ""), null, note) : null,
      ),
    );
  }
  const loose = matchedConnections(account).filter((c) => !c.accountId || !groupOwner(c.accountId));
  if (loose.length) sec.append(h("p.akb-hint", null, "묶음 밖에서 주소로 맞춘 연결:"), h("ul.akb-conns", null, ...loose.map((c) => h("li", null, h("b", null, c.name), h("small", null, c.model || c.provider)))));
  sec.append(field("묶음도 주소도 안 맞는 연결은 이 계좌로", "프록시를 거쳐 쓰는 연결 등", switchBox(state.cfg.rest === account.id, (v) => ((state.cfg.rest = v ? account.id : null), saveCfg(), renderPanel()))));
  return sec;
}

/* ───── 속도·가격 등급 칸 (오픈라우터·나노GPT) ───── */
function tierSection(account) {
  account.tier ||= { mode: "auto", flex: 50, priority: null };
  const tier = account.tier;
  const sec = h("section.akb-sec", null, h("h3", null, "속도·가격 등급 (Service Tier)"), h("p.akb-hint", null, "마리나라 생성 설정의 「Service Tier」(기본 / Flex / Priority)를 따라 단가를 바꿔서 계산해요."));
  sec.append(
    field("어느 등급으로 계산할까요?", tier.mode === "auto" ? "마리나라 연결·채팅방 설정을 읽어서 맞춰요" : "마리나라 설정과 상관없이 이 등급으로 계산해요", chips([["auto", "자동"], ["default", "기본"], ["flex", "Flex"], ["priority", "Priority"]], tier.mode || "auto", (v) => ((tier.mode = v), saveCfg(), renderPanel()))),
    field("Flex 단가", "보통 단가에 곱하는 비율 · 사이트 가격표를 보고 맞춰 주세요", numberInput(tier.flex ?? 50, (v) => ((tier.flex = v), saveCfg()), "%")),
    field("Priority 단가", "모르면 비워 두세요 (보통 단가로 계산)", numberInput(tier.priority, (v) => ((tier.priority = v || null), saveCfg()), "%", { clearable: true })),
  );
  if (tier.mode === "auto") {
    const flexed = matchedConnections(account).filter((c) => ["flex", "priority"].includes(storedParams(c.defaultParameters).serviceTier));
    sec.append(
      h(
        "p.akb-tiernow",
        null,
        flexed.length ? ["지금 마리나라 연결 설정: ", ...flexed.map((c, i) => [i ? ", " : "", h("b", null, `「${c.name}」 = ${TIER_LABEL[storedParams(c.defaultParameters).serviceTier]}`)]), ", 나머지는 기본. 채팅방에서 따로 정한 값이 있으면 그걸 먼저 따라요."] : "지금 마리나라 연결 설정은 모두 기본이에요. 채팅방에서 따로 정한 값이 있으면 그걸 따라요. 프리셋에서만 정한 값은 읽지 못해서, 그럴 땐 위에서 직접 골라 주세요.",
      ),
    );
  }
  return sec;
}

/* ───── 단가표: 실제 모델 이름 한 줄씩 ───── */
function modelsForAccount(account) {
  const names = new Set();
  for (const c of cache.connections || []) if (c.model && c.provider !== "image_generation" && accountForConnection(c) === account.id) names.add(normModel(c.model));
  for (const e of state.log) if (e[E.acct] === account.id && e[E.model]) names.add(normModel(e[E.model]));
  for (const r of account.prices || []) if ((r.exact || r.auto || r.draft) && r.match?.[0]) names.add(r.match[0]);
  return [...names].sort();
}
const exactRowOf = (account, m) => (account.prices || []).find((r) => (r.exact || r.auto || r.draft) && r.match?.[0] === m && r.region !== "regional") || null;
function priceSection(account) {
  const sec = h("section.akb-sec", null, h("h3", null, "단가 (100만 토큰당 달러)"));
  sec.append(
    h(
      "p.akb-hint",
      null,
      `이 계좌로 들어오는 모델이 실제 이름 그대로 한 줄씩 나와요. 처음 보는 모델은 오픈라우터 공개 가격표에서 찾아 자동으로 채우고, 직접 고친 값은 자동으로 덮어쓰지 않아요. 생각 토큰은 출력 단가로 계산해요.${account.type === "deepseek" ? " 딥시크는 평일 피크 시간(한국 시간 10–13시, 15–19시)에 두 배로 계산해요." : ""}`,
    ),
  );
  if (account.type === "vertex")
    sec.append(
      h(
        "div.akb-region",
        null,
        h("span", null, "버텍스 주소 종류", h("small", null, " · 지역 주소는 10% 비싸요")),
        chips([["global", "global"], ["regional", "지역 (us-central1 등)"]], account.region === "regional" ? "regional" : "global", (v) => ((account.region = v), saveCfg(), renderPanel())),
      ),
    );
  const src = state.cfg.priceSrc || {};
  sec.append(
    h(
      "div.akb-psrc",
      null,
      h("span", null, "가격 출처: ", h("b", null, "오픈라우터 공개 가격표"), src.at ? ` · ${dateText(src.at)} ${timeText(src.at)} 받음` : " · 아직 못 받음", src.error && !cache.orModels ? h("em.akb-bad", null, ` (못 받았어요: ${src.error})`) : null),
      h(
        "button.akb-linkbtn",
        {
          type: "button",
          onClick: async (event) => {
            event.currentTarget.textContent = "받는 중…";
            await autoPriceAll(true);
            renderPanel();
          },
        },
        "지금 다시 받기",
      ),
    ),
  );
  const table = h("table.akb-price", null, h("tr", null, h("th", null, "모델"), h("th", null, "입력"), h("th", null, "캐시"), h("th", null, "캐시 쓰기"), h("th", null, "출력"), h("th")));
  const models = modelsForAccount(account);
  if (!models.length) sec.append(h("p.akb-hint", null, "아직 이 계좌로 들어온 모델이 없어요. 위에서 마리나라 연결을 묶거나 아래에서 모델을 추가해 주세요."));
  for (const m of models) {
    const exact = exactRowOf(account, m);
    // 계산할 때와 똑같은 규칙으로, 이 모델 값으로 쓰이는 줄을 찾는다
    const pattern = exact ? null : matchRow(account, m);
    const shown = exact || pattern;
    const empty = !shown || exact?.draft;
    // 아직 단가가 없는 모델은 가격표에서 한 번 찾아본다 (새로 채웠을 때만 다시 그린다)
    if (!shown && !autoTried.has(`${account.id}|${m}`)) ensurePrice(account, m).then((r) => r === "added" && softRender(600));
    const kind = empty ? "none" : exact ? (exact.manual ? "man" : exact.auto ? "auto" : "own") : "base";
    const cell = (key) => {
      const before = empty ? "" : String(shown[key] ?? 0);
      const input = h("input", { type: "text", inputmode: "decimal", value: before, placeholder: empty ? "?" : "", autocomplete: "off" });
      if (exact) input.dataset.priceRow = exact.id;
      input.addEventListener("change", () => {
        const v = parseNum(input.value);
        // 비우거나 잘못 적거나 0보다 작으면 받지 않고 원래 값으로
        if (v === null || Number.isNaN(v) || v < 0) {
          input.value = before;
          return;
        }
        let row = exactRowOf(account, m);
        if (!row) {
          const from = matchRow(account, m);
          row = { id: uid(), label: m, match: [m], exact: true, in: from?.in || 0, cache: from?.cache || 0, cw: from?.cw || 0, out: from?.out || 0, ...(from?.peak ? { peak: from.peak } : {}), ...(from ? { manual: true, orig: { from: "base" } } : {}) };
          (account.prices ||= []).push(row);
        } else if (row.auto && !row.manual) {
          row.orig = { in: row.in, cache: row.cache, out: row.out, cw: row.cw };
          row.manual = true;
        }
        row[key] = v;
        if (row.draft && ["in", "out"].some((k) => Number(row[k]) > 0)) delete row.draft;
        account.missing = (account.missing || []).filter((x) => x !== m);
        saveCfg();
        repriceMissing(account.id);
      });
      return h("td", null, input);
    };
    const sharing = kind === "base" && pattern && (pattern.exact || pattern.auto);
    const tag = { none: ["is-none", "단가 없음"], man: ["is-man", "직접 고침"], auto: ["is-auto", "자동"], own: ["is-own", "직접 적음"], base: sharing ? ["is-base", "같이 씀"] : ["is-base", "기본값"] }[kind];
    const revert =
      kind === "man"
        ? h(
            "button.akb-mini-link",
            {
              type: "button",
              onClick: () => {
                const row = exactRowOf(account, m);
                if (row?.orig?.from === "base") account.prices = account.prices.filter((r) => r !== row);
                else if (row) {
                  Object.assign(row, row.orig || {});
                  delete row.manual;
                  delete row.orig;
                }
                saveCfg();
                autoPriceAll(true).then(renderPanel);
              },
            },
            "되돌리기",
          )
        : null;
    const borrowed = kind === "base" && pattern && (pattern.exact || pattern.auto) ? pattern.label : null;
    const note = { none: "가격표에 없어요. 적어 주세요", man: null, auto: "오픈라우터 가격표", own: "직접 추가한 모델", base: borrowed ? `「${borrowed}」 값을 같이 써요` : `기준일 ${PRICE_DATE}` }[kind];
    table.append(
      h(
        "tr" + (exact && ui.focusPrice === exact.id ? ".is-focus" : ""),
        { "data-row": exact?.id || "" },
        h("td", null, h("span", null, m), h("em.akb-ptag." + tag[0], null, tag[1]), h("small", null, revert || note)),
        cell("in"),
        cell("cache"),
        cell("cw"),
        cell("out"),
        h("td", null, exact && !exact.auto ? h("button.akb-del", { type: "button", "aria-label": "지우기", onClick: () => ((account.prices = account.prices.filter((p) => p !== exact)), saveCfg(), renderPanel()) }, icon("x", 13)) : null),
      ),
    );
  }
  sec.append(table);
  const addName = h("input", { placeholder: "모델 이름 그대로 (예: gemini-4-neon)" });
  sec.append(
    h(
      "div.akb-addrow",
      null,
      h("span.akb-inp.is-left", null, addName),
      h(
        "button.akb-linkbtn",
        {
          type: "button",
          onClick: () => {
            const m = normModel(addName.value);
            if (!m || exactRowOf(account, m)) return;
            (account.prices ||= []).push({ id: uid(), label: m, match: [m], exact: true, in: 0, cache: 0, out: 0, cw: 0, draft: true });
            saveCfg();
            renderPanel();
          },
        },
        icon("plus", 14),
        "모델 추가",
      ),
    ),
  );
  return sec;
}

function accountSettings(account) {
  const box = h("div.akb-settings");
  const type = TYPES[account.type];
  const set = (patch, rerender = true) => {
    Object.assign(account, patch);
    saveCfg();
    if (rerender) renderPanel();
  };
  // 키나 확인 방법을 바꾼 뒤 잔액을 새로 받는다(입력 중이면 다 쓴 뒤에 그린다)
  const refreshSoon = () => refreshBalances(true).then(() => softRender()).catch(() => {});
  const basic = h("section.akb-sec", null, h("h3", null, "계좌"));
  basic.append(field("계좌 이름", null, textInput(account.name, (v) => set({ name: v || type.label }))));
  if (type.auto && account.type !== "copilot")
    basic.append(
      field("잔액은 어떻게 알까요?", account.mode === "auto" ? "사이트에서 진짜 잔액을 받아와요" : "적어 둔 잔액에서 쓴 만큼 빼요", chips([["auto", "자동 확인"], ["manual", "직접 적기"]], account.mode, (v) => {
        const toAuto = v === "auto" && account.mode !== "auto";
        set({ mode: v });
        if (toAuto) refreshSoon(); // 자동 확인으로 바꾸면 바로 잔액을 받아 온다
      })),
    );
  if (account.type === "newapi") basic.append(field("사이트 주소", "마리나라 연결에 적은 주소와 같으면 그 연결의 비용이 이 계좌에서 빠져요", textInput(account.baseUrl, (v) => set({ baseUrl: v }), { placeholder: "https://api.example.com" })));
  if (account.type === "copilot") {
    basic.append(field("깃허브 아이디", null, textInput(account.copilot.user, (v) => ((account.copilot.user = v), saveCfg()))));
    basic.append(field("한 달에 쓸 수 있는 요청", "쓰는 요금제의 프리미엄 요청 수", numberInput(account.copilot.allowance, (v) => ((account.copilot.allowance = v), saveCfg()), "번")));
  }
  if (account.mode === "auto") {
    basic.append(
      field(
        account.type === "copilot" ? "깃허브 토큰" : account.type === "openrouter" ? "관리용 키(Management key)" : "API 키",
        account.type === "copilot"
          ? "Plan 읽기 권한만 준 토큰이면 돼요"
          : (cache.groups || []).some((g) => (account.groups || []).includes(g.id) && g.balanceSource)
            ? "묶은 마리나라 연결로 잔액을 확인하니 비워 둬도 돼요"
            : "이 마리나라 서버에만 저장되고 잔액 확인에만 써요",
        textInput(account.key, (v) => (set({ key: v, auto: null }), refreshSoon()), { type: "password", placeholder: account.key ? "저장됨" : "붙여 넣기" }),
      ),
    );
  }
  if (account.type !== "copilot") {
    if (account.mode === "manual") basic.append(field("통화", "콘솔에 보이는 단위", chips([["KRW", "원"], ["USD", "달러"]], account.currency, (v) => changeCurrency(account, v))));
    if (!isPool(account)) {
      basic.append(field("처음 받은 크레딧", "남은 비율과 알림의 기준이에요", numberInput(account.start, (v) => set({ start: v }, false), account.currency === "USD" ? "$" : account.currency === "CNY" ? "¥" : "원", { clearable: true })));
      const date = h("input", { type: "date", value: account.expiry || "" });
      date.addEventListener("change", () => set({ expiry: date.value }, false));
      basic.append(field("만료일", null, h("span.akb-inp.is-left", null, date)));
      if (account.mode === "manual")
        basic.append(
          monRow(account, account, "모니터링 뷰어용 json을 넣으면 빠진 사용을 알려 줘요 (선택)"),
          h("p.akb-hint.is-tight", null, "구글 모니터링(선택): 구글이 센 토큰과 가계부 기록을 매일 비교해서, 마리나라 화면을 닫아 둔 동안이나 같은 키를 쓰는 다른 프로그램에서 쓴 게 있으면 알려 줘요."),
        );
      if (account.mode === "manual")
        basic.append(h("button.akb-linkbtn.akb-addcredit", { type: "button", onClick: () => (addCredit(account), renderPanel(), syncMenubar()) }, icon("plus", 14), "크레딧 추가", h("span", null, "버텍스 계정 여러 개를 묶어 쓸 때")));
    }
  }
  box.append(basic);
  if (isPool(account)) box.append(creditSection(account));

  if (account.type !== "copilot") {
    box.append(groupSection(account));
    if (tierSupported(account)) box.append(tierSection(account));
    box.append(priceSection(account));
  }
  box.append(
    h(
      "section.akb-sec",
      null,
      h(
        "button.akb-danger",
        {
          type: "button",
          onClick: () => {
            if (!window.confirm(`「${account.name}」 계좌를 지울까요? 기록은 남지만 이 계좌 이름 없이 보여요.`)) return;
            state.cfg.accounts = state.cfg.accounts.filter((a) => a !== account);
            if (state.cfg.rest === account.id) state.cfg.rest = null;
            ui.acct = "all";
            saveCfg();
            renderPanel();
            syncMenubar();
          },
        },
        "이 계좌 지우기",
      ),
    ),
  );
  if (!cache.connections && !accountSettings.asked) (accountSettings.asked = true), connections().then(() => softRender());
  return box;
}

// 직접 적는 계좌의 통화를 바꿀 때: 적어 둔 잔액·처음 크레딧·수정 기록을 지금 환율로 바꿔 적는다(원화를 거쳐서).
function changeCurrency(account, to) {
  const from = account.currency;
  if (to === from) return;
  const label = (c) => (c === "USD" ? "달러" : c === "CNY" ? "위안" : "원");
  const touched = account.anchor || Number(account.start) || (account.credits || []).some((c) => c.anchor || Number(c.start));
  if (touched && !window.confirm(`통화를 ${label(to)}로 바꿀까요? 적어 둔 잔액과 처음 받은 크레딧을 지금 환율(1달러 ${won(state.cfg.fx.usd)})로 바꿔 적어요.`)) return;
  const conv = (amount) => Math.round((toKrw(Number(amount) || 0, from) / rateFor(to)) * 100) / 100;
  if (account.anchor) account.anchor = { ...account.anchor, amount: conv(account.anchor.amount) };
  if (Number(account.start)) account.start = conv(account.start);
  for (const c of account.credits || []) {
    if (c.anchor) c.anchor = { ...c.anchor, amount: conv(c.anchor.amount) };
    if (Number(c.start)) c.start = conv(c.start);
  }
  let fixed = false;
  for (const f of state.fixes) {
    if (f.acct !== account.id) continue;
    f.calc = conv(f.calc);
    f.actual = conv(f.actual);
    fixed = true;
  }
  account.currency = to;
  markDirty("cfg", ...(fixed ? ["fixes"] : []));
  notifyChange();
  renderPanel();
  syncMenubar();
}

// 「단가 적기」: 그 계좌 설정의 단가표에 빈 줄을 만들고 그 자리로 데려간다.
function writePrice(acctId, model) {
  const account = acctById(acctId);
  if (!account) return;
  const m = normModel(model);
  let row = exactRowOf(account, m);
  if (!row) {
    row = { id: uid(), label: m, match: [m], exact: true, in: 0, cache: 0, out: 0, cw: 0, draft: true };
    (account.prices ||= []).push(row);
    saveCfg();
  }
  ui.focusPrice = row.id;
  openLedger(acctId);
  ui.tab = "settings";
  renderPanel();
  requestAnimationFrame(() => {
    const input = document.querySelector(`.akb-price input[data-price-row="${row.id}"]`);
    input?.closest("tr")?.scrollIntoView({ block: "center" });
    input?.focus();
  });
}

function exportBackup() {
  const data = JSON.stringify({ kind: "api-ledger-backup", v: 1, at: Date.now(), cfg: { ...state.cfg, accounts: state.cfg.accounts.map((a) => ({ ...a, key: "", ...(a.mon ? { mon: { ...a.mon, json: "" } } : {}), ...(a.credits ? { credits: a.credits.map((c) => ({ ...c, mon: c.mon ? { ...c.mon, json: "" } : null })) } : {}) })) }, log: state.log, days: state.days, fixes: state.fixes, chats: state.chats });
  const url = URL.createObjectURL(new Blob([data], { type: "application/json" }));
  const link = h("a", { href: url, download: `API가계부-${dayKey()}.json` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500); // 내려받기가 시작된 뒤 놓아 준다
}

function importBackup() {
  const input = h("input", { type: "file", accept: "application/json,.json" });
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data?.kind !== "api-ledger-backup") throw Error("API 가계부 백업 파일이 아니에요");
      // 이미 날짜별 합계로 줄인 날의 기록은 다시 넣지 않는다(두 번 세지 않게).
      // "모두 지우기" 뒤 백업으로 되돌리는 건 사용자가 고른 일이라 막지 않는다.
      const packedDays = new Set(Object.keys(state.days));
      let added = 0;
      for (const entry of data.log || []) {
        if (!Array.isArray(entry) || state.keys.has(entry[E.key])) continue;
        const t = Number(entry[E.t]) || 0;
        if (packedDays.has(dayKey(t))) continue;
        state.log.push(entry);
        state.keys.add(entry[E.key]);
        added++;
      }
      state.log.sort((a, b) => a[E.t] - b[E.t]);
      // 날짜별 합계는 날·계좌마다 기록 수가 많은 쪽을 쓴다
      for (const [day, bucket] of Object.entries(data.days && typeof data.days === "object" ? data.days : {})) {
        if (!bucket || typeof bucket !== "object") continue;
        const mine = (state.days[day] ||= {});
        for (const [id, row] of Object.entries(bucket)) {
          if (!Array.isArray(row)) continue;
          if (!Array.isArray(mine[id]) || (Number(row[2]) || 0) > (Number(mine[id][2]) || 0)) mine[id] = row;
        }
      }
      state.fixes.push(...(data.fixes || []).filter((f) => !state.fixes.some((x) => x.t === f.t && x.acct === f.acct)));
      Object.assign(state.chats, data.chats || {});
      if (!state.cfg.setup && data.cfg?.accounts?.length) Object.assign(state.cfg, data.cfg, { setup: true });
      markDirty("log", "days", "fixes", "chats", "cfg");
      showToast("백업을 불러왔어요", `기록 ${num(added)}줄을 합쳤어요. 키는 백업에 없어서 다시 넣어 주세요.`);
      renderPanel();
    } catch (error) {
      showToast("불러오지 못했어요", String(error?.message || error));
    }
  });
  input.click();
}

function clearAll() {
  if (!window.confirm("기록을 모두 지울까요? 계좌 설정은 남아요. 지운 기록은 되돌릴 수 없어요.")) return;
  state.log = [];
  state.keys = new Set();
  state.days = {};
  state.fixes = [];
  raiseLogFloor(Date.now()); // 지금까지의 답장은 다시 채워 넣지 않는다
  markDirty("log", "days", "fixes");
  renderPanel();
}

/* ───── 잔액 수정 ───── */

function openSheet(content) {
  ui.sheet?.remove();
  const close = () => {
    ui.sheet?.remove();
    ui.sheet = null;
  };
  const wrap = h("div.akb-sheet-wrap", { onClick: (event) => event.target === wrap && close() }, h("div.akb-sheet", null, content(close)));
  document.body.append(wrap);
  ui.sheet = wrap;
  return close;
}

function openFixSheet(account) {
  openSheet((close) => {
    const bal = balanceOf(account);
    const box = h("div");
    const input = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", placeholder: bal ? String(Math.round(bal.amount)) : "" });
    const cmp = h("div.akb-cmp");
    const unit = account.currency === "USD" ? "$" : "원";
    const update = () => {
      const v = parseNum(input.value); // 쉼표 허용
      cmp.replaceChildren(
        ...[
          h("div", null, h("span", null, "지금까지 계산한 잔액"), h("b", null, bal ? money(bal.amount, account.currency) : "없음")),
          h("div", null, h("span", null, "콘솔 잔액"), h("b", null, Number.isFinite(v) ? money(v, account.currency) : "—")),
          bal && Number.isFinite(v) ? h("div.is-diff", null, h("span", null, "차이 (계산에서 빠진 호출)"), h("b", null, `${v - bal.amount >= 0 ? "+" : "−"}${money(Math.abs(v - bal.amount), account.currency)}`)) : null,
        ].filter(Boolean),
      );
    };
    input.addEventListener("input", update);
    update();
    const save = () => {
      const v = parseNum(input.value); // 쉼표 허용
      if (!Number.isFinite(v)) return input.focus();
      const at = Date.now();
      state.fixes.push({ t: at, acct: account.id, calc: bal ? Math.round(bal.amount * 100) / 100 : v, actual: v });
      account.anchor = { amount: v, at };
      if (!account.start) account.start = v;
      markDirty("fixes", "cfg");
      close();
      renderPanel();
      syncMenubar();
    };
    input.addEventListener("keydown", (event) => event.key === "Enter" && save());
    box.append(
      h("h3", null, "잔액 수정"),
      h("p.akb-help", null, account.type === "vertex" ? "구글 클라우드 콘솔의 결제 → 크레딧 화면에 보이는 남은 금액을 적어 주세요." : "사이트에 보이는 남은 금액을 적어 주세요."),
      h("div.akb-bigin", null, input, h("em", null, unit)),
      cmp,
      h("div.akb-acts", null, h("button.is-ghost", { type: "button", onClick: close }, "취소"), h("button.is-primary", { type: "button", onClick: save }, "이 금액으로 수정")),
    );
    requestAnimationFrame(() => input.focus());
    return box;
  });
}

/* ───── 계좌 추가 / 처음 켰을 때 ───── */

const onboard = { step: 0, picked: new Set(["vertex"]), drafts: [], index: 0 };

function onboardView() {
  const box = h("div.akb-onb");
  box.append(h("header.akb-head", null, h("h2", null, "API 가계부"), h("button.akb-x", { type: "button", "aria-label": "닫기", onClick: closeLedger }, icon("x", 16))));
  const inner = h("div.akb-onb-in");
  if (onboard.step === 0) {
    inner.append(h("span.akb-step", null, "처음 설정"), h("h3", null, "어디 크레딧을 쓰고 계세요?"), h("p.akb-help", null, "쓰는 곳마다 계좌가 하나씩 생겨요. 나중에 설정에서 더하거나 뺄 수 있어요."));
    const pick = h("div.akb-pick");
    for (const type of TYPE_ORDER) {
      const t = TYPES[type];
      const on = onboard.picked.has(type);
      pick.append(
        h(
          "button" + (on ? ".is-on" : ""),
          {
            type: "button",
            onClick: () => {
              if (on) onboard.picked.delete(type);
              else onboard.picked.add(type);
              renderPanel();
            },
          },
          accountBadge({ type }, 38),
          h("span", null, h("b", null, t.label), h("small" + (t.auto ? ".akb-good" : ""), null, type === "copilot" ? "남은 요청 횟수 확인" : type === "newapi" ? "linkapi 같은 중계 사이트" : t.auto ? "잔액 자동 확인" : "잔액을 직접 적어요")),
          h("span.akb-chk"),
        ),
      );
    }
    inner.append(
      pick,
      h(
        "div.akb-acts",
        null,
        h(
          "button.is-primary",
          {
            type: "button",
            disabled: !onboard.picked.size,
            onClick: () => {
              onboard.drafts = TYPE_ORDER.filter((t) => onboard.picked.has(t)).map(newAccount);
              onboard.index = 0;
              onboard.step = 1;
              renderPanel();
            },
          },
          "다음",
        ),
      ),
    );
  } else {
    const draft = onboard.drafts[onboard.index];
    inner.append(h("span.akb-step", null, `${onboard.index + 1} / ${onboard.drafts.length}`), accountForm(draft, true));
    inner.append(
      h(
        "div.akb-acts",
        null,
        h(
          "button.is-ghost",
          {
            type: "button",
            onClick: () => {
              if (onboard.index > 0) onboard.index -= 1;
              else onboard.step = 0;
              renderPanel();
            },
          },
          "이전",
        ),
        h(
          "button.is-primary",
          {
            type: "button",
            onClick: () => {
              if (onboard.index < onboard.drafts.length - 1) {
                onboard.index += 1;
                renderPanel();
                return;
              }
              finishOnboarding();
            },
          },
          onboard.index < onboard.drafts.length - 1 ? "다음 계좌" : "시작하기",
        ),
      ),
    );
  }
  box.append(inner);
  return box;
}

function finishOnboarding() {
  const accounts = onboard.drafts;
  state.cfg.accounts.push(...accounts);
  if (!state.cfg.rest) state.cfg.rest = (accounts.find((a) => a.type === "vertex") || accounts.find((a) => a.type !== "copilot"))?.id || null;
  state.cfg.setup = true;
  state.cfg.installedAt ||= Date.now();
  markDirty("cfg");
  ui.tab = "ledger";
  ui.acct = "all";
  onboard.step = 0;
  renderPanel();
  syncMenubar();
  autoBindGroups()
    .then(() => refreshBalances(true))
    .then(renderPanel);
  syncMemory(null).catch(() => {});
}

// 계좌 한 개의 설정 칸(처음 설정과 「+ 계좌」에서 같이 쓴다)
function accountForm(draft, compact) {
  const t = TYPES[draft.type];
  const box = h("div.akb-form");
  const rerender = () => (ui.sheet?.contains(box) ? openAccountSheet(draft, true) : renderPanel());
  // 늦게 온 응답: 그 사이 다른 창·화면으로 바뀌었거나 입력 중이면 다시 그리지 않는다
  const lateRerender = () => {
    if (!box.isConnected) return;
    if (box.contains(document.activeElement) && document.activeElement.matches("input, textarea, select")) return;
    rerender();
  };
  box.append(h("div.akb-form-h", null, accountBadge(draft, 34), h("h3", null, t.label)));
  if (draft.type === "newapi") {
    box.append(field("계좌 이름", null, textInput(draft.name, (v) => (draft.name = v || t.label))));
    box.append(field("사이트 주소", "마리나라 연결에 적어 둔 주소와 같으면 그 연결로 쓴 돈이 이 계좌에서 빠져요", textInput(draft.baseUrl, (v) => ((draft.baseUrl = v), (draft.groups = undefined), rerender()), { placeholder: "https://api.linkapi.ai" })));
    const conn = (cache.connections || []).find((c) => absHost(draft.baseUrl) && absHost(c.baseUrl) === absHost(draft.baseUrl));
    if (conn) box.append(h("p.akb-conn", null, `마리나라 연결 「${conn.name}」 주소가 같아요`));
  }
  // 마리나라 연결 묶음(같은 키를 쓰는 모델 묶음) 중 이 계좌와 맞는 것을 미리 묶는다
  let mine = [];
  if (draft.type !== "copilot") {
    if (!cache.groups) marinaraGroups().then(() => cache.groups?.length && lateRerender());
    if (cache.groups && !Array.isArray(draft.groups)) {
      const others = [...state.cfg.accounts, ...(onboard.drafts || [])].filter((a) => a !== draft);
      draft.groups = cache.groups.filter((g) => groupFitsAccount(draft, g) && !others.some((a) => (a.groups || []).includes(g.id))).map((g) => g.id);
    }
    mine = (cache.groups || []).filter((g) => (draft.groups || []).includes(g.id));
    for (const g of mine) box.append(h("p.akb-conn", null, `마리나라 연결 「${g.name}」${g.apiKeyLast4 ? ` (키 …${g.apiKeyLast4})` : ""}과 묶어요${g.balanceSource ? " · 잔액은 마리나라가 확인해 줘요" : ""}`));
  }
  if (t.auto && draft.type !== "copilot") box.append(field("잔액은 어떻게 알까요?", null, chips([["auto", "자동 확인"], ["manual", "직접 적기"]], draft.mode, (v) => ((draft.mode = v), rerender()))));
  if (draft.type === "copilot") {
    box.append(field("깃허브 아이디", null, textInput(draft.copilot.user, (v) => (draft.copilot.user = v))));
    box.append(field("한 달에 쓸 수 있는 요청", "쓰는 요금제의 프리미엄 요청 수", numberInput(draft.copilot.allowance, (v) => (draft.copilot.allowance = v), "번")));
  }
  if (draft.mode === "auto") {
    const result = h("div.akb-check-slot");
    const keyField = textInput(draft.key, (v) => (draft.key = v), { type: "password", placeholder: "붙여 넣기" });
    box.append(field(draft.type === "copilot" ? "깃허브 토큰 (Plan 읽기 권한)" : draft.type === "openrouter" ? "관리용 키(Management key)" : "API 키", mine.some((g) => g.balanceSource) ? "마리나라가 잔액을 확인해 주니 비워 둬도 돼요" : null, keyField));
    box.append(
      h(
        "button.akb-linkbtn",
        {
          type: "button",
          onClick: async () => {
            draft.key = keyField.querySelector("input").value.trim();
            result.replaceChildren(h("p.akb-hint", null, "확인하는 중…"));
            try {
              const r = await fetchBalance(draft);
              draft.auto = { ...r, at: Date.now(), error: "" };
              result.replaceChildren(h("div.akb-check", null, h("i"), h("span", null, "잔액을 받아왔어요: ", h("b", null, r.currency === "REQ" ? `${num(r.balance)}번 남음` : money(r.balance, r.currency)))));
            } catch (error) {
              const message = String(error?.message || error);
              result.replaceChildren(h("div.akb-check.is-bad", null, h("i"), h("span", null, /Failed to fetch|NetworkError|Load failed/i.test(message) ? "이 사이트는 브라우저에서 잔액 묻는 걸 막아 뒀어요. 「직접 적기」로 바꿔 주세요." : message)));
            }
          },
        },
        icon("refresh", 14),
        "잔액 확인해 보기",
      ),
      result,
    );
    box.append(h("p.akb-hint", null, "키는 이 마리나라 서버에만 저장되고 잔액 확인에만 써요. 백업 파일에는 들어가지 않아요."));
  }
  if (draft.mode === "manual" && draft.type !== "copilot") {
    const unit = draft.currency === "USD" ? "$" : "원";
    if (draft.type !== "vertex") box.append(field("통화", null, chips([["KRW", "원"], ["USD", "달러"]], draft.currency, (v) => ((draft.currency = v), rerender()))));
    box.append(field("지금 남은 크레딧", draft.type === "vertex" ? "구글 클라우드 콘솔 → 결제 → 크레딧에서 볼 수 있어요" : null, numberInput(draft.anchor?.amount, (v) => (draft.anchor = v ? { amount: v, at: Date.now() } : null), unit, { clearable: true })));
  }
  if (draft.type !== "copilot") {
    const unit = (draft.mode === "auto" ? "USD" : draft.currency) === "USD" ? "$" : "원";
    box.append(field("처음 받은 크레딧", "모르면 비워 두세요", numberInput(draft.start, (v) => (draft.start = v), unit, { clearable: true })));
    const date = h("input", { type: "date", value: draft.expiry || "" });
    date.addEventListener("change", () => (draft.expiry = date.value));
    box.append(field("만료일", "없으면 비워 두세요", h("span.akb-inp.is-left", null, date)));
  }
  if (draft.type === "vertex") box.append(field("버텍스 지역", "global이 아니면 지역 단가(10% 비쌈)로 계산해요", chips([["global", "global"], ["regional", "개별 지역"]], draft.region, (v) => ((draft.region = v), rerender()))));
  if (!cache.connections) connections().then(() => draft.type === "newapi" && lateRerender());
  return box;
}

function openAccountSheet(existing, keepDraft) {
  const draft = keepDraft ? existing : null;
  if (!draft) {
    openSheet((close) => {
      const box = h("div");
      box.append(h("h3", null, "계좌 추가"), h("p.akb-help", null, "어디 크레딧인가요?"));
      const types = h("div.akb-types");
      for (const type of TYPE_ORDER)
        types.append(
          h(
            "button",
            {
              type: "button",
              onClick: () => {
                close();
                openAccountSheet(newAccount(type), true);
              },
            },
            h("i", { style: { background: TYPES[type].color } }),
            TYPES[type].label,
          ),
        );
      box.append(types, h("div.akb-acts", null, h("button.is-ghost", { type: "button", onClick: close }, "취소")));
      return box;
    });
    return;
  }
  openSheet((close) => {
    const box = h("div");
    box.append(accountForm(draft, false));
    box.append(
      h(
        "div.akb-acts",
        null,
        h("button.is-ghost", { type: "button", onClick: close }, "취소"),
        h(
          "button.is-primary",
          {
            type: "button",
            onClick: () => {
              if (!state.cfg.accounts.includes(draft)) state.cfg.accounts.push(draft);
              if (!state.cfg.rest && draft.type !== "copilot") state.cfg.rest = draft.id;
              state.cfg.setup = true;
              markDirty("cfg");
              close();
              ui.acct = draft.id;
              renderPanel();
              syncMenubar();
              refreshBalances(true).then(renderPanel);
            },
          },
          "계좌 추가",
        ),
      ),
    );
    return box;
  });
}
/* ───────────── 영수증 ───────────── */

const SECTION = {
  preset: { label: "프리셋", color: "#7a5cc7" },
  char: { label: "캐릭터 카드", color: "#2e8bc0" },
  persona: { label: "페르소나", color: "#5fb0d8" },
  lore: { label: "로어북", color: "#d0782f" },
  mem: { label: "기억·요약", color: "#c39a2c" },
  agent: { label: "에이전트 정보", color: "#1f9d74" },
  hist: { label: "대화 기록", color: "#2944a8" },
  etc: { label: "그 밖의 지시", color: "#aab3c0" },
};

function classifyTag(tag, text) {
  const t = String(tag || "").toLowerCase();
  if (/\[memory:|\[end of memory|기억 서재/i.test(text || "")) return "mem";
  if (/lore|world|^wi$|^wi_|_wi$|codex|로어|세계관/.test(t)) return "lore";
  if (/persona|^user$|user_?(info|profile|desc)|페르소나/.test(t)) return "persona";
  if (/memor|recall|summar|chapter|scene_?(sum|log)|기억|요약/.test(t)) return "mem";
  if (/agent|tracker|tracking|status|state|트래커/.test(t)) return "agent";
  if (/char|description|personality|scenario|example|dialogue|^bot|캐릭터|설정$/.test(t)) return "char";
  if (/chat_?history|history|messages|대화/.test(t)) return "hist";
  if (/system|main|instruct|rule|guide|prompt|format|style|jailbreak|nsfw|preset|지시|규칙|문체|출력/.test(t)) return "preset";
  return "etc";
}

const estimate = (text) => {
  try {
    if (typeof marinara.estimateTextTokens === "function") return marinara.estimateTextTokens(String(text || ""));
  } catch {
    /* 어림 */
  }
  return Math.ceil(String(text || "").length / 2.5);
};

function contentText(content) {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (typeof part === "string" ? part : part?.text || "")).join("\n");
  return String(content?.text || "");
}

// 보낸 프롬프트를 요소별 조각으로 나눈다(순서 유지). 시스템 글은 <태그> 단위, 나머지는 대화 기록.
function promptPieces(messages) {
  const pieces = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    const text = contentText(message?.content);
    if (!text) continue;
    const role = String(message?.role || "");
    if (role !== "system" && role !== "developer") {
      pieces.push({ cat: /\[memory:/i.test(text) ? "mem" : "hist", tokens: estimate(text) });
      continue;
    }
    const tagRe = /<([\p{L}\p{N}_-]{1,60})>([\s\S]*?)<\/\1>/gu;
    let last = 0;
    let match;
    while ((match = tagRe.exec(text))) {
      const before = text.slice(last, match.index);
      if (before.trim()) pieces.push({ cat: classifyTag("", before) === "mem" ? "mem" : "preset", tokens: estimate(before) });
      pieces.push({ cat: classifyTag(match[1], match[2]), tokens: estimate(match[0]) });
      last = tagRe.lastIndex;
    }
    const rest = text.slice(last);
    if (rest.trim()) pieces.push({ cat: classifyTag("", rest) === "mem" ? "mem" : "preset", tokens: estimate(rest) });
  }
  return pieces;
}

// 조각별 토큰을 실제 입력 토큰에 맞게 늘이고, 캐시는 앞에서부터 채운다.
function inputBreakdown(messages, entry) {
  const pieces = promptPieces(messages);
  const guess = pieces.reduce((n, p) => n + p.tokens, 0);
  if (!guess || !entry) return null;
  const total = entry.inp;
  const scale = total / guess;
  let cacheLeft = entry.cache;
  const cats = {};
  for (const piece of pieces) {
    const tokens = piece.tokens * scale;
    const cached = Math.min(tokens, cacheLeft);
    cacheLeft -= cached;
    const c = (cats[piece.cat] ||= { tokens: 0, cached: 0 });
    c.tokens += tokens;
    c.cached += cached;
  }
  const price = entry.price;
  const rate = entry.rate;
  const rows = Object.entries(cats)
    .map(([cat, c]) => {
      const fresh = c.tokens - c.cached;
      const krw = price ? ((fresh * price.in + c.cached * price.cache) / 1e6) * rate : 0;
      return { cat, tokens: Math.round(c.tokens), cached: Math.round(c.cached), fresh: Math.round(fresh), krw };
    })
    .sort((a, b) => Object.keys(SECTION).indexOf(a.cat) - Object.keys(SECTION).indexOf(b.cat));
  // 요소별 몫의 합이 위에 보이는 입력 금액과 똑같도록 맞춘다(등급·캐시 쓰기·그때 단가 반영)
  const target = costParts(entry).input;
  const raw = rows.reduce((n, r) => n + r.krw, 0);
  if (raw > 0) for (const r of rows) r.krw = (r.krw / raw) * target;
  return { rows, total, krw: rows.reduce((n, r) => n + r.krw, 0) };
}

function entryView(e) {
  const account = acctById(e[E.acct]);
  const price = priceFor(account, e[E.model], e[E.t]);
  const rate = e[E.usd] > 0 && e[E.krw] > 0 ? e[E.krw] / e[E.usd] : state.cfg.fx.usd;
  return { e, account, price, rate, inp: e[E.inp], cache: e[E.cache], cw: e[E.cw], out: e[E.out], think: e[E.think], krw: e[E.usd] < 0 ? 0 : e[E.krw], usd: Math.max(0, e[E.usd]), x: e[E.x] || {} };
}

// 이 기록의 입력(새로 읽음·캐시 읽기·캐시 쓰기)과 출력 몫(원).
// 등급(Flex 등) 비율을 곱하고, 기록에 저장된 금액(그때의 단가·환율)에 맞춰 늘이거나 줄여서 몫의 합이 기록 금액과 똑같게 한다.
function costParts(mv) {
  const p = mv.price;
  if (!p) return { fresh: 0, cache: 0, cw: 0, out: 0, input: 0 };
  const tm = mv.x?.tm ?? 1;
  const freshTok = Math.max(0, mv.inp - mv.cache - mv.cw);
  const d = {
    fresh: ((freshTok * p.in) / 1e6) * tm,
    cache: ((mv.cache * p.cache) / 1e6) * tm,
    cw: ((mv.cw * (p.cw > 0 ? p.cw : p.in)) / 1e6) * tm,
    out: ((mv.out * p.out) / 1e6) * tm,
  };
  const raw = d.fresh + d.cache + d.cw + d.out;
  const k = (mv.usd > 0 && raw > 0 ? mv.usd / raw : 1) * mv.rate;
  const r = { fresh: d.fresh * k, cache: d.cache * k, cw: d.cw * k, out: d.out * k };
  r.input = r.fresh + r.cache + r.cw;
  return r;
}

// 글로 복사: 클립보드 API가 없거나(주소가 http 등) 막히면 숨긴 글상자로 복사한다
async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText && window.isSecureContext !== false) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 아래 방법으로 */
  }
  const area = h("textarea", { readonly: true, "aria-hidden": "true", style: { position: "fixed", top: "0", left: "-9999px", opacity: "0" } });
  area.value = text;
  document.body.append(area);
  try {
    area.select();
    area.setSelectionRange(0, text.length);
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}

async function openReceipt(msgId, chatId, mainKey = null) {
  chatId ||= currentChatId();
  const shell = receiptShell();
  let peek = null;
  try {
    peek = await api(`/api/chats/${encodeURIComponent(chatId)}/peek-prompt`, { method: "POST", body: { messageId: msgId } });
  } catch {
    /* 보낸 프롬프트가 없어도 금액은 보여 준다 */
  }
  if (!shell.isConnected) return;
  if (peek) {
    const chat = await chatInfo(chatId);
    const conn = chat?.connectionId ? await connectionById(chat.connectionId) : null;
    peek.maxContext = conn?.maxContext || 0;
  }
  const swipes = state.log.filter((e) => e[E.msg] === msgId && e[E.kind] === "chat").sort((a, b) => a[E.t] - b[E.t]);
  const info = peek?.generationInfo;
  let main = mainKey ? swipes.find((e) => e[E.key] === mainKey) || null : null;
  if (!main && activeSwipe.has(msgId)) main = swipes.filter((e) => (e[E.x]?.s ?? 0) === activeSwipe.get(msgId)).pop() || null;
  if (!main && info) {
    // 지금 보이는 답장(활성 리롤)의 사용량과 맞는 기록을 고른다. 같은 게 여럿이면 가장 최근 것.
    const same = swipes.filter((e) => e[E.inp] === (Number(info.tokensPrompt) || 0) && e[E.out] === outTokens(info) && e[E.cache] === (Number(info.tokensCachedPrompt) || 0));
    main = same[same.length - 1] || null;
  }
  main ||= swipes[swipes.length - 1] || null;
  if (!main && info) {
    // 확장을 깔기 전 답장: 지금 기록에는 없지만 저장된 정보로 계산해서 보여 준다.
    const chat = await chatInfo(chatId);
    const conn = chat?.connectionId ? await connectionById(chat.connectionId) : await defaultConnection();
    const acct = accountForConnection(conn);
    const account = acctById(acct);
    const inp = Number(info.tokensPrompt) || 0;
    const cachedTok = Number(info.tokensCachedPrompt) || 0;
    const out = outTokens(info);
    const dollars = costOf({ account, model: info.model, inp, cache: cachedTok, cw: Number(info.tokensCacheWritePrompt) || 0, out, t: Date.now() });
    main = [Date.now(), acct, "chat", info.model || "", inp, cachedTok, Number(info.tokensCacheWritePrompt) || 0, out, Number(info.tokensReasoning) || 0, dollars ?? -1, dollars === null ? 0 : dollars * state.cfg.fx.usd, "tmp", chatId, msgId, "", null, { d: info.durationMs, f: info.finishReason, r: info.requestCount, c: info.tokensContext, old: 1 }];
  }
  if (!main) {
    shell.replaceChildren(receiptHead(chatId, null, 0), h("div.akb-rc-sec", null, h("p.akb-empty", null, "이 답장의 사용량 기록을 찾지 못했어요. 마리나라가 사용량을 저장하지 않은 답장일 수 있어요.")));
    return;
  }
  renderReceipt(shell, { main, swipes, peek, chatId });
}

function receiptShell() {
  ui.receipt?.remove();
  const drawer = h("aside.akb-rc", { role: "dialog", "aria-label": "답장 영수증" }, h("div.akb-rc-sec", null, h("p.akb-hint", null, "영수증을 만드는 중…")));
  const wrap = h("div.akb-rc-wrap", { onClick: (event) => event.target === wrap && closeReceipt() }, drawer);
  document.body.append(wrap);
  ui.receipt = wrap;
  requestAnimationFrame(() => wrap.classList.add("is-in"));
  return drawer;
}
function closeReceipt() {
  ui.receipt?.remove();
  ui.receipt = null;
}

function receiptHead(chatId, main, swipeCount) {
  const account = main ? acctById(main[E.acct]) : null;
  const chipsBox = h("div.akb-rc-chips");
  if (main) chipsBox.append(h("span", null, `${dateText(main[E.t])} ${timeText(main[E.t])}`));
  chipsBox.append(h("span", null, account ? `${account.name} 계좌` : "계좌 없음"));
  if (main) chipsBox.append(h("span", null, shortModel(main[E.model])));
  if (main?.[E.x]?.tier) chipsBox.append(h("span.is-tier", null, TIER_LABEL[main[E.x].tier]));
  if (swipeCount > 1 && main) chipsBox.append(h("span", null, `${(main[E.x]?.s ?? swipeCount - 1) + 1}번째 리롤`));
  return h("div.akb-rc-h", null, h("div.akb-rc-top", null, h("b", null, "이 답장 영수증"), h("button.akb-x", { type: "button", "aria-label": "닫기", onClick: closeReceipt }, icon("x", 16))), h("h3", null, chatName(chatId)), chipsBox);
}

function renderReceipt(drawer, { main, swipes, peek, chatId }) {
  const mv = entryView(main);
  const turnId = main[E.turn];
  const group = turnId ? state.log.filter((e) => e[E.turn] === turnId && e !== main && e[E.kind] !== "chat") : [];
  const parts = [{ kind: "chat", krw: mv.krw }];
  for (const e of group) parts.push({ kind: kindOf(e), krw: e[E.usd] < 0 ? 0 : e[E.krw] });
  const total = parts.reduce((n, p) => n + p.krw, 0);
  const nodes = [receiptHead(chatId, main, swipes.length)];

  // 이번 턴 합계
  const byKind = {};
  for (const p of parts) byKind[p.kind] = (byKind[p.kind] || 0) + p.krw;
  const stack = h("div.akb-stack");
  for (const kind of Object.keys(KIND)) if (byKind[kind] > 0) stack.append(h("i", { style: { width: `${(byKind[kind] / (total || 1)) * 100}%`, background: KIND[kind].color } }));
  const g = turnGroups(turnId ? state.log.filter((e) => e[E.turn] === turnId) : [main]).groups[0];
  const lv = g ? turnLevel(g) : { level: "mid", ratio: 1, missCache: false };
  const base = g ? chatBaseline(g.chat) : 0;
  const compare = lv.partial
    ? "단가를 모르는 호출이 있어서 실제보다 적게 보여요"
    : !base || !total
      ? "이번 턴에 나간 돈"
      : lv.level === "hi"
        ? `평소 턴보다 ${lv.ratio.toFixed(1)}배 비싸요${lv.missCache ? ` (${MISS_WORD})` : ""}`
        : lv.level === "lo"
          ? "평소 턴보다 싸요"
          : "이 채팅 평소 턴과 비슷해요";
  const bal = mv.account && mv.account.type !== "copilot" ? balanceOf(mv.account) : null;
  nodes.push(
    h(
      "div.akb-rc-sec",
      null,
      h(
        "div.akb-rc-big",
        null,
        h("strong", null, h("i.akb-lv.is-big", { style: { background: LEVEL_COLOR[lv.level] } }), won(total)),
        h(
          "small",
          null,
          h("span", null, `${usd(total / (mv.rate || state.cfg.fx.usd))} · `, h("span", { class: lv.level === "hi" && base ? "akb-warm" : "" }, compare)),
          bal ? h("span.akb-rc-bal", null, h("b", null, `${mv.account.name} ${money(bal.amount, bal.currency)}`), " 남음") : null,
        ),
      ),
      stack,
    ),
  );

  // 돈이 나간 곳
  const where = h("div.akb-rc-sec", null, h("div.akb-rc-sh", null, h("b", null, "돈이 나간 곳"), h("small", null, "이번 턴에 돈 호출마다")));
  // 단가를 모르는 호출은 금액 대신 「단가 없음 · 단가 적기」
  const noPrice = (e) =>
    h(
      "span.akb-el-m",
      null,
      h("b.akb-bad", null, "단가 없음"),
      e ? h("button.akb-mini-link", { type: "button", onClick: () => (closeReceipt(), writePrice(e[E.acct], e[E.model])) }, "단가 적기") : null,
    );
  const elRow = (kind, title, sub, krw, entry = null) =>
    h(
      "div.akb-el",
      null,
      h("span.akb-eic", { style: { background: KIND[kind].color } }, icon(KIND[kind].icon, 17)),
      h("span.akb-el-t", null, h("b", null, title), h("small", null, sub)),
      krw === null ? noPrice(entry) : h("span.akb-el-m", null, h("b", null, won(krw)), h("small", null, krw && total ? `${Math.round((krw / total) * 100)}%` : "")),
    );
  const subRow = (text, e) =>
    h("div.akb-el.is-sub", null, h("span"), h("span.akb-el-t", null, h("small", null, text)), e[E.usd] < 0 ? noPrice(e) : h("span.akb-el-m", null, h("b", null, won(e[E.krw]))));
  const sumOf = (list) => (list.every((e) => e[E.usd] < 0) ? null : list.reduce((n, e) => n + (e[E.usd] < 0 ? 0 : e[E.krw]), 0));
  where.append(elRow("chat", "답장 쓰기", `${shortModel(main[E.model])}, 입력 ${num(mv.inp)} → 출력 ${num(mv.out)} 토큰${tierNote(main)}`, main[E.usd] < 0 ? null : mv.krw, main));
  const arts = group.filter((e) => kindOf(e) === "art");
  if (arts.length) {
    where.append(elRow("art", "삽화", "장면을 읽고 그림 주문서 쓰기", sumOf(arts), arts[0]));
    for (const e of arts) where.append(subRow(`${e[E.label] || "주문서 쓰기"} — ${shortModel(e[E.model])}, ${tokensText(e)}${tierNote(e)}`, e));
    where.append(h("div.akb-el.is-sub", null, h("span"), h("span.akb-el-t", null, h("small", null, "그림 그리기 — 이 가계부에 없는 곳(예: NovelAI)이면 빠져요")), h("span.akb-el-m", null, h("b.akb-muted", null, "—"))));
  }
  const agents = group.filter((x) => kindOf(x) === "agent");
  const agentNames = agents.reduce((n, e) => n + Math.max(1, String(e[E.label] || "").split(", ").filter(Boolean).length), 0);
  if (agents.length === 1 && agentNames === 1) where.append(elRow("agent", agents[0][E.label] || "에이전트", `${shortModel(agents[0][E.model])}, ${tokensText(agents[0])}${tierNote(agents[0])}`, sumOf(agents), agents[0]));
  else if (agents.length) {
    where.append(elRow("agent", `에이전트 ${agentNames}개`, "이번 턴에 같이 돈 에이전트", sumOf(agents), agents[0]));
    for (const e of agents) where.append(subRow(`${e[E.label] || "에이전트"} — ${shortModel(e[E.model])}, ${tokensText(e)}${tierNote(e)}`, e));
  }
  const mems = group.filter((e) => kindOf(e) === "memory");
  if (mems.length) {
    const calls = mems.reduce((n, e) => n + (e[E.x]?.calls || 1), 0); // 가계부 꼬리표와 같은 셈
    where.append(elRow("memory", "기억서재", `${shortModel(mems[0][E.model])}, 이번 턴 ${calls}번 호출${mems.some((e) => e[E.x]?.est) ? ", 일부 어림" : ""}`, sumOf(mems), mems[0]));
  }
  for (const e of group.filter((x) => kindOf(x) === "ext")) where.append(elRow("ext", e[E.label] || "다른 확장", `${shortModel(e[E.model])}, ${tokensText(e)}`, e[E.usd] < 0 ? null : e[E.krw], e));
  if (!turnId) where.append(h("p.akb-hint", null, main[E.x]?.old || main[E.x]?.b ? "이 답장은 이 기기에서 보낸 게 아니어서 에이전트·기억서재 몫은 나눠 볼 수 없어요." : ""));
  nodes.push(where);

  // 답장 입력은 어디서 왔나 (접고 펴기)
  const breakdown = peek?.messages ? inputBreakdown(peek.messages, mv) : null;
  const costs = costParts(mv);
  const inputKrw = costs.input;
  const open = !state.cfg.foldInput;
  const inSec = h("div.akb-rc-sec");
  const head = h(
    "button.akb-fold",
    {
      type: "button",
      "aria-expanded": String(open),
      onClick: () => {
        state.cfg.foldInput = !state.cfg.foldInput;
        markDirty("cfg");
        renderReceipt(drawer, { main, swipes, peek, chatId });
      },
    },
    h("b", null, `답장 입력 ${num(mv.inp)} 토큰은 어디서 왔나`),
    h("span", null, won(inputKrw), h("i", null, open ? "▴" : "▾")),
  );
  inSec.append(head);
  if (!breakdown) inSec.append(h("p.akb-hint", null, "이 답장의 보낸 프롬프트가 저장돼 있지 않아서 요소별로 나눌 수 없어요."));
  else if (!open) {
    const mix = h("div.akb-mix");
    for (const row of breakdown.rows) mix.append(h("i", { style: { width: `${(row.tokens / (breakdown.total || 1)) * 100}%`, background: SECTION[row.cat].color } }));
    const topRow = [...breakdown.rows].sort((a, b) => b.krw - a.krw)[0];
    inSec.append(mix, h("p.akb-one", null, topRow && breakdown.krw > 0 ? [`${josa(SECTION[topRow.cat].label, "이", "가")} 입력 돈의 `, h("b", null, `${Math.round((topRow.krw / breakdown.krw) * 100)}%`), "예요. 펼치면 요소별로 볼 수 있어요."] : "펼치면 요소별로 볼 수 있어요."));
  } else {
    inSec.append(h("div.akb-src-legend", null, h("span", null, h("i.is-cache"), "캐시로 읽음 (싸요)"), h("span", null, h("i.is-new"), mv.price && mv.price.cache > 0 ? `새로 읽음 (${Math.round(mv.price.in / mv.price.cache)}배 비싸요)` : "새로 읽음")));
    let offset = 0;
    for (const row of breakdown.rows) {
      const color = SECTION[row.cat].color;
      const w = (row.tokens / (breakdown.total || 1)) * 100;
      const cw = (row.cached / (breakdown.total || 1)) * 100;
      inSec.append(
        h(
          "div.akb-src",
          null,
          h("span.akb-src-n", null, h("i", { style: { background: color } }), SECTION[row.cat].label),
          h(
            "span.akb-src-bar",
            null,
            h("u", { style: { left: `${offset}%`, width: `${cw}%`, background: color } }),
            h("s", { style: { left: `${offset + cw}%`, width: `${w - cw}%`, background: color } }),
            h("em", null, num(row.tokens)),
          ),
          h("span.akb-src-w", null, won(row.krw), h("small", null, row.fresh <= 1 ? "전부 캐시" : row.cached <= 1 ? "전부 새로" : `${num(row.fresh)} 새로`)),
        ),
      );
      offset += w;
    }
    const top = [...breakdown.rows].sort((a, b) => b.krw - a.krw)[0];
    if (top && breakdown.krw > 0)
      inSec.append(
        h(
          "p.akb-tip",
          null,
          `입력 돈 약 ${won(breakdown.krw)} 중 `,
          h("b", null, `${won(top.krw)}이 ${SECTION[top.cat].label}`),
          `이에요.${top.fresh > top.cached ? ` 그중 캐시가 안 된 ${num(top.fresh)} 토큰이 대부분이에요.` : ""}${breakdown.rows.some((r) => r.cat !== top.cat && r.fresh <= 1 && r.tokens > 0) ? " 앞부분은 캐시 덕분에 거의 공짜예요." : ""}`,
        ),
      );
    inSec.append(h("p.akb-hint", null, "요소별 금액은 실제로 보낸 프롬프트를 나눠서 어림한 값이에요. 합계는 정확해요."));
  }
  nodes.push(inSec);

  // 답장 출력
  const outKrw = costs.out;
  const outSec = h("div.akb-rc-sec", null, h("div.akb-rc-sh", null, h("b", null, `답장 출력 ${num(mv.out)} 토큰`), mv.price && mv.price.in > 0 ? h("small", null, `출력은 입력보다 ${Math.round(mv.price.out / mv.price.in)}배 비싸요`) : null));
  const outBox = h("div.akb-out");
  if (mv.think > 0 && mv.think < mv.out) {
    const thinkKrw = (outKrw * mv.think) / mv.out;
    outBox.append(h("div", null, h("p", null, h("i", { style: { background: "#7a5cc7" } }), "생각"), h("b", null, won(thinkKrw)), h("small", null, `${num(mv.think)} 토큰`)));
    outBox.append(h("div", null, h("p", null, h("i", { style: { background: "#2944a8" } }), "본문"), h("b", null, won(outKrw - thinkKrw)), h("small", null, `${num(mv.out - mv.think)} 토큰`)));
  } else outBox.append(h("div", null, h("p", null, h("i", { style: { background: "#2944a8" } }), "출력 (생각 포함)"), h("b", null, won(outKrw)), h("small", null, `${num(mv.out)} 토큰`)));
  outSec.append(outBox);
  nodes.push(outSec);

  // 리롤
  if (swipes.length > 1) {
    const rerollOpen = ui.rerollOpen;
    let sum = 0;
    let agentSum = 0;
    for (const s of swipes) {
      sum += s[E.usd] < 0 ? 0 : s[E.krw];
      if (s[E.turn]) for (const e of state.log) if (e[E.turn] === s[E.turn] && e[E.kind] !== "chat") agentSum += e[E.usd] < 0 ? 0 : e[E.krw];
    }
    const sec = h("div.akb-rc-fold");
    sec.append(h("button.akb-fold", { type: "button", "aria-expanded": String(!!rerollOpen), onClick: () => ((ui.rerollOpen = !rerollOpen), renderReceipt(drawer, { main, swipes, peek, chatId })) }, h("span", null, `이 자리 리롤 ${swipes.length}번, ${won(sum + agentSum)}`), h("i", null, rerollOpen ? "▴" : "▾")));
    if (rerollOpen) {
      const line = h("div.akb-tline");
      swipes.forEach((s, i) => {
        const miss = s[E.inp] > 2000 && !s[E.cache];
        line.append(h("div.akb-att" + (s === main ? ".is-now" : miss ? ".is-miss" : ""), null, h("span.akb-att-d", null, String(i + 1)), h("b", null, s[E.usd] < 0 ? "—" : won(s[E.krw])), h("small", null, `${timeText(s[E.t])}${s === main ? ", 지금" : ""}`), miss ? h("em", null, MISS_WORD) : null));
      });
      sec.append(line, h("div.akb-rsum", null, h("span", null, "이 자리에서 쓴 돈"), h("b", null, agentSum ? `${won(sum)} + 에이전트 등 ${won(agentSum)} = ${won(sum + agentSum)}` : won(sum))));
    }
    nodes.push(sec);
  }

  // 자세한 정보
  const infoOpen = ui.infoOpen;
  const info = h("div.akb-rc-fold");
  info.append(h("button.akb-fold", { type: "button", "aria-expanded": String(!!infoOpen), onClick: () => ((ui.infoOpen = !infoOpen), renderReceipt(drawer, { main, swipes, peek, chatId })) }, h("span", null, "자세한 정보 (응답 시간, 환율, 단가)"), h("i", null, infoOpen ? "▴" : "▾")));
  if (infoOpen) {
    const x = mv.x || {};
    const sec = (x.d || 0) / 1000;
    const grid = h("div.akb-info");
    const cell = (k, v) => grid.append(h("div", null, h("span", null, k), h("b", null, v)));
    cell("응답 시간", sec ? `${sec.toFixed(1)}초` : "—");
    cell("초당 출력", sec ? `${num(mv.out / sec)} 토큰` : "—");
    cell("끝난 이유", x.f ? (/stop|end_turn|STOP/i.test(x.f) ? "정상 완료" : /length|max/i.test(x.f) ? "길이 제한" : x.f) : "—");
    cell("요청 횟수", x.r ? `${x.r}번` : "—");
    cell("환율", `${num(mv.rate)}원`);
    cell("단가", mv.price ? `${mv.price.label || ""} $${mv.price.in}/$${mv.price.cache}/$${mv.price.out}` : "없음");
    info.append(grid);
    if (x.c && peek?.generationInfo) {
      const max = Number(peek?.maxContext || 0);
      if (max > 0) info.append(h("div.akb-ctx", null, h("div", null, h("i", { style: { width: `${clamp((x.c / max) * 100, 1, 100)}%` } })), h("p", null, h("span", null, `보낸 내용 ${num(x.c)} 토큰`), h("span", null, `최대 ${num(max)} 중 ${Math.round((x.c / max) * 100)}%`))));
    }
  }
  nodes.push(info);

  nodes.push(
    h(
      "div.akb-rc-acts",
      null,
      h(
        "button.is-ghost",
        {
          type: "button",
          onClick: () => {
            const lines = [`[API 가계부 영수증] ${chatName(chatId)} ${dateText(main[E.t])} ${timeText(main[E.t])}`, `이번 턴 ${won(total)}`];
            lines.push(`- 답장 쓰기 ${shortModel(main[E.model])} 입력 ${num(mv.inp)}(캐시 ${num(mv.cache)}) → 출력 ${num(mv.out)}: ${won(mv.krw)}`);
            for (const e of group) lines.push(`- ${e[E.label] || KIND[kindOf(e)].label} ${tokensText(e)}: ${e[E.usd] < 0 ? "단가 없음" : won(e[E.krw])}`);
            if (breakdown) for (const r of breakdown.rows) lines.push(`  · ${SECTION[r.cat].label} ${num(r.tokens)} 토큰: ${won(r.krw)}`);
            copyText(lines.join("\n"))
              .then((ok) => (ok ? showToast("영수증을 복사했어요", "메모나 메신저에 붙여 넣을 수 있어요.") : showToast("복사하지 못했어요", "이 브라우저가 복사를 막아 뒀어요.")))
              .catch(() => {});
          },
        },
        icon("copy", 15),
        "글로 복사",
      ),
      h(
        "button.is-primary",
        {
          type: "button",
          onClick: () => {
            closeReceipt();
            ui.tab = "ledger";
            openLedger(main[E.acct] || "all");
          },
        },
        "가계부에서 보기",
      ),
    ),
  );
  drawer.replaceChildren(...nodes);
}
/* ───────────── 크레딧 여러 개를 한 계좌로 (버텍스 계정 여러 개를 중계로 묶어 쓸 때) ───────────── */

// account.credits = [{ id, name, project, start, expiry, anchor: { amount, at }, mon: { json, project, days: { "YYYY-MM-DD": tokens }, at, error } }]
// account.split  = "monitor" | "even" | "main" | "sum",  account.mainCredit = 크레딧 id
const isPool = (account) => Array.isArray(account?.credits) && account.credits.length >= 2;
const SPLIT_LABEL = { monitor: "모니터링 비율", even: "똑같이", main: "주로 쓰는 것부터", sum: "합계만" };
const CREDIT_COLORS = ["#2944a8", "#2e8bc0", "#7a5cc2", "#c49a28", "#1f9d74", "#d9772b", "#d65545", "#5e6876"];

const expiryEnd = (credit) => (credit.expiry ? new Date(`${credit.expiry}T23:59:59`).getTime() : Infinity);
const hasMon = (credit) => !!credit.mon?.json;

function splitMode(account) {
  const mode = account.split || (account.credits.every(hasMon) ? "monitor" : "even");
  return SPLIT_LABEL[mode] ? mode : "even";
}

// 한 순간(t)에 크레딧마다 몇 %씩 나눌지
function creditWeights(account, t, balances) {
  const mode = splitMode(account);
  const alive = account.credits.filter((c) => expiryEnd(c) >= t && (!c.anchor || c.anchor.at > t || (balances.get(c.id) ?? 0) > 0));
  const pool = alive.length ? alive : account.credits;
  const w = new Map();
  if (mode === "main") {
    const first = pool.find((c) => c.id === account.mainCredit) || pool[0];
    w.set(first.id, 1);
    return w;
  }
  if (mode === "monitor") {
    const day = dayKey(t);
    const known = pool.filter((c) => Number.isFinite(c.mon?.days?.[day]));
    const sum = known.reduce((n, c) => n + c.mon.days[day], 0);
    if (known.length && sum > 0) {
      // 숫자가 없는 크레딧은 아는 크레딧들의 평균 몫으로 어림
      const avg = sum / known.length;
      let total = 0;
      for (const c of pool) {
        const v = Number.isFinite(c.mon?.days?.[day]) ? c.mon.days[day] : avg;
        w.set(c.id, v);
        total += v;
      }
      for (const [k, v] of w) w.set(k, total > 0 ? v / total : 1 / pool.length);
      return w;
    }
  }
  for (const c of pool) w.set(c.id, 1 / pool.length);
  return w;
}

// 기록을 시간 순서대로 따라가며 크레딧마다 잔액을 계산한다. (계좌 통화 기준)
// 날짜별 합계로 줄여 둔 오래된 날(state.days)도 그날 정오에 쓴 한 덩어리로 보고 같은 방식으로 나눈다.
// (크레딧마다 몫이 그 순간의 비율·남은 잔액에 따라 달라서, 기간 합계 하나로는 나눌 수 없다)
const poolMemo = { key: "", value: null };
function poolEvents(account) {
  const events = [];
  for (const [day, bucket] of Object.entries(state.days)) {
    const row = bucket?.[account.id];
    if (!Array.isArray(row) || !(Number(row[0]) > 0)) continue;
    events.push([dayStart(day) + 12 * 3600000, Number(row[0])]);
  }
  for (const e of state.log) if (e[E.acct] === account.id && e[E.usd] >= 0) events.push([e[E.t], e[E.krw]]);
  return events.sort((a, b) => a[0] - b[0]);
}
function poolState(account) {
  const fx = state.cfg.fx;
  const key = `${account.id}|${dataRev}|${fx.usd}|${fx.cny}|${account.currency}|${state.log.length}|${state.log.length ? state.log[state.log.length - 1][E.t] : 0}|${JSON.stringify(account.credits.map((c) => [c.anchor, c.expiry, c.mon?.at]))}|${splitMode(account)}|${account.mainCredit}`;
  if (poolMemo.key === key) return poolMemo.value;
  const balances = new Map(account.credits.map((c) => [c.id, c.anchor ? c.anchor.amount : 0]));
  const spentBy = new Map(account.credits.map((c) => [c.id, 0]));
  const weekBy = new Map(account.credits.map((c) => [c.id, 0]));
  const todayBy = new Map(account.credits.map((c) => [c.id, 0]));
  const firstAnchor = Math.min(...account.credits.map((c) => c.anchor?.at ?? Infinity));
  const weekAgo = Date.now() - 7 * 86400000;
  const today = dayStart(dayKey(Date.now()));
  for (const [t, krw] of poolEvents(account)) {
    const amount = krwToAccount(krw, account);
    const weights = creditWeights(account, t, balances);
    for (const [id, share] of weights) {
      const part = amount * share;
      if (t >= weekAgo) weekBy.set(id, weekBy.get(id) + part);
      if (t >= today) todayBy.set(id, todayBy.get(id) + part);
      const credit = account.credits.find((c) => c.id === id);
      if (!credit?.anchor || t <= credit.anchor.at || t < firstAnchor) continue;
      spentBy.set(id, spentBy.get(id) + part);
      balances.set(id, balances.get(id) - part);
    }
  }
  const value = { balances, spentBy, weekBy, todayBy };
  poolMemo.key = key;
  poolMemo.value = value;
  return value;
}

function poolBalance(account) {
  const { balances } = poolState(account);
  const known = account.credits.filter((c) => c.anchor);
  if (!known.length) return null;
  const amount = known.reduce((n, c) => n + balances.get(c.id), 0);
  return { amount, currency: account.currency, at: Date.now(), auto: false, pool: true };
}
const poolStart = (account) => account.credits.reduce((n, c) => n + (Number(c.start) || 0), 0);

// 크레딧 하나: 남은 돈, 지금 속도로 바닥나는 날, 만료 전에 다 쓰는지
function creditInfo(account, credit) {
  const { balances, weekBy } = poolState(account);
  const amount = credit.anchor ? balances.get(credit.id) : null;
  const perDay = (weekBy.get(credit.id) || 0) / 7;
  const days = amount !== null && perDay > 0 ? amount / perDay : null;
  const expiry = expiryEnd(credit);
  const leftover = amount !== null && amount > 0 && expiry < Infinity && days !== null && Date.now() + days * 86400000 > expiry;
  return { amount, perDay, days, expiry, leftover };
}

// 가장 먼저 끝나는 크레딧(만료일 기준, 아직 남은 것 중)
function firstExpiring(account) {
  return account.credits
    .filter((c) => expiryEnd(c) < Infinity && expiryEnd(c) > Date.now() && (creditInfo(account, c).amount ?? 1) > 0)
    .sort((a, b) => expiryEnd(a) - expiryEnd(b))[0] || null;
}

/* ───── 크레딧 추가·빼기 ───── */

function addCredit(account) {
  if (!isPool(account)) {
    account.credits = [{ id: uid(), name: `${account.name} ①`, project: account.project || "", start: Number(account.start) || 0, expiry: account.expiry || "", anchor: account.anchor || null, mon: account.mon || null }];
    delete account.mon;
    delete account.project;
  }
  const n = account.credits.length + 1;
  account.credits.push({ id: uid(), name: `${account.name} ${"①②③④⑤⑥⑦⑧⑨⑩"[n - 1] || n}`, project: "", start: 0, expiry: "", anchor: null, mon: null });
  markDirty("cfg");
}

function removeCredit(account, creditId) {
  account.credits = account.credits.filter((c) => c.id !== creditId);
  // 주로 쓰던 크레딧을 뺐으면 남은 첫 크레딧으로
  if (account.mainCredit && !account.credits.some((c) => c.id === account.mainCredit)) account.mainCredit = account.credits[0]?.id;
  if (account.credits.length === 1) {
    // 하나만 남으면 원래 화면으로: 남은 크레딧 값을 계좌로 돌려놓는다
    const last = account.credits[0];
    account.start = last.start;
    account.expiry = last.expiry;
    account.anchor = last.anchor;
    if (last.mon) account.mon = last.mon;
    if (last.project) account.project = last.project;
    delete account.credits;
    delete account.split;
    delete account.mainCredit;
  }
  markDirty("cfg");
}

/* ───────────── 구글 모니터링 (모니터링 뷰어 권한 서비스 계정) ───────────── */

const monTokens = new Map(); // client_email → { token, exp }

function parseServiceJson(text) {
  let json;
  try {
    json = JSON.parse(String(text || "").trim());
  } catch {
    throw Error("json 형식이 아니에요. 파일 내용을 { 부터 } 까지 통째로 넣어 주세요");
  }
  if (json?.type !== "service_account" || !json.client_email || !json.private_key) throw Error("서비스 계정 json이 아니에요 (client_email, private_key가 없어요)");
  return json;
}

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
const b64urlText = (text) => b64url(new TextEncoder().encode(text));

async function monAccessToken(sa) {
  const hit = monTokens.get(sa.client_email);
  if (hit && hit.exp > Date.now() + 60000) return hit.token;
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const now = Math.floor(Date.now() / 1000);
  const aud = sa.token_uri || "https://oauth2.googleapis.com/token";
  const unsigned = `${b64urlText(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64urlText(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/monitoring.read", aud, iat: now, exp: now + 3600 }))}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned));
  let response;
  try {
    response = await ownFetch(aud, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${unsigned}.${b64url(sig)}`,
    });
  } catch {
    throw Error("브라우저에서 구글 로그인 서버에 접속하지 못했어요 (막혔거나 인터넷 문제)");
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) throw Error(`구글 로그인 실패: ${body.error_description || body.error || `HTTP ${response.status}`}`);
  monTokens.set(sa.client_email, { token: body.access_token, exp: Date.now() + (Number(body.expires_in) || 3600) * 1000 });
  return body.access_token;
}

// 프로젝트의 버텍스 토큰 수를 한 시간 단위로 받아 하루(한국 날짜)씩 더한다
async function readMonitoring(credit, days = 3) {
  const sa = parseServiceJson(credit.mon.json);
  const project = credit.project || sa.project_id;
  if (!project) throw Error("프로젝트 ID를 알 수 없어요");
  const token = await monAccessToken(sa);
  const end = new Date();
  const start = new Date(dayStart(dayKey(Date.now() - (days - 1) * 86400000)));
  const params = new URLSearchParams({
    filter: 'metric.type="aiplatform.googleapis.com/publisher/online_serving/token_count"',
    "interval.startTime": start.toISOString(),
    "interval.endTime": end.toISOString(),
    "aggregation.alignmentPeriod": "3600s",
    "aggregation.perSeriesAligner": "ALIGN_SUM",
    "aggregation.crossSeriesReducer": "REDUCE_SUM",
    pageSize: "1000",
  });
  const totals = {};
  let pageToken = "";
  for (let page = 0; page < 5; page++) {
    if (pageToken) params.set("pageToken", pageToken);
    let response;
    try {
      response = await ownFetch(`https://monitoring.googleapis.com/v3/projects/${encodeURIComponent(project)}/timeSeries?${params}`, { headers: { Authorization: `Bearer ${token}` } });
    } catch {
      throw Error("브라우저에서 구글 모니터링에 접속하지 못했어요");
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(`모니터링 읽기 실패: ${body.error?.message || `HTTP ${response.status}`}`);
    for (const series of body.timeSeries || []) {
      for (const point of series.points || []) {
        const t = Date.parse(point.interval?.startTime || point.interval?.endTime || "");
        const v = Number(point.value?.int64Value ?? point.value?.doubleValue ?? 0);
        if (!Number.isFinite(t) || !Number.isFinite(v)) continue;
        const k = dayKey(t);
        totals[k] = (totals[k] || 0) + v;
      }
    }
    pageToken = body.nextPageToken || "";
    if (!pageToken) break;
  }
  // 받은 날짜는 0 이라도 적어 둔다 (그날 안 썼다는 뜻)
  for (let t = start.getTime(); t <= Date.now(); t += 86400000) totals[dayKey(t)] ||= 0;
  return { project, totals };
}

async function syncMonitoring(account, credit, { full = false } = {}) {
  if (!hasMon(credit)) return false;
  try {
    const { project, totals } = await readMonitoring(credit, full || !credit.mon.at ? 30 : 3);
    credit.mon.days = { ...(credit.mon.days || {}), ...totals };
    // 62일보다 오래된 날짜는 지운다
    const cutoff = dayKey(Date.now() - KEEP_DAYS * 86400000);
    for (const k of Object.keys(credit.mon.days)) if (k < cutoff) delete credit.mon.days[k];
    credit.mon.project = project;
    credit.mon.at = Date.now();
    credit.mon.error = null;
    if (!credit.project) credit.project = project;
    markDirty("cfg");
    return true;
  } catch (error) {
    credit.mon.error = String(error?.message || error);
    credit.mon.errAt = Date.now();
    markDirty("cfg");
    return false;
  }
}

let monBusy = false;
async function syncAllMonitoring(force = false) {
  if (monBusy || !state.cfg?.setup) return;
  monBusy = true;
  try {
    for (const account of state.cfg.accounts) {
      const holders = isPool(account) ? account.credits : hasMon(account) ? [account] : [];
      for (const credit of holders) {
        if (!hasMon(credit)) continue;
        if (!force && credit.mon.at && Date.now() - credit.mon.at < 10 * 60000) continue;
        if (!force && credit.mon.errAt && Date.now() - credit.mon.errAt < 30 * 60000) continue;
        await syncMonitoring(account, credit);
      }
    }
    notifyChange();
  } finally {
    monBusy = false;
  }
}

/* ───────────── 화면: 첫 화면 크레딧 카드 ───────────── */

function creditCards(account) {
  const box = h("div.akb-credits");
  account.credits.forEach((credit, i) => {
    const info = creditInfo(account, credit);
    const start = Number(credit.start) || 0;
    const pct = info.amount !== null && start > 0 ? clamp(Math.round((info.amount / start) * 100), 0, 100) : null;
    const expiryText = credit.expiry ? `${dateText(expiryEnd(credit))} 만료` : "만료일 없음";
    box.append(
      h(
        "div.akb-cr",
        null,
        h(
          "div.akb-cr-top",
          null,
          h("b", null, credit.name),
          credit.project ? h("small", null, credit.project) : null,
          h("strong", null, info.amount === null ? "잔액을 적어 주세요" : money(info.amount, account.currency)),
          h("button.akb-mini-link", { type: "button", onClick: () => openCreditFix(account, credit) }, "수정"),
        ),
        h("div.akb-cr-bar", null, h("i", { style: { width: `${pct ?? 0}%`, background: CREDIT_COLORS[i % CREDIT_COLORS.length] } })),
        h(
          "div.akb-cr-meta",
          null,
          h("span", null, start > 0 && pct !== null ? `${money(start, account.currency)} 중 ${pct}%` : start > 0 ? `처음 ${money(start, account.currency)}` : "처음 받은 금액을 설정에서 적어 주세요"),
          h("span" + (info.leftover ? ".is-warn" : ""), null, info.leftover ? `${expiryText} · 다 못 쓰고 남을 것 같아요` : expiryText),
        ),
      ),
    );
  });
  return box;
}

function poolSub(account, bal) {
  const parts = [];
  if (account.currency === "KRW") parts.push(usd(bal.amount / state.cfg.fx.usd));
  else parts.push(`약 ${won(toKrw(bal.amount, account.currency))}`);
  const first = firstExpiring(account);
  parts.push(`크레딧 ${account.credits.length}개 합계${first ? ` · 가장 먼저 끝나는 건 ${dateText(expiryEnd(first))} (D-${Math.max(0, Math.ceil((expiryEnd(first) - Date.now()) / 86400000))})` : ""}`);
  return parts.join(", ");
}

/* ───────────── 화면: 크레딧 잔액 수정 시트 ───────────── */

function openCreditFix(account, credit) {
  openSheet((close) => {
    const info = creditInfo(account, credit);
    const input = h("input", { type: "text", inputmode: "decimal", autocomplete: "off", placeholder: info.amount !== null ? String(Math.round(info.amount)) : "" });
    const cmp = h("div.akb-cmp");
    const update = () => {
      const v = parseNum(input.value); // 쉼표 허용
      cmp.replaceChildren(
        ...[
          h("div", null, h("span", null, "지금까지 계산한 잔액"), h("b", null, info.amount !== null ? money(info.amount, account.currency) : "없음")),
          h("div", null, h("span", null, "콘솔 잔액"), h("b", null, Number.isFinite(v) ? money(v, account.currency) : "—")),
          info.amount !== null && Number.isFinite(v) ? h("div.is-diff", null, h("span", null, "차이"), h("b", null, `${v - info.amount >= 0 ? "+" : "−"}${money(Math.abs(v - info.amount), account.currency)}`)) : null,
        ].filter(Boolean),
      );
    };
    input.addEventListener("input", update);
    update();
    const save = () => {
      const v = parseNum(input.value); // 쉼표 허용
      if (!Number.isFinite(v)) return input.focus();
      const at = Date.now();
      state.fixes.push({ t: at, acct: account.id, credit: credit.id, name: credit.name, calc: info.amount !== null ? Math.round(info.amount * 100) / 100 : v, actual: v });
      credit.anchor = { amount: v, at };
      if (!credit.start) credit.start = v;
      markDirty("fixes", "cfg");
      close();
      renderPanel();
      syncMenubar();
    };
    input.addEventListener("keydown", (event) => event.key === "Enter" && save());
    requestAnimationFrame(() => input.focus());
    return h(
      "div",
      null,
      h("h3", null, `${credit.name} 잔액 수정`),
      h("p.akb-help", null, "이 계정의 구글 클라우드 콘솔 → 결제 → 크레딧 화면에 보이는 남은 금액을 적어 주세요. 이 값부터 다시 계산해요."),
      h("div.akb-bigin", null, input, h("em", null, account.currency === "USD" ? "$" : "원")),
      cmp,
      h("div.akb-acts", null, h("button.is-ghost", { type: "button", onClick: close }, "취소"), h("button.is-primary", { type: "button", onClick: save }, "이 금액으로 수정")),
    );
  });
}

/* ───────────── 화면: 설정의 크레딧 칸 ───────────── */

function creditSection(account) {
  const sec = h("section.akb-sec", null, h("h3", null, "크레딧"), h("p.akb-hint", null, "중계 서버에 물린 계정마다 크레딧 한 칸이에요. 모니터링 뷰어용 json을 넣으면 그 프로젝트가 실제로 쓴 비율대로 나눠요."));
  account.credits.forEach((credit, i) => {
    const info = creditInfo(account, credit);
    sec.append(
      h(
        "div.akb-cr.is-edit",
        null,
        h(
          "div.akb-cr-top",
          null,
          h("i.akb-cr-dot", { style: { background: CREDIT_COLORS[i % CREDIT_COLORS.length] } }),
          h("b", null, credit.name),
          credit.project ? h("small", null, credit.project) : null,
          h("strong", null, info.amount === null ? "잔액 없음" : money(info.amount, account.currency)),
          h("button.akb-mini-link", { type: "button", onClick: () => openCreditFix(account, credit) }, "수정"),
          h(
            "button.akb-del",
            {
              type: "button",
              "aria-label": "크레딧 빼기",
              title: "크레딧 빼기",
              onClick: () => {
                if (!window.confirm(`「${credit.name}」 크레딧을 뺄까요? 적어 둔 잔액과 모니터링 json도 같이 지워져요.`)) return;
                removeCredit(account, credit.id);
                renderPanel();
                syncMenubar();
              },
            },
            icon("x", 13),
          ),
        ),
        field("이름", null, textInput(credit.name, (v) => ((credit.name = v || credit.name), saveCfg(), renderPanel()))),
        field("처음 받은 크레딧", null, numberInput(credit.start, (v) => ((credit.start = v), saveCfg(), renderPanel()), account.currency === "KRW" ? "원" : account.currency, { clearable: true })),
        field("만료일", null, textInput(credit.expiry, (v) => ((credit.expiry = v), saveCfg(), renderPanel()), { type: "date" })),
        monRow(account, credit, "모니터링 뷰어용 json을 넣으면 실제 비율로 나눠요"),
      ),
    );
  });
  sec.append(h("button.akb-linkbtn", { type: "button", onClick: () => (addCredit(account), renderPanel()) }, icon("plus", 14), "크레딧 추가"));
  const mode = splitMode(account);
  sec.append(
    h(
      "div.akb-field.is-stack",
      null,
      h("label", null, "쓴 돈을 크레딧에 어떻게 나눌까요?", h("small", null, "중계가 어느 키로 보냈는지 직접은 알 수 없어서, 모니터링 비율이 가장 정확해요")),
      chips(Object.entries(SPLIT_LABEL), mode, (v) => ((account.split = v), saveCfg(), renderPanel(), syncMenubar())),
    ),
  );
  if (mode === "main")
    sec.append(
      field(
        "주로 쓰는 크레딧",
        "이 크레딧에서 먼저 빼고, 바닥나면 다음 크레딧에서 빼요",
        chips(
          account.credits.map((c) => [c.id, c.name]),
          account.mainCredit || account.credits[0].id,
          (v) => ((account.mainCredit = v), saveCfg(), renderPanel()),
        ),
      ),
    );
  // 오늘 나눈 비율
  const { todayBy } = poolState(account);
  let shares = account.credits.map((c) => todayBy.get(c.id) || 0);
  let label = "오늘 쓴 돈을 이렇게 나눴어요";
  if (!shares.some((v) => v > 0)) {
    const w = creditWeights(account, Date.now(), poolState(account).balances);
    shares = account.credits.map((c) => w.get(c.id) || 0);
    label = "지금 쓰면 이렇게 나눠요";
  }
  const total = shares.reduce((a, b) => a + b, 0) || 1;
  sec.append(
    h("p.akb-hint.is-tight", null, label),
    h("div.akb-share", null, ...account.credits.map((c, i) => h("i", { style: { width: `${(shares[i] / total) * 100}%`, background: CREDIT_COLORS[i % CREDIT_COLORS.length] } }))),
    h("div.akb-share-leg", null, ...account.credits.map((c, i) => h("span", null, h("i", { style: { background: CREDIT_COLORS[i % CREDIT_COLORS.length] } }), `${c.name} ${Math.round((shares[i] / total) * 100)}%`))),
    h("div.akb-warnbox", null, "모니터링 뷰어 권한만 있는 json을 넣어 주세요. json은 이 마리나라 서버에만 저장되고 백업 파일에는 들어가지 않아요."),
  );
  return sec;
}

// 모니터링 연결 상태 한 줄 (크레딧 칸, 계좌 하나일 때 계좌 칸에서 같이 쓴다)
function monRow(account, holder, emptyHint) {
  const mon = holder.mon;
  const status = !hasMon(holder)
    ? h("span.akb-monst.is-none", null, "json 없음")
    : mon.error
      ? h("span.akb-monst.is-bad", null, "읽기 실패")
      : mon.at
        ? h("span.akb-monst.is-ok", null, "모니터링 연결됨")
        : h("span.akb-monst", null, "확인 중…");
  const todayTokens = mon?.days?.[dayKey(Date.now())];
  return h(
    "div.akb-mon",
    null,
    h(
      "span",
      null,
      status,
      mon?.error ? h("small.akb-bad", null, mon.error) : mon?.at ? h("small", null, `${holder.project ? `${holder.project} · ` : ""}오늘 토큰 ${num(todayTokens || 0)} · ${agoText(mon.at)} 읽음`) : !hasMon(holder) ? h("small", null, emptyHint) : null,
    ),
    h(
      "span.akb-mon-btns",
      null,
      hasMon(holder) ? h("button.akb-mini-link", { type: "button", onClick: async (event) => ((event.currentTarget.textContent = "읽는 중…"), await syncMonitoring(account, holder, { full: true }), notifyChange(), renderPanel()) }, "연결 시험") : null,
      hasMon(holder) && !isPool(account)
        ? h("button.akb-mini-link", { type: "button", onClick: () => (delete account.mon, markDirty("cfg"), renderPanel()) }, "빼기")
        : null,
      h("button.akb-mini-link", { type: "button", onClick: () => openJsonSheet(account, holder) }, hasMon(holder) ? "json 바꾸기" : "json 넣기"),
    ),
  );
}

function openJsonSheet(account, credit) {
  openSheet((close) => {
    const area = h("textarea.akb-json", { rows: 7, placeholder: '{\n  "type": "service_account",\n  "project_id": "...",\n  ...\n}', spellcheck: "false" });
    const file = h("input", { type: "file", accept: ".json,application/json" });
    file.addEventListener("change", async () => {
      const f = file.files?.[0];
      if (f) area.value = await f.text();
    });
    const msg = h("p.akb-help");
    const saveBtn = h("button.is-primary", { type: "button" }, "저장하고 연결 시험");
    saveBtn.addEventListener("click", async () => {
      let sa;
      try {
        sa = parseServiceJson(area.value);
      } catch (error) {
        msg.textContent = error.message;
        msg.className = "akb-help akb-bad";
        return;
      }
      credit.mon = { json: area.value.trim(), project: sa.project_id || "", days: {}, at: null, error: null };
      if (!credit.project) credit.project = sa.project_id || "";
      markDirty("cfg");
      saveBtn.disabled = true;
      msg.textContent = "구글 모니터링에 연결해 보는 중…";
      msg.className = "akb-help";
      const ok = await syncMonitoring(account, credit, { full: true });
      saveBtn.disabled = false;
      notifyChange();
      if (!ok) {
        msg.textContent = `${credit.mon.error} — json은 저장했어요.${isPool(account) ? " 연결될 때까지 이 크레딧은 「똑같이」로 어림해요." : ""}`;
        msg.className = "akb-help akb-bad";
        return;
      }
      close();
      renderPanel();
    });
    return h(
      "div",
      null,
      h("h3", null, `${credit.name || account.name} 모니터링 json`),
      h("p.akb-help", null, "모니터링 뷰어 권한만 있는 서비스 계정 json 파일을 고르거나, 내용을 { 부터 } 까지 통째로 붙여 넣어 주세요."),
      h("label.akb-filebtn", null, icon("plus", 14), "json 파일 고르기", file),
      area,
      msg,
      h("div.akb-acts", null, h("button.is-ghost", { type: "button", onClick: close }, "닫기"), saveBtn),
    );
  });
}

/* ───────────── 가계부에 안 잡힌 사용 찾기 (구글이 센 토큰 vs 가계부 기록) ───────────── */

const GAP_MIN_TOKENS = 20000;
const gapMemo = { key: "", value: [] };

function gapDays(account) {
  if (!account || account.mode !== "manual") return [];
  const holders = isPool(account) ? account.credits : [account];
  if (!holders.every((x) => hasMon(x) && x.mon.at && !x.mon.error)) return [];
  const fx = state.cfg.fx;
  const key = `${account.id}|${dataRev}|${fx.usd}|${fx.cny}|${state.log.length}|${holders.map((x) => x.mon.at).join(",")}|${JSON.stringify(account.gaps || {})}`;
  if (gapMemo.key === key) return gapMemo.value;
  const anchorAt = isPool(account) ? Math.min(...account.credits.map((c) => c.anchor?.at ?? Infinity)) : (account.anchor?.at ?? Infinity);
  const ledger = {};
  let weekTok = 0;
  let weekKrw = 0;
  for (const e of state.log) {
    if (e[E.acct] !== account.id || e[E.kind] === "gap") continue;
    const k = dayKey(e[E.t]);
    const d = (ledger[k] ||= { tok: 0, krw: 0, priced: 0 });
    const tok = (e[E.inp] || 0) + (e[E.out] || 0);
    d.tok += tok;
    if (e[E.usd] >= 0) {
      d.krw += e[E.krw];
      d.priced += tok;
      if (e[E.t] > Date.now() - 8 * 86400000) (weekTok += tok), (weekKrw += e[E.krw]);
    }
  }
  const out = [];
  for (let i = 1; i <= 7; i++) {
    const k = dayKey(Date.now() - i * 86400000);
    if (account.gaps?.[k]) continue;
    const dayEnd = nextDayStart(k);
    if (dayEnd <= anchorAt) continue; // 잔액을 적은 날 전은 이미 콘솔 잔액에 들어 있다
    if (!holders.every((x) => Number.isFinite(x.mon.days?.[k]) && x.mon.at > dayEnd + 30 * 60000)) continue;
    const google = holders.reduce((n, x) => n + x.mon.days[k], 0);
    const mine = ledger[k]?.tok || 0;
    const miss = google - mine;
    if (miss < Math.max(GAP_MIN_TOKENS, mine * 0.1)) continue;
    const per = ledger[k]?.priced > 0 ? ledger[k].krw / ledger[k].priced : weekTok > 0 ? weekKrw / weekTok : null;
    out.push({ day: k, tokens: miss, krw: per ? miss * per : null, google, mine });
  }
  gapMemo.key = key;
  gapMemo.value = out;
  return out;
}

function applyGaps(account, gaps) {
  account.gaps ||= {};
  for (const g of gaps) {
    if (g.krw !== null) {
      const t = nextDayStart(g.day) - 60000;
      const entry = new Array(17).fill(null);
      entry[E.t] = t;
      entry[E.acct] = account.id;
      entry[E.kind] = "gap";
      entry[E.model] = "구글 모니터링 어림";
      entry[E.inp] = Math.round(g.tokens);
      entry[E.cache] = 0;
      entry[E.cw] = 0;
      entry[E.out] = 0;
      entry[E.think] = 0;
      entry[E.krw] = Math.round(g.krw * 100) / 100;
      entry[E.usd] = Math.round((g.krw / state.cfg.fx.usd) * 1e6) / 1e6;
      entry[E.key] = `gap:${account.id}:${g.day}`;
      entry[E.label] = "가계부에 안 잡힌 사용";
      entry[E.x] = { est: true, google: g.google, mine: g.mine };
      if (!state.keys.has(entry[E.key])) {
        let i = state.log.length;
        while (i > 0 && state.log[i - 1][E.t] > t) i--;
        state.log.splice(i, 0, entry);
        state.keys.add(entry[E.key]);
      }
    }
    account.gaps[g.day] = g.krw !== null ? "applied" : "ignored";
  }
  // 오래된 표시는 지운다
  const cutoff = dayKey(Date.now() - 30 * 86400000);
  for (const k of Object.keys(account.gaps)) if (k < cutoff) delete account.gaps[k];
  markDirty("log", "cfg");
  notifyChange();
}

function gapNotice(account) {
  const gaps = gapDays(account);
  if (!gaps.length) return null;
  const latest = gaps[0];
  const sum = gaps.reduce((n, g) => n + (g.krw || 0), 0);
  const tokens = gaps.reduce((n, g) => n + g.tokens, 0);
  const when = gaps.length === 1 ? (latest.day === dayKey(Date.now() - 86400000) ? "어제" : dateText(dayStart(latest.day))) : `최근 ${gaps.length}일 동안`;
  return h(
    "div.akb-gap",
    null,
    h(
      "span",
      null,
      h("b", null, "구글이 센 토큰이 가계부보다 많아요."),
      h("br"),
      `${when} 가계부에 안 잡힌 약 ${num(Math.round(tokens))}토큰${sum > 0 ? `(약 ${won(sum)})` : ""}이 있어요. 마리나라 화면을 닫아 둔 동안이나, 같은 키를 쓰는 다른 프로그램에서 쓴 것 같아요.`,
    ),
    h(
      "span.akb-gap-btns",
      null,
      sum > 0 ? h("button.akb-mini-link", { type: "button", onClick: () => (applyGaps(account, gaps), renderPanel(), syncMenubar()) }, "잔액에서 빼기") : null,
      h("button.akb-mini-link.is-faint", { type: "button", onClick: () => (applyGaps(account, gaps.map((g) => ({ ...g, krw: null }))), renderPanel()) }, "무시"),
    ),
  );
}
/* ───────────── 메뉴줄 ───────────── */

const bar = { button: null, where: null };

function menubarAccount() {
  const accounts = state.cfg?.accounts || [];
  const chatId = currentChatId();
  const hit = chatId ? cache.chatConn.get(chatId) : null;
  const conn = hit?.connectionId ? (cache.connections || []).find((c) => c.id === hit.connectionId) : null;
  const id = conn ? accountForConnection(conn) : state.cfg?.rest;
  return acctById(id) || accounts.find((a) => a.type !== "copilot") || accounts[0] || null;
}

function menubarLabel() {
  if (!state.cfg?.setup) return "가계부";
  if (!state.cfg.menubar) return "";
  const account = menubarAccount();
  if (!account) return "";
  if (account.type === "copilot") return account.auto?.balance !== undefined ? `${num(account.auto.balance)}번` : "";
  const bal = balanceOf(account);
  return bal ? money(bal.amount, bal.currency) : "";
}

// 메뉴줄에는 지갑 아이콘만 둔다(옆 버튼과 같은 크기라 어떤 테마에서도 안 겹친다). 금액은 마우스를 올리면.
function fillLauncher(node) {
  const label = menubarLabel();
  const account = menubarAccount();
  const title = account ? `API 가계부 — ${account.name}${label ? ` ${label} 남음` : ""}` : "API 가계부";
  if (node.dataset.akbKey === title) return;
  node.dataset.akbKey = title;
  node.setAttribute("aria-label", title);
  node.replaceChildren(icon("wallet", 16));
}

let tipNode = null;
function showTip(anchor) {
  hideTip();
  const account = menubarAccount();
  if (!account || !state.cfg?.setup) return;
  const label = menubarLabel();
  const monthSpent = account.type === "copilot" ? null : spentKrw(account.id, monthRange()[0], Date.now());
  tipNode = h(
    "div.akb-hover",
    { role: "tooltip" },
    h("div", null, h("b", null, label || "—"), account.type === "copilot" ? " 남은 요청" : " 남음"),
    h("small", null, `${account.name}${monthSpent != null ? ` · 이번 달 ${won(monthSpent)} 씀` : ""}`),
  );
  document.body.append(tipNode);
  const r = anchor.getBoundingClientRect();
  const w = tipNode.offsetWidth;
  tipNode.style.top = `${Math.round(r.bottom + 8)}px`;
  tipNode.style.left = `${Math.round(clamp(r.left + r.width / 2 - w / 2, 8, window.innerWidth - w - 8))}px`;
}
function hideTip() {
  tipNode?.remove();
  tipNode = null;
}

function makeLauncher(sample) {
  const node = h("button.akb-launch", {
    type: "button",
    "data-akb": "",
    "data-ph-own": "",
    onClick: () => (hideTip(), ui.open ? closeLedger() : openLedger()),
    onMouseenter: (event) => !isPhone() && showTip(event.currentTarget),
    onMouseleave: hideTip,
  });
  if (sample) node.className = `${sample.className} akb-launch`;
  return node;
}

function syncMenubar() {
  if (akbDisposed) return;
  if (state.cfg?.setup && state.cfg.menubar === false) {
    if (bar.button?.isConnected) hideTip(); // 버튼이 사라지면 떠 있던 풍선도 같이
    bar.button?.remove();
    return;
  }
  const topbar = document.querySelector('[data-component="TopBar"]');
  const scrap = topbar?.querySelector(".scrapbook-header .scrapbook-nav-actions");
  const left = topbar?.querySelector(".mari-topbar-left-controls");
  const host = scrap || left;
  if (!host) return;
  const where = scrap ? "scrap" : "left";
  if (!bar.button || bar.where !== where) {
    if (bar.button) hideTip(); // 새 버튼으로 바꿀 때는 마우스가 떠나지 않아도 풍선을 닫는다
    bar.button?.remove();
    bar.button = makeLauncher(host.querySelector("button:not([data-akb])"));
    bar.where = where;
  }
  fillLauncher(bar.button);
  if (bar.button.parentElement !== host) {
    if (scrap) scrap.insertBefore(bar.button, scrap.querySelector(".scrapbook-tool-sep") || scrap.firstChild);
    else left.append(bar.button);
  }
}

/* ───────────── 답장 메뉴의 영수증 버튼 ───────────── */

function syncMessageButtons() {
  if (akbDisposed || !state.cfg?.setup) return;
  for (const message of document.querySelectorAll('[data-message-role="assistant"][data-message-id]')) {
    const sample = [...message.querySelectorAll(".mari-chat-message-action")].find((b) => b.closest("[data-message-id]") === message);
    const row = sample?.parentElement;
    if (!row || row.querySelector(":scope > .akb-msg-btn")) continue;
    const id = message.getAttribute("data-message-id");
    const button = h("button", {
      type: "button",
      title: "영수증",
      "aria-label": "영수증",
      "data-akb": "",
      onClick: (event) => {
        event.stopPropagation();
        openReceipt(id, message.closest("[data-chat-id]")?.dataset.chatId || currentChatId(), turnForMessage(id)?.main?.[E.key] || null);
      },
    });
    button.className = `${sample.className.replace(/\bmari-[\w-]*thinking[\w-]*\b/g, "")} akb-msg-btn`;
    button.append(icon("receipt", 16));
    row.append(button);
  }
}

/* ───────────── 시작과 정리 ───────────── */

let lastChat = null;
function watchChat() {
  const chatId = currentChatId();
  if (chatId && chatId !== lastChat) {
    lastChat = chatId;
    chatInfo(chatId).then(() => syncMenubar());
    backfillChat(chatId);
  }
}

let domTimer = 0;
function queueDom() {
  if (domTimer || akbDisposed) return;
  domTimer = marinara.setTimeout(() => {
    domTimer = 0;
    safe("메뉴줄", syncMenubar)();
    safe("영수증 버튼", syncMessageButtons)();
    safe("채팅방 바뀜", watchChat)();
  }, 350);
}

listeners.add(() => {
  safe("메뉴줄", syncMenubar)();
  safe("영수증 버튼", syncMessageButtons)();
  // 설정을 고치는 중이거나 작은 창이 떠 있으면 다시 그리지 않는다(입력 중인 글이 사라지지 않게).
  if (ui.open && ui.tab !== "settings" && ui.tab !== "onboard" && !ui.sheet) softRender();
});

async function boot() {
  await loadState();
  if (akbDisposed) return;
  installFetchWatch();
  const observer = new MutationObserver(queueDom);
  observer.observe(document.body, { childList: true, subtree: true });
  onCleanup(() => observer.disconnect());
  const onKey = (event) => {
    if (event.key !== "Escape") return;
    if (ui.sheet) {
      ui.sheet.remove();
      ui.sheet = null;
    } else if (ui.receipt) closeReceipt();
    else if (ui.open) closeLedger();
  };
  document.addEventListener("keydown", onKey);
  onCleanup(() => document.removeEventListener("keydown", onKey));
  queueDom();
  connections().then(syncMenubar);
  refreshFx(false).catch(() => {});
  if (state.cfg.setup) {
    autoBindGroups()
      .then(() => refreshBalances(false))
      .catch(() => {});
    autoPriceAll(false).catch(() => {});
    syncMemory(null).catch(() => {});
    syncAllMonitoring(false).catch(() => {});
  }
  // 기억서재·잔액은 몇 분마다, 메뉴줄 금액은 1분마다 새로.
  marinara.setInterval(() => {
    if (document.hidden || !state.cfg.setup) return;
    syncMemory(null).catch(() => {});
    refreshBalances(false).catch(() => {});
    refreshFx(false).catch(() => {});
    autoPriceAll(false).catch(() => {});
    syncAllMonitoring(false).catch(() => {});
    syncNow();
  }, 5 * 60000);
  marinara.setInterval(() => safe("메뉴줄", syncMenubar)(), 60000);
  const flush = () => saveNow();
  window.addEventListener("pagehide", flush);
  onCleanup(() => window.removeEventListener("pagehide", flush));
  // 다른 앱이나 탭에 갔다가 돌아오면 서버의 최신 설정을 받아 오고, 떠날 때는 바꾼 걸 바로 저장한다.
  const onVisible = () => (document.hidden ? state.dirty.size && syncNow() : syncNow());
  document.addEventListener("visibilitychange", onVisible);
  onCleanup(() => document.removeEventListener("visibilitychange", onVisible));
}

// 다른 기기에서 바뀐 게 들어오면 메뉴줄과 가계부 창을 새로 그린다.
sync.listeners.add(() => {
  notifyChange();
  if (!ui.open) return;
  if (ui.acct !== "all" && !acctById(ui.acct)) ui.acct = "all";
  if (ui.tab === "onboard" && state.cfg.setup) ui.tab = "ledger";
  const typing = document.activeElement?.closest?.(".akb-panel input, .akb-panel textarea, .akb-panel select");
  if (ui.sheet || typing) softRender(800);
  else renderPanel();
});

marinara.onCleanup(async () => {
  akbDisposed = true;
  for (const fn of akbCleanups.splice(0).reverse()) safe("정리", fn)();
  closeLedger();
  closeReceipt();
  ui.sheet?.remove();
  bar.button?.remove();
  hideTip();
  for (const node of document.querySelectorAll(".akb-msg-btn, .akb-cost, .akb-cost-line, .akb-toast, .akb-hover")) node.remove();
  try {
    // 하던 맞추기가 끝나길 기다린 뒤, 남은 변경을 한 번 더 저장한다.
    if (sync.current) await sync.current;
    if (state.dirty.size) await runSync(true);
  } catch {
    /* 정리 중 저장 실패는 넘긴다 */
  }
});

boot().catch((error) => marinara.log.error("[API 가계부] 시작하지 못했어요", error));
