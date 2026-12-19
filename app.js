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
const DESIGN_VERSION = 'R3';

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
  requestKey: '', requestId: '', conversionId: ''
});
let state = fresh();
let sending = false;
const saveDraft = () => store.set(DRAFT, state);

const delivery = () => state.method === 'delivery';
const word = () => (delivery() ? '배달' : '픽업');
/* 시간: 픽업은 0~23시 정각, 배달은 오전 10시~오후 7시를 1시간 구간으로. state.time 은 시작 시각('17:00'). */
const hour = (h) => `${String(h).padStart(2, '0')}:00`;
const slots = () => (delivery() ? [10, 11, 12, 13, 14, 15, 16, 17, 18] : [...Array(24).keys()]).map(hour);
const hasTime = () => Boolean(state.method) && slots().includes(state.time);
const timeEnd = () => (delivery() ? hour(Number(state.time.slice(0, 2)) + 1) : '');
const pointLabel = (h) => (h === 0 ? '밤 12시' : h === 12 ? '낮 12시' : h < 12 ? `오전 ${h}시` : `오후 ${h - 12}시`);
const slotLabel = (time, deliver) => {
  const h = Number(time.slice(0, 2));
  if (!deliver) return h === 0 ? '밤 12시 (00:00)' : pointLabel(h);
  const end = h + 1;
  const same = (h < 12 && end < 12) || h > 12;
  return `${pointLabel(h)}~${same ? `${end % 12 || 12}시` : pointLabel(end)}`;
};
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
  return { free: '무료 배달', call: '그 외 서울 (전화 문의)', out: '배달 불가', '': '무료 배달' }[zone()];
};
const whenText = () => `${longDay(state.date)} (${weekday(state.date)}) ${slotLabel(state.time, delivery())}`;
const whereText = () => (delivery()
  ? `무료 배달 · ${[state.address, state.addressDetail.trim()].filter(Boolean).join(', ')}`
  : '성북동 매장 픽업 · 성북로 117');

/* ── 방문 기록: 이름·연락처·주소 없이 어디까지 갔는지만 남긴다. 시험 방문(test)은 보내지 않는다. ──
   '방문' 탭의 단계 기록은 여기서, 자세한 화면 기록은 track.js 에서 한다. */
const variant = BT.context.variant;
const LIVE_ORDER = !BT.test || Boolean(window.__stub); // 시험 방문의 주문은 서버로 보내지 않는다
BT.init({ endpoint: CONFIG.endpoint, version: DESIGN_VERSION });
const saved = store.get(VISIT);
const visit = saved && saved.id === BT.sessionId ? saved : { id: BT.sessionId, sent: [] };

function once(key) {
  if (visit.sent.includes(key)) return false; // 한 번의 방문에서 같은 기록은 한 번만
  visit.sent.push(key);
  store.set(VISIT, visit);
  return !BT.test || Boolean(window.__stub);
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
  const { from, device } = BT.context;
  post({ type: 'visit', visitId: visit.id, variant, from, device, action, detail });
}
const recordOptions = () => record('고른 옵션', [
  state.method ? (delivery() && !zone() ? '배달' : methodName()) : '받는 방법 미선택',
  `${state.date || '날짜 미선택'} ${hasTime() ? state.time : '시간 미선택'}`, `${state.quantity}세트`, packName()
].join(', '));

