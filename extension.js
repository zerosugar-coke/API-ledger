// API 가계부 — 마리나라에서 쓴 API 비용을 계좌별로 적고 보여 주는 확장
// 답장·에이전트·다른 확장·기억서재가 쓴 토큰을 그때의 단가와 환율로 계산해 기록한다.
"use strict";

const AKB_VERSION = "1.3.10";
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
    hosts: ["githubcopilot.com"],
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
    fabSide: "right", // 1.3.6: 메뉴줄 아이콘을 끄면 뜨는 지갑 버튼 자리(left | right). 끌어 옮긴 자리는 기기마다 localStorage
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
    copilot: type === "copilot" ? { user: "", plan: "pro", allowance: COPILOT_PLANS.pro, reqAllowance: 300, payDay: 0, payDate: "" } : undefined,
    budget: { month: 0, day: 0 }, // 1.3.6: 한도는 계좌마다
    alertPct: 20, // 1.3.6: 잔액 알림 %도 계좌마다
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
    // 단가를 나중에 적어 다시 계산한 줄이 있으면 그쪽을 남긴다. 깃허브 잔액으로 확인한 코파일럿 줄도 확인한 쪽을 남긴다
    const lp = l[E.usd] >= 0;
    const rp = r[E.usd] >= 0;
    const lc = !!l[E.x]?.cc;
    const rc = !!r[E.x]?.cc;
    out.push(lp !== rp ? (lp ? l : r) : lc !== rc ? (lc ? l : r) : same(l, r) ? r : l);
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
  migrateCfg(state.cfg);
}

// 1.3.6: 하루 한도·잔액 알림이 계좌마다 따로. 예전 공통 값을 그대로 옮겨 준다(공통 하루 한도 칸은 1.3.5 기기를 위해 남겨 둔다).
// 서버에서 읽은 설정에도 똑같이 해 둔다. 그래야 옮긴 값이 "이 기기에서 고친 것"으로 잘못 보여 다른 기기가 고친 한도를 덮지 않는다.
function migrateCfg(cfg) {
  if (!isObj(cfg) || !Array.isArray(cfg.accounts)) return cfg;
  for (const a of cfg.accounts) {
    if (!isObj(a)) continue;
    if (!isObj(a.budget)) a.budget = { month: 0, day: Number(cfg.budget?.day) || 0 };
    else {
      if (a.budget.month === undefined) a.budget.month = 0;
      if (a.budget.day === undefined) a.budget.day = 0;
    }
    if (a.alertPct === undefined) a.alertPct = cfg.alertPct === undefined ? 20 : Number(cfg.alertPct) || 0;
    if (a.type === "copilot") migrateCopilot(a);
  }
  return cfg;
}

/* ───── 코파일럿: 1.3.9부터 AI 크레딧(1크레딧 = $0.01)으로 센다. 연간 요금제는 기간이 끝날 때까지 요청 횟수 ───── */

// 한 달에 받는 크레딧(기본 + 덤). 깃허브가 덤을 바꿀 수 있어서 설정에서 고쳐 적을 수 있다.
const COPILOT_PLANS = { pro: 1500, proplus: 7000, max: 20000 };
const COPILOT_PLAN_CHIPS = [["pro", "Pro"], ["proplus", "Pro+"], ["max", "Max"], ["custom", "직접 적기"], ["annual", "연간"]];
const copIsReq = (a) => a?.copilot?.plan === "annual";
const copUnit = (a) => (copIsReq(a) ? "REQ" : "CRD");
const copAllowance = (a) => Number(copIsReq(a) ? a?.copilot?.reqAllowance : a?.copilot?.allowance) || 0;
// 크레딧 숫자: 10보다 작으면 소수 한 자리(0.4), 그보다 크면 반올림
function crd(n) {
  const v = Number(n) || 0;
  if (v > 0 && v < 0.095) return String(Math.round(v * 100) / 100);
  return v > 0 && v < 10 ? String(Math.round(v * 10) / 10) : num(v);
}
// 크레딧 여러 줄을 소수 한 자리로 적되, 더한 값이 합계(반올림한 값)와 꼭 맞게 나눈다. 맞출 수 없는 경우는 null.
function crdFit(values, total) {
  const sum = values.reduce((n, v) => n + v, 0);
  if (!(total >= 0.095 && total < 9.95) || Math.abs(sum - total) > 0.005) return null;
  if (values.some((v) => v < 0 || (v > 0 && v < 0.095))) return null;
  const units = values.map((v) => Math.floor(v * 10 + 1e-9));
  let left = Math.round(total * 10) - units.reduce((n, u) => n + u, 0);
  const order = values.map((v, i) => [v * 10 - units[i], i]).sort((x, y) => y[0] - x[0]);
  for (const [, i] of order) {
    if (left <= 0) break;
    units[i]++;
    left--;
  }
  return left ? null : units.map((u) => String(u / 10));
}
// 마리나라에서 코파일럿 연결로 쓴 기록(x.cp). 달러 대신 크레딧으로 보여 주고, 다른 계좌의 돈 합계에는 넣지 않는다.
// x.co: 한 달 크레딧을 다 쓴 뒤라 따로 청구되는 턴(달러로 보여 줌) · x.cq: 방금 쓴 턴이라 깃허브 잔액과 맞춰 볼 것
// x.cc: 깃허브 잔액이 줄어든 만큼으로 확인한 값 · x.ce: 확인 전에 가계부가 계산했던 달러
const isCopE = (e) => !!e?.[E.x]?.cp;
const copOverE = (e) => !!e?.[E.x]?.co;
const copPendE = (e) => isCopE(e) && !e[E.x].cc;
const COP_GIVEUP = 24 * 3600000; // 이만큼 지나도 깃허브에 안 잡히면 더 맞춰 보지 않는다
// 코파일럿 기록 묶음의 합: 크레딧(cr), 따로 청구되는 달러(over), 아직 확인 전인 줄이 있는지(pend)
function copSum(list) {
  const out = { cr: 0, over: 0, pend: false, n: 0 };
  for (const e of list) {
    if (!isCopE(e)) continue;
    out.n++;
    if (copPendE(e)) out.pend = true;
    if (!(e[E.usd] > 0)) continue;
    if (copOverE(e)) out.over += e[E.usd];
    else out.cr += e[E.usd] * 100;
  }
  return out;
}
// "약 12 크레딧" · "$0.12" · "12 크레딧 + $0.12"
function copSumText(s) {
  const parts = [];
  if (s.cr > 0 || !(s.over > 0)) parts.push(`${crd(s.cr)} 크레딧`);
  if (s.over > 0) parts.push(usd(s.over));
  return `${s.pend ? "약 " : ""}${parts.join(" + ")}`;
}
// 크레딧 방식 코파일럿 계좌만 마리나라 연결을 묶어 턴마다 계산한다(연간 요금제는 요청 횟수만 본다)
const copTurns = (a) => a?.type === "copilot" && !copIsReq(a);
const copAmount = (a, n) => (copIsReq(a) ? `${num(n)}번` : `${crd(n)} 크레딧`);
// 받아 둔 사용량. 세는 방식(크레딧·요청)을 바꾼 뒤의 옛 숫자는 쓰지 않는다.
function copAuto(a) {
  const x = a?.auto;
  if (!x) return null;
  return x.used !== undefined && x.currency !== copUnit(a) ? null : x;
}
// 1.3.8까지는 요청 횟수만 있었다. 적어 둔 요청 수는 연간 요금제용으로 남기고, 크레딧 방식으로 옮긴다.
function migrateCopilot(a) {
  if (!isObj(a.copilot)) a.copilot = { user: "" };
  const c = a.copilot;
  if (c.plan === undefined) {
    const old = Number(c.allowance) || 0;
    c.reqAllowance = old || 300;
    c.plan = old >= 1500 ? "proplus" : "pro";
    c.allowance = COPILOT_PLANS[c.plan];
  }
  if (c.reqAllowance === undefined) c.reqAllowance = 300;
  if (c.payDay === undefined) c.payDay = 0;
  if (c.payDate === undefined) c.payDate = "";
}
// 다음 결제일(그날 0시). 매달 N일이면 이번 달이나 다음 달, 연간이면 적어 둔 날짜를 해마다 넘긴다. 없는 날(31일 등)은 그 달 마지막 날.
function copNextPay(a, nowT = Date.now()) {
  const c = a?.copilot;
  if (!c) return null;
  const now = new Date(nowT);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const at = (y, mo, d) => new Date(y, mo, Math.min(d, new Date(y, mo + 1, 0).getDate())).getTime();
  if (c.plan === "annual") {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(c.payDate || ""));
    if (!m) return null;
    const mo = Number(m[2]) - 1;
    const d = Number(m[3]);
    if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;
    let y = Math.max(Number(m[1]), now.getFullYear() - 1);
    while (at(y, mo, d) < today) y++;
    return at(y, mo, d);
  }
  const day = Math.floor(Number(c.payDay) || 0);
  if (day < 1 || day > 31) return null;
  const t = at(now.getFullYear(), now.getMonth(), day);
  return t >= today ? t : at(now.getFullYear(), now.getMonth() + 1, day);
}
function copPayText(a, nowT = Date.now()) {
  const t = copNextPay(a, nowT);
  if (!t) return "";
  const now = new Date(nowT);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const left = Math.round((t - today) / 86400000);
  const d = new Date(t);
  return `다음 결제일 ${d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}년 ` : ""}${dateText(t, true)} (${left ? `${left}일 남음` : "오늘"})`;
}

// 계좌 한도(원). 0이면 안 씀
const acctLimit = (a) => ({ month: Number(a?.budget?.month) || 0, day: Number(a?.budget?.day) || 0 });
const acctAlertPct = (a) => (a?.alertPct === undefined ? 20 : Number(a.alertPct) || 0);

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
    migrateCfg(raw.cfg);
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
    migrateCfg(remote.cfg);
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
    // 단가가 없던 줄(달러 -1)과 코파일럿 크레딧으로 낸 줄은 호출 수만 센다(크레딧은 돈 합계에 넣지 않는다)
    if (entry[E.usd] >= 0 && !isCopE(entry)) {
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
/* ───────────── 1.3.6 다꾸 그림 도구 ───────────── */
// 영수증·가계부 창·설정이 같이 쓰는 손그림 조각. 모두 HTML 문자열을 돌려준다.
// 사용자 글(채팅방 이름, 모델 이름 등)은 반드시 esc()로 감싼다.

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// 손떨림 필터(id="akb-wob")를 한 번만 넣는다. class="akb-wob"인 svg에 걸린다.
function ensureKit() {
  if (document.getElementById("akb-kit-defs")) return;
  const holder = document.createElement("div");
  holder.id = "akb-kit-defs";
  holder.setAttribute("aria-hidden", "true");
  holder.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
  holder.innerHTML =
    '<svg width="0" height="0"><defs><filter id="akb-wob"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="2.6"/></filter><filter id="akb-wobs" x="-2%" y="-60%" width="104%" height="220%"><feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7"/><feDisplacementMap in="SourceGraphic" scale="1.8"/></filter></defs></svg>';
  document.body.append(holder);
  onCleanup(() => holder.remove());
}

// HTML 문자열 → 노드 하나(감싼 div)
function frag(html, cls = "") {
  const node = document.createElement("div");
  if (cls) node.className = cls;
  node.innerHTML = html;
  return node;
}

// 종류별 색 [바탕, 선, 글자]
const KIT_COLORS = {
  in: { k: "입력", light: ["#ece9fb", "#a79ee6", "#6c63c9"], dark: ["#3a3557", "#8f86d6", "#b9b2f2"] },
  cw: { k: "캐시 쓰기", light: ["#fbf2d3", "#e1c46a", "#9a7614"], dark: ["#4a4126", "#c9a84e", "#ecd27e"] },
  cr: { k: "캐시 읽기", light: ["#dff3ea", "#86cbad", "#2f8a6b"], dark: ["#24463a", "#5fae8c", "#93dcbb"] },
  out: { k: "출력", light: ["#fdebdf", "#eeb08c", "#c46a3a"], dark: ["#4d3326", "#d48a62", "#f3b28c"] },
};
// 쓰임새(답장/삽화/에이전트/기억서재/다른 확장/빈 곳) 색 [바탕, 선, 글자, 짧은 이름]
const KIT_KIND = {
  chat: ["#ece9fb", "#a79ee6", "#5b52b8", "답장"],
  art: ["#fde3d4", "#eeb08c", "#b4562a", "삽화"],
  agent: ["#dff3ea", "#86cbad", "#2f7e5f", "에이전트"],
  memory: ["#fbf0c9", "#e1c46a", "#8a6a14", "기억서재"],
  ext: ["#eef0f3", "#b9c0ca", "#5e6876", "다른 확장"],
  gap: ["#eef0f3", "#b9c0ca", "#5e6876", "안 잡힌 사용"],
};
// 마스킹 테이프 머리말 색
const KIT_TAPE = {
  violet: ["#ece9fb", "#f4f2fd", "#5b52b8"],
  pink: ["#fde4ea", "#fdeef2", "#b4506d"],
  mint: ["#dff3ea", "#ecf8f2", "#2f7e5f"],
  yellow: ["#fbf0c9", "#fdf6dc", "#8a6a14"],
  peach: ["#fde3d4", "#feefe6", "#b4562a"],
};

// 크레용 막대(빗금). c=[바탕,선], w=0~100
function kitBar(c, w, h = 13) {
  const ww = Math.max(6, Math.min(100, w));
  let hatch = "";
  for (let j = 0; j < Math.floor(ww / 7); j++) hatch += `<path d="M${7 + j * 7} 2.5l-3.5 8" stroke="${c[1]}" stroke-width="1" opacity=".7"/>`;
  return `<svg class="akb-wob" width="100%" height="${h}" viewBox="0 0 100 13" preserveAspectRatio="none" style="display:block"><rect x="1" y="1.5" width="${Math.max(5, ww - 1)}" height="10" rx="4.5" fill="${c[0]}" stroke="${c[1]}" stroke-width="1.3"/>${hatch}</svg>`;
}
const kitArrow = (c, flip = false) =>
  `<svg class="akb-wob" width="26" height="14" viewBox="0 0 26 14" fill="none" stroke="${c}" stroke-width="1.5" stroke-linecap="round" style="vertical-align:-2px${flip ? ";transform:scaleY(-1)" : ""}"><path d="M24 7 C16 12 8 11 3 5"/><path d="M3 5 l1 5 M3 5 l5 -1"/></svg>`;
// 분홍 펜 동그라미(부모가 position:relative)
const kitRing = (style = "left:-7%;top:-12px", w = "116%", hgt = "180%") =>
  `<svg class="akb-kd akb-wob" style="${style}" width="${w}" height="${hgt}" viewBox="0 0 100 40" preserveAspectRatio="none"><path d="M10 22 C8 6 88 2 94 18 C99 33 22 38 8 26 C4 20 14 10 30 8" stroke="#f0a3b6" stroke-width="2" fill="none" stroke-linecap="round"/></svg>`;
const kitDash = (y = 2) =>
  `<svg class="akb-wob akb-dash" width="100%" height="10" viewBox="0 0 226 10" preserveAspectRatio="none"><path d="M2 5 Q30 ${y} 58 5 T114 5 T170 5 T224 5" stroke="var(--k-dash)" stroke-width="1.4" fill="none" stroke-dasharray="4 4"/></svg>`;
const kitScis =
  '<svg class="akb-wob" width="16" height="12" viewBox="0 0 16 12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="3.5" cy="3" r="2.2"/><circle cx="3.5" cy="9" r="2.2"/><path d="M5.5 4.2 L15 9.5 M5.5 7.8 L15 2.5"/></svg>';
const kitChev = (up = false) =>
  `<svg class="akb-wob" width="10" height="8" viewBox="0 0 10 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${up ? "M1.5 6 L5 2 L8.5 6" : "M1.5 2 L5 6 L8.5 2"}"/></svg>`;
const kitStar =
  '<svg class="akb-wob" width="22" height="22" viewBox="0 0 22 22" fill="#ffe08a" stroke="#d9a93a" stroke-width="1.2" stroke-linejoin="round"><path d="M11 2l2.2 6.3 6.6.3-5.2 4 1.8 6.4L11 15.3 5.6 19l1.8-6.4-5.2-4 6.6-.3z"/></svg>';
// 마스킹 테이프 머리말
const kitSH = (text, tone = "violet") => {
  const c = KIT_TAPE[tone] || KIT_TAPE.violet;
  return `<div class="akb-sh"><span class="akb-sh-bg" style="background:repeating-linear-gradient(90deg,${c[0]} 0 6px,${c[1]} 6px 12px)"></span><span class="akb-sh-tx" style="color:${c[2]}">${text}</span></div>`;
};
// 종이 모서리 테이프
const kitTapes = () =>
  '<div class="akb-tape akb-tape-a"></div><div class="akb-tape akb-tape-b"></div>';

// 곰돌이 얼굴. mood: calm | happy | hot | worry
function kitBear(mood = "calm", size = 66) {
  const eyes = {
    calm: '<circle cx="23" cy="31" r="1.8" fill="#4a3528" stroke="none"/><circle cx="39" cy="31" r="1.8" fill="#4a3528" stroke="none"/>',
    happy: '<path d="M20 32q3-4 6 0M36 32q3-4 6 0" stroke-width="1.8"/>',
    hot: '<path d="M20 31l5 2M42 31l-5 2" stroke-width="1.8"/>',
    worry: '<circle cx="23" cy="32" r="1.8" fill="#4a3528" stroke="none"/><circle cx="39" cy="32" r="1.8" fill="#4a3528" stroke="none"/><path d="M19 27.5l6-2.2M43 27.5l-6-2.2" stroke-width="1.5"/>',
  }[mood] || "";
  const mouth = {
    calm: '<path d="M31 37v1.6M28.6 39.4q2.4 1.6 4.8 0"/>',
    happy: '<path d="M31 37v1.2M27.8 39q3.2 3.4 6.4 0" fill="#e98a9c"/>',
    hot: '<path d="M28.6 40.4q2.4-1.6 4.8 0"/>',
    worry: '<path d="M31 37v1.2M28 40.6q1.5-1.4 3 0q1.5 1.4 3 0"/>',
  }[mood] || "";
  const extra = {
    calm: "",
    happy: '<path d="M58 6l1 3 3 1-3 1-1 3-1-3-3-1 3-1z" fill="#ffe08a" stroke="#d9a93a" stroke-width="1"/><path d="M4 22l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" fill="#ffe08a" stroke="#d9a93a" stroke-width="1"/>',
    hot: '<path d="M54 18q4 6 0 8q-4-2 0-8z" fill="#bfe1f5" stroke="#7fb5d6" stroke-width="1.2"/>',
    worry: '<path d="M17.5 36q-1.6 3 0 4.4q1.6-1.4 0-4.4z" fill="#bfe1f5" stroke="#7fb5d6" stroke-width="1"/>',
  }[mood] || "";
  const hgt = Math.round((size * 58) / 66);
  return `<svg class="akb-wob akb-bear" width="${size}" height="${hgt}" viewBox="0 0 66 58" fill="none" stroke="#7a5a48" stroke-width="${size < 40 ? 3 : 1.6}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
<circle cx="15" cy="13" r="7" fill="#e9c7a6"/><circle cx="15" cy="13" r="3.2" fill="#f3b6c2" stroke="none"/>
<circle cx="47" cy="13" r="7" fill="#e9c7a6"/><circle cx="47" cy="13" r="3.2" fill="#f3b6c2" stroke="none"/>
<path d="M7 44 Q6 16 31 14 Q56 16 55 44" fill="#f0d3b6"/>${eyes}
<ellipse cx="31" cy="37" rx="6" ry="4.4" fill="#fbeee0"/><path d="M29.5 35.8h3" stroke-width="2"/>${mouth}
<ellipse cx="17" cy="37" rx="3.4" ry="2" fill="#f6b3c1" stroke="none"/><ellipse cx="45" cy="37" rx="3.4" ry="2" fill="#f6b3c1" stroke="none"/>
<path d="M10 44q0 6 6 6q6 0 6-6" fill="#f0d3b6"/><path d="M40 44q0 6 6 6q6 0 6-6" fill="#f0d3b6"/>${extra}</svg>`;
}

// 말풍선 색 [바탕, 선, 글자]
const KIT_BUBBLE = {
  hot: ["#fdebdf", "#e8a27c", "#b4562a"],
  happy: ["#dff3ea", "#86cbad", "#2f7e5f"],
  worry: ["#e3eef8", "#8fb6da", "#3f6c95"],
  calm: ["var(--k-paper)", "#c9a88f", "var(--k-bubble-ink)"],
};
// 말풍선(오른쪽 아래 꼬리). 글자는 몸통 가운데에 flex로 맞춘다.
function kitBubble(text, mood = "calm") {
  const c = KIT_BUBBLE[mood] || KIT_BUBBLE.calm;
  return `<span class="akb-bubble" style="--b-bg:${c[0]};--b-line:${c[1]};color:${c[2]}"><svg class="akb-wob akb-bubble-bg" viewBox="0 0 100 34" preserveAspectRatio="none" aria-hidden="true"><path d="M6 1.5 H94 Q98.5 1.5 98.5 6 V20 Q98.5 25.5 94 25.5 H88 L93 32.5 L79 25.5 H6 Q1.5 25.5 1.5 20 V6 Q1.5 1.5 6 1.5Z" fill="var(--b-bg)" stroke="var(--b-line)" stroke-width="1.4" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg><span class="akb-bubble-tx">${esc(text)}</span></span>`;
}

// 긴 잔액 막대(손그림). pct 0~100, low면 살구색
// 막대는 늘려 그리지 않는다(넓은 칸에서 모양이 깨졌다). 테두리와 채움을 실제 크기로 그리고 살짝만 흔든다.
function kitPill(pct, color, cls = "") {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  return `<span class="akb-kbar${cls ? " " + cls : ""}">${p > 0 ? `<i style="width:${p.toFixed(1)}%;background:${color}"></i>` : ""}</span>`;
}
function kitBalBar(pct, low = false) {
  return kitPill(pct, low ? "#f6c1a6" : "#bfe5d3", "akb-balbar");
}
// 작은 배터리(한 줄 목록·지갑용). pct 0~100
function kitMiniBat(pct, color) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  return kitPill(p, color || (p < 20 ? "#f6c1a6" : "#bfe5d3"), "akb-minibat");
}
// 테이프 위에 짧은 글을 적고 오른쪽 끝에 곰 발도장을 찍은 표시. kind: ok(확인 끝) · wait(확인 중, 점선 발바닥) · none(발도장 없음)
function kitPawTape(text, kind = "ok") {
  const wait = kind !== "ok";
  const ink = wait ? "var(--k-paw-wait)" : "var(--k-paw)";
  const dash = wait ? ' stroke-dasharray="2.5 2.5"' : "";
  const fill = wait ? "none" : ink;
  const toe = (x, y) => `<circle cx="${x}" cy="${y}" r="2.9" fill="${fill}" stroke="${ink}" stroke-width="1.2"${dash}/>`;
  const paw =
    kind === "none"
      ? ""
      : `<svg class="akb-wob akb-pawtape-paw" width="32" height="32" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18" fill="var(--k-paper, #fffdf8)" stroke="${ink}" stroke-width="1.8"${dash}/><ellipse cx="20" cy="25" rx="7.5" ry="6" fill="${fill}" stroke="${ink}" stroke-width="1.2"${dash}/>${toe(11, 17)}${toe(17, 12)}${toe(23, 12)}${toe(29, 17)}</svg>`;
  return `<span class="akb-pawtape is-${kind}"><span class="akb-pawtape-t"><i></i><span>${esc(text)}</span></span>${paw}</span>`;
}

