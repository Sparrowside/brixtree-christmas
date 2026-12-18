'use strict';

/* 가격·마감 시각·판매 기간을 바꾸면 apps-script/Code.gs 도 같이 고치고 다시 배포하세요. */
const CONFIG = {
  endpoint: 'https://script.google.com/macros/s/AKfycbzKLAmPMfQ3GtRX4nA9_5ykz7jy4SbGx03r_oBCXMF6m2oYvZ5b0WhN-Iah2FTnYnmDug/exec',
  prices: { normal: 53000, gift: 58000 },
  freeGu: ['성북구', '종로구', '동대문구', '중구'],
  cutoffHour: 21,
  lastDate: '',     // 마지막 수령일 (예: '2026-12-25'). 비어 있으면 제한 없음.
  closedDates: [],  // 수량이 다 찬 날 (예: ['2026-12-24']). 달력에 '마감'으로 보인다.
  account: '286-910449-83507',
  postcodeScript: 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js'
};
const DESIGN_VERSION = 'R2';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const form = $('#form');
const desktop = matchMedia('(min-width:1024px)');
const won = (n) => n.toLocaleString('ko-KR') + '원';
const WEEKDAYS = '일월화수목금토';

/* ── 날짜: 손님 휴대폰의 시간대와 상관없이 한국 시간으로 계산 ── */
const kstNow = () => new Date(Date.now() + 9 * 3600000);
const isoDay = (d) => d.toISOString().slice(0, 10);
const addDays = (iso, n) => isoDay(new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000));
const afterCutoff = () => kstNow().getUTCHours() >= CONFIG.cutoffHour;
const earliest = () => addDays(isoDay(kstNow()), afterCutoff() ? 2 : 1);
const weekday = (iso) => WEEKDAYS[new Date(iso + 'T00:00:00Z').getUTCDay()];
const shortDay = (iso) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const longDay = (iso) => `${Number(iso.slice(5, 7))}월 ${Number(iso.slice(8, 10))}일`;
const refused = new Set(); // 서버가 받을 수 없다고 한 날
const isClosed = (iso) => CONFIG.closedDates.includes(iso) || refused.has(iso);
const isOver = (iso) => Boolean(CONFIG.lastDate) && iso > CONFIG.lastDate;
const canPick = (iso) => iso >= earliest() && !isClosed(iso) && !isOver(iso);
// "12월 24일 수령은 23일 밤 9시까지" (달이 바뀌면 달까지 적는다)
const deadlineText = (iso) => {
  const before = addDays(iso, -1);
  const day = before.slice(0, 7) === iso.slice(0, 7) ? `${Number(before.slice(8))}일` : longDay(before);
  return `${longDay(iso)} 수령은 ${day} 밤 9시까지 주문해 주세요.`;
};
const timeText = (t) => {
  const [h, m] = t.split(':').map(Number);
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}시${m ? ` ${m}분` : ''}`;
};

/* ── 저장 (탭을 닫기 전까지 유지: 전화 상담이나 송금 앱을 다녀와도 남도록) ── */
const DRAFT = 'bt-draft-r2';
const DONE = 'bt-done';
const VISIT = 'bt-visit';
const store = {
  get(key) { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장이 막힌 브라우저 */ } },
  remove(key) { try { sessionStorage.removeItem(key); } catch { /* 무시 */ } }
};
const newId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);

/* ── 상태: 화면과 보내는 주문은 모두 여기서 나온다 ── */
// 날짜·받는 방법·시간·주소는 손님이 고르기 전까지 비워 둔다.
const fresh = () => ({
  date: '', dateNotice: '', method: '', time: '', pack: 'normal', quantity: 1,
  postcode: '', address: '', sido: '', sigungu: '', addressDetail: '',
  name: '', phone: '', payer: '', samePayer: true, agree: false,
  requestKey: '', requestId: ''
});
let state = fresh();
let sending = false;
const saveDraft = () => store.set(DRAFT, state);

const delivery = () => state.method === 'delivery';
const word = () => (delivery() ? '배달' : '픽업');
const total = () => CONFIG.prices[state.pack] * state.quantity;
const payerName = () => (state.samePayer ? state.name : state.payer).trim();
const zone = () => {
  if (!state.sido) return '';
  if (!state.sido.startsWith('서울')) return 'out';
  return CONFIG.freeGu.includes(state.sigungu) ? 'free' : 'call';
};
const packName = () => (state.pack === 'gift' ? '포장박스' : '일반박스'); // 시트에 적히는 이름
const packLabel = () => (state.pack === 'gift' ? '선물용 포장박스' : '일반박스'); // 화면에 보이는 이름
const methodName = () => {
  if (!delivery()) return '매장 픽업';
  return { free: '무료 배달', call: '배달 (배달비는 받으실 때)', out: '배달 불가', '': '무료 배달' }[zone()];
};
const whenText = () => `${longDay(state.date)} (${weekday(state.date)}) ${timeText(state.time)}`;
const whereText = () => (delivery()
  ? `${zone() === 'call' ? '배달' : '무료 배달'} · ${[state.address, state.addressDetail.trim()].filter(Boolean).join(', ')}`
  : '성북동 매장 픽업 · 성북로 117');

/* ── 방문 기록: 이름·연락처·주소 없이 어디까지 갔는지만 남긴다. from=test 와 내 컴퓨터는 보내지 않는다. ── */
const params = new URLSearchParams(location.search);
const variant = params.has('b') ? 'B' : 'A';
const clean = (value) => String(value || '').replace(/[^\w-]/g, '').slice(0, 40);
function newVisit() {
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  return {
    search: location.search,
    id: newId(),
    variant,
    // 링크에 적힌 값을 그대로 남긴다 (이름만 보고 채널을 바꿔 적지 않는다).
    from: local || params.getAll('from').includes('test') ? 'test' : clean(params.get('from')).slice(0, 20),
    campaign: clean(params.get('utm_campaign') || params.get('campaign_id')),
    ad: clean(params.get('ad_id') || params.get('utm_content')),
    device: /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? '휴대폰' : 'PC',
    sent: []
  };
}
const saved = store.get(VISIT);
const visit = saved && saved.search === location.search ? saved : newVisit();

function once(key) {
  if (visit.sent.includes(key)) return false; // 한 번의 방문에서 같은 기록은 한 번만
  visit.sent.push(key);
  store.set(VISIT, visit);
  return visit.from !== 'test';
}
function post(body) {
  // 기록이 실패해도 주문에는 영향이 없어야 하므로 결과를 기다리지 않는다.
  fetch(CONFIG.endpoint, {
    method: 'POST', mode: 'no-cors', keepalive: true,
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(body)
  }).catch(() => {});
}
// '방문' 탭에 남는 기존 기록. 이름은 Code.gs 의 ACTIONS 와 같아야 한다.
function record(action, detail = '') {
  if (!once(`${action}|${detail}`)) return;
  const { id, variant: v, from, device } = visit;
  post({ type: 'visit', visitId: id, variant: v, from, device, action, detail });
}
// '이벤트' 탭에 남는 자세한 기록. 모아서 한 번에 보낸다. 이름은 Code.gs 의 EVENTS 와 같아야 한다.
const queue = [];
let flushTimer = 0;
function track(event, value = '') {
  if (!once(`e:${event}|${value}`)) return;
  queue.push({ event, value: String(value), at: new Date().toISOString() });
  if (!flushTimer) flushTimer = setTimeout(flush, 4000);
}
function flush() {
  clearTimeout(flushTimer);
  flushTimer = 0;
  while (queue.length) {
    const { id, variant: v, from, device, campaign, ad } = visit;
    post({ type: 'visit', action: 'events', visitId: id, variant: v, version: DESIGN_VERSION, from, campaign, ad, device, events: queue.splice(0, 20) });
  }
}
const recordOptions = () => record('고른 옵션', [
  state.method ? (delivery() && !zone() ? '배달' : methodName()) : '받는 방법 미선택',
  `${state.date || '날짜 미선택'} ${state.time || '시간 미선택'}`, `${state.quantity}세트`, packName()
].join(', '));

/* ── 다음에 할 일: 하단 버튼의 문구와 빈 칸 안내가 모두 여기서 나온다 ── */
// [항목, 버튼 문구, 안내 문구]. 다 됐으면 null.
function missingOption() {
  if (!state.date || !canPick(state.date)) return ['date', '날짜 선택하기', '받는 날짜를 선택해 주세요.'];
  if (!state.method) return ['method', '받는 방법 선택하기', '받는 방법을 선택해 주세요.'];
  if (!state.time) return ['time', '시간 선택하기', `${word()} 시간을 선택해 주세요.`];
  if (!delivery()) return null;
  const label = '배달 주소 입력하기';
  if (!state.address) return ['address', label, '배달 주소를 검색해 주세요.'];
  if (zone() === 'out') return ['address', label, '서울 밖은 배달하지 않아요. 매장 픽업을 선택해 주세요.'];
  if (!state.addressDetail.trim()) return ['detail', label, '상세주소를 적어 주세요.'];
  return null;
}
function missingInfo() {
  const digits = state.phone.replace(/\D/g, '');
  const label = '주문 정보 입력';
  if (!state.name.trim()) return ['name', label, '이름을 적어 주세요.'];
  if (!/^01[016789]\d{7,8}$/.test(digits)) return ['phone', label, digits ? '휴대폰 번호를 확인해 주세요.' : '휴대폰 번호를 적어 주세요.'];
  if (!payerName()) return ['payer', label, '입금자 이름을 적어 주세요.'];
  if (!state.agree) return ['agree', '필수 동의 확인하기', '개인정보 수집·이용에 동의해 주세요.'];
  return null;
}
const view = () => document.body.dataset.view;
const step = () => document.body.dataset.step;

function ctaState() {
  if (view() === 'done') {
    const done = store.get(DONE);
    return done && done.copied ? { action: '복사했어요', icon: 'check', solo: true } : { action: '계좌번호 복사', icon: 'copy', solo: true };
  }
  if (view() === 'intro') {
    return { label: `${packLabel()} ${state.quantity}세트`, price: total(), action: '예약 날짜 선택', icon: 'arrow' };
  }
  const missing = missingOption() || (step() === 'info' ? missingInfo() : null);
  let action = missing ? missing[1] : step() === 'info' ? '주문 접수하기' : '주문 정보 입력';
  if (sending) action = '접수하는 중';
  return { label: '총 금액', price: total(), action, icon: 'arrow', disabled: sending };
}

const ICONS = {
  arrow: '<path d="M5 12h14M13 18l6-6M13 6l6 6"/>',
  copy: '<rect x="7" y="7" width="14" height="14" rx="2.7"/><path d="M4 16.7a2 2 0 0 1-1-1.7V5c0-1.1.9-2 2-2h10c.75 0 1.16.39 1.5 1"/>',
  check: '<path d="M5 12l5 5L20 7"/>'
};
let ctaHtml = '';
function renderCta() {
  const c = ctaState();
  const price = c.solo ? '' : `<span class="cta-price"><small>${c.label}</small><strong>${won(c.price)}</strong></span>`;
  const html = `${price}<span class="cta-action">${c.action}<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[c.icon]}</svg></span>`;
  const changed = html !== ctaHtml;
  ctaHtml = html;
  $$('[data-cta]').forEach((b) => {
    if (changed) b.innerHTML = html;
    b.classList.toggle('solo', Boolean(c.solo));
    b.disabled = Boolean(c.disabled);
  });
}

/* ── 화면 그리기 ── */
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const setText = (selector, text) => { const el = $(selector); if (el.textContent !== text) el.textContent = text; };

let datesHtml = '';
function renderDates() {
  const first = earliest();
  const days = [0, 1, 2].map((n) => addDays(first, n));
  const button = (iso, top, bottom, on) => {
    const off = iso && !canPick(iso);
    return `<button type="button" class="pick${off ? ' closed' : ''}" data-date="${iso}" aria-pressed="${on}">${top}<small>${off ? '마감' : bottom}</small></button>`;
  };
  const other = state.date && !days.includes(state.date);
  const html = days.map((iso) => button(iso, shortDay(iso), weekday(iso), iso === state.date)).join('') +
    (other ? button('', shortDay(state.date), weekday(state.date), true) : button('', '다른 날짜', '달력 보기', false));
  // 같으면 다시 그리지 않는다. 입력 칸을 벗어나며 버튼이 바뀌면 그 클릭이 사라진다.
  if (html !== datesHtml) { datesHtml = html; $('#dates').innerHTML = html; }

  const notice = !state.date && state.dateNotice;
  $('#dateHelp').classList.toggle('error', Boolean(notice));
  setText('#dateHelp', notice ? notice
    : state.date ? deadlineText(state.date)
    : afterCutoff() ? `밤 9시가 지나 ${longDay(first)}부터 받을 수 있어요.`
    : `지금 주문하면 ${longDay(first)}부터 받을 수 있어요.`);
}

function renderTimes() {
  setText('#timeLabel', state.method ? `${word()} 시간` : '받는 시간');
  setText('#timeRange', !state.method ? '' : delivery() ? '오전 10시~오후 7시' : '24시간 픽업 가능');
  $('#timeHint').hidden = Boolean(state.method);
  $('#timeChips').hidden = !state.method;
  let quick = false;
  $$('#timeChips [data-time]').forEach((b) => {
    const on = b.dataset.time === state.time;
    quick = quick || on;
    b.setAttribute('aria-pressed', on);
  });
  const other = Boolean(state.time) && !quick;
  setText('#timeBtn', other ? timeText(state.time) : '다른 시간');
  $('#timeBtn').setAttribute('aria-pressed', other);
}

function renderAddress() {
  const z = zone();
  $('#addressBlock').hidden = !delivery();
  setText('#searchBtn', state.address ? `${state.address} · 주소 변경` : '도로명 또는 건물명으로 검색');
  $('#zoneHint').hidden = z !== '';
  $('#zoneFree').hidden = z !== 'free';
  $('#zoneCall').hidden = z !== 'call';
  $('#zoneOut').hidden = z !== 'out';
  // 무료 지역이 아닌 주소는 '무료 배달'이라고 하지 않는다.
  const shown = delivery() ? z : '';
  setText('#deliveryName', shown === 'call' || shown === 'out' ? '배달' : '무료 배달');
  setText('#deliveryArea', shown === 'call' ? '배달비는 받으실 때' : '성북·종로·동대문·중구');
}

// 저장된 값을 입력 칸에 되돌린다.
function fillForm() {
  const f = form.elements;
  $$('input[name="method"]').forEach((r) => { r.checked = r.value === state.method; });
  f.pack.value = state.pack;
  for (const k of ['addressDetail', 'name', 'phone', 'payer']) if (f[k].value !== state[k]) f[k].value = state[k];
  f.samePayer.checked = state.samePayer;
  f.agree.checked = state.agree;
}

function renderSummary() {
  if (step() !== 'info' || missingOption()) return;
  setText('#sumWhen', whenText());
  setText('#sumWhere', whereText());
  setText('#sumSet', `${packLabel()} ${state.quantity}세트`);
  $('#sumFee').hidden = !(delivery() && zone() === 'call');
  $('#payerField').hidden = state.samePayer;
  const missing = missingInfo();
  setText('#infoHelp', !missing ? '주문을 접수하면 입금할 계좌를 알려드려요.'
    : missing[0] === 'agree' ? '필수 동의 후 주문을 접수할 수 있어요.'
    : missing[0] === 'payer' ? '입금자 이름을 입력해 주세요.'
    : '이름과 휴대폰 번호를 입력해 주세요.');
}

function render() {
  fillForm();
  renderDates();
  renderTimes();
  renderAddress();
  setText('#qty', `${state.quantity}세트`);
  $('#minus').disabled = state.quantity <= 1;
  $$('[data-total]').forEach((el) => { el.textContent = won(total()); });
  renderSummary();
  renderCta();
}

/* ── 빈 칸 안내 ── */
const ERRORS = { date: '#dateError', method: '#methodError', time: '#timeError', address: '#addressError', detail: '#addressError', name: '#nameError', phone: '#phoneError', payer: '#payerError', agree: '#agreeError' };
const FOCUS = { date: '#dates .pick:not(.closed)', method: 'input[name="method"]', time: '#timeChips .pick', address: '#searchBtn', detail: '#addressDetail', name: '#name', phone: '#phone', payer: '#payer', agree: '#agree' };

function clearError(key) {
  const box = $(`[data-need="${key}"]`);
  if (box) box.classList.remove('need');
  if (ERRORS[key]) $(ERRORS[key]).hidden = true;
  const input = $(FOCUS[key]);
  if (input) input.removeAttribute('aria-invalid');
}
const clearErrors = () => Object.keys(ERRORS).forEach(clearError);

// 첫 번째로 남은 항목으로 이동해 강조한다.
function showMissing([key, , message]) {
  clearErrors();
  record('막힘', message);
  const box = $(`[data-need="${key}"]`);
  box.classList.add('need');
  setText(ERRORS[key], message);
  $(ERRORS[key]).hidden = false;
  box.scrollIntoView({ block: 'center' });
  const input = $(FOCUS[key]);
  if (!input) return;
  if (input.tagName === 'INPUT') input.setAttribute('aria-invalid', 'true');
  input.focus({ preventScroll: true });
}

/* ── 고른 날짜가 마감됐는지 (화면을 켜 둔 채 밤 9시가 지난 경우 포함) ── */
function expireDate() {
  if (!state.date || canPick(state.date)) return false;
  state.dateNotice = `${longDay(state.date)} 예약은 마감됐어요. 날짜를 다시 골라 주세요.`;
  track('slot_unavailable', state.date);
  state.date = ''; // 날짜만 비우고 나머지는 그대로 둔다
  saveDraft();
  return true;
}
function checkDate() {
  if (!expireDate()) return false;
  if (view() === 'order') {
    if (step() === 'info') { history.replaceState(history.state, '', '#order'); show('#order'); }
    else render();
    showMissing(missingOption());
  } else {
    render();
  }
  return true;
}

/* ── 화면 이동 ── */
function show(route) {
  expireDate();
  const before = view();
  const done = store.get(DONE);
  let next = 'intro';
  let nextStep = 'options';
  if (route === '#done' && done) next = 'done';
  else if (route === '#order' || route === '#info') next = 'order';
  if (next === 'order' && route === '#info') {
    if (missingOption()) history.replaceState(history.state, '', '#order');
    else nextStep = 'info';
  }

  if (next === 'order') record('주문하기');
  else if (next === 'intro' && before === 'order') recordOptions();
  document.body.dataset.view = next;
  document.body.dataset.step = nextStep;
  $('#intro').hidden = next !== 'intro';
  $('#order').hidden = next !== 'order';
  $('#done').hidden = next !== 'done';
  setText('#stepTitle', nextStep === 'info' ? '주문 정보' : '예약 날짜와 옵션');
  setText('#stepCount', nextStep === 'info' ? '2 / 3' : '1 / 3');
  if (next === 'done') renderDone(done);
  if (next === 'order') track(nextStep === 'info' ? 'order_info_view' : 'options_view');
  clearErrors();
  render();
}

function go(route) {
  history.pushState({ inside: true }, '', route || location.pathname + location.search);
  show(route);
  scrollTo(0, 0);
}

function back() {
  if (history.state && history.state.inside) history.back();
  else go(step() === 'info' ? '#order' : '');
}

addEventListener('popstate', () => {
  $$('dialog[open]').forEach((d) => d.close());
  show(location.hash);
});

$$('[data-home]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); go(''); }));
$('#back').addEventListener('click', back);
$('#edit').addEventListener('click', back);
$('#peek').addEventListener('click', () => $('#contents').scrollIntoView({ block: 'start' }));

/* ── 하단 버튼 ── */
$$('[data-cta]').forEach((button) => button.addEventListener('click', () => {
  if (view() === 'done') return copyAccount();
  if (view() === 'intro') { track('date_cta_tap'); return go('#order'); }
  if (checkDate()) return;
  const missing = missingOption() || (step() === 'info' ? missingInfo() : null);
  if (missing) return showMissing(missing);
  if (step() === 'options') return go('#info');
  submit();
}));

/* ── 선택과 입력 ── */
function update() {
  clearFailure();
  render();
  saveDraft();
}
function chooseDate(iso) {
  if (!canPick(iso)) {
    state.date = '';
    state.dateNotice = isClosed(iso) ? `${longDay(iso)}은 준비할 수 있는 수량이 마감됐어요.` : `${longDay(iso)} 예약은 마감됐어요. 날짜를 다시 골라 주세요.`;
    track('slot_unavailable', iso);
    clearError('date');
    return update();
  }
  state.date = iso;
  state.dateNotice = '';
  clearError('date');
  track('date_selected', iso);
  update();
}

form.addEventListener('change', (e) => {
  const { name, value, checked } = e.target;
  if (name === 'method') {
    if (state.method !== value) state.time = ''; // 방법이 바뀌면 시간을 다시 고른다
    state.method = value;
    ['method', 'time', 'address', 'detail'].forEach(clearError);
    track('method_selected', value);
  } else if (name === 'pack') {
    state.pack = value;
    track('packaging_selected', value);
  } else if (name === 'samePayer') {
    state.samePayer = checked;
    clearError('payer');
  } else if (name === 'agree') {
    state.agree = checked;
    clearError('agree');
    if (checked) track('consent_checked');
  } else if (name === 'addressDetail') {
    if (state.address && state.addressDetail.trim() && zone() !== 'out') track('address_completed', zone());
    return;
  } else {
    return;
  }
  update();
});

form.addEventListener('input', (e) => {
  const t = e.target;
  if (t.name === 'phone') {
    const d = t.value.replace(/\D/g, '').slice(0, 11);
    t.value = d.length < 4 ? d
      : d.length < 8 ? `${d.slice(0, 3)}-${d.slice(3)}`
      : d.length < 11 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`
      : `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
  }
  if (!['name', 'phone', 'payer', 'addressDetail'].includes(t.name)) return;
  state[t.name] = t.value;
  clearError(t.name === 'addressDetail' ? 'detail' : t.name);
  if (t.name !== 'addressDetail') { // 값은 남기지 않고, 입력을 시작했다는 것만 남긴다
    track('form_started');
    record('정보 입력');
    recordOptions();
  }
  update();
});

form.addEventListener('submit', (e) => e.preventDefault());
form.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.blur(); }
});

function setQuantity(n) {
  state.quantity = Math.max(1, Math.min(999, n));
  track('quantity_changed', state.quantity);
  update();
}
$('#minus').addEventListener('click', () => setQuantity(state.quantity - 1));
$('#plus').addEventListener('click', () => setQuantity(state.quantity + 1));

$('#dates').addEventListener('click', (e) => {
  const b = e.target.closest('.pick');
  if (!b) return;
  if (b.dataset.date) chooseDate(b.dataset.date);
  else openCalendar();
});

$('#privacyBtn').addEventListener('click', () => {
  const open = $('#privacyText').hidden;
  $('#privacyText').hidden = !open;
  $('#privacyBtn').setAttribute('aria-expanded', open);
  setText('#privacyBtn', open ? '접기' : '보기');
});

$$('[data-pickup]').forEach((b) => b.addEventListener('click', () => {
  $('input[name="method"][value="pickup"]').click();
  $('[data-need="time"]').scrollIntoView({ block: 'center' });
}));

/* ── 전체 화면 팝업 ── */
$$('dialog').forEach((dialog) => {
  dialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return dialog.close();
    const r = dialog.getBoundingClientRect();
    const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    if (e.target === dialog && outside) dialog.close();
  });
});

let month = '';
function openCalendar() {
  month = (state.date || earliest()).slice(0, 7);
  $('#calError').hidden = true;
  renderCalendar();
  track('calendar_opened');
  $('#calendar').showModal();
}
function renderCalendar() {
  const [y, m] = month.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let html = '<span></span>'.repeat(start);
  for (let d = 1; d <= length; d++) {
    const iso = `${month}-${String(d).padStart(2, '0')}`;
    const closed = isClosed(iso) && iso >= earliest();
    const off = !canPick(iso) && !closed;
    html += `<button type="button" data-date="${iso}" aria-pressed="${iso === state.date}"${closed ? ' class="closed"' : ''}${off ? ' disabled' : ''} aria-label="${longDay(iso)}${closed ? ' 마감' : ''}">${d}${closed ? '<small>마감</small>' : ''}</button>`;
  }
  $('#days').innerHTML = html;
  setText('#monthName', `${y}년 ${m}월`);
  $('#prevMonth').disabled = month <= earliest().slice(0, 7);
  $('#nextMonth').disabled = Boolean(CONFIG.lastDate) && month >= CONFIG.lastDate.slice(0, 7);
}
function moveMonth(n) {
  const [y, m] = month.split('-').map(Number);
  month = isoDay(new Date(Date.UTC(y, m - 1 + n, 1))).slice(0, 7);
  renderCalendar();
}
$('#prevMonth').addEventListener('click', () => moveMonth(-1));
$('#nextMonth').addEventListener('click', () => moveMonth(1));
$('#days').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const iso = b.dataset.date;
  if (!canPick(iso)) { // 마감한 날, 또는 달력을 연 채 밤 9시가 지난 경우
    track('slot_unavailable', iso);
    renderCalendar();
    setText('#calError', isClosed(iso) ? `${longDay(iso)}은 준비할 수 있는 수량이 마감됐어요.` : `${longDay(iso)} 예약은 마감됐어요.`);
    $('#calError').hidden = false;
    return;
  }
  $('#calendar').close();
  chooseDate(iso);
});

/* 시간 휠: 30분 단위. 돌려서 가운데 띠에 맞추고 '선택'을 누른다. 닫기를 누르면 바뀌지 않는다. */
const wheel = $('#timeWheel');
const ROW = 44; // style.css 의 .wheel 한 줄 높이와 같아야 한다
const halfHour = (n) => `${String(Math.floor(n / 2)).padStart(2, '0')}:${n % 2 ? '30' : '00'}`;
const clampRow = (i) => Math.max(0, Math.min(wheel.children.length - 1, i));
const wheelRow = () => clampRow(Math.round(wheel.scrollTop / ROW));
function markWheel(i) {
  [...wheel.children].forEach((el, n) => el.setAttribute('aria-selected', n === i));
  wheel.setAttribute('aria-activedescendant', wheel.children[i].id);
}
function moveWheel(i, behavior) {
  markWheel(clampRow(i));
  wheel.scrollTo({ top: clampRow(i) * ROW, behavior });
}
function openTimes() {
  // 0:00 부터 센 30분 칸. 배달은 10:00~19:00, 픽업은 하루 종일.
  const [first, last] = delivery() ? [20, 38] : [0, 47];
  const times = Array.from({ length: last - first + 1 }, (_, i) => halfHour(first + i));
  setText('#timeTitle', `${word()} 시간 고르기`);
  wheel.innerHTML = times.map((t, i) => `<div role="option" id="time-${i}" data-time="${t}">${timeText(t)}</div>`).join('');
  $('#times').showModal();
  moveWheel(times.indexOf(state.time || '18:00'), 'instant'); // 시작 위치일 뿐, '선택'을 눌러야 정해진다
  wheel.focus({ preventScroll: true });
}
function setTime(time) {
  state.time = time;
  clearError('time');
  track('time_selected', time);
  update();
}
function chooseTime() {
  const { time } = wheel.children[wheelRow()].dataset; // 창을 닫으면 돌린 위치가 0 이 되므로 먼저 읽는다
  $('#times').close();
  setTime(time);
}
$$('#timeChips [data-time]').forEach((b) => b.addEventListener('click', () => setTime(b.dataset.time)));
$('#timeBtn').addEventListener('click', openTimes);
wheel.addEventListener('scroll', () => markWheel(wheelRow()), { passive: true });
wheel.addEventListener('click', (e) => {
  const i = [...wheel.children].indexOf(e.target.closest('[role="option"]'));
  if (i >= 0) moveWheel(i, 'smooth');
});
wheel.addEventListener('keydown', (e) => {
  const move = { ArrowUp: -1, ArrowDown: 1, PageUp: -4, PageDown: 4, Home: -48, End: 48 }[e.key];
  if (move) { e.preventDefault(); moveWheel(wheelRow() + move, 'instant'); }
  else if (e.key === 'Enter') { e.preventDefault(); chooseTime(); }
});
$('#timeOk').addEventListener('click', chooseTime);

/* ── 주소 검색 (카카오 우편번호 서비스) ── */
let postcodeReady;
function loadPostcode() {
  postcodeReady = postcodeReady || new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = CONFIG.postcodeScript;
    s.onload = resolve;
    s.onerror = () => { s.remove(); postcodeReady = null; reject(new Error('postcode')); };
    document.head.append(s);
  });
  return postcodeReady;
}
function setAddress(data) {
  state.postcode = data.zonecode;
  state.address = data.roadAddress || data.autoRoadAddress || data.address;
  state.sido = data.sido;
  state.sigungu = data.sigungu;
  clearError('address');
  update();
  if (zone() === 'out') record('막힘', '서울 밖 주소');
  else {
    if (state.addressDetail.trim()) track('address_completed', zone());
    $('#addressDetail').focus({ preventScroll: true });
  }
}
async function openSearch() {
  const box = $('#postcodeBox');
  box.textContent = '불러오는 중이에요.';
  $('#search').showModal();
  try {
    await loadPostcode();
    box.textContent = '';
    new window.kakao.Postcode({
      width: '100%',
      height: '100%',
      oncomplete: (data) => { $('#search').close(); setAddress(data); }
    }).embed(box);
  } catch {
    box.textContent = '주소 검색을 열지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요. 계속 안 되면 010-7478-8829로 전화해 주세요.';
  }
}
$('#searchBtn').addEventListener('click', openSearch);

/* ── 주문 보내기 ── */
function showFailure(text) {
  const el = $('.failure');
  el.innerHTML = `<strong>주문이 접수되지 않았어요</strong><span>${escapeHtml(text)}</span>`;
  el.hidden = false;
  el.scrollIntoView({ block: 'center' });
}
function clearFailure() {
  $('.failure').hidden = true;
}

function payload() {
  const order = {
    pack: state.pack, quantity: state.quantity, method: state.method,
    date: state.date, time: state.time,
    name: state.name.trim(), phone: state.phone, payer: payerName(),
    agree: state.agree, website: form.elements.hp_field.value
  };
  if (delivery()) {
    Object.assign(order, {
      postcode: state.postcode, sido: state.sido, sigungu: state.sigungu,
      address: state.address, addressDetail: state.addressDetail.trim()
    });
  }
  return order;
}

async function submit() {
  if (sending) return;
  clearFailure();
  recordOptions();
  const order = payload();
  // 같은 내용을 다시 보내면 같은 번호를 써서, 시트에 두 줄이 생기지 않게 한다. 새로 고쳐도 남는다.
  const key = JSON.stringify(order);
  if (key !== state.requestKey) {
    state.requestKey = key;
    state.requestId = `${newId()}-${variant}`; // 시트의 '요청 ID' 끝에 -A 또는 -B
    saveDraft();
  }
  order.requestId = state.requestId;

  sending = true;
  renderCta();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 30000);
  try {
    // text/plain 이어야 Apps Script 가 사전 요청 없이 받는다.
    const res = await fetch(CONFIG.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(order),
      signal: abort.signal
    });
    const out = await res.json();
    if (!out.ok) {
      record('막힘', out.message || '주문 거절');
      track('order_failed', 'rejected');
      // 날짜가 거절되면 날짜만 비우고 다시 고르게 한다.
      if (/받는 날짜/.test(out.message || '') && canPick(order.date)) {
        refused.add(order.date);
        sending = false;
        checkDate();
        return;
      }
      showFailure(`${out.message || ''} 계속 안 되면 010-7478-8829로 전화해 주세요.`.trim());
      return;
    }
    finish(out, order);
  } catch {
    record('막힘', '주문 전송 실패');
    track('order_failed', 'network');
    showFailure('적어 주신 내용은 그대로 있어요. 주문 접수하기를 다시 눌러 주세요. 계속 안 되면 010-7478-8829로 전화해 주세요.');
  } finally {
    clearTimeout(timer);
    sending = false;
    renderCta();
  }
}

function finish(out, order) {
  record('주문 완료');
  track('order_submitted', `${order.method}/${order.pack}/${order.quantity}`);
  flush();
  store.set(DONE, {
    orderNo: out.orderNo, total: out.total, quantity: order.quantity, pack: packLabel(),
    delivery: order.method === 'delivery', when: whenText(), method: methodName(),
    address: order.address || '', addressDetail: order.addressDetail || '', payer: order.payer
  });
  store.remove(DRAFT);
  state = fresh();
  form.reset();
  history.replaceState({ inside: true }, '', '#done');
  show('#done');
  scrollTo(0, 0);
  $('#doneTitle').focus({ preventScroll: true });
}

function renderDone(done) {
  setText('#doneTotal', won(done.total));
  const list = [['수령 일시', done.when]];
  list.push(done.delivery
    ? ['수령 방법', `${done.method}\n${[done.address, done.addressDetail].filter(Boolean).join(', ')}`]
    : ['수령 방법', '성북동 매장 픽업 · 성북로 117']);
  list.push(['주문 구성', `${done.pack} ${done.quantity}세트`]);
  if (done.payer) list.push(['입금자', done.payer]);
  if (done.orderNo) list.push(['주문번호', done.orderNo]);
  $('#doneRows').innerHTML = list.map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join('');
}

/* ── 계좌 복사 ── */
let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2000);
}
function copyFallback(text) {
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;opacity:0';
  document.body.append(area);
  area.select();
  area.setSelectionRange(0, text.length);
  const ok = document.execCommand('copy');
  area.remove();
  return ok;
}
async function copyAccount() {
  let ok = false;
  try { await navigator.clipboard.writeText(CONFIG.account); ok = true; }
  catch { ok = copyFallback(CONFIG.account); }
  if (!ok) return toast('계좌번호를 길게 눌러 복사해 주세요');
  record('계좌 복사');
  track('account_copied');
  const done = store.get(DONE);
  if (done) { done.copied = true; store.set(DONE, done); renderCta(); }
  toast('계좌번호를 복사했어요');
}

document.addEventListener('click', (e) => {
  const call = e.target.closest('a[href^="tel:"]');
  if (!call) return;
  const where = call.classList.contains('call-intro') ? '첫 화면 문의'
    : view() === 'done' ? '주문 문의' : '배달 상담';
  record('전화', where);
});

/* ── 사진 넘기기 ── */
const slides = $('#slides');
const thumbs = $$('.thumbs button');
let slideNow = 0;
slides.addEventListener('scroll', () => {
  if (!slides.clientWidth) return;
  const i = Math.round(slides.scrollLeft / slides.clientWidth);
  if (i === slideNow) return;
  slideNow = i;
  setText('#count', `${i + 1} / ${slides.children.length}`);
  thumbs.forEach((b, n) => b.setAttribute('aria-current', n === i));
  track('gallery_swipe', i + 1);
}, { passive: true });
thumbs.forEach((b) => b.addEventListener('click', () => slides.scrollTo({ left: b.dataset.slide * slides.clientWidth })));
// 사진에 손을 대면 다음 사진을 미리 불러온다 (넘길 때 빈 화면이 보이지 않게).
slides.addEventListener('pointerdown', () => slides.querySelectorAll('img[loading="lazy"]').forEach((i) => { i.loading = 'eager'; }), { once: true, passive: true });

/* ── 첫 화면 측정 ── */
function watch(target, threshold, action) {
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    action();
  }, { threshold });
  seen.observe(target);
}
const hero = $('#hero');
const heroLoaded = () => {
  track('hero_load_time', Math.round(performance.now()));
  watch(hero, 0.5, () => track('hero_visible'));
};
if (hero.complete && hero.naturalWidth) heroLoaded();
else hero.addEventListener('load', heroLoaded, { once: true });
watch($('#contents'), 0.2, () => track('composition_view'));

addEventListener('scroll', () => {
  if (view() !== 'intro') return;
  const seen = (scrollY + innerHeight) / document.documentElement.scrollHeight * 100;
  [25, 50, 75, 90].forEach((mark) => { if (seen >= mark) track('scroll_depth', mark); });
}, { passive: true });

// 화면을 실제로 보고 있던 시간(초). 벗어날 때마다 지금까지의 합을 남긴다.
let activeMs = 0;
let visibleSince = document.hidden ? 0 : performance.now();
function leave() {
  if (visibleSince) {
    activeMs += performance.now() - visibleSince;
    visibleSince = 0;
    if (activeMs >= 1000) track('active_time', Math.round(activeMs / 1000));
  }
  if (view() === 'order') recordOptions(); // 주문을 끝내지 않고 나갈 때 고른 옵션
  flush();
}
function comeBack() {
  visibleSince = visibleSince || performance.now();
  if (!checkDate()) render();
}
document.addEventListener('visibilitychange', () => (document.hidden ? leave() : comeBack()));
addEventListener('pagehide', leave);
addEventListener('pageshow', (e) => { if (e.persisted) comeBack(); });

/* ── 시작 ── */
new ResizeObserver(() => document.documentElement.style.setProperty('--dock', `${$('#dock').offsetHeight}px`)).observe($('#dock'));
desktop.addEventListener('change', render);
// 화면을 켜 둔 채 밤 9시가 지나면 날짜를 다시 계산한다.
setInterval(() => { if (!document.hidden && !sending && !checkDate()) { renderDates(); renderCta(); } }, 15000);

state = { ...fresh(), ...store.get(DRAFT) };
record('첫 화면');
track('landing_view');
show(location.hash);