/* ── 다음에 할 일: 하단 버튼의 문구와 빈 칸 안내가 모두 여기서 나온다 ── */
// [항목, 버튼 문구, 안내 문구]. 다 됐으면 null.
function missingOption() {
  if (!state.date || !canPick(state.date)) return ['date', '날짜 선택하기', '받는 날짜를 선택해 주세요.'];
  if (!state.method) return ['method', '받는 방법 선택하기', '받는 방법을 선택해 주세요.'];
  if (!hasTime()) return ['time', '시간 선택하기', delivery() ? '배달 시간대를 선택해 주세요.' : '픽업 시간을 선택해 주세요.'];
  if (!delivery()) return null;
  const label = '배달 주소 입력하기';
  if (!state.address) return ['address', label, '배달 주소를 검색해 주세요.'];
  if (zone() === 'out') return ['address', label, '서울 밖은 배달하지 않아요. 매장 픽업을 선택해 주세요.'];
  if (zone() === 'call') return ['address', label, '그 외 서울 지역은 전화로 먼저 문의해 주세요.'];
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
    return { label: `${packLabel()} ${state.quantity}세트`, price: total(), action: '예약 가능 날짜 보기', icon: 'arrow' };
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
  const days = [0, 1, 2].map((n) => addDays(first, n)).filter((iso) => !isOver(iso));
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
  setText('#timeLabel', !state.method ? '받는 시간' : delivery() ? '배달 시간대' : '픽업 시간');
  setText('#timeRange', !state.method ? '' : delivery() ? '오전 10시~오후 7시' : '24시간 픽업 가능');
  $('#timeHint').hidden = Boolean(state.method);
  const field = $('#timeField');
  field.hidden = !state.method;
  const chosen = hasTime();
  field.classList.toggle('chosen', chosen);
  setText('#timeValue', chosen ? slotLabel(state.time, delivery()) : delivery() ? '배달 시간대를 선택해 주세요' : '픽업 시간을 선택해 주세요');
  setText('#timeAct', chosen ? '변경' : '⌄');
}

function renderAddress() {
  const z = zone();
  $('#addressBlock').hidden = !delivery() || !hasTime() && !state.address;
  setText('#searchBtn', state.address ? `${state.address} · 주소 변경` : '도로명 또는 건물명으로 검색');
  $('#zoneHint').hidden = z !== '';
  $('#zoneFree').hidden = z !== 'free';
  $('#zoneCall').hidden = z !== 'call';
  $('#zoneOut').hidden = z !== 'out';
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
const FOCUS = { date: '#dates .pick:not(.closed)', method: 'input[name="method"]', time: '#timeField', address: '#searchBtn', detail: '#addressDetail', name: '#name', phone: '#phone', payer: '#payer', agree: '#agree' };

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
  BT.ev('validation_error', { field: key, code: zone() === 'call' && key === 'address' ? 'other_seoul' : zone() === 'out' && key === 'address' ? 'outside_seoul' : key === 'phone' && state.phone ? 'format' : 'required' });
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
  BT.ev('slot_unavailable', { date: state.date });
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
  BT.page(next === 'order' ? nextStep : next);
  BT.seen.step = next === 'order' ? nextStep : next === 'done' ? 'payment' : 'pdp';
  if (next === 'order') BT.ev(nextStep === 'info' ? 'checkout_view' : 'reservation_view');
  if (next === 'done') BT.once('payment_guide', 'payment_guide_view', { conversion_id: done.conversionId || '' });
  clearErrors();
  lastHash = location.hash;
  render();
}

let lastHash = location.hash;
function go(route) {
  history.pushState({ inside: true }, '', route || location.pathname + location.search);
  show(route);
  scrollTo(0, 0);
}

function back() {
  BT.ev('back_click', { step: BT.seen.step });
  if (history.state && history.state.inside) history.back();
  else go(step() === 'info' ? '#order' : '');
}

/* 팝업(시간·달력·사진·주소)은 뒤로가기로 닫는다. 열 때 기록을 한 칸 쌓고, 닫을 때 되돌린다. */
function openDialog(dialog) {
  if (dialog.open) return;
  dialog.showModal();
  history.pushState({ inside: true, dialog: dialog.id }, '', location.href);
}
function closeDialog(dialog) {
  if (!dialog.open) return;
  dialog.close();
  if (history.state && history.state.dialog === dialog.id) history.back();
}

addEventListener('popstate', () => {
  const open = $$('dialog[open]');
  open.forEach((d) => d.close());
  if (location.hash === lastHash) return; // 팝업만 닫은 경우: 화면과 스크롤을 그대로 둔다
  show(location.hash);
});