// 잔액이 적을 때 글자 옆에 붙는 땀 흘리는 얼굴 배터리
const kitFaceBat =
  '<svg class="akb-wob akb-facebat" width="36" height="18" viewBox="0 0 40 20" aria-label="잔액이 얼마 안 남았어요"><rect x="2" y="3" width="31" height="14" rx="3.5" fill="var(--k-track)" stroke="#c46a3a" stroke-width="1.5"/><rect x="34" y="7.5" width="3.5" height="5" rx="1" fill="#c46a3a"/><rect x="4.5" y="5.5" width="4.5" height="9" rx="1.5" fill="#f08d6b"/><circle cx="17" cy="9.5" r="1.1" fill="#6b4a3a"/><circle cx="25" cy="9.5" r="1.1" fill="#6b4a3a"/><path d="M18.5 14 q2.5 -2.2 5 0" fill="none" stroke="#6b4a3a" stroke-width="1.1" stroke-linecap="round"/><path d="M31 -2 q2 3 0 4.5 q-2 -1.5 0 -4.5z" fill="#9fd0ee" stroke="#6fb0d8" stroke-width=".6"/></svg>';

// "$0.101 (142원)": 달러 굵게, 원화는 괄호 안 보통 굵기
const kitPair = (u, k) => `<b class="akb-num">${usd(u)}</b> <span class="akb-won">(${won(k)})</span>`;

// 마리나라 화면이 어두운 테마인지(바탕색 밝기로 본다)
function isDarkUi() {
  const pick = (el) => {
    if (!el) return null;
    const m = getComputedStyle(el).backgroundColor.match(/\d+(\.\d+)?/g);
    if (!m || m.length < 3 || (m.length > 3 && Number(m[3]) === 0)) return null;
    const [r, g, b] = m.map(Number);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };
  const lum = pick(document.querySelector('[data-component="ChatArea"]')) ?? pick(document.body) ?? pick(document.documentElement);
  return lum !== null && lum < 0.35;
}
// 다꾸 화면 맨 바깥에 붙이는 클래스
const kitRootClass = () => `akb-k-root${isDarkUi() ? " akb-dark" : ""}`;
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