$$('[data-home]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); go(''); }));
$('#back').addEventListener('click', back);
$('#edit').addEventListener('click', () => { BT.ev('checkout_edit_click', { button_id: 'checkout_edit' }); back(); });

/* 상세페이지 안에서 이동. 지나가는 구간은 읽은 것으로 세지 않는다. */
const calm = matchMedia('(prefers-reduced-motion:reduce)');
function jump(target) {
  BT.autoScroll();
  target.scrollIntoView({ block: 'start', behavior: calm.matches ? 'auto' : 'smooth' });
}
$('#peek').addEventListener('click', () => {
  BT.ev('actual_contents_click', { button_id: 'actual_contents', placement: 'pdp_hero' });
  BT.seen.button = 'actual_contents';
  jump($('#contents'));
});
let reviewEntry = '';
$('#reviewAnchor').addEventListener('click', (e) => {
  e.preventDefault();
  BT.ev('review_anchor_click', { button_id: 'review_anchor', placement: 'pdp_hero' });
  BT.seen.button = 'review_anchor';
  reviewEntry = 'anchor';
  jump($('#store-reviews'));
  $('#store-reviews h2').focus({ preventScroll: true });
});

/* ── 하단 버튼 ── */
const CTA_STATE = { date: 'select_date', method: 'select_fulfillment', time: 'select_time', address: 'enter_address', detail: 'enter_address' };
$$('[data-cta]').forEach((button) => button.addEventListener('click', () => {
  BT.seen.button = button.dataset.trackId;
  if (view() === 'done') return copyAccount();
  if (view() === 'intro') {
    BT.seen.cta = true;
    BT.ev('sticky_cta_click', { button_id: button.dataset.trackId, placement: 'pdp', ...BT.snapshot() });
    return go('#order');
  }
  if (checkDate()) return;
  const missing = missingOption() || (step() === 'info' ? missingInfo() : null);
  if (step() === 'options') BT.ev('option_cta_click', { button_id: 'option_cta', cta_state: missing ? CTA_STATE[missing[0]] : 'enter_customer_information' });
  if (missing) {
    showMissing(missing);
    if (missing[0] === 'time') openTimes('sticky_cta');
    return;
  }
  if (step() === 'options') return go('#info');
  BT.ev('order_submit_click', { button_id: 'order_submit' });
  submit();
}));

/* ── 선택과 입력 ── */
function update() {
  clearFailure();
  render();
  saveDraft();
}
function chooseDate(iso, via) {
  if (!canPick(iso)) {
    state.date = '';
    state.dateNotice = isClosed(iso) ? `${longDay(iso)}은 준비할 수 있는 수량이 마감됐어요.` : `${longDay(iso)} 예약은 마감됐어요. 날짜를 다시 골라 주세요.`;
    BT.ev('slot_unavailable', { date: iso });
    clearError('date');
    return update();
  }
  state.date = iso;
  state.dateNotice = '';
  clearError('date');
  const ahead = Math.round((Date.parse(iso) - Date.parse(isoDay(kstNow()))) / 86400000);
  BT.ev(via === 'calendar' ? 'calendar_date_select' : 'date_select', { days_ahead: ahead });
  update();
}

form.addEventListener('change', (e) => {
  const { name, value, checked } = e.target;
  if (name === 'method') {
    if (state.method && state.method !== value) BT.ev('fulfillment_change', { from: state.method, to: value });
    if (state.method !== value) state.time = ''; // 방법이 바뀌면 시간을 다시 고른다
    state.method = value;
    ['method', 'time', 'address', 'detail'].forEach(clearError);
    BT.ev(value === 'delivery' ? 'delivery_select' : 'pickup_select', { fulfillment_type: value });
  } else if (name === 'pack') {
    state.pack = value;
    BT.ev('package_select', { package: value });
  } else if (name === 'samePayer') {
    state.samePayer = checked;
    clearError('payer');
    BT.ev('depositor_same_toggle', { same: checked });
  } else if (name === 'agree') {
    state.agree = checked;
    clearError('agree');
    if (checked) BT.ev('privacy_agree');
  } else if (name === 'addressDetail') {
    if (state.address && state.addressDetail.trim() && zone() === 'free') BT.once('address_complete', 'address_complete');
    return;
  } else { // 이름·연락처: 값은 남기지 않고 다 적었는지만 남긴다
    if (name === 'name' && value.trim()) BT.once('name_done', 'customer_name_complete');
    if (name === 'phone' && /^01[016789]\d{7,8}$/.test(value.replace(/\D/g, ''))) BT.once('phone_done', 'phone_complete');
    if (name === 'payer' && value.trim()) BT.once('payer_done', 'depositor_complete');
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
    if (t.name === 'name') BT.once('name_start', 'customer_name_start');
    if (t.name === 'phone') BT.once('phone_start', 'phone_start');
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
  BT.ev('quantity_change', { quantity: state.quantity });
  update();
}
$('#minus').addEventListener('click', () => setQuantity(state.quantity - 1));
$('#plus').addEventListener('click', () => setQuantity(state.quantity + 1));

$('#dates').addEventListener('click', (e) => {
  const b = e.target.closest('.pick');
  if (!b) return;
  if (b.dataset.date) chooseDate(b.dataset.date, 'quick');
  else openCalendar();
});

$('#privacyBtn').addEventListener('click', () => {
  const open = $('#privacyText').hidden;
  $('#privacyText').hidden = !open;
  $('#privacyBtn').setAttribute('aria-expanded', open);
  setText('#privacyBtn', open ? '접기' : '보기');
  if (open) BT.ev('privacy_detail_open', { button_id: 'privacy_detail' });
});

$$('[data-pickup]').forEach((b) => b.addEventListener('click', () => {
  $('input[name="method"][value="pickup"]').click();
  $('[data-need="time"]').scrollIntoView({ block: 'center' });
}));

/* ── 전체 화면 팝업 ── */
$$('dialog').forEach((dialog) => {
  dialog.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return closeDialog(dialog);
    const r = dialog.getBoundingClientRect();
    const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    if (e.target === dialog && outside) closeDialog(dialog);
  });
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); closeDialog(dialog); }); // Esc
});

let month = '';
function openCalendar() {
  month = (state.date || earliest()).slice(0, 7);
  $('#calError').hidden = true;
  renderCalendar();
  calendarPicked = false;
  BT.ev('calendar_open', { button_id: 'calendar' });
  openDialog($('#calendar'));
}
let calendarPicked = false;
$('#calendar').addEventListener('close', () => { if (!calendarPicked) BT.ev('calendar_close'); });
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
    BT.ev('slot_unavailable', { date: iso });
    renderCalendar();
    setText('#calError', isClosed(iso) ? `${longDay(iso)}은 준비할 수 있는 수량이 마감됐어요.` : `${longDay(iso)} 예약은 마감됐어요.`);
    $('#calError').hidden = false;
    return;
  }
  calendarPicked = true;
  closeDialog($('#calendar'));
  chooseDate(iso, 'calendar');
});

/* 시간 선택: 아래에서 올라오는 목록. 누르면 바로 정해지고 닫힌다. 고르지 않고 닫으면 그대로다. */
const times = $('#times');
const timeList = $('#timeList');
let sheetOpenedAt = 0;
let sheetPicked = false;
let sheetScrolled = false;
function openTimes(trigger) {
  if (!state.method) return showMissing(['method', '', '받는 방법을 선택해 주세요.']);
  setText('#timeTitle', delivery() ? '언제 배달받으실까요?' : '몇 시에 픽업하실까요?');
  setText('#timeDate', state.date ? `${longDay(state.date)} (${weekday(state.date)})` : '');
  setText('#timeNote', delivery() ? '선택한 1시간 안에 배달해요' : '성북동 매장 · 24시간 픽업');
  timeList.innerHTML = slots().map((t) => `<button type="button" role="option" data-time="${t}" aria-selected="${t === state.time}">${slotLabel(t, delivery())}</button>`).join('');
  sheetPicked = false;
  sheetScrolled = false;
  sheetOpenedAt = performance.now();
  openDialog(times);
  const current = timeList.querySelector('[aria-selected="true"]');
  timeList.scrollTop = current ? current.offsetTop - 112 : 0; // 고른 시간 두 칸 위부터
  (current || timeList.firstElementChild).focus({ preventScroll: true });
  BT.ev('time_sheet_open', { button_id: 'time_field', open_trigger: trigger, fulfillment_type: state.method, available_slot_count: slots().length });
}
function setTime(time) {
  const changed = state.time && state.time !== time;
  state.time = time;
  clearError('time');
  BT.seen.time = true;
  const info = { time_slot: delivery() ? `${time}-${timeEnd()}` : time, fulfillment_type: state.method, available_slot_count: slots().length, selection_duration_ms: Math.round(performance.now() - sheetOpenedAt) };
  BT.ev('time_select', info);
  if (changed) BT.ev('time_change', info);
  update();
}
$('#timeField').addEventListener('click', () => openTimes('field'));
timeList.addEventListener('click', (e) => {
  const row = e.target.closest('[data-time]');
  if (!row) return;
  sheetPicked = true;
  closeDialog(times);
  setTime(row.dataset.time);
});
timeList.addEventListener('keydown', (e) => {
  const move = { ArrowUp: -1, ArrowDown: 1, PageUp: -5, PageDown: 5, Home: -24, End: 24 }[e.key];
  if (!move) return;
  e.preventDefault();
  const rows = [...timeList.children];
  rows[Math.max(0, Math.min(rows.length - 1, rows.indexOf(document.activeElement) + move))].focus();
});
timeList.addEventListener('scroll', () => {
  if (sheetScrolled || !times.open || performance.now() - sheetOpenedAt < 300) return;
  sheetScrolled = true;
  BT.ev('time_sheet_scroll', { fulfillment_type: state.method });
}, { passive: true });
times.addEventListener('close', () => { if (!sheetPicked) BT.ev('time_sheet_dismiss', { fulfillment_type: state.method }); });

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
  const area = { free: 'free', call: 'other_seoul', out: 'outside_seoul' }[zone()] || 'unknown';
  BT.ev('address_search_complete');
  BT.ev(area === 'free' ? 'delivery_area_valid' : 'delivery_area_invalid', { area });
  if (zone() === 'out') record('막힘', '서울 밖 주소');
  else if (zone() === 'free') {
    if (state.addressDetail.trim()) BT.once('address_complete', 'address_complete');
    $('#addressDetail').focus({ preventScroll: true });
  }
}
async function openSearch() {
  const box = $('#postcodeBox');
  box.textContent = '불러오는 중이에요.';
  BT.ev('address_search_open', { button_id: 'address_search' });
  openDialog($('#search'));
  try {
    await loadPostcode();
    box.textContent = '';
    new window.kakao.Postcode({
      width: '100%',
      height: '100%',
      oncomplete: (data) => { closeDialog($('#search')); setAddress(data); }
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
    date: state.date, time: state.time, ...(delivery() ? { timeEnd: timeEnd() } : {}),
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
    state.conversionId = newId(); // 주문과 화면 기록을 잇는 무작위 번호
    saveDraft();
  }
  order.requestId = state.requestId;
  // 아래 값은 주문 내용이 아니라 기록용이라 위의 '같은 주문' 비교에 넣지 않는다.
  Object.assign(order, {
    conversionId: state.conversionId, version: DESIGN_VERSION,
    ctx: { ...BT.context, sessionId: BT.sessionId, pageViewId: BT.pageViewId }
  });

  sending = true;
  renderCta();
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 30000);
  try {
    if (!LIVE_ORDER) { // 시험 방문: 서버로 보내지 않는다
      await new Promise((resolve) => setTimeout(resolve, 600));
      finish({ ok: true, total: total(), test: true }, order);
      return;
    }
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
      BT.ev('order_submit_error', { code: 'rejected' });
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
    BT.ev('order_submit_error', { code: 'network' });
    showFailure('적어 주신 내용은 그대로 있어요. 주문 접수하기를 다시 눌러 주세요. 계속 안 되면 010-7478-8829로 전화해 주세요.');
  } finally {
    clearTimeout(timer);
    sending = false;
    renderCta();
  }
}

function finish(out, order) {
  record('주문 완료');
  BT.seen.ordered = true; // 접수 성공 기록(order_submit_success)은 서버가 남긴다
  store.set(DONE, {
    orderNo: out.orderNo, total: out.total, quantity: order.quantity, pack: packLabel(),
    delivery: order.method === 'delivery', when: whenText(), test: !LIVE_ORDER || Boolean(out.test),
    address: order.address || '', addressDetail: order.addressDetail || '', conversionId: order.conversionId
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
  const list = [
    ['수령 일시', done.when],
    ['수령 방법', done.delivery ? `무료 배달 · ${[done.address, done.addressDetail].filter(Boolean).join(', ')}` : '매장 픽업 · 성북로 117'],
    ['주문 구성', `${done.pack} ${done.quantity}세트`]
  ];
  $('#doneRows').innerHTML = list.map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join('');
  $('#testBanner').hidden = !done.test;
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
  const done = store.get(DONE);
  const id = { conversion_id: (done && done.conversionId) || '' };
  BT.ev('account_copy_click', { button_id: 'account_copy', ...id });
  let ok = false;
  try { await navigator.clipboard.writeText(CONFIG.account); ok = true; }
  catch { ok = copyFallback(CONFIG.account); }
  if (!ok) return toast('계좌번호를 길게 눌러 복사해 주세요.');
  record('계좌 복사');
  BT.ev('account_copy_success', id);
  if (done) { done.copied = true; store.set(DONE, done); renderCta(); }
  toast('계좌번호를 복사했어요.');
}

/* 전화와 외부 링크 */
document.addEventListener('click', (e) => {
  const call = e.target.closest('a[href^="tel:"]');
  if (call) {
    const where = call.classList.contains('call-intro') ? '첫 화면 문의'
      : view() === 'done' ? '주문 문의' : '배달 상담';
    BT.ev('phone_click', { button_id: 'phone', placement: view() === 'intro' ? 'pdp' : view() === 'done' ? 'order_received' : 'delivery_area' });
    return record('전화', where);
  }
  const link = e.target.closest('a[data-external]');
  if (!link) return;
  const destination = link.dataset.external;
  const placement = link.dataset.placement || (destination === 'naver' ? 'pdp_reviews' : 'pdp_store_section');
  BT.seen.button = link.dataset.trackId;
  BT.seen[destination] = true;
  BT.ev(destination === 'naver' ? 'naver_store_click' : 'instagram_click', { button_id: link.dataset.trackId, external_destination: destination, placement });
  BT.external(destination, placement);
  BT.flush(true);
});

/* ── 사진 넘기기 ── */
const slides = $('#slides');
const thumbs = $$('.thumbs button');
let slideNow = 0;
slides.addEventListener('scroll', () => {
  if (!slides.clientWidth) return;
  const i = Math.round(slides.scrollLeft / slides.clientWidth);
  if (i === slideNow) return;
  BT.ev('gallery_swipe', { previous_index: slideNow + 1, next_index: i + 1 });
  slideNow = i;
  setText('#count', `${i + 1} / ${slides.children.length}`);
  $('#staged').hidden = i !== 0; // '연출 예시'는 첫 사진에만
  thumbs.forEach((b, n) => b.setAttribute('aria-current', n === i));
}, { passive: true });
thumbs.forEach((b) => b.addEventListener('click', () => slides.scrollTo({ left: b.dataset.slide * slides.clientWidth })));
// 사진에 손을 대면 다음 사진을 미리 불러온다 (넘길 때 빈 화면이 보이지 않게).
slides.addEventListener('pointerdown', () => slides.querySelectorAll('img[loading="lazy"]').forEach((i) => { i.loading = 'eager'; }), { once: true, passive: true });

/* ── 매장 사진 크게 보기 ── */
const PHOTOS = { store_exterior: 'store-exterior', fruit_display: 'store-fruit', store_interior: 'store-interior' };
const viewer = $('#viewer');
const viewerSlides = $('#viewerSlides');
let photoList = [];
let photoNow = 0;
let zoomStarted = 0;
const visiblePhotos = () => $$('#storeGallery .photo').filter((b) => b.offsetParent);
$('#storeGallery').addEventListener('click', (e) => {
  const button = e.target.closest('.photo');
  if (!button) return;
  const id = button.dataset.photo;
  photoList = visiblePhotos().map((b) => ({ id: b.dataset.photo, alt: b.querySelector('img').alt }));
  photoNow = photoList.findIndex((p) => p.id === id);
  BT.ev('store_photo_click', { button_id: id, photo_id: id, photo_index: photoNow + 1 });
  viewerSlides.innerHTML = photoList.map((p) => `<figure><picture><source type="image/avif" srcset="img/r3/${PHOTOS[p.id]}-full.avif"><img src="img/r3/${PHOTOS[p.id]}-full.jpg" alt="${p.alt}" decoding="async"></picture></figure>`).join('');
  setText('#viewerCount', `${photoNow + 1} / ${photoList.length}`);
  zoomStarted = performance.now();
  openDialog(viewer);
  viewerSlides.scrollTo({ left: photoNow * viewerSlides.clientWidth, behavior: 'instant' });
  BT.ev('store_photo_zoom_open', { photo_id: id, photo_index: photoNow + 1 });
});
viewerSlides.addEventListener('scroll', () => {
  if (!viewer.open || !viewerSlides.clientWidth) return;
  const i = Math.round(viewerSlides.scrollLeft / viewerSlides.clientWidth);
  if (i === photoNow || !photoList[i]) return;
  BT.ev('store_photo_swipe', { photo_id: photoList[i].id, previous_index: photoNow + 1, next_index: i + 1 });
  photoNow = i;
  setText('#viewerCount', `${i + 1} / ${photoList.length}`);
}, { passive: true });
viewerSlides.addEventListener('keydown', (e) => {
  const move = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (!move) return;
  e.preventDefault();
  viewerSlides.scrollTo({ left: (photoNow + move) * viewerSlides.clientWidth });
});
viewer.addEventListener('close', () => {
  const photo = photoList[photoNow];
  if (photo) BT.ev('store_photo_zoom_close', { photo_id: photo.id, zoom_duration_ms: Math.round(performance.now() - zoomStarted) });
});

/* ── 후기 넘기기 ── */
const carousel = $('#carousel');
const cards = $$('#carousel .review');
let cardNow = 0;
carousel.addEventListener('scroll', () => {
  const step = cards.length > 1 ? cards[1].offsetLeft - cards[0].offsetLeft : 1;
  const atEnd = carousel.scrollLeft + carousel.clientWidth >= carousel.scrollWidth - 2;
  const i = atEnd ? cards.length - 1 : Math.round(carousel.scrollLeft / step);
  if (i === cardNow || !cards[i]) return;
  if (!BT.programmatic) BT.ev('review_carousel_swipe', { review_id: cards[i].dataset.review, previous_index: cardNow + 1, next_index: i + 1 });
  cardNow = i;
}, { passive: true });

/* ── 화면에 보인 것 기록 ── */
const hero = $('#hero');
const heroDone = () => {
  BT.once('hero_loaded', 'hero_image_loaded', { loading_duration_ms: Math.round(performance.now()) });
  BT.watch(hero, { min: 0, clip: slides, view: () => BT.ev('hero_image_visible') });
};
if (hero.complete && hero.naturalWidth) heroDone();
else {
  hero.addEventListener('load', () => (hero.decode ? hero.decode().catch(() => {}).then(heroDone) : heroDone()), { once: true });
  hero.addEventListener('error', () => BT.ev('hero_image_error'), { once: true });
}
$$('.slide').forEach((slide) => BT.watch(slide, {
  ratio: 0.6, clip: slides,
  view: () => { const n = Number(slide.dataset.image); BT.images.add(n); BT.ev('gallery_image_view', { image_index: n }); }
}));

$$('[data-section]').forEach((el) => {
  const name = el.dataset.section;
  BT.watch(el, {
    section: name,
    view: () => {
      BT.ev('section_view', { section: name });
      if (name === 'actual_contents') BT.seen.contents = true;
      if (name === 'store_information') { BT.seen.store = true; BT.ev('store_section_view'); }
      if (name === 'store_gallery') BT.ev('store_gallery_view');
      if (name === 'naver_reviews') {
        BT.seen.reviews = true;
        BT.ev('review_section_view', { entry_method: reviewEntry || (restoredScroll ? 'restore' : 'organic_scroll') });
      }
    },
    engage: (ms) => BT.ev('section_engagement', { section: name, view_duration_ms: ms }),
    exit: name === 'naver_reviews' ? (ms) => BT.once('review_exit', 'review_section_exit', { view_duration_ms: ms, viewed_review_count: BT.reviews.size }) : null
  });
});
BT.watch($('#keywords'), { view: () => BT.ev('review_keywords_view') });
BT.watch($('#reviewAnchor'), { min: 500, view: () => BT.ev('review_anchor_view') });
$$('#storeGallery .photo').forEach((b, i) => BT.watch(b, {
  ratio: 0.6,
  view: () => BT.ev('store_photo_view', { photo_id: b.dataset.photo, photo_index: i + 1 }),
  engage: (ms) => BT.ev('section_engagement', { section: 'store_photo', photo_id: b.dataset.photo, view_duration_ms: ms })
}));
cards.forEach((card, i) => {
  const info = { review_id: card.dataset.review, review_index: i + 1 };
  BT.watch(card, {
    ratio: 0.6, clip: carousel,
    view: () => { BT.reviews.add(info.review_id); BT.ev('review_card_view', { ...info, viewed_review_count: BT.reviews.size }); },
    engage: (ms) => BT.ev('review_card_engagement', { ...info, view_duration_ms: ms })
  });
});
$$('[data-track-id]').forEach((el) => {
  const id = el.dataset.trackId;
  BT.watch(el, {
    min: 500,
    view: () => BT.ev(id === 'sticky_cta' && view() === 'intro' ? 'sticky_cta_view' : 'button_view', { button_id: id, placement: el.dataset.placement || view() })
  });
});

addEventListener('scroll', () => {
  if (view() !== 'intro' || BT.programmatic) return;
  const depth = Math.min(100, Math.round((scrollY + innerHeight) / document.documentElement.scrollHeight * 100));
  BT.seen.scroll = Math.max(BT.seen.scroll, depth);
  [25, 50, 75, 90, 100].forEach((mark) => { if (depth >= mark) BT.once(`scroll_${mark}`, `scroll_${mark}`, BT.byButton ? { by_button: true } : {}); });
}, { passive: true });

function leave() {
  if (view() === 'order') recordOptions(); // 주문을 끝내지 않고 나갈 때 고른 옵션
}
function comeBack() {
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
if (state.time && !hasTime()) state.time = ''; // 이전 디자인에서 고른 30분 단위 시간은 다시 고른다
let restoredScroll = scrollY > 200;
addEventListener('load', () => { restoredScroll = scrollY > 200; setTimeout(() => { restoredScroll = false; }, 1500); });
record('첫 화면');
show(location.hash);
BT.ev('pdp_view', { entry: location.hash ? location.hash.slice(1) : 'pdp' });