const cache = { connections: null, connAt: 0, agents: null, agentAt: 0, chatConn: new Map(), orModels: null, orAt: 0, orLoading: null, groups: null, groupAt: 0, copPrices: null, copAt: 0, copLoading: null };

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
  const pending = state.cfg.accounts.filter((a) => (a.type !== "copilot" || copTurns(a)) && !Array.isArray(a.groups));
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
// 코파일럿 계좌는 크레딧 방식일 때만 연결을 받는다(연간 요금제는 요청 횟수만 본다).
function accountForConnection(conn) {
  const accounts = (state.cfg?.accounts || []).filter((a) => a.type !== "copilot" || copTurns(a));
  if (conn?.accountId) {
    const owner = groupOwner(conn.accountId);
    if (owner && accounts.includes(owner)) return owner.id;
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

/* ───────────── 깃허브가 공개한 코파일럿 단가표 ───────────── */
// 모델마다 100만 토큰당 달러가 적힌 표(github/docs). 코파일럿 계좌의 단가는 여기서 먼저 찾는다.

const COPILOT_PRICE_URL = "https://raw.githubusercontent.com/github/docs/main/data/tables/copilot/models-and-pricing.yml";
// "Claude Sonnet 4.6" · "claude-sonnet-4.6" · "claude-4.6-sonnet"를 같은 이름으로 본다(낱말을 가나다순으로)
const copModelKey = (name) =>
  normModel(name)
    .replace(/\[\^[^\]]*\]/g, "")
    .replace(/\(.*?\)/g, " ")
    .split(/[^a-z0-9.]+/)
    .filter(Boolean)
    .sort()
    .join(" ");

function parseCopilotPrices(text) {
  const list = [];
  let cur = null;
  const money = (v) => {
    const n = Number(String(v).replace(/[$,\s]/g, ""));
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  for (const raw of String(text || "").split(/\r?\n/)) {
    const m = /^(- )?\s*([a-z_]+):\s*(.*)$/.exec(raw);
    if (!m || raw.trimStart().startsWith("#")) continue;
    const value = m[3].trim().replace(/^(['"])(.*)\1$/, "$2");
    if (m[1]) list.push((cur = {}));
    if (cur) cur[m[2]] = value;
  }
  const out = [];
  const seen = new Set();
  for (const row of list) {
    if (!row.model || row.input === undefined) continue;
    const label = row.model.replace(/\[\^[^\]]*\]/g, "").trim();
    const key = copModelKey(label);
    // 한 모델에 등급이 둘(Default · Long context)이면 기본 등급을 쓴다
    if (!key || seen.has(key) || (row.tier && !/default/i.test(row.tier) && list.some((x) => x !== row && x.model === row.model && /default/i.test(x.tier || "")))) continue;
    seen.add(key);
    const input = money(row.input);
    out.push({ key, label, in: input, cache: /^\$/.test(row.cached_input || "") ? money(row.cached_input) : input, out: money(row.output), cw: money(row.cache_write) });
  }
  return out;
}

async function loadCopilotPrices(force = false) {
  if (!force && cache.copPrices && Date.now() - cache.copAt < 20 * 3600000) return false;
  if (cache.copLoading) return cache.copLoading;
  cache.copLoading = (async () => {
    try {
      const response = await ownFetch(COPILOT_PRICE_URL);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const list = parseCopilotPrices(await response.text());
      if (!list.length) throw new Error("빈 단가표");
      cache.copPrices = list;
      cache.copAt = Date.now();
      state.cfg.copPriceSrc = { at: cache.copAt, error: null };
      markDirty("cfg");
      return true;
    } catch (error) {
      state.cfg.copPriceSrc = { ...(state.cfg.copPriceSrc || {}), error: String(error?.message || error) };
      return false;
    } finally {
      cache.copLoading = null;
    }
  })();
  return cache.copLoading;
}

// 모델 이름으로 깃허브 단가표에서 찾는다. 날짜·preview 같은 꼬리는 떼어 보며 찾는다.
function copilotPriceLookup(model) {
  const list = cache.copPrices || [];
  if (!list.length) return null;
  let name = baseId(normModel(model));
  for (let i = 0; i < 4 && name; i++) {
    const key = copModelKey(name);
    const hit = list.find((x) => x.key === key);
    if (hit) return hit;
    const next = name.replace(/[-_ ](preview|exp|experimental|latest|\d{4,}[\d-]*)$/, "");
    if (next === name) break;
    name = next;
  }
  return null;
}
const copRow = (hit) => ({ in: hit.in, cache: hit.cache, out: hit.out, cw: hit.cw });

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
  if (!account || (account.type === "copilot" && !copTurns(account)) || !model || !state.cfg?.setup) return false;
  // 단가가 이미 있으면(가격표가 늦게 왔거나 다른 기기에서 적은 경우) 못 낸 기록을 다시 계산한다
  if (priceFor(account, model, Date.now())) return (repriceMissing(account.id), "have");
  const m = normModel(model);
  const key = `${account.id}|${m}`;
  if (Date.now() - (autoTried.get(key) || 0) < 3 * 3600000) return false;
  autoTried.set(key, Date.now());
  if (account.type === "copilot") {
    // 코파일럿은 깃허브가 공개한 단가표에서 먼저 찾고, 없을 때만 아래 가격표에서 찾는다
    await loadCopilotPrices();
    const gh = copilotPriceLookup(m);
    if (gh && !priceFor(account, model, Date.now())) {
      account.prices ||= [];
      account.prices.push({ id: uid(), label: m, match: [m], exact: true, auto: true, src: `github:${gh.key}`, at: Date.now(), ...copRow(gh) });
      account.missing = (account.missing || []).filter((x) => x !== m);
      markDirty("cfg");
      repriceMissing(account.id);
      return "added";
    }
  }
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
  let changed = false;
  for (const account of state.cfg.accounts || []) {
    for (const row of account.prices || []) {
      if (!row.auto || row.manual) continue;
      if (String(row.src || "").startsWith("github:")) {
        const gh = (cache.copPrices || []).find((x) => `github:${x.key}` === row.src);
        if (gh && ["in", "cache", "out", "cw"].some((k) => row[k] !== gh[k])) {
          Object.assign(row, copRow(gh), { at: Date.now() });
          changed = true;
        }
        continue;
      }
      if (!cache.orModels) continue;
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
  const hasCop = (state.cfg.accounts || []).some((a) => copTurns(a) && ((a.groups || []).length || (a.prices || []).length));
  const freshCop = hasCop ? await loadCopilotPrices(force) : false;
  const fresh = await loadOpenRouterModels(force);
  if (fresh || freshCop) refreshAutoPrices();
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
  // 코파일럿 연결로 쓴 기록: 크레딧으로 보여 주는 표시를 붙인다. 남은 크레딧이 없을 때 쓴 것은 따로 청구되는 턴.
  const cop = copTurns(account);
  if (cop) {
    e.x = { ...(e.x || {}), cp: 1 };
    const left = copAuto(account)?.balance;
    if (left !== undefined && left <= 0 && copAllowance(account) > 0) e.x.co = 1;
    // 방금 쓴 턴만 깃허브 잔액과 맞춰 본다(x.cq). 채팅방을 열 때 뒤늦게 적는 예전 답장은 깃허브가 이미 센 것이라 맞춰 볼 수 없다.
    if (Date.now() - t < 5 * 60000) e.x.cq = 1;
  }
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
  if (cop && e.x.cq) copCheckSoon(account);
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
  if (entry[E.x]?.cc) return (markDirty("log"), notifyChange(), entry); // 깃허브 잔액으로 확인한 값은 그대로 둔다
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
  if (account.type === "copilot") return fetchCopilot(account);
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
  if (!user) throw Error("깃허브 사용자 이름이 없어요");
  const req = copIsReq(account);
  const unit = copUnit(account);
  const now = new Date();
  const base = `https://api.github.com/users/${encodeURIComponent(user)}/settings/billing/${req ? "premium_request" : "ai_credit"}/usage`;
  const headers = { Authorization: `Bearer ${String(account.key || "").trim()}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" };
  const r = await ownFetch(`${base}?year=${now.getUTCFullYear()}&month=${now.getUTCMonth() + 1}`, { headers });
  if (!r.ok)
    throw Error(r.status === 403 || r.status === 401 ? "토큰 권한(Plan 읽기)을 확인해 주세요" : r.status === 404 ? "깃허브 사용자 이름을 확인해 주세요 (이메일이 아니라 github.com/ 뒤의 이름)" : `깃허브 ${r.status}`);
  // 요청 횟수는 코파일럿 줄의 개수, 크레딧은 줄마다 금액으로 센다(1크레딧 = $0.01).
  const mine = (j) => (Array.isArray(j?.usageItems) ? j.usageItems : []).filter((i) => !req || /copilot/i.test(`${i.product} ${i.sku}`));
  const qty = (i) => {
    if (req) return Number(i.grossQuantity) || 0;
    const amount = Number(i.grossAmount);
    return amount > 0 ? Math.round(amount * 1e6) / 1e4 : Number(i.grossQuantity) || 0;
  };
  const items = mine(await r.json());
  const used = items.reduce((n, i) => n + qty(i), 0);
  // 한 달 크레딧을 넘겨서 따로 청구되는 돈(달러)
  const over = req ? 0 : Math.max(0, items.reduce((n, i) => n + (Number(i.netAmount) || 0), 0));
  const models = {};
  for (const i of items) models[i.model || "기타"] = (models[i.model || "기타"] || 0) + qty(i);
  // 최근 7일 하루치는 한 번에 하나씩 묻는다(오늘만 매번 새로). 세는 방식이 바뀌었으면 처음부터.
  const daily = account.copilotDaysUnit === unit ? account.copilotDays || {} : {};
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const k = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    if (daily[k] !== undefined && i > 0) continue;
    try {
      const dr = await ownFetch(`${base}?year=${d.getUTCFullYear()}&month=${d.getUTCMonth() + 1}&day=${d.getUTCDate()}`, { headers });
      if (dr.ok) daily[k] = mine(await dr.json()).reduce((n, x) => n + qty(x), 0);
    } catch {
      /* 그날은 건너뛴다 */
    }
  }
  const keys = Object.keys(daily).sort().slice(-14);
  account.copilotDays = Object.fromEntries(keys.map((k) => [k, daily[k]]));
  account.copilotDaysUnit = unit;
  return { balance: Math.max(0, copAllowance(account) - used), used, over, models, currency: unit };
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
      // 코파일럿은 마리나라 묶음으로는 잔액을 못 묻는다(토큰이 있어야 한다)
      if (account.type === "copilot" && !account.key) continue;
      if (!force && account.auto?.at && Date.now() - account.auto.at < 2 * 60000) continue;
      await refreshAccount(account, force);
    }
    markDirty("cfg");
    notifyChange();
  } finally {
    refreshing = false;
  }
}

// 계좌 하나의 잔액을 묻고 적는다
async function refreshAccount(account, force) {
  const alive = () => state.cfg.accounts.includes(account);
  try {
    const result = await fetchBalance(account, force);
    if (!alive()) return;
    // 처음 받은 금액은 계좌 통화로 바꿔 적는다(잔액 알림이 같은 통화로 비교하게)
    if (result.granted && !account.start) account.start = result.currency && result.currency !== (account.currency || "KRW") ? krwToAccount(toKrw(result.granted, result.currency), account) : result.granted;
    account.auto = { ...result, at: Date.now(), error: "" };
    if (copTurns(account)) copReconcile(account, result);
  } catch (error) {
    if (!alive()) return;
    const message = String(error?.message || error);
    account.auto = { ...(account.auto || {}), at: Date.now(), error: /Failed to fetch|NetworkError|Load failed/i.test(message) ? "사이트가 브라우저에서 잔액 묻는 걸 막아 뒀어요" : message };
  }
  checkAlerts(account.id);
}

/* ───────────── 코파일럿 턴을 깃허브 잔액과 맞춰 보기 ───────────── */
// 턴이 끝나면 가계부가 토큰 × 단가로 먼저 계산해 적고("약"), 그 뒤 깃허브가 센 사용량이 늘어난 만큼을 그 턴의 값으로 고쳐 적는다.
// 깃허브 사용량은 바로 오르지 않을 수 있어서 턴 뒤에 몇 번 더 묻는다. 그 사이 턴이 여럿이면 계산한 값의 비율대로 나눈다.
// 늘어난 양이 계산한 값과 너무 다르면(5배 넘게) 다른 곳에서 쓴 것으로 보고 턴에는 적지 않는다.

const copMonth = (t = Date.now()) => {
  const d = new Date(t);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}`;
};
const copPending = (account, now = Date.now()) => {
  const from = Math.max(now - COP_GIVEUP, Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1));
  return state.log.filter((e) => e[E.acct] === account.id && copPendE(e) && e[E.x].cq && e[E.t] >= from);
};

function copReconcile(account, result) {
  const used = Number(result?.used);
  if (!Number.isFinite(used)) return 0;
  const month = copMonth();
  const base = account.copRec;
  const pending = copPending(account);
  // 따로 청구되는 턴: 남은 크레딧이 없으면 확인 전인 턴에도 표시를 붙인다
  if (result.balance <= 0 && copAllowance(account) > 0) for (const e of pending) e[E.x] = { ...e[E.x], co: 1 };
  if (!base || base.m !== month || !(used >= base.used)) {
    account.copRec = { m: month, used };
    return 0;
  }
  const delta = used - base.used;
  account.copRec = { m: month, used };
  if (!(delta > 0.0005) || !pending.length) return 0;
  const priced = pending.filter((e) => e[E.usd] > 0);
  const est = priced.reduce((n, e) => n + e[E.usd] * 100, 0);
  // 단가를 몰라 계산하지 못한 턴만 있으면 늘어난 만큼을 그대로 나눠 적는다
  const list = priced.length ? priced : pending;
  if (priced.length && (delta > est * 5 || delta < est / 5)) return 0;
  for (const e of list) {
    const share = priced.length ? (delta * e[E.usd] * 100) / est : delta / list.length;
    const x = (e[E.x] = { ...e[E.x], cc: 1 });
    if (e[E.usd] > 0) x.ce = e[E.usd];
    e[E.usd] = Math.round(share * 1e4) / 1e6;
    e[E.krw] = Math.round(e[E.usd] * state.cfg.fx.usd * 100) / 100;
  }
  markDirty("log");
  return list.length;
}

// 턴 뒤에 깃허브에 다시 묻는 때(초). 새 턴이 오면 처음부터 다시 센다.
const COP_CHECKS = [3, 20, 60, 180, 600, 1800];
const copTimers = new Map();
const copBusy = new Set();
async function copCheckNow(account) {
  if (!account || !copTurns(account) || !account.key || account.mode !== "auto" || copBusy.has(account.id)) return false;
  copBusy.add(account.id);
  try {
    await refreshAccount(account, true);
    markDirty("cfg");
    notifyChange();
  } finally {
    copBusy.delete(account.id);
  }
  return true;
}
function copCheckSoon(account, step = 0) {
  if (!account?.key || account.mode !== "auto") return;
  const old = copTimers.get(account.id);
  if (old) marinara.clearTimeout?.(old);
  if (step >= COP_CHECKS.length) return void copTimers.delete(account.id);
  const wait = (COP_CHECKS[step] - (step ? COP_CHECKS[step - 1] : 0)) * 1000;
  copTimers.set(
    account.id,
    marinara.setTimeout(async () => {
      copTimers.delete(account.id);
      const live = acctById(account.id);
      if (!live || !copPending(live).length) return;
      await copCheckNow(live).catch(() => {});
      if (copPending(live).length) copCheckSoon(live, step + 1);
    }, wait),
  );
}
// 확인 전인 영수증을 열면 그 자리에서 한 번 더 묻는다(너무 자주 묻지는 않게 10초 간격)
function copCheckOnOpen(account) {
  if (!account || !copPending(account).length) return;
  if (Date.now() - (account.auto?.at || 0) < 10000) return;
  copCheckNow(account).catch(() => {});
}

/* ───────────── 잔액 계산 ───────────── */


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
    if (acctId ? e[E.acct] !== acctId : isCopE(e)) continue; // 모든 계좌 합계에 코파일럿 크레딧은 넣지 않는다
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
  const alertPct = acctAlertPct(account);
  if (!account || !alertPct || account.type === "copilot") return;
  const bal = balanceOf(account);
  const start = isPool(account) ? poolStart(account) : Number(account.start) || 0;
  if (!bal || start <= 0) return;
  // 처음 금액(start)은 계좌 통화다. 자동 잔액이 다른 통화(예: 딥시크 위안)로 오면 계좌 통화로 바꿔서 비교한다.
  const balCur = bal.currency || account.currency;
  const amount = balCur && balCur !== "REQ" && balCur !== (account.currency || "KRW") ? krwToAccount(toKrw(bal.amount, balCur), account) : bal.amount;
  const pct = (amount / start) * 100;
  const stamp = `${account.id}:${alertPct}:${start}`;
  if (pct > alertPct) {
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


/* ───────────── 1.3.6 가계부 창 (다꾸) ───────────── */

const fxUsd = () => Number(state.cfg?.fx?.usd) || 1400;
// 원 → 달러 글자
const U = (krw) => usd((Number(krw) || 0) / fxUsd());
// 달력 칸처럼 좁은 곳: "$0.290" → "$.290"
const Ushort = (text) => text.replace(/^(-?<?\$)0\./, "$1.");
const acctColor = (a) => TYPES[a?.type]?.color || "#8a94a3";
// "$0.432 (610원)"
const pairHtml = (krw, dollars) => `<b class="akb-num">${usd(dollars ?? (Number(krw) || 0) / fxUsd())}</b> <span class="akb-won">(${won(krw)})</span>`;

function svgSpan(html, cls = "akb-lsvg") {
  const s = document.createElement("span");
  s.className = cls;
  s.innerHTML = html;
  return s;
}
function htmlNode(tag, html) {
  const node = h(tag);
  node.innerHTML = html;
  return node;
}

const GEAR =
  '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
const CHEV = (up) => `<svg class="akb-lchev" width="10" height="8" viewBox="0 0 10 8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${up ? "M1.5 6 L5 2 L8.5 6" : "M1.5 2 L5 6 L8.5 2"}"/></svg>`;
const tagBg = (on, add) =>
  `<svg class="akb-tagbg akb-wob" viewBox="0 0 100 30" preserveAspectRatio="none" aria-hidden="true"><rect x="1.5" y="1.5" width="97" height="27" rx="13" fill="${on ? "var(--k-pink-soft)" : "var(--k-card)"}" stroke="${on ? "#e993aa" : "var(--k-trackst)"}" stroke-width="1.3" vector-effect="non-scaling-stroke"${add ? ' stroke-dasharray="4 3"' : ""}/></svg>`;

// 기록과 날짜별 합계(줄여 둔 오래된 날)를 더한 원·달러
function spentBoth(acctId, from, to) {
  let krw = 0;
  let dollars = 0;
  for (const e of state.log) {
    if (e[E.t] < from || e[E.t] >= to || !(e[E.usd] >= 0)) continue;
    if (acctId ? e[E.acct] !== acctId : isCopE(e)) continue; // 모든 계좌 합계에 코파일럿 크레딧은 넣지 않는다
    krw += Number(e[E.krw]) || 0;
    dollars += Number(e[E.usd]) || 0;
  }
  for (const [day, bucket] of Object.entries(state.days || {})) {
    const t = dayStart(day);
    if (t < from || t >= to) continue;
    for (const [id, row] of Object.entries(bucket || {})) {
      if (acctId && id !== acctId) continue;
      if (!Array.isArray(row)) continue;
      krw += Number(row[0]) || 0;
      dollars += Number(row[1]) || (Number(row[0]) || 0) / fxUsd();
    }
  }
  return { krw, usd: dollars };
}
const sumUsd = (list) => list.reduce((n, e) => n + (e[E.usd] > 0 ? e[E.usd] : 0), 0);
const sumKrw = (list) => list.reduce((n, e) => n + (e[E.usd] < 0 ? 0 : Number(e[E.krw]) || 0), 0);

// 지갑 숫자: 잔액(달러 크게, 원 작게), 처음 크레딧 대비 %
function walletInfo(account) {
  if (!account || account.type === "copilot") return null;
  const bal = balanceOf(account);
  if (!bal) return null;
  const krw = toKrw(bal.amount, bal.currency);
  const big = bal.currency === "USD" ? bal.amount : krw / fxUsd();
  const start = isPool(account) ? poolStart(account) : Number(account.start) || 0;
  const startBal = start > 0 ? toBalCur(start, account.currency, bal.currency) : 0;
  const pct = start > 0 && startBal > 0 ? clamp(Math.round((bal.amount / startBal) * 100), 0, 100) : null;
  const startUsd = start > 0 ? (account.currency === "USD" ? start : toKrw(start, account.currency) / fxUsd()) : 0;
  return { bal, krw, big, pct, start, startUsd, low: pct !== null && pct <= acctAlertPct(account) };
}

/* ───── 창 열고 닫기 ───── */

function openLedger(acct, opts = {}) {
  if (!ui.open) {
    // 새로 열 때는 이번 달 달력부터 (열려 있는 동안 넘겨 본 달은 그대로 둔다)
    ui.month = monthKey();
    ui.day = null;
    ui.pages = 1;
    ui.dayFold = new Map();
    ui.chatFold = new Map();
  }
  // acct: 계좌 id, "all"(전체). null이면 전체, 안 주면(메뉴줄 버튼) 보던 화면 그대로
  if (acct) ui.acct = acct;
  else if (acct === null) ui.acct = "all";
  const day = opts && typeof opts.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(opts.day) ? opts.day : null;
  if (day) {
    ui.day = day;
    ui.month = day.slice(0, 7);
    (ui.dayFold ||= new Map()).set(day, true);
    ui.scrollToDay = day;
  }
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
    const busy = Date.now() - (ui.scrollAt || 0) < 1500 || document.activeElement?.closest?.(".akb-panel input, .akb-panel textarea, .akb-panel select") || ui.sheet?.isConnected;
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
  ensureKit();
  ui.dayFold ||= new Map();
  ui.chatFold ||= new Map();
  // 1.3.6: 탭이 없어졌다. 예전처럼 "설정" 탭을 열라고 하면(단가 적기 등) 그 설정을 시트로 연다.
  let sheetToOpen = null;
  if (ui.tab === "settings" || ui.tab === "cal") {
    sheetToOpen = ui.tab === "settings" ? "settings" : null;
    ui.tab = "ledger";
  }
  const account = ui.acct === "all" ? null : acctById(ui.acct);
  if (ui.acct !== "all" && !account) ui.acct = "all";
  // 같은 화면을 다시 그릴 때는 보던 자리 그대로
  const view = `${ui.tab}|${ui.acct}`;
  const liveBody = ui.root?.querySelector(".akb-body");
  const scroll = ui.view === view ? (liveBody ? liveBody.scrollTop : ui.scrollY || 0) : 0;
  ui.view = view;
  const panel = h("section.akb-panel.akb-lp", { role: "dialog", "aria-label": "API 가계부" });
  if (ui.tab === "onboard") panel.append(onboardView());
  else {
    panel.append(panelHead());
    const note = syncNote();
    if (note) panel.append(note);
    panel.append(accountTabs());
    const body = h("div.akb-body.akb-lbody");
    if (!account) body.append(allView());
    else if (account.type === "copilot") body.append(copilotView(account));
    else body.append(accountView(account));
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
  root.className = `akb-overlay akb-lroot ${kitRootClass()}`;
  if (ui.root) ui.root.replaceWith(root);
  else document.body.append(root);
  ui.root = root;
  const body = root.querySelector(".akb-body");
  if (body && scroll) {
    body.scrollTop = scroll; // 붙인 바로 그 자리에서 맞춘다 (한 프레임 늦게 맞추면 연달아 그릴 때 맨 위로 튄다)
    ui.scrollY = body.scrollTop;
  }
  if (ui.scrollToDay && body) {
    const target = body.querySelector(`[data-day="${ui.scrollToDay}"]`);
    ui.scrollToDay = null;
    if (target) {
      body.scrollTop = Math.max(0, target.getBoundingClientRect().top - body.getBoundingClientRect().top + body.scrollTop - 12);
      ui.scrollY = body.scrollTop;
    }
  }
  if (sheetToOpen) (account ? openAccountSettings(account) : openCommonSettings());
}

function panelHead() {
  return h(
    "header.akb-head.akb-lhead",
    null,
    svgSpan(kitBear("calm", 28), "akb-lbear"),
    h("h2", null, "API 가계부"),
    h("button.akb-lgear", { type: "button", onClick: () => openCommonSettings() }, svgSpan(GEAR, "akb-ic"), "공통 설정"),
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
  const wrap = h("div.akb-acctabs.akb-ltabs", { role: "tablist" });
  const tab = (id, label, color) => {
    const on = ui.acct === id;
    const node = h(
      "button.akb-acctab" + (on ? ".is-on" : ""),
      {
        type: "button",
        role: "tab",
        "aria-selected": String(on),
        onClick: () => {
          if (ui.acct !== id) {
            ui.acct = id;
            ui.pages = 1;
            ui.day = null;
          }
          renderPanel();
        },
      },
      svgSpan(tagBg(on, false), "akb-tagbg-w"),
      color ? h("span.akb-dot", { style: { background: color } }) : null,
      h("span.akb-tagtx", null, label),
    );
    return node;
  };
  wrap.append(tab("all", "전체"));
  for (const account of state.cfg.accounts) wrap.append(tab(account.id, account.name, acctColor(account)));
  wrap.append(h("button.akb-acctab.is-add", { type: "button", onClick: () => openAccountSheet(null) }, svgSpan(tagBg(false, true), "akb-tagbg-w"), h("span.akb-tagtx", null, "+ 계좌")));
  return wrap;
}

/* ───── 공통 조각 ───── */

function monthRange(key = monthKey()) {
  const from = dayStart(`${key}-01`);
  const [y, m] = key.split("-").map(Number);
  return [from, new Date(y, m, 1).getTime()];
}

// 한도 막대: "12월 한도   $1.78 / $3.54 (2,517원 / 5,000원)"
// spentUsd: 위 큰 숫자와 같은 달러(기록마다 그때 환율로 적은 값). 없으면 지금 환율로 바꾼다
function limitBar(label, spent, limit, spentUsd) {
  const over = spent > limit;
  const pct = clamp((spent / limit) * 100, 0, 100);
  return htmlNode(
    "div.akb-llimit" + (over ? ".is-over" : ""),
    `<div class="akb-llimit-top"><span class="akb-lmt">${esc(label)}</span><span class="akb-num"><b>${spentUsd === undefined ? U(spent) : usd(spentUsd)}</b> / ${U(limit)} <span class="akb-lmt">(${won(spent)} / ${won(limit)})</span></span></div>
${kitPill(pct, over ? "#f08d6b" : "#f7c6d2", "akb-limbar")}
${over ? `<div class="akb-llimit-over">${won(spent - limit)} 넘었어요</div>` : ""}`,
  );
}

const tapeHtml = (tone = "pink") =>
  `<span class="akb-ltape akb-ltape-${tone}" aria-hidden="true"></span>`;

/* ───── 전체 ───── */

function allView() {
  const box = h("div.akb-lall");
  const [from] = monthRange();
  const m = new Date().getMonth() + 1;
  const month = spentBoth(null, from, Date.now() + 1);
  const hero = htmlNode(
    "div.akb-paper.akb-lhero.akb-lcenter",
    `<span class="akb-ltape akb-ltape-corner" aria-hidden="true"></span><div class="akb-lmt akb-lhero-k">${m}월에 모든 계좌에서 쓴 돈</div><div class="akb-lbig akb-num">${usd(month.usd)}<small>${won(month.krw)}</small></div>`,
  );
  const limit = Number(state.cfg.budget?.month) || 0;
  if (limit > 0) hero.append(limitBar(`${m}월 한도 (모든 계좌 합친)`, month.krw, limit, month.usd));
  box.append(hero);
  box.append(accountList(from, month.krw));
  box.append(calendarView(null));
  const day = ui.day || (ui.month === monthKey() ? dayKey() : null);
  if (day && day.slice(0, 7) === ui.month) box.append(dayDetail(null, day));
  return box;
}

function accountList(from, monthTotal) {
  const card = h("div.akb-lcard.akb-lwlist");
  const accounts = state.cfg.accounts;
  if (!accounts.length) {
    card.append(h("p.akb-lempty", null, "계좌가 없어요. 위의 「+ 계좌」로 추가해 주세요."));
    return card;
  }
  const shown = accounts.length > 5 && !ui.allAccts ? accounts.slice(0, 5) : accounts;
  for (const account of shown) card.append(accountLine(account, from, monthTotal));
  if (accounts.length > 5)
    card.append(
      h(
        "button.akb-lmore",
        { type: "button", onClick: () => ((ui.allAccts = !ui.allAccts), renderPanel()) },
        ui.allAccts ? "접기 " : `계좌 ${accounts.length - 5}개 더 `,
        svgSpan(CHEV(!!ui.allAccts), "akb-lsvg"),
      ),
    );
  return card;
}

function accountLine(account, from, monthTotal) {
  const color = acctColor(account);
  let val = "—";
  let sub = "";
  let bat = "";
  let right;
  if (account.type === "copilot") {
    const a = copAuto(account);
    const allowance = copAllowance(account);
    if (a && a.used !== undefined) {
      const left = Math.max(0, allowance - a.used);
      val = copIsReq(account) ? `${num(left)}번` : crd(left);
      sub = copIsReq(account) ? "남은 요청" : "남은 크레딧";
      if (allowance) bat = kitMiniBat((left / allowance) * 100, "#cfe8f5");
    } else sub = account.auto?.error ? "확인 못 함" : "확인 전";
    right = `<small>이번 달 —</small>`;
  } else {
    const info = walletInfo(account);
    if (info) {
      val = usd(info.big);
      sub = won(info.krw);
      if (info.pct !== null) bat = kitMiniBat(info.pct, info.low ? "#f6c1a6" : "#bfe5d3");
    } else if (account.mode === "auto") sub = account.auto?.error ? "확인 못 함" : "확인 전";
    else sub = isPool(account) ? "크레딧 잔액 안 적음" : "잔액 안 적음";
    const spent = spentBoth(account.id, from, Date.now() + 1);
    const share = monthTotal > 0 ? Math.round((spent.krw / monthTotal) * 100) : 0;
    right = spent.krw > 0 ? `<b>${usd(spent.usd)}</b><small>이번 달 ${share}%</small>` : `<small>이번 달 —</small>`;
  }
  const lim = acctLimit(account).month;
  let limChip = "";
  if (lim > 0 && account.type !== "copilot") {
    const spent = spentKrw(account.id, from, Date.now() + 1);
    const p = Math.round((spent / lim) * 100);
    limChip = `<span class="akb-lchip ${p >= 100 ? "is-over" : "is-lim"}">한도 ${p}%</span>`;
  }
  const node = h("button.akb-wr", { type: "button", onClick: () => ((ui.acct = account.id), (ui.pages = 1), (ui.day = null), renderPanel()) });
  node.innerHTML = `<span class="akb-wr-l"><span class="akb-wr-n"><i class="akb-dot" style="background:${color}"></i><span class="akb-wr-name">${esc(account.name)}</span>${limChip}</span><span class="akb-wr-v"><b class="akb-num">${esc(val)}</b> <span class="akb-lmt">${esc(sub)}</span></span></span><span class="akb-wr-bat">${bat}</span><span class="akb-wr-r akb-num">${right}</span>`;
  return node;
}

/* ───── 달력 ───── */

function dayTotals(acctId, key) {
  const [y, m] = key.split("-").map(Number);
  const count = new Date(y, m, 0).getDate();
  const out = [];
  for (let d = 1; d <= count; d++) {
    const k = `${key}-${pad2(d)}`;
    const from = dayStart(k);
    const to = nextDayStart(k);
    let krw = 0;
    let dollars = 0;
    let inp = 0;
    let cached = 0;
    const by = {};
    for (const e of state.log) {
      if (e[E.t] < from || e[E.t] >= to || (acctId ? e[E.acct] !== acctId : isCopE(e))) continue;
      if (e[E.usd] >= 0) {
        krw += Number(e[E.krw]) || 0;
        dollars += Number(e[E.usd]) || 0;
        by[e[E.acct]] = (by[e[E.acct]] || 0) + (Number(e[E.krw]) || 0);
      }
      if (e[E.kind] === "chat") {
        inp += e[E.inp];
        cached += e[E.cache];
      }
    }
    for (const [id, row] of Object.entries(state.days[k] || {})) {
      if (acctId && id !== acctId) continue;
      if (!Array.isArray(row)) continue;
      const rk = Number(row[0]) || 0;
      krw += rk;
      dollars += Number(row[1]) || rk / fxUsd();
      by[id] = (by[id] || 0) + rk;
    }
    out.push({ k, d, krw, usd: dollars, by, cachePct: inp > 0 ? Math.round((cached / inp) * 100) : null });
  }
  return out;
}

function calendarView(account) {
  const acctId = account?.id || null;
  const key = ui.month;
  const [y, m] = key.split("-").map(Number);
  const days = dayTotals(acctId, key);
  const total = days.reduce((n, d) => n + d.krw, 0);
  const totalUsd = days.reduce((n, d) => n + d.usd, 0);
  const max = Math.max(...days.map((d) => d.krw), 1);
  const accounts = state.cfg.accounts.filter((a) => a.type !== "copilot");
  const limits = new Map(accounts.map((a) => [a.id, acctLimit(a).day]));
  const anyLimit = acctId ? (limits.get(acctId) || 0) > 0 : [...limits.values()].some((v) => v > 0);
  const isOver = (d) => {
    if (acctId) {
      const lim = limits.get(acctId) || 0;
      return lim > 0 && d.krw > lim;
    }
    return Object.entries(d.by).some(([id, krw]) => (limits.get(id) || 0) > 0 && krw > limits.get(id));
  };
  const shift = (delta) => {
    const d = new Date(y, m - 1 + delta, 1);
    ui.month = monthKey(d.getTime());
    ui.day = null;
    renderPanel();
  };
  const box = h("div.akb-lcard.akb-lcal");
  box.append(
    h(
      "div.akb-lcal-top",
      null,
      h(
        "span.akb-lcal-nav",
        null,
        h("button", { type: "button", "aria-label": "이전 달", onClick: () => shift(-1) }, "‹"),
        h("b", null, `${y}년 ${m}월`),
        h("button", { type: "button", "aria-label": "다음 달", onClick: () => shift(1) }, "›"),
      ),
      htmlNode("span.akb-lcal-sum.akb-num", pairHtml(total, totalUsd)),
    ),
  );
  const grid = h("div.akb-lgrid");
  WEEK.forEach((w, i) => grid.append(h("div.akb-lwday" + (i === 0 ? ".is-sun" : ""), null, w)));
  const first = new Date(y, m - 1, 1).getDay();
  for (let i = 0; i < first; i++) grid.append(h("div.akb-cell.is-pad"));
  const todayK = dayKey();
  const sel = ui.day || (!acctId && key === monthKey() ? todayK : null);
  const colors = new Map(state.cfg.accounts.map((a) => [a.id, acctColor(a)]));
  const seen = new Set();
  for (const d of days) {
    const level = d.krw <= 0 ? 0 : d.krw / max < 0.25 ? 1 : d.krw / max < 0.5 ? 2 : d.krw / max < 0.8 ? 3 : 4;
    const cls = [`h${level}`];
    if (d.k === todayK) cls.push("is-today");
    if (sel === d.k) cls.push("is-sel");
    if (isOver(d)) cls.push("is-over");
    const dots = acctId ? [] : Object.keys(d.by).filter((id) => d.by[id] > 0 && colors.has(id));
    for (const id of dots) seen.add(id);
    const cell = h(`button.akb-cell.${cls.join(".")}`, {
      type: "button",
      "data-day": d.k,
      "aria-label": `${m}월 ${d.d}일 ${won(d.krw)}`,
      onClick: () => {
        ui.day = ui.day === d.k ? null : d.k;
        renderPanel();
      },
    });
    cell.innerHTML = `<span class="akb-cn">${d.d}</span><span class="akb-cv akb-num">${d.krw > 0 ? Ushort(usd(d.usd)) : "—"}</span>${dots.length ? `<span class="akb-cdots">${dots.slice(0, 4).map((id) => `<i style="background:${colors.get(id)}"></i>`).join("")}</span>` : ""}`;
    grid.append(cell);
  }
  box.append(grid);
  const legend = h("div.akb-llegend");
  if (!acctId && seen.size)
    legend.append(
      htmlNode(
        "span.akb-lleg-accts",
        state.cfg.accounts
          .filter((a) => seen.has(a.id))
          .map((a) => `<span><i style="background:${acctColor(a)}"></i>${esc(a.name)}</span>`)
          .join(""),
      ),
    );
  if (anyLimit) legend.append(h("span.akb-lleg-over", null, h("i"), acctId ? `하루 한도(${won(limits.get(acctId))})를 넘은 날` : "계좌 하루 한도를 넘은 날"));
  legend.append(htmlNode("span.akb-lleg-heat", `적게 <i class="h1"></i><i class="h2"></i><i class="h3"></i><i class="h4"></i> 많이`));
  box.append(legend);
  return box;
}

const dayTitle = (k, withWeek = true) => {
  const todayKey = dayKey();
  const yesterday = dayKey(Date.now() - 86400000);
  const base = dateText(dayStart(k));
  if (k === todayKey) return `오늘 · ${base}`;
  if (k === yesterday) return `어제 · ${base}`;
  return withWeek ? `${base} (${WEEK[new Date(dayStart(k)).getDay()]})` : base;
};

// 고른 날의 영수증: 전체면 계좌마다, 계좌면 채팅방마다
function dayDetail(acctId, key) {
  const from = dayStart(key);
  const to = nextDayStart(key);
  const entries = state.log.filter((e) => e[E.t] >= from && e[E.t] < to && (acctId ? e[E.acct] === acctId : !isCopE(e)));
  const packedBy = {};
  let packedSaved = 0;
  for (const [id, row] of Object.entries(state.days[key] || {})) {
    if (acctId && id !== acctId) continue;
    if (!Array.isArray(row)) continue;
    packedBy[id] = { krw: Number(row[0]) || 0, usd: Number(row[1]) || (Number(row[0]) || 0) / fxUsd() };
    packedSaved += Number(row[3]) || 0;
  }
  let saved = packedSaved;
  for (const e of entries) saved += savedKrw(e);
  const packedKrw = Object.values(packedBy).reduce((n, p) => n + p.krw, 0);
  const packedUsd = Object.values(packedBy).reduce((n, p) => n + p.usd, 0);
  const total = sumKrw(entries) + packedKrw;
  const totalUsd = sumUsd(entries) + packedUsd;
  const chatTurns = (list) => {
    const { groups } = turnGroups(list);
    const byChat = new Map();
    for (const g of groups) byChat.set(g.chat, (byChat.get(g.chat) || 0) + 1);
    return [...byChat.entries()].sort((a, b) => b[1] - a[1]);
  };
  const lines = [];
  if (!acctId) {
    const ids = new Set([...entries.map((e) => e[E.acct]), ...Object.keys(packedBy)]);
    const rows = [...ids].map((id) => {
      const list = entries.filter((e) => e[E.acct] === id);
      const krw = sumKrw(list) + (packedBy[id]?.krw || 0);
      const dollars = sumUsd(list) + (packedBy[id]?.usd || 0);
      return { id, list, krw, dollars };
    });
    rows.sort((a, b) => b.krw - a.krw);
    for (const r of rows) {
      const a = acctById(r.id);
      const turns = chatTurns(r.list);
      let what = turns.map(([chat, n]) => `${esc(chatName(chat))} ${n}턴`).join(" · ");
      if (!what) {
        const kinds = [...new Set(r.list.map((e) => KIND[kindOf(e)].label))];
        what = kinds.length ? esc(kinds.join(" · ")) : packedBy[r.id] ? "합계만 남은 날" : "";
      }
      lines.push(
        `<div class="akb-lsl"><span class="akb-lsl-n"><i class="akb-dot" style="background:${a ? acctColor(a) : "#8a94a3"}"></i>${esc(a?.name || "계좌 없음")}</span><span class="akb-lsl-w">${what}</span><span class="akb-lsl-a akb-num"><b>${usd(r.dollars)}</b><small>${won(r.krw)}</small></span></div>`,
      );
    }
  } else {
    const { groups, loose } = turnGroups(entries);
    const byChat = new Map();
    for (const g of groups) {
      const c = byChat.get(g.chat) || { n: 0, list: [] };
      c.n += 1;
      c.list.push(...g.entries);
      byChat.set(g.chat, c);
    }
    for (const [chat, c] of [...byChat.entries()].sort((a, b) => sumKrw(b[1].list) - sumKrw(a[1].list)))
      lines.push(`<div class="akb-lsl"><span class="akb-lsl-n">${esc(chatName(chat))}</span><span class="akb-lsl-w">${c.n}턴</span><span class="akb-lsl-a akb-num"><b>${usd(sumUsd(c.list))}</b><small>${won(sumKrw(c.list))}</small></span></div>`);
    const byKind = {};
    for (const e of loose) (byKind[kindOf(e)] ||= []).push(e);
    for (const [kind, list] of Object.entries(byKind))
      lines.push(`<div class="akb-lsl"><span class="akb-lsl-n">${esc(KIND[kind].label)}</span><span class="akb-lsl-w">${list.length}번</span><span class="akb-lsl-a akb-num"><b>${usd(sumUsd(list))}</b><small>${won(sumKrw(list))}</small></span></div>`);
    if (packedKrw > 0) lines.push(`<div class="akb-lsl"><span class="akb-lsl-n">합계만 남은 날</span><span class="akb-lsl-w">오래된 기록</span><span class="akb-lsl-a akb-num"><b>${usd(packedUsd)}</b><small>${won(packedKrw)}</small></span></div>`);
  }
  if (!lines.length) lines.push(`<p class="akb-lempty">이 날은 기록이 없어요</p>`);
  return htmlNode(
    "div.akb-lslip.akb-lday",
    `<span class="akb-ltape akb-ltape-top akb-ltape-pink" aria-hidden="true"></span>
<div class="akb-lslip-h"><span>${esc(dayTitle(key))}</span><span class="akb-num">${pairHtml(total, totalUsd)}</span></div>
<div class="akb-ldots"></div>${lines.join("")}<div class="akb-ldots"></div>
<div class="akb-lsave"><span class="akb-lmt">캐시로 아낀 돈</span><span class="akb-num akb-lgreen">${pairHtml(saved)}</span></div>`,
  );
}

/* ───── 계좌 ───── */

function accountView(account) {
  const box = h("div.akb-lacct");
  box.append(walletCard(account));
  const gap = gapNotice(account);
  if (gap) box.append(gap);
  if (isPool(account)) box.append(creditCards(account));
  box.append(weekCard(account));
  box.append(dayList(account));
  return box;
}

function walletCard(account) {
  const paper = h("div.akb-paper.akb-lwallet");
  paper.innerHTML = tapeHtml("corner");
  const btns = h("span.akb-lbtns");
  if (account.mode === "auto") {
    const a = account.auto;
    btns.append(
      h("span.akb-lsynced" + (a?.error ? ".is-bad" : ""), null, a?.error ? "확인 못 함" : a?.at ? `${agoText(a.at)} 확인` : "확인 전"),
      h("button.akb-hbtn", { type: "button", onClick: () => refreshBalances(true).then(renderPanel) }, "↻ 다시 확인"),
    );
  } else if (!isPool(account)) btns.append(h("button.akb-hbtn", { type: "button", onClick: () => openFixSheet(account) }, "✎ 잔액 고치기"));
  btns.append(h("button.akb-hbtn", { type: "button", onClick: () => openAccountSettings(account) }, "⚙ 계좌 설정"));
  paper.append(h("div.akb-lwallet-top", null, h("span.akb-lmt", null, `${account.name} 지갑`), btns));
  const info = walletInfo(account);
  if (!info) {
    paper.append(
      htmlNode("div.akb-lbig.is-empty", "—"),
      h(
        "p.akb-lsub",
        null,
        account.mode === "auto" ? (account.auto?.error ? account.auto.error : account.key ? "아직 확인하지 못했어요" : "계좌 설정에서 API 키를 넣어 주세요") : isPool(account) ? "아래 크레딧마다 「수정」으로 지금 남은 금액을 적어 주세요" : "「잔액 고치기」로 지금 남은 금액을 적어 주세요",
      ),
    );
  } else {
    paper.append(htmlNode("div.akb-lbig.akb-num", `${usd(info.big)}<small>${won(info.krw)}</small>`));
    if (info.pct !== null) paper.append(htmlNode("div.akb-lbat", kitBalBar(info.pct, info.low)));
    const parts = [];
    if (isPool(account)) parts.push(`크레딧 ${account.credits.length}개 합계 · ${SPLIT_LABEL[splitMode(account)]}${splitMode(account) === "monitor" ? "로" : "으로"} 나눔`);
    if (info.pct !== null) parts.push(`처음 ${usd(info.startUsd)} 중 ${info.pct}% 남음`);
    const now = Date.now();
    if (info.bal.amount <= 0) parts.push("잔액을 다 썼어요");
    else {
      const burn = burnInfo(account);
      if (burn?.empty && burn.empty < now + 400 * 86400000) parts.push(`${dateText(burn.empty)}쯤 다 써요`);
    }
    const first = isPool(account) ? firstExpiring(account) : null;
    const expiryT = isPool(account) ? (first ? expiryEnd(first) : null) : account.expiry ? new Date(`${account.expiry}T23:59:59`).getTime() : null;
    if (expiryT && expiryT > now) parts.push(`만료 D-${Math.ceil((expiryT - now) / 86400000)}`);
    else if (expiryT) parts.push("만료됐어요");
    if (account.mode === "auto" && account.auto?.error) parts.push(`마지막 확인 실패: ${account.auto.error}`);
    if (parts.length) paper.append(h("p.akb-lsub", null, parts.join(" · ")));
  }
  // 오늘 · 이번 달 · 아낀 돈
  const today = dayStart(dayKey());
  const [from] = monthRange();
  const t = spentBoth(account.id, today, now1());
  const mo = spentBoth(account.id, from, now1());
  const saved = state.log.filter((e) => e[E.t] >= from && e[E.acct] === account.id).reduce((n, e) => n + savedKrw(e), 0);
  paper.append(
    htmlNode(
      "div.akb-lstats",
      `<span><em>오늘</em><b class="akb-num">${usd(t.usd)}</b><small class="akb-num">${won(t.krw)}</small></span><span><em>이번 달</em><b class="akb-num">${usd(mo.usd)}</b><small class="akb-num">${won(mo.krw)}</small></span><span><em>아낀 돈</em><b class="akb-num akb-lgreen">${U(saved)}</b><small class="akb-num">${won(saved)}</small></span>`,
    ),
  );
  const lim = acctLimit(account).month;
  if (lim > 0) paper.append(limitBar(`${new Date().getMonth() + 1}월 한도`, mo.krw, lim, mo.usd));
  return paper;
}
const now1 = () => Date.now() + 1;

// 최근 7일 막대와 쓰임새 나눔
function weekCard(account) {
  const card = h("div.akb-lcard.akb-lweek");
  card.innerHTML = kitSH("최근 7일", "yellow");
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const k = dayKey(Date.now() - i * 86400000);
    days.push({ k, ...spentBoth(account.id, dayStart(k), nextDayStart(k)) });
  }
  const max = Math.max(...days.map((d) => d.krw), 0);
  const todayK = dayKey();
  let prevMonth = null;
  const bars = days
    .map((d) => {
      const mo = Number(d.k.slice(5, 7));
      const label = d.k === todayK ? "오늘" : prevMonth === mo ? `${Number(d.k.slice(8))}` : `${mo}/${Number(d.k.slice(8))}`;
      prevMonth = mo;
      const hgt = max > 0 ? Math.max(2, (d.krw / max) * 40) : 2;
      return `<div class="akb-lwk-c${d.k === todayK ? " is-today" : ""}"><span class="akb-num">${d.krw > 0 ? usd(d.usd) : ""}</span><i style="height:${hgt.toFixed(1)}px"></i>${label}</div>`;
    })
    .join("");
  card.append(htmlNode("div.akb-lwk", bars));
  // 쓰임새(최근 7일)
  const from = dayStart(days[0].k);
  const sums = {};
  let total = 0;
  for (const e of state.log) {
    if (e[E.t] < from || !(e[E.usd] >= 0) || e[E.acct] !== account.id) continue;
    sums[kindOf(e)] = (sums[kindOf(e)] || 0) + (Number(e[E.krw]) || 0);
    total += Number(e[E.krw]) || 0;
  }
  if (total > 0) {
    let x = 0;
    let rects = "";
    const keys = [];
    for (const kind of Object.keys(KIND)) {
      if (!sums[kind]) continue;
      const w = (sums[kind] / total) * 100;
      const c = KIT_KIND[kind] || KIT_KIND.ext;
      rects += `<rect x="${(x * 4 + 1.5).toFixed(1)}" y="2" width="${Math.max(3, w * 4 - 3).toFixed(1)}" height="10" rx="3" fill="${c[0]}" stroke="${c[1]}" stroke-width="1" vector-effect="non-scaling-stroke"/>`;
      x += w;
      keys.push(`<span><i style="background:${c[1]}"></i>${esc(c[3])} ${Math.round(w)}%</span>`);
    }
    card.append(htmlNode("div.akb-lkind", `<div class="akb-ldots"></div><svg class="akb-wob" width="100%" height="14" viewBox="0 0 400 14" preserveAspectRatio="none" style="display:block">${rects}</svg><div class="akb-lleg">${keys.join("")}</div>`));
  } else card.append(h("p.akb-lempty", null, "최근 7일 동안 쓴 돈이 없어요."));
  return card;
}

// 턴 하나에 붙은 일: "답장 · 삽화 · 에이전트 3"
function turnKinds(g) {
  const count = (kind) => g.entries.filter((e) => kindOf(e) === kind);
  const out = ["답장"];
  if (count("art").length) out.push("삽화");
  const agents = count("agent").reduce((n, e) => n + Math.max(1, String(e[E.label] || "").split(", ").filter(Boolean).length), 0);
  if (agents) out.push(`에이전트 ${agents}`);
  const mems = count("memory");
  if (mems.length) out.push(`기억서재 ${mems.reduce((n, e) => n + (e[E.x]?.calls || 1), 0)}번`);
  const tiered = g.entries.find((e) => e[E.x]?.tier);
  if (tiered) out.push(TIER_LABEL[tiered[E.x].tier]);
  const exts = count("ext");
  if (exts.length) out.push(`다른 확장 ${exts.length}`);
  return out.join(" · ");
}

function turnLine(g) {
  const main = g.main;
  const allUnpriced = g.unpriced && g.unpriced === g.entries.length;
  const node = h("div.akb-tn", {
    role: "button",
    tabindex: "0",
    onClick: () => openReceipt(main[E.msg], main[E.chat], main[E.key]),
    onKeydown: (event) => (event.key === "Enter" || event.key === " ") && (event.preventDefault(), openReceipt(main[E.msg], main[E.chat], main[E.key])),
  });
  const when = h("span.akb-num.akb-tn-t", null, timeText(main[E.t]));
  const what = h("span.akb-tn-w", null, turnKinds(g));
  let amt;
  if (allUnpriced) {
    const e = g.entries.find((x) => x[E.usd] < 0);
    amt = h(
      "span.akb-tn-a",
      null,
      h("b.akb-lbad", null, "단가 없음 "),
      h("button.akb-mini-link", { type: "button", onClick: (event) => (event.stopPropagation(), writePrice(e[E.acct], e[E.model])) }, "단가 적기"),
    );
  } else {
    const { level } = turnLevel(g);
    const tag = level === "hi" ? '<span class="akb-lchip is-hot">비쌈</span>' : level === "lo" ? '<span class="akb-lchip is-cheap">쌈</span>' : "";
    const money = isCopE(main) ? `<b>${copSumText(copSum(g.entries))}</b>` : `<b>${usd(sumUsd(g.entries))}</b> <span class="akb-lmt">${won(g.krw)}</span>`;
    amt = htmlNode("span.akb-tn-a.akb-num", `${tag}${money}${g.unpriced ? ' <small class="akb-lbad">일부 단가 없음</small>' : ""}`);
  }
  node.append(when, what, amt);
  return node;
}

function looseLine(e) {
  const kind = kindOf(e);
  const meta = KIND[kind];
  const account = acctById(e[E.acct]);
  let title = e[E.label] || meta.label;
  if (kind === "chat") title = chatName(e[E.chat]);
  const sub = [];
  if (kind !== "memory" && kind !== "chat" && e[E.label]) sub.push(meta.label);
  sub.push(`${shortModel(e[E.model])} ${tokensText(e)}${tierNote(e)}`);
  if (!account) sub.push("계좌 없음");
  else if (e[E.usd] < 0) sub.push("단가 없음");
  const clickable = kind === "chat" && e[E.msg];
  const node = h(
    "div.akb-tn.is-loose" + (clickable ? "" : ".is-static"),
    clickable ? { role: "button", tabindex: "0", onClick: () => openReceipt(e[E.msg], e[E.chat]) } : null,
    h("span.akb-num.akb-tn-t", null, timeText(e[E.t])),
    h("span.akb-tn-w", null, h("b", null, title), h("small", null, sub.join(", "))),
    htmlNode("span.akb-tn-a.akb-num", e[E.usd] < 0 ? "—" : isCopE(e) ? `<b>${copSumText(copSum([e]))}</b>` : `<b>${usd(e[E.usd])}</b> <span class="akb-lmt">${won(e[E.krw])}</span>`),
  );
  return node;
}

function fixLine(fix) {
  const diff = fix.actual - fix.calc;
  const account = acctById(fix.acct);
  return h(
    "div.akb-tn.is-fix.is-static",
    null,
    h("span.akb-num.akb-tn-t", null, timeText(fix.t)),
    h("span.akb-tn-w", null, h("b", null, "✎ 잔액 고침"), h("small", null, `계산 ${money(fix.calc, account?.currency)} → 실제 ${money(fix.actual, account?.currency)}`)),
    h("span.akb-tn-a.akb-num", null, h("b", null, `${diff >= 0 ? "+" : "−"}${money(Math.abs(diff), account?.currency)}`)),
  );
}

// 펼치는 줄(채팅방·답장 밖에서 쓴 돈)
function foldRow(label, count, amount, open) {
  return htmlNode("button.akb-cg", `<span class="akb-cg-n"><b>${esc(label)}</b> <span class="akb-lmt">${esc(count)}</span></span><span class="akb-cg-a akb-num">${amount}</span>${CHEV(open)}`);
}

function dayList(account) {
  const wrap = h("div.akb-ldays");
  const entries = state.log.filter((e) => e[E.acct] === account.id);
  // 코파일럿 계좌는 달러 대신 크레딧으로 적는다(한 달 크레딧을 넘겨 쓴 턴만 달러)
  const cop = account.type === "copilot";
  const copText = (list) => `<b>${copSumText(copSum(list))}</b>`;
  const fixes = state.fixes.filter((f) => f.acct === account.id);
  const days = new Map();
  const get = (k) => {
    if (!days.has(k)) days.set(k, { chats: new Map(), loose: [], fixes: [] });
    return days.get(k);
  };
  const { groups, loose } = turnGroups(entries);
  for (const g of groups) {
    const d = get(dayKey(g.t));
    if (!d.chats.has(g.chat)) d.chats.set(g.chat, []);
    d.chats.get(g.chat).push(g);
  }
  for (const e of loose) get(dayKey(e[E.t])).loose.push(e);
  for (const f of fixes) get(dayKey(f.t)).fixes.push(f);
  const keys = [...days.keys()].sort().reverse();
  if (!keys.length) {
    wrap.append(h("p.akb-lempty", null, cop && !(account.groups || []).length ? "계좌 설정에서 마리나라 연결을 묶으면, 그 연결로 쓴 턴이 여기에 쌓여요." : "아직 기록이 없어요. 채팅을 하면 여기에 쌓여요."));
    return wrap;
  }
  if (ui.dayFold?.size) {
    // 다른 곳에서 고른 날이 아직 안 보이는 쪽에 있으면 거기까지 넓힌다
    const want = [...ui.dayFold.entries()].filter(([, v]) => v).map(([k]) => keys.indexOf(k)).filter((i) => i >= 0);
    if (want.length) ui.pages = Math.max(ui.pages || 1, Math.ceil((Math.max(...want) + 1) / 7));
  }
  const shown = keys.slice(0, (ui.pages || 1) * 7);
  const todayK = dayKey();
  for (const k of shown) {
    const d = days.get(k);
    const allTurns = [...d.chats.values()].flat();
    const krw = allTurns.reduce((n, g) => n + g.krw, 0) + sumKrw(d.loose);
    const dollars = allTurns.reduce((n, g) => n + sumUsd(g.entries), 0) + sumUsd(d.loose);
    const count = allTurns.length + d.loose.length;
    const dayEntries = [...allTurns.flatMap((g) => g.entries), ...d.loose];
    const open = ui.dayFold.has(k) ? ui.dayFold.get(k) : k === todayK;
    const toggle = () => (ui.dayFold.set(k, !open), renderPanel());
    if (!open) {
      const stub = htmlNode("button.akb-lstub", `<b>${esc(dayTitle(k, false))}</b><span class="akb-lmt">${count}건</span><span class="akb-num">${cop ? copText(dayEntries) : `<b>${usd(dollars)}</b> <span class="akb-lmt">(${won(krw)})</span>`}</span>${CHEV(false)}`);
      stub.type = "button";
      stub.dataset.day = k;
      stub.addEventListener("click", toggle);
      wrap.append(stub);
      continue;
    }
    const slip = h("div.akb-lslip.akb-lslip-day", { "data-day": k });
    slip.innerHTML = `<span class="akb-ltape akb-ltape-top akb-ltape-yellow" aria-hidden="true"></span>`;
    const head = h("button.akb-lslip-title", { type: "button", onClick: toggle }, dayTitle(k));
    slip.append(head, h("div.akb-ldots"));
    const chats = [...d.chats.entries()].sort((a, b) => Math.max(...b[1].map((g) => g.t)) - Math.max(...a[1].map((g) => g.t)));
    chats.forEach(([chat, list], i) => {
      const id = `${k}|${chat}`;
      const copen = ui.chatFold.has(id) ? ui.chatFold.get(id) : i === 0;
      const ckrw = list.reduce((n, g) => n + g.krw, 0);
      const cusd = list.reduce((n, g) => n + sumUsd(g.entries), 0);
      const row = foldRow(chatName(chat), `${list.length}턴`, cop ? copText(list.flatMap((g) => g.entries)) : `<b>${usd(cusd)}</b><small>${won(ckrw)}</small>`, copen);
      row.type = "button";
      row.addEventListener("click", () => (ui.chatFold.set(id, !copen), renderPanel()));
      slip.append(row);
      if (copen) {
        const box = h("div.akb-tns");
        for (const g of list.sort((a, b) => b.t - a.t).slice(0, 80)) box.append(turnLine(g));
        if (list.length > 80) box.append(h("p.akb-lmt.akb-lhint", null, `이 날 ${list.length - 80}턴 더 있음`));
        slip.append(box);
      }
    });
    if (d.loose.length) {
      const id = `${k}|loose`;
      const lopen = ui.chatFold.get(id) === true;
      const row = foldRow(cop ? "답장 밖에서 쓴 크레딧" : "답장 밖에서 쓴 돈", `${d.loose.length}번`, cop ? copText(d.loose) : `<b>${usd(sumUsd(d.loose))}</b><small>${won(sumKrw(d.loose))}</small>`, lopen);
      row.type = "button";
      row.classList.add("is-loose");
      row.addEventListener("click", () => (ui.chatFold.set(id, !lopen), renderPanel()));
      slip.append(row);
      if (lopen) {
        const box = h("div.akb-tns");
        for (const e of d.loose.slice().sort((a, b) => b[E.t] - a[E.t]).slice(0, 60)) box.append(looseLine(e));
        slip.append(box);
      }
    }
    if (d.fixes.length) {
      const box = h("div.akb-tns.is-fixes");
      for (const f of d.fixes.slice().sort((a, b) => b.t - a.t)) box.append(fixLine(f));
      slip.append(box);
    }
    slip.append(h("div.akb-ldots"), htmlNode("div.akb-lslip-sum", `<span>하루 합계</span><span class="akb-num">${cop ? copText(dayEntries) : pairHtml(krw, dollars)}</span>`));
    wrap.append(slip);
  }
  if (keys.length > shown.length)
    wrap.append(
      h(
        "button.akb-lmore",
        {
          type: "button",
          onClick: () => {
            ui.pages = (ui.pages || 1) + 1;
            renderPanel();
          },
        },
        "이전 기록 더 보기 ",
        svgSpan(CHEV(false), "akb-lsvg"),
      ),
    );
  return wrap;
}

/* ───── 코파일럿 ───── */

function copilotView(account) {
  const box = h("div.akb-lacct");
  const paper = h("div.akb-paper.akb-lwallet");
  paper.innerHTML = tapeHtml("corner");
  const err = account.auto?.error;
  const a = copAuto(account);
  const req = copIsReq(account);
  paper.append(
    h(
      "div.akb-lwallet-top",
      null,
      h("span.akb-lmt", null, account.name),
      h(
        "span.akb-lbtns",
        null,
        h("span.akb-lsynced" + (err ? ".is-bad" : ""), null, err ? "확인 못 함" : a?.at ? `${agoText(a.at)} 확인` : "확인 전"),
        h("button.akb-hbtn.akb-linkbtn", { type: "button", onClick: () => refreshBalances(true).then(renderPanel) }, "↻ 다시 확인"),
        h("button.akb-hbtn", { type: "button", onClick: () => openAccountSettings(account) }, "⚙ 계좌 설정"),
      ),
    ),
  );
  const allowance = copAllowance(account);
  const pay = copPayText(account);
  if (!a || a.used === undefined) {
    const sub = h("p.akb-lsub", null, err || "계좌 설정에서 깃허브 사용자 이름과 토큰을 넣어 주세요");
    if (pay) sub.append(h("br"), pay);
    paper.append(htmlNode("div.akb-lbig.is-empty", "—"), sub);
  } else {
    const left = Math.max(0, allowance - a.used);
    paper.append(htmlNode("div.akb-lbig.akb-num", req ? `${num(left)}번<small>/ ${num(allowance)}번</small>` : `${crd(left)} 크레딧<small>/ ${num(allowance)}</small>`));
    if (allowance) paper.append(htmlNode("div.akb-lbat", kitMiniBat((left / allowance) * 100, "#cfe8f5")));
    const now = new Date();
    const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    const daysLeft = Math.ceil((reset.getTime() - Date.now()) / 86400000);
    const resetText = `${reset.getMonth() + 1}월 ${reset.getDate()}일 ${WEEK[reset.getDay()]}요일 ${reset.getHours() < 12 ? "오전" : "오후"} ${reset.getHours() % 12 || 12}시에 다시 채워져요 (${daysLeft}일 남음)`;
    const over = req ? 0 : Number(a.over) || 0;
    const sub = h("p.akb-lsub");
    // 한 달 크레딧을 넘겨 쓴 만큼은 깃허브가 따로 청구한다(깃허브가 알려 준 금액 그대로).
    if (over > 0) sub.append(`${copAmount(account, a.used)} 씀 · `, h("b.akb-lover", null, `넘게 쓴 ${crd(over * 100)} 크레딧은 $${over.toFixed(2)}로 따로 청구돼요`), h("br"), resetText);
    else sub.append(`${copAmount(account, a.used)} 씀 · ${resetText}`);
    if (pay) sub.append(h("br"), pay);
    paper.append(sub);
  }
  box.append(paper);
  const card = h("div.akb-lcard.akb-lweek");
  card.innerHTML = kitSH(req ? "최근 7일 요청" : "최근 7일 크레딧", "yellow");
  const daily = account.copilotDaysUnit === copUnit(account) ? account.copilotDays || {} : {};
  const keys = Object.keys(daily).sort().slice(-7);
  if (keys.length) {
    const max = Math.max(...keys.map((k) => daily[k]), 1);
    const today = new Date();
    const todayK = `${today.getUTCFullYear()}-${pad2(today.getUTCMonth() + 1)}-${pad2(today.getUTCDate())}`;
    card.append(
      htmlNode(
        "div.akb-lwk",
        keys
          .map((k) => `<div class="akb-lwk-c${k === todayK ? " is-today" : ""}"><span class="akb-num">${req ? num(daily[k]) : crd(daily[k])}</span><i style="height:${Math.max(2, (daily[k] / max) * 40).toFixed(1)}px"></i>${k === todayK ? "오늘" : `${Number(k.slice(5, 7))}/${Number(k.slice(8))}`}</div>`)
          .join(""),
      ),
    );
  } else card.append(h("p.akb-lempty", null, "아직 확인한 기록이 없어요."));
  box.append(card);
  const models = Object.entries(a?.models || {})
    .filter((x) => x[1] > 0)
    .sort((x, y) => y[1] - x[1]);
  if (models.length) {
    const list = h("div.akb-lcard.akb-lmodels");
    list.innerHTML = kitSH("모델별 (이번 달)", "violet");
    for (const [model, count] of models) list.append(h("div.akb-lsl", null, h("span.akb-lsl-n", null, model), h("span.akb-lsl-w"), h("span.akb-lsl-a.akb-num", null, h("b", null, copAmount(account, count)))));
    box.append(list);
  }
  if (!req) {
    // 마리나라에서 이 계좌에 묶은 연결로 쓴 턴(날짜 → 채팅방 → 턴)
    const turns = h("div.akb-lcopturns");
    turns.innerHTML = kitSH("마리나라에서 쓴 턴", "violet");
    box.append(turns, dayList(account));
  }
  box.append(
    h(
      "p.akb-lfoot",
      null,
      req
        ? "코파일럿은 돈이 아니라 요청 횟수라서, 다른 계좌의 지출 합계와 달력에는 들어가지 않아요. 깃허브가 알려 주는 최근 기록만 볼 수 있어요."
        : "위쪽 숫자는 깃허브가 센 것이라 다른 곳(VS Code 등)에서 쓴 크레딧도 들어 있어요. 아래 턴 기록은 마리나라에서 쓴 것만이에요. 가계부가 먼저 계산해 적고(약), 깃허브 잔액이 줄어들면 그만큼으로 고쳐 적어요. 코파일럿 크레딧은 구독료에 들어 있어서 다른 계좌의 지출 합계와 달력에는 넣지 않아요.",
    ),
  );
  return box;
}
/* ───── 설정 탭 ───── */

function field(label, hint, control) {
  return h("div.akb-field", null, h("label", null, h("b", null, label), hint ? h("small", null, hint) : null), control);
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

function parseNum(text) {
  const t = String(text ?? "").replace(/[,\s]/g, "");
  if (!t) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : NaN;
}

function numberInput(value, onChange, unit, { placeholder = "", min = 0, clearable = false } = {}) {
  // 0(안 씀)을 허용하는 칸은 0일 때 비워 둔다("—")
  const shown = (v) => (v || (v === 0 && !clearable) ? (Math.abs(Number(v)) >= 1000 ? Number(v).toLocaleString("ko-KR", { maximumFractionDigits: 6 }) : String(v)) : "");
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
    input.value = shown(v);
    onChange(v);
  });
  return h("span.akb-inp", null, wobFrame(), input, unit ? h("em", null, unit) : null);
}

function textInput(value, onChange, { type = "text", placeholder = "" } = {}) {
  const input = h("input", { type, value: value || "", placeholder, autocomplete: "off", spellcheck: "false" });
  input.addEventListener("change", () => onChange(input.value.trim()));
  return h("span.akb-inp.is-left" + (type === "date" ? ".is-date" : ""), null, wobFrame(), input);
}

function switchBox(on, onChange) {
  return h("button.akb-switch" + (on ? ".is-on" : ""), { type: "button", role: "switch", "aria-checked": String(on), onClick: () => onChange(!on) });
}

// 코파일럿 칸(계좌 설정과 「+ 계좌」에서 같이 쓴다).
// save(다시 받기): 값이 바뀌면 부른다. rerender: 요금제를 바꿔 칸 모양이 달라질 때 부른다.
function copilotFields(c, save, rerender) {
  const req = c.plan === "annual";
  const out = [];
  out.push(field("깃허브 사용자 이름", "github.com/ 뒤에 나오는 이름이에요. 이메일이 아니에요", textInput(c.user, (v) => ((c.user = v), save(true)))));
  const plan = field(
    "요금제",
    req ? "연간은 끝날 때까지 요청 횟수로 세요" : "고르면 아래 한 달 크레딧이 채워져요",
    chips(COPILOT_PLAN_CHIPS, c.plan, (v) => {
      if (v === c.plan) return;
      c.plan = v;
      if (COPILOT_PLANS[v]) c.allowance = COPILOT_PLANS[v];
      save(true);
      rerender();
    }),
  );
  plan.classList.add("is-plan"); // 단추가 다섯 개라 휴대폰에서는 이름 아래로 내린다
  out.push(plan);
  if (req) {
    out.push(field("한 달에 쓸 수 있는 요청", "쓰는 요금제의 프리미엄 요청 수", numberInput(c.reqAllowance, (v) => ((c.reqAllowance = v), save(false)), "번")));
    out.push(field("다음 결제일", "구독료가 빠져나가는 날이에요. 없으면 비워 두세요", textInput(c.payDate, (v) => ((c.payDate = v), save(false)), { type: "date" })));
  } else {
    out.push(field("한 달 크레딧", "깃허브 결제 화면의 AI usage에 나오는 양과 다르면 고쳐 적어 주세요", numberInput(c.allowance, (v) => ((c.allowance = v), save(false)), "크레딧")));
    out.push(
      field(
        "매달 결제일",
        "구독료가 빠져나가는 날이에요. 없으면 비워 두세요",
        numberInput(
          c.payDay,
          (v) => {
            const day = Math.min(31, Math.floor(Number(v) || 0));
            c.payDay = day;
            save(false);
            if (day !== v) rerender(); // 31보다 크거나 소수로 적으면 고친 값으로 다시 보여 준다
          },
          "일",
          { clearable: true, placeholder: "—" },
        ),
      ),
    );
  }
  return out;
}

function saveCfg() {
  markDirty("cfg");
  notifyChange();
}

function commonSettings() {
  const cfg = state.cfg;
  const box = h("div.akb-settings");
  const fx = cfg.fx;
  const auto = fx.mode === "auto";
  box.append(
    kSec(
      "환율",
      "violet",
      field(
        "1달러",
        auto ? "자동이면 하루에 몇 번 새로 받아와요" : "직접 적은 값으로 계산해요",
        h(
          "span.akb-ctl",
          null,
          chips([["auto", "자동"], ["manual", "직접"]], fx.mode, (v) => ((fx.mode = v), saveCfg(), v === "auto" && refreshFx(true).then(redraw), redraw())),
          auto ? h("b.akb-val", null, won(fx.usd)) : numberInput(fx.usd, (v) => ((fx.usd = v || fx.usd), saveCfg()), "원"),
        ),
      ),
      field("1위안 (딥시크)", null, auto ? h("b.akb-val", null, won(fx.cny)) : numberInput(fx.cny, (v) => ((fx.cny = v || fx.cny), saveCfg()), "원")),
      auto
        ? h(
            "div.akb-meta",
            null,
            h("span", null, fx.error ? fx.error : fx.at ? `${dateText(fx.at)} ${timeText(fx.at)}에 받아옴` : "아직 받아오지 않았어요"),
            h("button.akb-linkbtn", { type: "button", onClick: () => refreshFx(true).then(redraw) }, "지금 다시 받기"),
          )
        : null,
      h("p.akb-hint", null, "기록 한 줄마다 그때의 환율로 원화를 적어 둬서, 환율이 바뀌어도 지난 금액은 그대로예요."),
    ),
  );
  box.append(
    kSec(
      "모두 합친 한도 (선택)",
      "pink",
      field("모든 계좌 합친 한 달 한도", "비워 두면 안 써요 · 계좌별 한도는 각 계좌 설정에서", numberInput(cfg.budget.month, (v) => ((cfg.budget.month = v), saveCfg(), renderPanel()), "원", { clearable: true, placeholder: "—" })),
    ),
  );
  const menubarOn = cfg.menubar !== false;
  box.append(
    kSec(
      "보기",
      "mint",
      field("메뉴줄에 지갑 아이콘", menubarOn ? "마우스를 올리면 남은 금액이 보여요" : "끄면 화면 구석에 지갑 버튼이 떠요", switchBox(menubarOn, (v) => ((cfg.menubar = v), saveCfg(), redraw(), syncMenubar()))),
      menubarOn
        ? null
        : field(
            "떠 있는 버튼 자리",
            "버튼을 끌어서 옮길 수도 있어요",
            chips([["left", "왼쪽 아래"], ["right", "오른쪽 아래"]], cfg.fabSide === "left" ? "left" : "right", (v) => ((cfg.fabSide = v), saveCfg(), syncMenubar(), redraw())),
          ),
      field(
        "연결 안 된 호출은",
        "어느 계좌에도 안 묶인 연결을 넣을 곳",
        selectInput([["", "안 넣음"], ...cfg.accounts.filter((a) => a.type !== "copilot").map((a) => [a.id, a.name])], cfg.rest || "", (v) => ((cfg.rest = v || null), saveCfg(), renderPanel())),
      ),
    ),
  );
  box.append(
    kSec(
      "기록",
      "yellow",
      h(
        "div.akb-textbtns",
        null,
        h("button.akb-hbtn", { type: "button", onClick: exportBackup }, "⤓ 백업 저장"),
        h("button.akb-hbtn", { type: "button", onClick: importBackup }, "⤒ 백업 불러오기"),
        h("button.akb-hbtn.is-danger", { type: "button", onClick: clearAll }, "기록 모두 지우기"),
      ),
      h("p.akb-hint", null, `백업 파일에는 API 키가 들어가지 않아요. 단가 기준일 ${PRICE_DATE} · API 가계부 ${AKB_VERSION}`),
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
  if (!cache.groups && !groupSection.asked) (groupSection.asked = true), marinaraGroups().then(() => softRedraw());
  if (!cache.connections && !groupSection.askedC) (groupSection.askedC = true), connections().then(() => softRedraw());
  const groups = cache.groups || [];
  const chipsBox = h("div.akb-ccs");
  const notes = [];
  for (const g of groups) {
    const on = (account.groups || []).includes(g.id);
    const owner = groupOwner(g.id);
    const models = [...new Set((cache.connections || []).filter((c) => c.accountId === g.id).map((c) => c.model || c.name).filter(Boolean))];
    const host = absHost(g.baseUrl || "") || g.provider || "";
    const tip = [host, g.apiKeyLast4 ? `키 …${g.apiKeyLast4}` : "", models.slice(0, 12).join(", ")].filter(Boolean).join(" · ");
    chipsBox.append(
      h(
        "button.akb-grp.akb-cc" + (on ? ".is-on" : owner ? ".is-other" : ""),
        { type: "button", "aria-pressed": on ? "true" : "false", title: tip || null, onClick: () => (setGroupOwner(g.id, account.id, !on), redraw()) },
        on ? icon("check", 12) : null,
        h("b", null, g.name || g.provider),
        g.apiKeyLast4 ? h("em.akb-key", null, `…${g.apiKeyLast4}`) : null,
      ),
    );
    if (on && g.balanceSource) notes.push(`「${g.name || g.provider}」 잔액은 마리나라가 확인해 줘요`);
    if (!on && owner) notes.push(`「${g.name || g.provider}」은 지금 「${owner.name}」 계좌에 묶여 있어요`);
  }
  const loose = matchedConnections(account).filter((c) => !c.accountId || !groupOwner(c.accountId));
  return kSec(
    "묶을 마리나라 연결",
    "mint",
    h("p.akb-hint.is-top", null, "고른 연결의 모델은 채팅·에이전트·삽화·기억서재 어디에 쓰여도 이 계좌에서 빠져요."),
    groups.length ? chipsBox : h("p.akb-hint", null, cache.groups ? "마리나라에 등록된 연결 묶음이 아직 없어요." : "마리나라 연결 목록을 읽는 중…"),
    notes.length ? h("ul.akb-notes", null, ...notes.map((n) => h("li", null, n))) : null,
    loose.length ? [h("p.akb-hint", null, "묶음 밖에서 주소로 맞춘 연결:"), h("ul.akb-conns", null, ...loose.map((c) => h("li", null, h("b", null, c.name), h("small", null, c.model || c.provider))))] : null,
    account.type === "copilot" ? null : field("묶음도 주소도 안 맞는 연결은 이 계좌로", "프록시를 거쳐 쓰는 연결 등", switchBox(state.cfg.rest === account.id, (v) => ((state.cfg.rest = v ? account.id : null), saveCfg(), redraw()))),
  );
}

/* ───── 속도·가격 등급 칸 (오픈라우터·나노GPT) ───── */

/* ───── 속도·가격 등급 칸 (오픈라우터·나노GPT) ───── */
function tierSection(account) {
  account.tier ||= { mode: "auto", flex: 50, priority: null };
  const tier = account.tier;
  const kids = [
    field("속도·가격 등급", "Service Tier · 마리나라 생성 설정의 등급대로 단가를 바꿔요", chips([["auto", "자동"], ["default", "기본"], ["flex", "Flex"], ["priority", "Priority"]], tier.mode || "auto", (v) => ((tier.mode = v), saveCfg(), redraw()))),
    field("Flex 단가", "보통 단가에 곱하는 비율", numberInput(tier.flex ?? 50, (v) => ((tier.flex = v), saveCfg()), "%")),
    field("Priority 단가", "모르면 비워 두세요 (보통 단가로 계산)", numberInput(tier.priority, (v) => ((tier.priority = v || null), saveCfg()), "%", { clearable: true, placeholder: "—" })),
  ];
  if (tier.mode === "auto") {
    const flexed = matchedConnections(account).filter((c) => ["flex", "priority"].includes(storedParams(c.defaultParameters).serviceTier));
    kids.push(
      h(
        "p.akb-tiernow",
        null,
        flexed.length ? ["지금 마리나라 연결 설정: ", ...flexed.map((c, i) => [i ? ", " : "", h("b", null, `「${c.name}」 = ${TIER_LABEL[storedParams(c.defaultParameters).serviceTier]}`)]), ", 나머지는 기본. 채팅방에서 따로 정한 값이 있으면 그걸 먼저 따라요."] : "지금 마리나라 연결 설정은 모두 기본이에요. 채팅방에서 따로 정한 값이 있으면 그걸 따라요. 프리셋에서만 정한 값은 읽지 못해서, 그럴 땐 위에서 직접 골라 주세요.",
      ),
    );
  }
  return h("section.akb-sec.is-plain", null, h("div.akb-card", null, ...kids));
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
  const card = h("div.akb-card");
  const sec = h("section.akb-sec", null, frag(kitSH("단가 (100만 토큰당 달러)", "peach")).firstElementChild, card);
  const cop = account.type === "copilot";
  card.append(
    h(
      "p.akb-hint.is-top",
      null,
      cop
        ? "이 계좌로 들어오는 모델이 한 줄씩 나와요. 깃허브가 공개한 코파일럿 단가표에서 찾아 자동으로 채우고, 직접 고친 값은 덮어쓰지 않아요. 달러로 계산한 뒤 1크레딧 = $0.01로 바꿔요."
        : `이 계좌로 들어오는 모델이 실제 이름 그대로 한 줄씩 나와요. 처음 보는 모델은 오픈라우터 공개 가격표에서 찾아 자동으로 채우고, 직접 고친 값은 자동으로 덮어쓰지 않아요. 생각 토큰은 출력 단가로 계산해요.${account.type === "deepseek" ? " 딥시크는 평일 피크 시간(한국 시간 10–13시, 15–19시)에 두 배로 계산해요." : ""}`,
    ),
  );
  if (account.type === "vertex")
    card.append(
      h(
        "div.akb-region",
        null,
        h("span", null, "버텍스 주소 종류", h("small", null, " · 지역 주소는 10% 비싸요")),
        chips([["global", "global"], ["regional", "지역 (us-central1 등)"]], account.region === "regional" ? "regional" : "global", (v) => ((account.region = v), saveCfg(), redraw())),
      ),
    );
  const src = (cop ? state.cfg.copPriceSrc : state.cfg.priceSrc) || {};
  if (cop && !cache.copPrices && !priceSection.askedCop) (priceSection.askedCop = true), loadCopilotPrices().then(() => softRedraw());
  card.append(
    h(
      "div.akb-psrc",
      null,
      h("span", null, "가격 출처: ", h("b", null, cop ? "깃허브 코파일럿 단가표" : "오픈라우터 공개 가격표"), src.at ? ` · ${dateText(src.at)} ${timeText(src.at)} 받음` : " · 아직 못 받음", src.error && !(cop ? cache.copPrices : cache.orModels) ? h("em.akb-bad", null, ` (못 받았어요: ${src.error})`) : null),
      h(
        "button.akb-linkbtn",
        {
          type: "button",
          onClick: async (event) => {
            event.currentTarget.textContent = "받는 중…";
            await autoPriceAll(true);
            redraw();
          },
        },
        "지금 다시 받기",
      ),
    ),
  );
  const table = h("table.akb-price", null, h("tr", null, h("th", null, "모델"), h("th", null, "입력"), h("th", null, "캐시"), h("th", null, "캐시 쓰기"), h("th", null, "출력"), h("th")));
  const models = modelsForAccount(account);
  if (!models.length) card.append(h("p.akb-hint", null, "아직 이 계좌로 들어온 모델이 없어요. 위에서 마리나라 연결을 묶거나 아래에서 모델을 추가해 주세요."));
  for (const m of models) {
    const exact = exactRowOf(account, m);
    // 계산할 때와 똑같은 규칙으로, 이 모델 값으로 쓰이는 줄을 찾는다
    const pattern = exact ? null : matchRow(account, m);
    const shown = exact || pattern;
    const empty = !shown || exact?.draft;
    // 아직 단가가 없는 모델은 가격표에서 한 번 찾아본다 (새로 채웠을 때만 다시 그린다)
    if (!shown && !autoTried.has(`${account.id}|${m}`)) ensurePrice(account, m).then((r) => r === "added" && softRedraw(600));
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
                autoPriceAll(true).then(redraw);
              },
            },
            "되돌리기",
          )
        : null;
    const borrowed = kind === "base" && pattern && (pattern.exact || pattern.auto) ? pattern.label : null;
    const note = { none: "가격표에 없어요. 적어 주세요", man: null, auto: String(exact?.src || "").startsWith("github:") ? "깃허브 단가표" : "오픈라우터 가격표", own: "직접 추가한 모델", base: borrowed ? `「${borrowed}」 값을 같이 써요` : `기준일 ${PRICE_DATE}` }[kind];
    table.append(
      h(
        "tr" + (exact && ui.focusPrice === exact.id ? ".is-focus" : ""),
        { "data-row": exact?.id || "" },
        h("td", null, h("span", null, m), h("em.akb-ptag." + tag[0], null, tag[1]), h("small", null, revert || note)),
        cell("in"),
        cell("cache"),
        cell("cw"),
        cell("out"),
        h("td", null, exact && !exact.auto ? h("button.akb-del", { type: "button", "aria-label": "지우기", onClick: () => ((account.prices = account.prices.filter((p) => p !== exact)), saveCfg(), redraw()) }, icon("x", 13)) : null),
      ),
    );
  }
  card.append(table);
  const addName = h("input", { placeholder: "모델 이름 그대로 (예: gemini-4-neon)" });
  card.append(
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
            redraw();
          },
        },
        icon("plus", 14),
        "모델 추가",
      ),
    ),
  );
  return sec;
}

function accountSettings(account, close) {
  const box = h("div.akb-settings");
  const type = TYPES[account.type];
  const set = (patch, rerender = true) => {
    Object.assign(account, patch);
    saveCfg();
    if (rerender) redraw();
  };
  // 키나 확인 방법을 바꾼 뒤 잔액을 새로 받는다(입력 중이면 다 쓴 뒤에 그린다)
  const refreshSoon = () => refreshBalances(true).then(() => softRedraw()).catch(() => {});
  const wallet = [];
  wallet.push(field("계좌 이름", null, textInput(account.name, (v) => set({ name: v || type.label }))));
  if (type.auto && account.type !== "copilot")
    wallet.push(
      field("잔액은 어떻게 알까요?", account.mode === "auto" ? "사이트에서 진짜 잔액을 받아와요" : "적어 둔 잔액에서 쓴 만큼 빼요", chips([["auto", "자동 확인"], ["manual", "직접 적기"]], account.mode, (v) => {
        const toAuto = v === "auto" && account.mode !== "auto";
        set({ mode: v });
        if (toAuto) refreshSoon(); // 자동 확인으로 바꾸면 바로 잔액을 받아 온다
      })),
    );
  if (account.type === "newapi") wallet.push(field("사이트 주소", "마리나라 연결에 적은 주소와 같으면 그 연결의 비용이 이 계좌에서 빠져요", textInput(account.baseUrl, (v) => set({ baseUrl: v }), { placeholder: "https://api.example.com" })));
  if (account.type === "copilot") {
    wallet.push(
      ...copilotFields(
        account.copilot,
        (refetch) => {
          if (refetch) {
            account.auto = null; // 사용자 이름·요금제가 바뀌면 옛 숫자는 버리고 새로 받는다
            saveCfg();
            refreshSoon();
          } else {
            if (account.auto?.used !== undefined) account.auto.balance = Math.max(0, copAllowance(account) - account.auto.used);
            saveCfg();
          }
        },
        redraw,
      ),
    );
  }
  if (account.mode === "auto") {
    wallet.push(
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
  let poolSec = null;
  if (account.type !== "copilot") {
    if (account.mode === "manual") wallet.push(field("통화", "콘솔에 보이는 단위", chips([["KRW", "원"], ["USD", "달러"]], account.currency, (v) => changeCurrency(account, v))));
    if (!isPool(account)) {
      wallet.push(field("처음 받은 크레딧", "남은 %와 알림의 기준", numberInput(account.start, (v) => set({ start: v }, false), account.currency === "USD" ? "$" : account.currency === "CNY" ? "¥" : "원", { clearable: true, placeholder: "—" })));
      wallet.push(field("만료일", null, textInput(account.expiry, (v) => set({ expiry: v }, false), { type: "date" })));
      if (account.mode === "manual")
        wallet.push(
          monRow(account, account, "모니터링 뷰어용 json을 넣으면 빠진 사용을 알려 줘요 (선택)"),
          h("p.akb-hint.is-tight", null, "구글 모니터링(선택): 구글이 센 토큰과 가계부 기록을 매일 비교해서, 마리나라 화면을 닫아 둔 동안이나 같은 키를 쓰는 다른 프로그램에서 쓴 게 있으면 알려 줘요."),
          h("button.akb-linkbtn.akb-addcredit", { type: "button", onClick: () => (addCredit(account), redraw(), syncMenubar()) }, icon("plus", 14), "크레딧 추가", h("span", null, "버텍스 계정 여러 개를 묶어 쓸 때")),
        );
    } else poolSec = creditSection(account);
  }
  box.append(kSec("지갑", "violet", ...wallet));
  if (poolSec) box.append(poolSec);

  if (account.type !== "copilot") {
    // 1.3.6: 한도와 알림은 계좌마다
    const lim = (key) => (v) => {
      if (!isObj(account.budget)) account.budget = { month: 0, day: 0 };
      account.budget[key] = v;
      saveCfg();
      renderPanel();
    };
    const limit = acctLimit(account);
    box.append(
      kSec(
        "한도와 알림",
        "pink",
        field("한 달 한도", "이 계좌 지갑에 막대로 보여요", numberInput(limit.month, lim("month"), "원", { clearable: true, placeholder: "—" })),
        field("하루 한도", "넘은 날은 달력에 빨간 테두리", numberInput(limit.day, lim("day"), "원", { clearable: true, placeholder: "—" })),
        field("잔액 알림", "처음 크레딧의 이만큼 남으면 곰돌이가 걱정해요", numberInput(acctAlertPct(account), (v) => ((account.alertPct = clamp(v, 0, 100)), saveCfg(), renderPanel()), "%", { clearable: true, placeholder: "—" })),
      ),
    );
    box.append(groupSection(account));
    box.append(priceSection(account));
    if (tierSupported(account)) box.append(tierSection(account));
  } else if (copTurns(account)) {
    // 1.3.10: 크레딧 방식 코파일럿도 마리나라 연결을 묶어 턴마다 계산한다
    box.append(groupSection(account));
    box.append(priceSection(account));
  }
  box.append(
    h(
      "div.akb-delrow",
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
            if (close) close();
            renderPanel();
            syncMenubar();
          },
        },
        "이 계좌 지우기",
      ),
    ),
  );
  if (!cache.connections && !accountSettings.asked) (accountSettings.asked = true), connections().then(() => softRedraw());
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
  redraw();
  syncMenubar();
}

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
  openAccountSettings(account);
  requestAnimationFrame(() => {
    const input = document.querySelector(`.akb-price input[data-price-row="${row.id}"]`);
    input?.closest("tr")?.scrollIntoView({ block: "center" });
    input?.focus();
  });
}

/* ───── 백업 ───── */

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
      redraw();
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
  redraw();
}

/* ───── 시트 ───── */

// content(close)가 시트 안에 들어갈 노드를 돌려준다. live면 설정을 바꿀 때 시트를 다시 그린다(redraw).
// 설정 시트(live) 위에서 다른 시트(잔액 고치기·json 넣기)를 열면 설정 시트 위에 겹쳐 열고, 닫으면 설정 시트로 돌아간다.
function openSheet(content, { live = false, cls = "" } = {}) {
  ensureKit();
  const parent = !live && ui.sheet?.isConnected && typeof ui.sheet.akbFill === "function" ? ui.sheet : null;
  if (!parent) ui.sheet?.remove();
  else parent.querySelector(":scope > .akb-sheet-wrap")?.remove();
  const sheet = h("div.akb-sheet" + (cls ? `.${cls}` : ""), { role: "dialog", "aria-modal": "true" });
  const wrap = h("div.akb-sheet-wrap", null, sheet);
  wrap.className = `akb-sheet-wrap ${kitRootClass()}${parent ? " is-over" : ""}`;
  const close = () => {
    if (parent) {
      wrap.remove();
      if (parent.isConnected) parent.akbFill();
      return;
    }
    ui.sheet?.remove();
    ui.sheet = null;
    // 창에서 고친 값(결제일·만료일 등)이 닫자마자 뒤 화면에 보이게 한다
    if (ui.open && ui.tab !== "settings" && ui.tab !== "onboard") softRender(0);
  };
  wrap.addEventListener("click", (event) => event.target === wrap && close());
  const fill = () => {
    const top = sheet.scrollTop;
    const node = content(close);
    sheet.replaceChildren(...(node ? [node] : []));
    sheet.scrollTop = top;
  };
  if (live) wrap.akbFill = fill;
  fill();
  if (parent) parent.append(wrap);
  else {
    document.body.append(wrap);
    ui.sheet = wrap;
  }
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
      sheetHead("✎ 잔액 고치기", account.name, close, TYPES[account.type]?.color),
      h("p.akb-help", null, account.type === "vertex" ? "구글 클라우드 콘솔의 결제 → 크레딧 화면에 보이는 남은 금액을 적어 주세요." : "사이트에 보이는 남은 금액을 적어 주세요."),
      h("div.akb-bigin", null, wobFrame(), input, h("em", null, unit)),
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
  ensureKit();
  const box = h("div.akb-onb");
  box.className = `akb-onb ${kitRootClass()}`;
  box.append(h("header.akb-onb-head", null, frag(kitBear("calm", 30), "akb-onb-bear"), h("h2", null, "API 가계부"), h("button.akb-x", { type: "button", "aria-label": "닫기", onClick: closeLedger }, icon("x", 16))));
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
          typeMark(type, 34),
          h("span", null, h("b", null, t.label), h("small" + (t.auto ? ".akb-good" : ""), null, type === "copilot" ? "남은 크레딧 확인" : type === "newapi" ? "linkapi 같은 중계 사이트" : t.auto ? "잔액 자동 확인" : "잔액을 직접 적어요")),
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
  box.append(h("div.akb-form-h", null, typeMark(draft.type, 30), h("h3", null, t.label)));
  const card = h("div.akb-card");
  box.append(card);
  if (draft.type === "newapi") {
    card.append(field("계좌 이름", null, textInput(draft.name, (v) => (draft.name = v || t.label))));
    card.append(field("사이트 주소", "마리나라 연결에 적어 둔 주소와 같으면 그 연결로 쓴 돈이 이 계좌에서 빠져요", textInput(draft.baseUrl, (v) => ((draft.baseUrl = v), (draft.groups = undefined), rerender()), { placeholder: "https://api.linkapi.ai" })));
    const conn = (cache.connections || []).find((c) => absHost(draft.baseUrl) && absHost(c.baseUrl) === absHost(draft.baseUrl));
    if (conn) card.append(h("p.akb-conn", null, `마리나라 연결 「${conn.name}」 주소가 같아요`));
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
    for (const g of mine) card.append(h("p.akb-conn", null, `마리나라 연결 「${g.name}」${g.apiKeyLast4 ? ` (키 …${g.apiKeyLast4})` : ""}과 묶어요${g.balanceSource ? " · 잔액은 마리나라가 확인해 줘요" : ""}`));
  }
  if (t.auto && draft.type !== "copilot") card.append(field("잔액은 어떻게 알까요?", null, chips([["auto", "자동 확인"], ["manual", "직접 적기"]], draft.mode, (v) => ((draft.mode = v), rerender()))));
  if (draft.type === "copilot") card.append(...copilotFields(draft.copilot, () => {}, rerender));
  if (draft.mode === "auto") {
    const result = h("div.akb-check-slot");
    const keyField = textInput(draft.key, (v) => (draft.key = v), { type: "password", placeholder: "붙여 넣기" });
    card.append(field(draft.type === "copilot" ? "깃허브 토큰 (Plan 읽기 권한)" : draft.type === "openrouter" ? "관리용 키(Management key)" : "API 키", mine.some((g) => g.balanceSource) ? "마리나라가 잔액을 확인해 주니 비워 둬도 돼요" : null, keyField));
    card.append(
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
              result.replaceChildren(h("div.akb-check", null, h("i"), h("span", null, "잔액을 받아왔어요: ", h("b", null, r.currency === "REQ" || r.currency === "CRD" ? `${copAmount(draft, r.balance)} 남음` : money(r.balance, r.currency)))));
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
    card.append(h("p.akb-hint", null, "키는 이 마리나라 서버에만 저장되고 잔액 확인에만 써요. 백업 파일에는 들어가지 않아요."));
  }
  if (draft.mode === "manual" && draft.type !== "copilot") {
    const unit = draft.currency === "USD" ? "$" : "원";
    if (draft.type !== "vertex") card.append(field("통화", null, chips([["KRW", "원"], ["USD", "달러"]], draft.currency, (v) => ((draft.currency = v), rerender()))));
    card.append(field("지금 남은 크레딧", draft.type === "vertex" ? "구글 클라우드 콘솔 → 결제 → 크레딧에서 볼 수 있어요" : null, numberInput(draft.anchor?.amount, (v) => (draft.anchor = v ? { amount: v, at: Date.now() } : null), unit, { clearable: true })));
  }
  if (draft.type !== "copilot") {
    const unit = (draft.mode === "auto" ? "USD" : draft.currency) === "USD" ? "$" : "원";
    card.append(field("처음 받은 크레딧", "모르면 비워 두세요", numberInput(draft.start, (v) => (draft.start = v), unit, { clearable: true })));
    card.append(field("만료일", "없으면 비워 두세요", textInput(draft.expiry, (v) => (draft.expiry = v), { type: "date" })));
  }
  if (draft.type === "vertex") card.append(field("버텍스 지역", "global이 아니면 지역 단가(10% 비쌈)로 계산해요", chips([["global", "global"], ["regional", "개별 지역"]], draft.region, (v) => ((draft.region = v), rerender()))));
  if (!cache.connections) connections().then(() => draft.type === "newapi" && lateRerender());
  return box;
}

function openAccountSheet(existing, keepDraft) {
  const draft = keepDraft ? existing : null;
  if (!draft) {
    openSheet((close) => {
      const box = h("div");
      box.append(sheetHead("+ 계좌 추가", "어디 크레딧인가요?", close));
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
            typeMark(type, 26),
            h("span", null, TYPES[type].label),
          ),
        );
      box.append(types, h("div.akb-acts", null, h("button.is-ghost", { type: "button", onClick: close }, "취소")));
      return box;
    });
    return;
  }
  openSheet((close) => {
    const box = h("div");
    box.append(sheetHead("+ 계좌 추가", "나중에 계좌 설정에서 다 바꿀 수 있어요", close), accountForm(draft, false));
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

function openCommonSettings() {
  if (!state.cfg) return;
  openSheet((close) => h("div", null, sheetHead("⚙ 공통 설정", "모든 계좌에 똑같이 적용돼요", close), commonSettings()), { live: true, cls: "is-settings" });
}
function openAccountSettings(account) {
  if (!account) return;
  openSheet(
    (close) => {
      // 다른 기기에서 지웠으면 닫는다
      if (!state.cfg.accounts.includes(account)) {
        const again = acctById(account.id);
        if (!again) return void requestAnimationFrame(close);
        account = again;
      }
      return h("div", null, sheetHead(`${account.name} 계좌 설정`, "이 계좌에만 적용돼요", close, TYPES[account.type]?.color), accountSettings(account, close));
    },
    { live: true, cls: "is-settings" },
  );
}

function wobFrame() {
  return frag(
    '<svg class="akb-wob akb-wobf" viewBox="0 0 100 26" preserveAspectRatio="none" aria-hidden="true"><rect x="1.5" y="1.5" width="97" height="23" rx="7" fill="var(--k-card, #fff)" stroke="var(--k-inpline, #d6cabf)" stroke-width="1.2" vector-effect="non-scaling-stroke"/></svg>',
  ).firstElementChild;
}

function kSec(title, tone, ...kids) {
  return h("section.akb-sec", null, frag(kitSH(esc(title), tone)).firstElementChild, h("div.akb-card", null, ...kids));
}

function sheetHead(title, sub, close, dotColor) {
  return h(
    "div.akb-shead",
    null,
    h(
      "div.akb-shead-top",
      null,
      dotColor ? h("i.akb-dot", { style: { background: dotColor } }) : null,
      h("h3", null, title),
      h("button.akb-x.akb-sheet-x", { type: "button", "aria-label": "닫기", onClick: close }, icon("x", 16)),
    ),
    sub ? h("p.akb-shead-sub", null, sub) : null,
  );
}

function selectInput(options, value, onChange) {
  const select = h("select", null, ...options.map(([id, label]) => h("option", { value: id, selected: id === value }, label)));
  select.addEventListener("change", () => onChange(select.value));
  return h("span.akb-inp.is-left.is-select", null, wobFrame(), select);
}

function refreshSheet() {
  const wrap = ui.sheet;
  if (!wrap?.isConnected || typeof wrap.akbFill !== "function") return;
  wrap.akbFill();
}

function redraw() {
  renderPanel();
  refreshSheet();
}
// 뒤에서 늦게 온 응답(연결 목록 등) 때문에 다시 그릴 때. 입력 중이면 끝날 때까지 기다린다.
let sheetSoftTimer = null;

function softRedraw(delay = 250) {
  softRender(delay);
  if (sheetSoftTimer) clearTimeout(sheetSoftTimer);
  sheetSoftTimer = setTimeout(() => {
    sheetSoftTimer = null;
    const wrap = ui.sheet;
    if (!wrap?.isConnected || typeof wrap.akbFill !== "function") return;
    const el = document.activeElement;
    if (el && wrap.contains(el) && el.matches("input, textarea, select")) return softRedraw(800);
    wrap.akbFill();
  }, delay);
}

// 계좌 종류 표시(색 동그라미 안에 글자 하나)
function typeMark(type, size = 30) {
  const t = TYPES[type] || TYPES.newapi;
  return h("span.akb-tmark", { style: { width: `${size}px`, height: `${size}px`, background: t.color, fontSize: `${Math.round(size * 0.42)}px` }, "aria-hidden": "true" }, t.mark);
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

/* ───────────── 1.3.6 영수증 카드 · 자세히 보기 서랍 ───────────── */
// 답장 메뉴의 영수증 아이콘 → PC는 아이콘 옆 작은 카드(뒤 화면 안 어두워짐), 휴대폰은 아래에서 올라오는 시트.
// 카드의 "자세히 보기"를 누르면 오른쪽 서랍에 "곰돌이가 한 일"과 아끼는 법 메모가 나온다.

const RC = { msg: null, anchor: null, ctx: null, mode: null, off: [] };

// 한 기록의 몫(원): 새로 읽음·캐시 쓰기·캐시 읽기·출력, 생각 몫, 캐시로 아낀 돈
function entryParts(e) {
  const mv = entryView(e);
  const freshTok = Math.max(0, mv.inp - mv.cache - mv.cw);
  const out = { mv, unpriced: e[E.usd] < 0, tok: { in: freshTok, cw: mv.cw, cr: mv.cache, out: mv.out }, krw: { in: 0, cw: 0, cr: 0, out: 0 }, save: 0, think: 0 };
  if (out.unpriced) return out;
  const c = costParts(mv);
  if (c.fresh + c.cache + c.cw + c.out > 0) out.krw = { in: c.fresh, cw: c.cw, cr: c.cache, out: c.out };
  else if (mv.krw > 0) {
    // 단가표 없이 금액만 있는 기록: 토큰 수로 나눈다(캐시 읽기는 10분의 1로 친다)
    const w = { in: freshTok, cw: mv.cw, cr: mv.cache * 0.1, out: mv.out };
    const sum = w.in + w.cw + w.cr + w.out;
    if (sum > 0) for (const k of Object.keys(w)) out.krw[k] = (mv.krw * w[k]) / sum;
    else out.krw.out = mv.krw;
  }
  const p = mv.price;
  if (p && p.cache > 0 && p.in > p.cache) out.save = out.krw.cr * (p.in / p.cache - 1);
  if (mv.think > 0 && mv.out > 0) out.think = (out.krw.out * Math.min(mv.think, mv.out)) / mv.out;
  return out;
}

const entryKrw = (e) => (e[E.usd] < 0 ? 0 : e[E.krw]);

// 잔액 줄: 계좌 통화로 크게, 다른 통화는 괄호 안에. 처음 크레딧이 있으면 남은 %와 알림 기준
function receiptBalance(account) {
  if (!account) return null;
  if (account.type === "copilot") {
    const left = copAuto(account)?.balance;
    if (left === undefined) return null;
    if (copIsReq(account)) return { name: account.name, text: copAmount(account, left), other: "남은 요청", pct: null, low: false };
    // 크레딧은 숫자만: "남은 / 한 달 크레딧"
    const all = copAllowance(account);
    return { name: account.name, text: all > 0 ? `${crd(left)} / ${num(all)}` : crd(left), other: "", pct: all > 0 ? clamp((left / all) * 100, 0, 100) : null, low: false, cop: true };
  }
  const bal = balanceOf(account);
  if (!bal) return null;
  const cur = bal.currency || account.currency || "KRW";
  const krw = toKrw(bal.amount, cur);
  const start = isPool(account) ? poolStart(account) : Number(account.start) || 0;
  const inAcct = cur !== (account.currency || "KRW") ? krwToAccount(krw, account) : bal.amount;
  const pct = start > 0 ? clamp((inAcct / start) * 100, 0, 100) : null;
  const limit = acctAlertPct(account);
  return { name: account.name, text: money(bal.amount, cur), other: cur === "KRW" ? usd(krw / (state.cfg.fx.usd || 1)) : won(krw), pct, low: pct !== null && limit > 0 && pct <= limit };
}

// 카드에 필요한 숫자를 모두 모은다(그리기와 나눠 둬서 시험하기 쉽게)
function receiptData({ main, swipes, peek, chatId }) {
  const mv = entryView(main);
  const turnId = main[E.turn];
  const group = turnId ? state.log.filter((e) => e[E.turn] === turnId && e !== main && e[E.kind] !== "chat") : [];
  const whole = [main, ...group];
  // 코파일럿 크레딧으로 낸 것과 돈으로 낸 것은 섞어 더하지 않는다. 이 영수증은 답장과 같은 쪽만 더하고, 다른 쪽은 따로 한 줄로 적는다.
  const isCr = (e) => isCopE(e) && !copOverE(e);
  const cop = isCopE(main) ? (copOverE(main) ? "over" : "crd") : null;
  const mine = (e) => isCr(e) === isCr(main);
  const turn = whole.filter(mine);
  const parts = turn.map(entryParts);
  const rate = mv.rate || state.cfg.fx.usd || 1;
  const sumK = (k) => parts.reduce((n, p) => n + p.krw[k], 0);
  const sumT = (k) => parts.reduce((n, p) => n + p.tok[k], 0);
  const rows = [];
  for (const k of ["in", "cw", "cr", "out"]) {
    const tok = sumT(k);
    if ((k === "cw" || k === "cr") && !tok) continue;
    const krw = sumK(k);
    rows.push({ k, tok, krw, usd: krw / rate });
  }
  const turnKrw = turn.reduce((n, e) => n + entryKrw(e), 0);
  const save = parts.reduce((n, p) => n + p.save, 0);
  const unpriced = turn.filter((e) => e[E.usd] < 0);
  // 리롤: 이 자리의 다른 답장과 그때 같이 돈 에이전트 등
  const others = swipes.filter((s) => s !== main);
  let rrKrw = 0;
  const rrAll = [];
  for (const s of others) {
    rrAll.push(s);
    if (s[E.turn]) for (const e of state.log) if (e[E.turn] === s[E.turn] && e[E.kind] !== "chat") rrAll.push(e);
  }
  for (const e of rrAll) if (mine(e)) rrKrw += entryKrw(e);
  // 다른 쪽으로 낸 몫(같은 턴과 리롤): 크레딧 영수증이면 다른 계좌의 돈, 돈 영수증이면 코파일럿 크레딧
  const foreign = [...whole, ...rrAll].filter((e) => !mine(e) && e[E.usd] > 0);
  const otherText = !foreign.length ? "" : isCr(main) ? `다른 계좌 ${usd(foreign.reduce((n, e) => n + e[E.usd], 0))}` : `코파일럿 ${copSumText(copSum(foreign))}`;
  // 코파일럿 턴: 깃허브 잔액으로 확인했는지
  const copList = cop ? [...turn, ...rrAll.filter(mine)].filter(isCopE) : [];
  const pend = copList.some(copPendE);
  const account0 = mv.account;
  const canCheck = pend && !!account0?.key && account0.mode === "auto" && copList.some((e) => copPendE(e) && e[E.x].cq && state.log.includes(e) && Date.now() - e[E.t] < COP_GIVEUP);
  // 테이프에 적는 짧은 글(text)과, 글로 복사할 때 쓰는 풀어 쓴 말(say)
  const copNote = !cop
    ? null
    : pend
      ? canCheck
        ? { k: "wait", text: `${cop === "over" ? "예상 금액" : "예상 크레딧"} · 확인 중`, say: "가계부가 계산한 예상값이에요 (깃허브에 확인하는 중)" }
        : { k: "none", text: `${cop === "over" ? "예상 금액" : "예상 크레딧"} · 확인 못 함`, say: "가계부가 계산한 예상값이에요 (깃허브에서 확인하지 못함)" }
      : copList.some((e) => e[E.x]?.cc)
        ? { k: "ok", text: "꾹! 확인 끝 ♪", say: "깃허브 잔액이 줄어든 만큼으로 확인한 값이에요" }
        : null;
  const rrBefore = others.every((s) => s[E.t] <= main[E.t]);
  // 평소와 견주기
  const g = turnGroups(turnId ? state.log.filter((e) => e[E.turn] === turnId) : [main]).groups[0];
  const lv = g ? turnLevel(g) : { level: "mid", ratio: 1, missCache: false };
  const base = g ? chatBaseline(g.chat) : 0;
  const x = mv.x || {};
  const truncated = /length|max/i.test(String(x.f || ""));
  const bal = receiptBalance(mv.account);
  let mood = "calm";
  let bubble = base ? "평소랑 비슷해요 ♪" : "이번 턴 영수증이에요 ♪";
  if (bal?.low) (mood = "worry"), (bubble = "잔액이 얼마 안 남았어요");
  else if (truncated) (mood = "hot"), (bubble = "답장이 중간에 잘렸어요");
  else if (lv.partial) bubble = "단가 모르는 호출이 있어요";
  else if (base && lv.level === "hi") (mood = "hot"), (bubble = `평소보다 ${lv.ratio.toFixed(1)}배${lv.missCache ? ` · ${MISS_WORD}` : ""}`);
  else if (base && lv.level === "lo") (mood = "happy"), (bubble = "평소보다 싸게 나왔어요!");
  const chips = [];
  if (x.d > 0) chips.push({ k: "time", text: `${(x.d / 1000).toFixed(1)}초` });
  if (others.length) chips.push({ k: "rr", text: `리롤 ${others.length}번` });
  if (x.tier) chips.push({ k: "tier", text: `${TIER_LABEL[x.tier]} ${Math.round((x.tm ?? 1) * 100)}%` });
  if (truncated) chips.push({ k: "cut", text: "길이 제한으로 잘림" });
  if (unpriced.length) chips.push({ k: "warn", text: `단가 없는 호출 ${unpriced.length}개` });
  // 곰돌이가 한 일
  const mp = parts[0];
  const steps = [];
  const stepOf = (key, name, sub, list, krw) => steps.push({ key, name, sub, krw, usd: krw / rate, unpriced: list.length && list.every((e) => e[E.usd] < 0) ? list[0] : null });
  stepOf("read", "먼저 읽기", "설정 + 지난 대화", [main], mp.krw.in + mp.krw.cw + mp.krw.cr);
  if (mp.think > 0) stepOf("think", "생각하기", "쓰기 전에 혼자 정리", [main], mp.think);
  stepOf("write", "답장 쓰기", "실제로 보이는 답장 글", [main], mp.krw.out - mp.think);
  // 답장 말고 같이 돈 호출(에이전트·삽화·기억서재·다른 확장)은 한 줄로 모은다. 무엇이 돌았는지는 아래 작은 글씨로.
  const byKind = (kind) => group.filter((e) => mine(e) && kindOf(e) === kind);
  const helpers = ["agent", "art", "memory", "ext", "gap"].flatMap(byKind);
  if (helpers.length) {
    const bits = [];
    const agents = byKind("agent");
    if (agents.length) {
      const names = new Set(agents.flatMap((e) => String(e[E.label] || "에이전트").split(", ")).filter(Boolean));
      bits.push(`에이전트 ${names.size}개`);
    }
    if (byKind("art").length) bits.push("삽화");
    const mems = byKind("memory");
    if (mems.length) bits.push(`기억서재 ${mems.reduce((n, e) => n + (e[E.x]?.calls || 1), 0)}번`);
    const extras = [...byKind("ext"), ...byKind("gap")];
    if (extras.length) bits.push(`다른 확장 ${extras.length}번`);
    const noPrice = helpers.filter((e) => e[E.usd] < 0);
    if (noPrice.length && noPrice.length < helpers.length) bits.push(`단가 없는 호출 ${noPrice.length}개`);
    stepOf("agent", "에이전트", bits.join(" · "), helpers, helpers.reduce((n, e) => n + entryKrw(e), 0));
  }
  // 금액 적는 법: 보통은 "$0.12"와 "(170원)", 코파일럿 크레딧 턴은 "12 크레딧"만, 한 달 크레딧을 넘겨 쓴 턴은 달러만
  const fmt = (krw) => {
    const dollars = krw / rate;
    if (cop === "crd") return { big: `${crd(dollars * 100)} 크레딧`, small: "" };
    return { big: usd(dollars), small: cop ? "" : won(krw) };
  };
  // 크레딧은 소수 한 자리로 적어서, 줄마다 따로 반올림하면 더한 값이 합계와 0.1 어긋날 수 있다. 합계에 맞게 나눠 적는다.
  if (cop === "crd") {
    const fit = (list) => {
      const out = crdFit(list.map((r) => (r.krw / rate) * 100), (turnKrw / rate) * 100);
      if (out) list.forEach((r, i) => (r.big = `${out[i]} 크레딧`));
    };
    fit(rows);
    if (!steps.some((s) => s.unpriced)) fit(steps);
  }
  return {
    main, mv, swipes, peek, chatId, group, rows, rate, save, turnKrw, turnUsd: turnKrw / rate, rrCount: others.length, rrKrw, rrUsd: rrKrw / rate, rrBefore,
    allKrw: turnKrw + rrKrw, allUsd: (turnKrw + rrKrw) / rate, lv, base, truncated, bal, mood, bubble, chips, steps, unpriced,
    tok: rows.reduce((n, r) => n + r.tok, 0), noTurn: !turnId,
    cop, pend, canCheck, copNote, otherText, fmt,
  };
}

/* ── 아끼는 법 메모: 최근 기록을 보고 실제로 해당하는 것만 ── */
function savingTips(d) {
  const tips = [];
  const rate = d.rate;
  const P = (krw) => (d.cop ? `<b>${d.fmt(krw).big}</b>` : `<b>${usd(krw / rate)}</b> <small>(${won(krw)})</small>`);
  const B = (krw) => (d.cop ? d.fmt(krw).big : `${usd(krw / rate)} (${won(krw)})`);
  const chatId = d.chatId;
  const turnIds = new Set(state.log.filter((e) => e[E.chat] === chatId && e[E.turn]).map((e) => e[E.turn]));
  const all = turnGroups(state.log.filter((e) => e[E.chat] === chatId || (e[E.turn] && turnIds.has(e[E.turn])))).groups.filter((g) => g.chat === chatId && !g.unpriced && g.krw > 0 && (!d.cop || isCopE(g.main)));
  all.sort((a, b) => b.t - a.t);
  // 이번 턴 캐시 미스
  const mv = d.mv;
  const p = mv.price;
  if (p && p.cache > 0 && p.in > p.cache && !mv.cache && mv.inp > 2000 && d.main[E.usd] >= 0) {
    // 입력 전부가 캐시될 수는 없다(새로 보낸 글은 늘 새로 읽는다). 이 채팅에서 캐시가 됐던 최근 턴들의
    // "입력 중 캐시로 읽은 비율"(가운데 값)만큼만 캐시됐을 거라고 본다. 그런 턴이 3개보다 적으면 "최대"로 적는다.
    const shares = all
      .filter((g) => g.main !== d.main && g.main[E.cache] > 0 && g.main[E.inp] > 0)
      .slice(0, 20)
      .map((g) => Math.min(1, g.main[E.cache] / g.main[E.inp]))
      .sort((x, y) => x - y);
    const known = shares.length >= 3;
    const share = known ? shares[Math.floor(shares.length / 2)] : 1;
    const extra = entryParts(d.main).krw.in * share * (1 - p.cache / p.in);
    const word = known ? "약" : "최대";
    if (extra > 0) {
      const why = "프리셋·로어북을 바꾼 직후나 한참 쉬었다 보내면 캐시가 풀려요.";
      if (d.lv?.level === "lo" && d.base)
        tips.push({ v: Infinity, h: "캐시가 됐으면 더 쌌어요", basis: "이번 턴 분석", body: `이번 턴은 평소보다 싸게 나왔어요. 다만 앞부분을 싸게 읽는 <b>캐시</b>가 안 돼서, 됐다면 ${word} ${P(extra)} 더 아낄 수 있었어요. ${why}`, badge: `캐시가 됐다면 ${word} ${B(extra)} 덜 냄` });
      else tips.push({ v: Infinity, h: "이번 턴은 캐시가 안 됐어요", basis: "이번 턴 분석", body: `앞부분을 싸게 읽는 <b>캐시</b>가 이번엔 안 돼서 ${word} ${P(extra)} 더 냈어요. ${why}`, badge: `이번 턴 ${word} ${B(extra)} 더 냄` });
    }
  }
  const recent = all.slice(0, 20);
  if (recent.length >= 5) {
    // 생각하기 몫
    let think = 0;
    let turnSum = 0;
    for (const g of recent) {
      think += entryParts(g.main).think;
      turnSum += g.krw;
    }
    const avgThink = think / recent.length;
    const avgTurn = turnSum / recent.length;
    if (avgThink > 0 && avgThink / avgTurn >= 0.15)
      tips.push({ v: avgThink / 2, h: "생각을 줄이면 아껴요", basis: `최근 ${recent.length}턴 분석`, body: `생각하기가 턴마다 평균 ${P(avgThink)}으로 한 턴${d.cop ? "" : " 돈"}의 ${Math.round((avgThink / avgTurn) * 100)}%예요. 연결 설정의 <b>Reasoning Effort</b>를 한 단계 낮추면 생각이 절반쯤 줄어요.`, badge: `턴마다 약 ${B(avgThink / 2)} 아껴요` });
  }
  // 대화 기록이 길어짐(최근 2주)
  const twoWeeks = all.filter((g) => g.t > Date.now() - 14 * 86400000).sort((a, b) => a.t - b.t);
  if (twoWeeks.length >= 8) {
    const avgInp = (list) => list.reduce((n, g) => n + g.main[E.inp], 0) / list.length;
    const older = avgInp(twoWeeks.slice(0, 4));
    const newer = twoWeeks.slice(-4);
    const now = avgInp(newer);
    if (older > 0 && now >= older * 1.5 && now >= 8000) {
      const perTok = newer.reduce((n, g) => n + (g.main[E.inp] ? (entryParts(g.main).krw.in + entryParts(g.main).krw.cr + entryParts(g.main).krw.cw) / g.main[E.inp] : 0), 0) / newer.length;
      const cut = (now / 2) * perTok;
      if (cut > 0)
        tips.push({ v: cut, h: "대화 기록이 길어졌어요", basis: "최근 2주 분석", body: `한 번에 다시 읽는 양이 2주 전 ${num(older)} tok → 지금 <b>${num(now)} tok</b>이에요. 채팅 설정의 <b>Advanced Memory Recall</b>을 켜면 지난 대화를 요약해서 줄여 줘요.`, badge: `절반으로 줄이면 턴마다 약 ${B(cut)}` });
    }
  }
  // 리롤 몫(이 채팅 최근 50턴)
  const last50 = all.slice(0, 50);
  if (last50.length >= 5) {
    const byMsg = new Map();
    for (const g of last50) {
      const m = g.main[E.msg];
      if (!m) continue;
      if (!byMsg.has(m)) byMsg.set(m, []);
      byMsg.get(m).push(g);
    }
    let rr = 0;
    let rrN = 0;
    for (const list of byMsg.values()) {
      if (list.length < 2) continue;
      list.sort((a, b) => a.t - b.t);
      for (const g of list.slice(0, -1)) (rr += g.krw), rrN++;
    }
    const total = last50.reduce((n, g) => n + g.krw, 0);
    if (rrN && total > 0 && rr / total >= 0.15)
      tips.push({ v: rr / rrN / 4, h: d.cop ? "리롤에 크레딧이 꽤 나갔어요" : "리롤에 돈이 꽤 나갔어요", basis: `이 채팅 최근 ${last50.length}턴`, body: d.cop ? `리롤로 쓴 크레딧이 ${P(rr)}, 이 채팅의 <b>${Math.round((rr / total) * 100)}%</b>예요. 몇 글자만 고치고 싶을 땐 리롤 대신 답장을 직접 고치면 크레딧이 안 들어요.` : `리롤로 쓴 돈이 ${P(rr)}, 이 채팅 돈의 <b>${Math.round((rr / total) * 100)}%</b>예요. 몇 글자만 고치고 싶을 땐 리롤 대신 답장을 직접 고치면 0원이에요.`, badge: `리롤 한 번에 평균 ${B(rr / rrN)}` });
  }
  tips.sort((a, b) => b.v - a.v);
  if (!tips.length && recent.length >= 5) tips.push({ good: true, h: "지금 아주 알뜰해요!", basis: `최근 ${recent.length}턴 분석`, body: "캐시도 잘 되고 있고, 평소보다 많이 쓴 턴도 없어요. 지금처럼 쓰면 돼요." });
  return tips;
}

/* ── 그림 조각 ── */
const RC_BULB =
  '<svg width="20" height="22" viewBox="0 0 20 22" fill="#ffe08a" stroke="#c9952a" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" style="flex:none" aria-hidden="true"><path d="M10 2.2 C6 2 3.3 5 3.5 8.6 C3.6 10.8 4.8 12.2 6 13.4 C6.8 14.2 7 15 7 16.2 L13 16.1 C13 14.9 13.3 14.1 14.1 13.3 C15.4 12 16.5 10.7 16.5 8.4 C16.6 5 13.9 2.3 10 2.2 Z"/><path d="M7.6 19 L12.4 18.9" fill="none"/><path d="M8 9.2 q2 1.8 4 -.1" fill="none" stroke-width="1.1"/></svg>';
const RC_CHECK =
  '<svg width="20" height="20" viewBox="0 0 20 20" fill="#bfe5d3" stroke="#4fa883" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="flex:none" aria-hidden="true"><path d="M10.2 2 C15 1.8 18.2 5.4 18 10.1 C17.8 14.8 14.3 18.2 9.7 18 C5.1 17.8 1.8 14.3 2 9.7 C2.2 5.3 5.4 2.3 11 2.3"/><path d="M6.2 10.4 L8.8 13 L13.8 7.6" fill="none"/></svg>';
const RC_CLOCK =
  '<svg width="10" height="10" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="6" cy="6" r="4.8"/><path d="M6 3.4V6l1.8 1.2"/></svg>';
const RC_SCIS_SM =
  '<svg width="11" height="9" viewBox="0 0 16 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="3.5" cy="3" r="2.2"/><circle cx="3.5" cy="9" r="2.2"/><path d="M5.5 4.2 L15 9.5 M5.5 7.8 L15 2.5"/></svg>';
// 단계 아이콘(40x40). 작은 그림에 흔들림 필터를 걸면 선이 깨져 보여서, 선 자체를 삐뚤게 그린다.
const RC_RING = "M20.6 3.6 C30.4 3.2 37 10.8 36.5 20.2 C36 29.8 28.8 36.8 19.4 36.4 C10 36 3.3 28.8 3.7 19.4 C4.1 10.6 10.8 4.2 22.4 4.1";
const RC_STEP = {
  read: { ic: '<path class="f" d="M20 14.6 C17 12.4 13.6 12 10.6 13.2 L10.4 26.3 C13.7 25.3 17 25.7 20 27.7 C23 25.7 26.5 25.3 29.7 26.4 L29.5 13.3 C26.5 12 23 12.4 20 14.6 Z"/><path d="M20 15 L20.1 27.3"/><path class="t" d="M13 17.4 q2.2 -.7 4.4 .3 M13 20.7 q2.2 -.7 4.4 .3 M22.8 17.7 q2.2 -1 4.4 -.3 M22.8 21 q2.2 -1 4.4 -.3"/>', c: ["#ece9fb", "#a79ee6", "#5b52b8"] },
  think: { ic: '<path class="f" d="M13.6 23.4 C10 23.6 8.8 19.6 11.6 17.9 C11 14.5 15 12.6 17.4 14.5 C19 11.3 24.4 11.7 25.2 15.3 C28.9 14.9 30.6 19.3 27.8 21.5 C28 23.9 24.6 24.9 23 23.3 C21 25.5 16 25.3 13.6 23.4 Z"/><circle class="f" cx="13.4" cy="27.6" r="1.5"/><circle class="f" cx="10.4" cy="30.4" r=".9"/>', c: ["#fbe9d9", "#e8b894", "#a8673a"] },
  write: { ic: '<path class="f" d="M11.8 28.4 L13.3 23 L24.2 12 C25.2 11 26.8 11 27.8 12 L28.2 12.4 C29.2 13.4 29.2 14.9 28.2 15.9 L17.2 26.9 Z"/><path d="M22.5 13.9 L26.3 17.7 M13.3 23 L17.2 26.9"/><path class="t" d="M20.4 29.6 q1.8 -1.3 3.4 0 t3.4 0"/>', c: ["#fde3d4", "#eeb08c", "#b4562a"] },
  agent: { ic: '<path class="f" d="M12.2 17.1 C12.2 15.7 13.2 14.9 14.6 14.9 L25.6 14.7 C27 14.7 28 15.7 28 17.1 L28.1 24.5 C28.1 26 27.1 26.9 25.6 26.9 L14.6 27.1 C13.1 27.1 12.2 26.1 12.2 24.6 Z"/><path d="M20 14.7 L20.1 11.9 M10 19.4 L10.1 22.6 M30.1 19.2 L30.2 22.4"/><circle class="d" cx="20.1" cy="10.6" r="1.4"/><circle class="d" cx="16.7" cy="19.9" r="1.3"/><circle class="d" cx="23.6" cy="19.8" r="1.3"/><path d="M17.5 23.3 q2.6 1.7 5.2 -.1"/>', c: ["#dff3ea", "#86cbad", "#2f7e5f"] },
  ext: { ic: '<path class="f" d="M11.8 15.2 L16.8 15.1 C15.5 11.5 21.3 11.4 20.1 15 L25.4 14.9 L25.5 20.1 C29 18.8 29.2 24.6 25.6 23.4 L25.7 28.5 L11.9 28.7 Z"/>', c: ["#eef0f3", "#b9c0ca", "#5e6876"] },
};
const stepIcon = (st) =>
  `<svg class="akb-rd-icsvg" viewBox="0 0 40 40" fill="none" stroke="${st.c[2]}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" style="--ic-f:${st.c[0]};--ic-d:${st.c[2]}" aria-hidden="true"><circle cx="20" cy="20" r="15.5" fill="var(--k-paper)" stroke="none"/><path d="${RC_RING}" stroke="${st.c[1]}" stroke-width="1.8"/>${st.ic}</svg>`;
const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩";

function cardHtml(d, { phone = false, dark = false, loading = false, empty = "" } = {}) {
  const width = phone ? "min(340px, calc(100vw - 40px))" : "262px";
  const head = `<div class="akb-rc-paper akb-paper akb-zig" style="width:${width}">${kitTapes()}`;
  if (loading || empty)
    return `${head}${kitBearBox(loading ? "calm" : "worry", loading ? "잠깐만요 ♪" : "기록을 못 찾았어요")}<span class="akb-rc-star">${kitStar}</span><p class="akb-rc-empty">${loading ? "영수증을 만드는 중…" : esc(empty)}</p></div>`;
  const th = dark ? "dark" : "light";
  const max = Math.max(...d.rows.map((r) => r.krw), 0) || 1;
  const rows = d.rows
    .map((r) => {
      const c = KIT_COLORS[r.k][th];
      const w = Math.max(6, (r.krw / max) * 100);
      const memo =
        r.k === "cr" && d.save >= 0.05
          ? `<span class="akb-rc-memo" style="${w > 38 ? `left:calc(${w.toFixed(1)}% - 40px);top:-15px` : `left:calc(${w.toFixed(1)}% + 8px);top:-1px`}">${kitArrow(dark ? "#f0a3b6" : "#e48aa0", w > 38)} ${d.cop === "crd" ? crd((d.save / d.rate) * 100) : d.cop ? usd(d.save / d.rate) : won(d.save)} 할인!</span>`
          : "";
      return `<div class="akb-rc-row"><div><div class="akb-rc-k" style="color:${c[2]}">${KIT_COLORS[r.k].k}</div><div class="akb-rc-t">${num(r.tok)} tok</div></div><div class="akb-rc-barw">${kitBar(c, w)}${memo}</div><div class="akb-rc-amt${d.cop ? " is-one" : ""}"><b>${r.big || d.fmt(r.krw).big}</b>${d.cop ? "" : `<div class="akb-rc-t">${won(r.krw)}</div>`}</div></div>`;
    })
    .join("");
  const chipHtml = d.chips.length
    ? `<div class="akb-rc-chips">${d.chips.map((c) => `<span class="akb-rc-chip${c.k === "cut" || c.k === "warn" ? " is-warn" : c.k === "tier" ? " is-tier" : ""}">${c.k === "time" ? RC_CLOCK : c.k === "cut" ? RC_SCIS_SM : ""}${esc(c.text)}</span>`).join("")}</div>`
    : "";
  const rr = d.rrCount
    ? `<div class="akb-rc-rr"><div><span>이번 답장</span><span>${rcPair(d, d.turnKrw)}</span></div><div><span>${d.rrBefore ? "앞서" : "다른"} 리롤 ${d.rrCount}번</span><span>${rcPair(d, d.rrKrw)}</span></div></div>${kitDash(4)}`
    : "";
  const totalNum = d.cop ? `<b>${d.pend ? "약 " : ""}${d.fmt(d.allKrw).big}</b>` : `<b>${usd(d.allUsd)}</b><span class="akb-rc-totw"><span>(</span>${won(d.allKrw)}<span>)</span></span>`;
  const notes = [];
  if (d.cop === "over") notes.push(`<div class="akb-rc-note is-over">한 달 크레딧을 다 써서 따로 청구돼요</div>`);
  if (d.copNote) notes.push(`<div class="akb-rc-note is-${d.copNote.k}" title="${esc(d.copNote.say)}">${kitPawTape(d.copNote.text, d.copNote.k)}</div>`);
  if (d.otherText) notes.push(`<div class="akb-rc-note is-other">+ ${d.otherText}</div>`);
  const total = `<div class="akb-rc-tot${d.cop ? " is-cop" : ""}"><span class="akb-rc-totk"><span class="akb-rc-totbg"></span><span>합계</span></span><span class="akb-rc-totv">${kitRing()}${totalNum}</span></div>${notes.join("")}`;
  const b = d.bal;
  const bal = b
    ? `${kitDash(8)}<div class="akb-rc-bal"><span class="akb-rc-mt">${esc(b.cop ? "코파일럿" : b.name)} 잔액${b.low ? kitFaceBat : ""}</span><span>${b.text}${b.other ? ` <span class="akb-rc-mt">(${b.other})</span>` : ""}</span></div>${b.pct !== null ? (b.cop ? kitPill(b.pct, "#cfe8f5", "akb-balbar") : kitBalBar(b.pct, b.low)) : ""}`
    : "";
  return `${head}${kitBearBox(d.mood, d.bubble)}<span class="akb-rc-star">${kitStar}</span>
<div class="akb-rc-h1">${dateText(d.main[E.t])} ${timeText(d.main[E.t])}</div>
<div class="akb-rc-h2"><span>${esc(shortModel(d.main[E.model]) || "모델 모름")}</span><span>· ${num(d.tok)} tok</span></div>${chipHtml}
<div class="akb-rc-rows">${rows}</div>${kitDash(2)}${rr}${total}${bal}
<div class="akb-rc-cut">${kitScis}<i></i><button type="button" class="akb-rc-more" data-act="more">자세히 보기 ${kitChev(false)}</button><i></i></div></div>`;
}

// "$0.12 (170원)" 또는 "12 크레딧"
const rcPair = (d, krw) => (d.cop ? `<b class="akb-num">${d.fmt(krw).big}</b>` : kitPair(krw / d.rate, krw));

// 곰돌이 + 말풍선(종이 위에 얹힘)
const kitBearBox = (mood, text) => `<span class="akb-rc-bubble">${kitBubble(text, mood)}</span><span class="akb-rc-bear">${kitBear(mood)}</span>`;

function stepsHtml(d) {
  const list = d.steps
    .map((s, i) => {
      const st = RC_STEP[s.key] || RC_STEP.ext;
      const c = st.c;
      const amt = s.unpriced
        ? `<span class="akb-rd-am"><b class="akb-rd-bad">단가 없음</b><button type="button" class="akb-rd-link" data-act="price" data-i="${i}">단가 적기</button></span>`
        : `<span class="akb-rd-am">${s.big || d.fmt(s.krw).big}${d.cop ? "" : `<small>${won(s.krw)}</small>`}</span>`;
      return `<div class="akb-rd-st"><span class="akb-rd-ic">${stepIcon(st)}</span><span><div class="akb-rd-nm" style="color:${c[2]}">${CIRCLED[i] || ""} ${esc(s.name)}</div><div class="akb-rd-ex">${esc(s.sub)}</div></span>${amt}</div>`;
    })
    .join("");
  return `<div class="akb-rd-flow"><svg class="akb-kd" style="left:18px;top:26px" width="4" height="calc(100% - 52px)"><line x1="2" y1="0" x2="2" y2="100%" stroke="#e0d4ca" stroke-width="2" stroke-dasharray="3 4"/></svg>${list}</div>`;
}

const tipHtml = (o, more = "") =>
  `<div class="akb-rd-sv${o.good ? " is-good" : ""}"><span class="akb-rd-pin"></span><div class="akb-rd-svh">${o.good ? RC_CHECK : RC_BULB}<span>${o.h}</span><small>${o.basis}</small></div><div>${o.body}</div>${o.badge ? `<span class="akb-rd-badge">${o.badge}</span>` : ""}${more}</div>`;

function breakdownHtml(d) {
  const breakdown = d.peek?.messages ? inputBreakdown(d.peek.messages, d.mv) : null;
  d.breakdown = breakdown;
  const head = kitSH(`답장 입력 ${num(d.mv.inp)} tok은 어디서 왔나`, "violet");
  if (!breakdown) return `${head}<p class="akb-rd-hint">이 답장의 보낸 프롬프트가 저장돼 있지 않아서 요소별로 나눌 수 없어요.</p>`;
  const maxTok = Math.max(...breakdown.rows.map((r) => r.tokens), 1);
  // 빗금과 꽉 찬 색이 무엇인지는 막대 바로 위에 적는다
  const p = d.mv.price;
  const times = p && p.cache > 0 ? ` (${Math.round(p.in / p.cache)}배 비싸요)` : "";
  const legend = `<div class="akb-rd-legend"><span><i class="is-c"></i>빗금: 캐시로 읽음 (싸요)</span><span><i class="is-f"></i>꽉 찬 색: 새로 읽음${times}</span></div>`;
  const rows = breakdown.rows
    .map((r) => {
      const col = SECTION[r.cat].color;
      const w = (r.tokens / maxTok) * 100;
      // 캐시로 읽은 부분은 빗금, 새로 읽은 부분은 꽉 찬 색
      const cw = r.tokens ? (r.cached / r.tokens) * w : 0;
      return `<div class="akb-rd-src"><span class="akb-rd-srcn"><b><i style="background:${col}"></i>${SECTION[r.cat].label}</b><small>${num(r.tokens)} tok</small></span><span class="akb-rd-srcbar"><u style="width:${cw.toFixed(1)}%;--c:${col}"></u><s style="left:${cw.toFixed(1)}%;width:${(w - cw).toFixed(1)}%;background:${col}"></s></span><span class="akb-rd-srcw">${d.cop ? d.fmt(r.krw).big : won(r.krw)}<small>${r.fresh <= 1 ? "전부 캐시" : r.cached <= 1 ? "전부 새로" : `${num(r.fresh)} 새로`}</small></span></div>`;
    })
    .join("");
  return `${head}${legend}${rows}<p class="akb-rd-hint">요소별 금액은 실제로 보낸 프롬프트를 나눠서 어림한 값이에요.${d.cop && d.pend ? "" : " 합계는 정확해요."}</p>`;
}

function detailHtml(d) {
  const m = d.main;
  const tips = savingTips(d);
  const moreTips = tips.length > 1 ? `<details class="akb-rd-more2"><summary>다른 방법 ${tips.length - 1}개 더 ${kitChev(false)}</summary>${tips.slice(1).map((t) => tipHtml(t)).join("")}</details>` : "";
  const x = d.mv.x || {};
  const note = d.noTurn && (x.old || x.b) ? `<p class="akb-rd-hint">이 답장은 이 기기에서 보낸 게 아니어서 에이전트·기억서재 몫은 나눠 볼 수 없어요.</p>` : "";
  return `${kitTapes()}<div class="akb-rd-top"><div><b>${dateText(m[E.t])} ${timeText(m[E.t])}</b><small>${esc(chatName(d.chatId))} · ${esc(shortModel(m[E.model]))}</small></div><button type="button" class="akb-rd-x" data-act="close" aria-label="닫기">×</button></div>
${kitSH("곰돌이가 한 일, 순서대로", "pink")}${stepsHtml(d)}
<div class="akb-rd-sum"><span>모두 합쳐서</span><span>${d.cop && d.pend ? "약 " : ""}${rcPair(d, d.turnKrw)}</span></div>
${d.rrCount ? `<div class="akb-rd-sum is-sub"><span>${d.rrBefore ? "앞서" : "다른"} 리롤 ${d.rrCount}번까지 합치면</span><span>${rcPair(d, d.allKrw)}</span></div>` : ""}${d.otherText ? `<div class="akb-rd-sum is-sub"><span>이 턴에 같이 나간 것</span><span>${d.otherText}</span></div>` : ""}${rdNotes(d)}${note}
${tips.length ? tipHtml(tips[0], moreTips) : ""}
${breakdownHtml(d)}
<div class="akb-rd-acts"><button type="button" class="is-ghost" data-act="copy">글로 복사</button><button type="button" class="is-primary" data-act="ledger">가계부에서 보기 →</button></div>`;
}

// 자세히 보기의 코파일럿 안내: 따로 청구되는 턴인지, 깃허브 잔액으로 확인했는지
function rdNotes(d) {
  const out = [];
  if (d.cop === "over") out.push(`<p class="akb-rd-hint akb-rc-note is-over">한 달 크레딧을 다 써서 따로 청구돼요</p>`);
  if (d.copNote) out.push(`<div class="akb-rc-note is-${d.copNote.k}" title="${esc(d.copNote.say)}">${kitPawTape(d.copNote.text, d.copNote.k)}</div>`);
  return out.join("");
}

/* ── 열고 닫기 ── */
async function openReceipt(msgId, chatId, mainKey = null, anchor = null) {
  chatId ||= currentChatId();
  // 같은 아이콘을 다시 누르면 닫는다
  if (anchor && RC.mode === "pop" && RC.anchor === anchor && ui.receipt?.isConnected) {
    closeReceipt();
    return;
  }
  const slot = receiptShell(anchor);
  RC.msg = msgId;
  let peek = null;
  try {
    peek = await api(`/api/chats/${encodeURIComponent(chatId)}/peek-prompt`, { method: "POST", body: { messageId: msgId } });
  } catch {
    /* 보낸 프롬프트가 없어도 금액은 보여 준다 */
  }
  if (!slot.isConnected) return;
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
    if (copTurns(account)) main[E.x] = { ...(main[E.x] || {}), cp: 1, ...(copAuto(account)?.balance <= 0 && copAllowance(account) > 0 ? { co: 1 } : {}) };
  }
  if (!slot.isConnected) return;
  if (!main) {
    slot.innerHTML = cardHtml(null, { phone: RC.mode === "sheet", empty: "이 답장의 사용량 기록을 찾지 못했어요. 마리나라가 사용량을 저장하지 않은 답장일 수 있어요." });
    placeReceipt();
    return;
  }
  renderReceipt(slot, { main, swipes, peek, chatId });
}

function receiptRoot(cls) {
  ensureKit();
  const root = h(`div.${cls}`);
  root.className = `${cls} ${kitRootClass()}`;
  return root;
}

function receiptShell(anchor) {
  closeReceipt();
  const phone = isPhone();
  RC.anchor = anchor && anchor.isConnected ? anchor : null;
  RC.mode = phone ? "sheet" : "pop";
  const slot = h("div.akb-rc-slot");
  let root;
  if (phone) {
    root = receiptRoot("akb-rcs-wrap");
    const sheet = h("div.akb-rcs", { role: "dialog", "aria-label": "답장 영수증" }, h("span.akb-rcs-grab"), slot);
    root.append(sheet);
    root.addEventListener("click", (event) => event.target === root && closeReceipt());
    dragToClose(sheet, root);
  } else {
    root = receiptRoot("akb-rcp");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-label", "답장 영수증");
    root.append(slot, h("span.akb-rcp-tail"));
    const outside = (event) => {
      if (!ui.receipt || RC.mode !== "pop") return;
      if (ui.receipt.contains(event.target) || RC.anchor?.contains(event.target)) return;
      if (event.target.closest?.(".akb-toast")) return;
      closeReceipt();
    };
    const replace = () => placeReceipt();
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", replace);
    window.addEventListener("scroll", replace, true);
    RC.off.push(() => document.removeEventListener("pointerdown", outside, true), () => window.removeEventListener("resize", replace), () => window.removeEventListener("scroll", replace, true));
  }
  root.addEventListener("click", onReceiptClick);
  slot.innerHTML = cardHtml(null, { phone, loading: true });
  document.body.append(root);
  ui.receipt = root;
  placeReceipt();
  requestAnimationFrame(() => root.classList.add("is-in"));
  return slot;
}

// 휴대폰 시트: 손잡이나 맨 위에서 아래로 끌면 닫힌다
function dragToClose(sheet, root) {
  let y0 = null;
  let dy = 0;
  sheet.addEventListener("pointerdown", (event) => {
    if (event.button > 0 || event.target.closest("button, a, input, summary")) return;
    if (sheet.scrollTop > 0 && !event.target.closest(".akb-rcs-grab")) return;
    y0 = event.clientY;
    dy = 0;
  });
  sheet.addEventListener("pointermove", (event) => {
    if (y0 === null) return;
    dy = Math.max(0, event.clientY - y0);
    if (dy > 4) sheet.style.transform = `translateY(${dy}px)`;
  });
  const end = () => {
    if (y0 === null) return;
    y0 = null;
    if (dy > 80) closeReceipt();
    else sheet.style.transform = "";
  };
  sheet.addEventListener("pointerup", end);
  sheet.addEventListener("pointercancel", end);
  root.addEventListener("pointerleave", end);
}

// PC 카드 자리: 아이콘 오른쪽(모자라면 왼쪽), 꼬리가 아이콘 가운데를 가리키게. 곰돌이 자리(위 56px)를 남긴다.
function placeReceipt() {
  const root = ui.receipt;
  if (!root || RC.mode !== "pop" || !root.isConnected) return;
  const paper = root.querySelector(".akb-rc-paper");
  if (!paper) return;
  const W = paper.offsetWidth;
  const H = paper.offsetHeight + 10;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const tail = root.querySelector(".akb-rcp-tail");
  const a = RC.anchor?.isConnected ? RC.anchor.getBoundingClientRect() : null;
  let left;
  let top;
  root.classList.remove("is-left", "is-free");
  if (a && a.width) {
    const cy = a.top + a.height / 2;
    left = a.right + 16;
    if (left + W + 16 > vw) {
      left = a.left - 16 - W;
      root.classList.add("is-left");
    }
    left = clamp(left, 8, Math.max(8, vw - W - 16));
    top = clamp(cy - (H - 43), 56, Math.max(56, vh - H - 8));
    const ty = clamp(cy - top, 24, H - 28);
    tail.style.top = `${Math.round(ty - 9)}px`;
  } else {
    // 가계부 창에서 연 영수증: 화면 가운데쯤
    root.classList.add("is-free");
    left = Math.max(8, (vw - W) / 2);
    top = clamp((vh - H) / 2, 56, Math.max(56, vh - H - 8));
  }
  root.style.left = `${Math.round(left)}px`;
  root.style.top = `${Math.round(top)}px`;
}

function closeReceipt() {
  for (const off of RC.off.splice(0)) off();
  ui.receipt?.remove();
  ui.receipt = null;
  RC.anchor = null;
  RC.mode = null;
}

function renderReceipt(slot, ctx) {
  const d = receiptData(ctx);
  RC.ctx = d;
  RC.slot = slot;
  RC.sig = receiptSig(d);
  slot.innerHTML = cardHtml(d, { phone: RC.mode === "sheet", dark: ui.receipt?.classList.contains("akb-dark") });
  fitMemo(slot);
  placeReceipt();
  // 아직 깃허브에 확인 전인 코파일럿 턴이면 열자마자 한 번 더 묻는다. 확인되면 열린 영수증이 그 자리에서 바뀐다.
  if (d.canCheck) copCheckOnOpen(d.mv.account);
}

// 열려 있는 코파일럿 영수증은 값이 바뀌면(깃허브 확인·잔액) 다시 그린다
const receiptSig = (d) => `${d.cop}|${d.pend}|${d.copNote?.k}|${Math.round(d.allKrw * 100)}|${d.bal?.text}|${d.otherText}`;
listeners.add(() => {
  const old = RC.ctx;
  if (!old?.cop || !ui.receipt?.isConnected) return;
  const find = (e) => state.log.find((x) => x[E.key] === e[E.key]) || e;
  const d = receiptData({ main: find(old.main), swipes: old.swipes.map(find), peek: old.peek, chatId: old.chatId });
  if (receiptSig(d) === RC.sig) return;
  if (RC.mode === "drawer") {
    const aside = ui.receipt.querySelector(".akb-rd");
    if (!aside) return;
    const y = aside.scrollTop;
    RC.ctx = d;
    RC.sig = receiptSig(d);
    aside.innerHTML = detailHtml(d);
    aside.scrollTop = y;
  } else if (RC.slot?.isConnected) renderReceipt(RC.slot, { main: d.main, swipes: d.swipes, peek: d.peek, chatId: d.chatId });
});

// "N원 할인!" 메모가 금액 칸을 덮으면 막대 위로 올린다
function fitMemo(slot) {
  const memo = slot.querySelector(".akb-rc-memo");
  const cell = memo?.parentElement;
  if (!memo || !cell) return;
  const over = memo.getBoundingClientRect().right - cell.getBoundingClientRect().right;
  if (over <= 2) return;
  memo.style.left = `${Math.max(-4, cell.offsetWidth - memo.offsetWidth)}px`;
  memo.style.top = "-15px";
  const arrow = memo.querySelector("svg");
  if (arrow) arrow.style.transform = "scaleY(-1)";
}

// 자세히 보기: 카드는 닫고 오른쪽 서랍(휴대폰은 전체 시트)을 연다
function openReceiptDetail(d) {
  closeReceipt();
  const root = receiptRoot("akb-rd-wrap");
  const aside = h("aside.akb-rd.akb-paper", { role: "dialog", "aria-label": "영수증 자세히 보기" });
  aside.innerHTML = detailHtml(d);
  root.append(aside);
  root.addEventListener("click", (event) => (event.target === root ? closeReceipt() : onReceiptClick(event)));
  document.body.append(root);
  ui.receipt = root;
  RC.mode = "drawer";
  RC.ctx = d;
  RC.sig = receiptSig(d);
  if (d.canCheck) copCheckOnOpen(d.mv.account);
  requestAnimationFrame(() => root.classList.add("is-in"));
}

function receiptCopyText(d) {
  const m = d.main;
  const T = (krw) => (d.cop ? d.fmt(krw).big : `${usd(krw / d.rate)} (${won(krw)})`);
  const lines = [`[API 가계부 영수증] ${chatName(d.chatId)} ${dateText(m[E.t])} ${timeText(m[E.t])}`, `이번 턴 ${d.cop && d.pend ? "약 " : ""}${T(d.turnKrw)}`];
  for (const s of d.steps) lines.push(`- ${s.name}${s.sub ? ` (${s.sub})` : ""}: ${s.unpriced ? "단가 없음" : s.big || T(s.krw)}`);
  if (d.rrCount) lines.push(`리롤 ${d.rrCount}번까지 합치면 ${T(d.allKrw)}`);
  if (d.otherText) lines.push(`이 턴에 같이 나간 것: ${d.otherText}`);
  if (d.cop === "over") lines.push("한 달 크레딧을 다 써서 따로 청구돼요");
  if (d.copNote) lines.push(d.copNote.say);
  if (d.breakdown) for (const r of d.breakdown.rows) lines.push(`  · ${SECTION[r.cat].label} ${num(r.tokens)} tok: ${d.cop ? d.fmt(r.krw).big : won(r.krw)}`);
  return lines.join("\n");
}

function onReceiptClick(event) {
  const btn = event.target.closest?.("[data-act]");
  if (!btn) return;
  const d = RC.ctx;
  const act = btn.dataset.act;
  if (act === "close") return closeReceipt();
  if (!d) return;
  if (act === "more") openReceiptDetail(d);
  else if (act === "ledger") {
    closeReceipt();
    openLedger(d.main[E.acct] || "all", { day: dayKey(d.main[E.t]) });
  } else if (act === "copy")
    copyText(receiptCopyText(d))
      .then((ok) => (ok ? showToast("영수증을 복사했어요", "메모나 메신저에 붙여 넣을 수 있어요.") : showToast("복사하지 못했어요", "이 브라우저가 복사를 막아 뒀어요.")))
      .catch(() => {});
  else if (act === "price") {
    const step = d.steps[Number(btn.dataset.i)];
    const e = step?.unpriced;
    if (!e) return;
    closeReceipt();
    writePrice(e[E.acct], e[E.model]);
  }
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
          h("i.akb-cr-dot", { style: { background: CREDIT_COLORS[i % CREDIT_COLORS.length] } }),
          h("b", null, credit.name),
          credit.project ? h("small", null, credit.project) : null,
          h("strong", null, info.amount === null ? "잔액을 적어 주세요" : money(info.amount, account.currency)),
          h("button.akb-mini-link", { type: "button", onClick: () => openCreditFix(account, credit) }, "수정"),
        ),
        frag(kitMiniBat(pct ?? 0, CREDIT_COLORS[i % CREDIT_COLORS.length]), "akb-cr-bat"),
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
      refreshSheet();
      syncMenubar();
    };
    input.addEventListener("keydown", (event) => event.key === "Enter" && save());
    requestAnimationFrame(() => input.focus());
    return h(
      "div",
      null,
      sheetHead("✎ 잔액 고치기", `${account.name} · ${credit.name}`, close, TYPES[account.type]?.color),
      h("p.akb-help", null, "이 계정의 구글 클라우드 콘솔 → 결제 → 크레딧 화면에 보이는 남은 금액을 적어 주세요. 이 값부터 다시 계산해요."),
      h("div.akb-bigin", null, wobFrame(), input, h("em", null, account.currency === "USD" ? "$" : "원")),
      cmp,
      h("div.akb-acts", null, h("button.is-ghost", { type: "button", onClick: close }, "취소"), h("button.is-primary", { type: "button", onClick: save }, "이 금액으로 수정")),
    );
  });
}

/* ───────────── 화면: 설정의 크레딧 칸 ───────────── */

function creditSection(account) {
  const card = h("div.akb-card");
  const sec = h("section.akb-sec", null, frag(kitSH("크레딧", "violet")).firstElementChild, card);
  card.append(h("p.akb-hint.is-top", null, "중계 서버에 물린 계정마다 크레딧 한 칸이에요. 모니터링 뷰어용 json을 넣으면 그 프로젝트가 실제로 쓴 비율대로 나눠요."));
  account.credits.forEach((credit, i) => {
    const info = creditInfo(account, credit);
    card.append(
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
                redraw();
                syncMenubar();
              },
            },
            icon("x", 13),
          ),
        ),
        field("이름", null, textInput(credit.name, (v) => ((credit.name = v || credit.name), saveCfg(), redraw()))),
        field("처음 받은 크레딧", null, numberInput(credit.start, (v) => ((credit.start = v), saveCfg(), redraw()), account.currency === "KRW" ? "원" : account.currency, { clearable: true })),
        field("만료일", null, textInput(credit.expiry, (v) => ((credit.expiry = v), saveCfg(), redraw()), { type: "date" })),
        monRow(account, credit, "모니터링 뷰어용 json을 넣으면 실제 비율로 나눠요"),
      ),
    );
  });
  card.append(h("button.akb-linkbtn", { type: "button", onClick: () => (addCredit(account), redraw()) }, icon("plus", 14), "크레딧 추가"));
  const mode = splitMode(account);
  card.append(
    h(
      "div.akb-field.is-stack",
      null,
      h("label", null, "쓴 돈을 크레딧에 어떻게 나눌까요?", h("small", null, "중계가 어느 키로 보냈는지 직접은 알 수 없어서, 모니터링 비율이 가장 정확해요")),
      chips(Object.entries(SPLIT_LABEL), mode, (v) => ((account.split = v), saveCfg(), redraw(), syncMenubar())),
    ),
  );
  if (mode === "main")
    card.append(
      field(
        "주로 쓰는 크레딧",
        "이 크레딧에서 먼저 빼고, 바닥나면 다음 크레딧에서 빼요",
        chips(
          account.credits.map((c) => [c.id, c.name]),
          account.mainCredit || account.credits[0].id,
          (v) => ((account.mainCredit = v), saveCfg(), redraw()),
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
  card.append(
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
      hasMon(holder) ? h("button.akb-mini-link", { type: "button", onClick: async (event) => ((event.currentTarget.textContent = "읽는 중…"), await syncMonitoring(account, holder, { full: true }), notifyChange(), redraw()) }, "연결 시험") : null,
      hasMon(holder) && !isPool(account)
        ? h("button.akb-mini-link", { type: "button", onClick: () => (delete account.mon, markDirty("cfg"), redraw()) }, "빼기")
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
      redraw();
    });
    return h(
      "div",
      null,
      sheetHead("모니터링 json", credit.name || account.name, close, TYPES[account.type]?.color),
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

function menubarLabel(always = false) {
  if (!state.cfg?.setup) return "가계부";
  if (!state.cfg.menubar && !always) return "";
  const account = menubarAccount();
  if (!account) return "";
  if (account.type === "copilot") return copAuto(account)?.balance !== undefined ? copAmount(account, copAuto(account).balance) : "";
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
  const label = menubarLabel(true);
  const monthSpent = account.type === "copilot" ? null : spentKrw(account.id, monthRange()[0], Date.now());
  tipNode = h(
    "div.akb-hover",
    { role: "tooltip" },
    h("div", null, h("b", null, label || "—"), account.type === "copilot" && copIsReq(account) ? " 남은 요청" : " 남음"),
    h("small", null, `${account.name}${monthSpent != null ? ` · 이번 달 ${won(monthSpent)} 씀` : ""}`),
  );
  document.body.append(tipNode);
  const r = anchor.getBoundingClientRect();
  const w = tipNode.offsetWidth;
  const th = tipNode.offsetHeight;
  if (anchor === fab.node) {
    // 떠 있는 버튼: 화면 가운데 쪽 옆에 띄운다
    const toLeft = r.left + r.width / 2 > window.innerWidth / 2;
    tipNode.style.top = `${Math.round(clamp(r.top + r.height / 2 - th / 2, 8, window.innerHeight - th - 8))}px`;
    tipNode.style.left = `${Math.round(clamp(toLeft ? r.left - 12 - w : r.right + 12, 8, window.innerWidth - w - 8))}px`;
    return;
  }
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
    syncFab(true);
    return;
  }
  syncFab(false);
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

/* ───────────── 떠 있는 지갑 버튼 (1.3.6) ───────────── */
// 메뉴줄 아이콘을 끄면 화면 구석에 둥근 지갑 버튼이 뜬다. 끌어서 옮길 수 있고, 옮긴 자리는 이 기기에만 기억한다.

const fab = { node: null, drag: null, moved: false, offResize: null };
const FAB_KEY = "akb-fab-pos";
const FAB_SIZE = 48;

function fabSide() {
  return state.cfg?.fabSide === "left" ? "left" : "right";
}
function readFabPos() {
  try {
    const pos = JSON.parse(localStorage.getItem(FAB_KEY) || "null");
    return pos && pos.side === fabSide() && Number.isFinite(pos.x) && Number.isFinite(pos.y) ? pos : null;
  } catch {
    return null;
  }
}
function writeFabPos(x, y) {
  try {
    localStorage.setItem(FAB_KEY, JSON.stringify({ side: fabSide(), x: Math.round(x), y: Math.round(y) }));
  } catch {
    /* 저장이 막힌 브라우저면 이번만 그 자리 */
  }
}
function placeFab() {
  const node = fab.node;
  if (!node) return;
  const pos = readFabPos();
  const maxX = Math.max(8, window.innerWidth - FAB_SIZE - 8);
  const maxY = Math.max(8, window.innerHeight - FAB_SIZE - 8);
  const x = pos ? pos.x : fabSide() === "left" ? 20 : window.innerWidth - FAB_SIZE - 20;
  const y = pos ? pos.y : window.innerHeight - FAB_SIZE - 24;
  node.style.left = `${Math.round(clamp(x, 8, maxX))}px`;
  node.style.top = `${Math.round(clamp(y, 8, maxY))}px`;
}
function makeFab() {
  const node = h("button.akb-fab", {
    type: "button",
    "data-akb": "",
    "aria-label": "API 가계부 열기",
    onClick: () => {
      if (fab.moved) {
        fab.moved = false;
        return;
      }
      hideTip();
      if (ui.open) closeLedger();
      else openLedger();
    },
    onMouseenter: (event) => !isPhone() && !fab.drag && showTip(event.currentTarget),
    onMouseleave: hideTip,
  });
  node.append(icon("wallet", 22));
  node.addEventListener("pointerdown", (event) => {
    if (event.button > 0) return;
    const r = node.getBoundingClientRect();
    fab.drag = { id: event.pointerId, sx: event.clientX, sy: event.clientY, x: r.left, y: r.top, on: false };
    fab.moved = false;
    try {
      node.setPointerCapture(event.pointerId); // 버튼 밖으로 빨리 끌어도 따라오게
    } catch {
      /* 놓친 포인터 */
    }
  });
  node.addEventListener("pointermove", (event) => {
    const d = fab.drag;
    if (!d || d.id !== event.pointerId) return;
    const dx = event.clientX - d.sx;
    const dy = event.clientY - d.sy;
    if (!d.on && Math.hypot(dx, dy) < 6) return;
    if (!d.on) {
      d.on = true;
      hideTip();
      node.classList.add("is-drag");
    }
    node.style.left = `${Math.round(clamp(d.x + dx, 8, window.innerWidth - FAB_SIZE - 8))}px`;
    node.style.top = `${Math.round(clamp(d.y + dy, 8, window.innerHeight - FAB_SIZE - 8))}px`;
  });
  const end = (event) => {
    const d = fab.drag;
    if (!d || d.id !== event.pointerId) return;
    fab.drag = null;
    node.classList.remove("is-drag");
    if (!d.on) return;
    fab.moved = true; // 끌기 끝의 click은 무시
    marinara.setTimeout(() => (fab.moved = false), 400);
    writeFabPos(parseFloat(node.style.left) || 0, parseFloat(node.style.top) || 0);
  };
  node.addEventListener("pointerup", end);
  node.addEventListener("pointercancel", end);
  return node;
}
function syncFab(show) {
  if (!show || akbDisposed) {
    if (fab.node) {
      if (tipNode) hideTip();
      fab.node.remove();
      fab.node = null;
    }
    fab.offResize?.();
    fab.offResize = null;
    return;
  }
  if (!fab.node) fab.node = makeFab();
  fab.node.classList.toggle("akb-dark", isDarkUi());
  if (!fab.node.isConnected) document.body.append(fab.node);
  if (!fab.offResize) {
    const onResize = () => placeFab();
    window.addEventListener("resize", onResize);
    fab.offResize = () => window.removeEventListener("resize", onResize);
  }
  const account = menubarAccount();
  const label = menubarLabel(true);
  fab.node.setAttribute("aria-label", account ? `API 가계부 — ${account.name}${label ? ` ${label} 남음` : ""}` : "API 가계부");
  if (!fab.drag) placeFab();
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
        openReceipt(id, message.closest("[data-chat-id]")?.dataset.chatId || currentChatId(), turnForMessage(id)?.main?.[E.key] || null, event.currentTarget);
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
    if (ui.sheet && !ui.sheet.isConnected) ui.sheet = null; // 다른 길로 닫힌 시트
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
  if (ui.sheet?.isConnected || typing) softRender(800);
  else renderPanel();
});

marinara.onCleanup(async () => {
  akbDisposed = true;
  for (const fn of akbCleanups.splice(0).reverse()) safe("정리", fn)();
  closeLedger();
  closeReceipt();
  ui.sheet?.remove();
  bar.button?.remove();
  syncFab(false);
  hideTip();
  for (const node of document.querySelectorAll(".akb-msg-btn, .akb-cost, .akb-cost-line, .akb-toast, .akb-hover, .akb-fab")) node.remove();
  try {
    // 하던 맞추기가 끝나길 기다린 뒤, 남은 변경을 한 번 더 저장한다.
    if (sync.current) await sync.current;
    if (state.dirty.size) await runSync(true);
  } catch {
    /* 정리 중 저장 실패는 넘긴다 */
  }
});

boot().catch((error) => marinara.log.error("[API 가계부] 시작하지 못했어요", error));
