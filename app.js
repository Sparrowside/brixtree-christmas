'use strict';

/* 가격·마감 시각을 바꾸면 apps-script/Code.gs 도 같이 고치고 다시 배포하세요. */
const CONFIG = {
  endpoint: 'https://script.google.com/macros/s/AKfycbzKLAmPMfQ3GtRX4nA9_5ykz7jy4SbGx03r_oBCXMF6m2oYvZ5b0WhN-Iah2FTnYnmDug/exec',
  prices: { normal: 53000, gift: 58000 },
  freeGu: ['성북구', '종로구', '동대문구', '중구'],
  cutoffHour: 21,
  account: '286-910449-83507',
  pickupPlace: '성북구 성북로 117',
  postcodeScript: 'https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js'
};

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
const timeText = (t) => {
  const [h, m] = t.split(':').map(Number);
  const mm = String(m).padStart(2, '0');
  if (h === 12) return `낮 12:${mm}`;
  return `${h < 12 ? '오전' : '오후'} ${h % 12 || 12}:${mm}`;
};

/* ── 상태 (탭을 닫기 전까지 입력한 내용 유지: 전화 상담이나 송금 앱을 다녀와도 남도록) ── */
const DRAFT = 'bt-draft';
const DONE = 'bt-done';
const store = {
  get(key) { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장이 막힌 브라우저 */ } },
  remove(key) { try { sessionStorage.removeItem(key); } catch { /* 무시 */ } }
};

/* ── 방문 기록: 이름·연락처·주소 없이 어디까지 갔는지만 남긴다. 이름은 Code.gs 의 ACTIONS 와 같아야 한다. ── */
const VISIT = 'bt-visit';
function newVisit() {
  const params = new URLSearchParams(location.search);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  return {
    search: location.search,
    id: newId(),
    variant: params.has('b') ? 'B' : 'A',
    from: local ? 'test' : (params.get('from') || '').replace(/[^\w-]/g, '').slice(0, 20),
    device: /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ? '휴대폰' : 'PC',
    sent: []
  };
}
const saved = store.get(VISIT);
const visit = saved && saved.search === location.search ? saved : newVisit();
function record(action, detail = '') {
  const key = `${action}|${detail}`;
  if (visit.sent.includes(key)) return; // 한 번의 방문에서 같은 기록은 한 번만
  visit.sent.push(key);
  store.set(VISIT, visit);
  const { id, variant, from, device } = visit;
  if (from === 'test') return; // 시험 링크(?from=test)와 내 컴퓨터에서 연 화면은 시트에 남기지 않는다.
  // 기록이 실패해도 주문에는 영향이 없어야 하므로 결과를 기다리지 않는다.
  fetch(CONFIG.endpoint, {
    method: 'POST',
    mode: 'no-cors',
    keepalive: true,
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ type: 'visit', visitId: id, variant, from, device, action, detail })
  }).catch(() => {});
}
const recordOptions = () =>
  record('고른 옵션', `${delivery() && !zone() ? '배달' : methodName()}, ${state.date} ${state.time || '시간 미선택'}, ${state.quantity}세트, ${packName()}`);

// time 은 손님이 직접 고르기 전까지 비워 둔다.
const fresh = () => ({ quantity: 1, date: earliest(), time: '', timePicked: false, sido: '', sigungu: '', passedOptions: false });
let state = fresh();
let requestKey = '';
let requestId = '';
// A/B 테스트: 시트의 '요청 ID' 칸 끝에 -A 또는 -B 가 남는다.
const variantTag = new URLSearchParams(location.search).has('b') ? '-B' : '-A';
let sending = false;

const delivery = () => form.elements.method.value === 'delivery';
const unit = () => CONFIG.prices[form.elements.pack.value];
const total = () => unit() * state.quantity;
const zone = () => {
  if (!state.sido) return '';
  if (!state.sido.startsWith('서울')) return 'out';
  return CONFIG.freeGu.includes(state.sigungu) ? 'free' : 'call';
};
const methodName = () => {
  if (!delivery()) return '매장 픽업';
  return { free: '무료 배달', call: '배달 (배달비는 받으실 때)', out: '배달 불가', '': '무료 배달' }[zone()];
};

function saveDraft() {
  const f = form.elements;
  store.set(DRAFT, {
    state, pack: f.pack.value, method: f.method.value,
    postcode: f.postcode.value, address: f.address.value, addressDetail: f.addressDetail.value,
    name: f.name.value, phone: f.phone.value, payer: f.payer.value
  });
}

function loadDraft() {
  const d = store.get(DRAFT);
  if (!d) return;
  state = { ...fresh(), ...d.state };
  if (!state.timePicked) state.time = ''; // 예전에 저장된 기본값(오후 6:00)은 고른 것으로 치지 않는다
  const f = form.elements;
  f.pack.value = d.pack;
  f.method.value = d.method;
  for (const k of ['postcode', 'address', 'addressDetail', 'name', 'phone', 'payer']) f[k].value = d[k] || '';
}

/* ── 화면 그리기 ── */
function rows(list) {
  return list.map(([k, v]) => `<div><dt>${k}</dt><dd>${escapeHtml(v)}</dd></div>`).join('');
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const whenText = () => `${shortDay(state.date)} (${weekday(state.date)}) ${state.time ? timeText(state.time) : '시간 선택 전'}`;
const addressText = (address, detail, glue = '\n') => [address, detail.trim()].filter(Boolean).join(glue);

let datesHtml = '';
function renderDates() {
  const first = earliest();
  if (state.date < first) {
    state.date = first;
    state.dateMoved = true; // 고른 날짜가 지나 버렸다는 것을 주문 전에 알려 준다
  }
  const days = [0, 1, 2].map((n) => addDays(first, n));
  const other = !days.includes(state.date);
  const button = (iso, top, bottom, on) =>
    `<button type="button" class="date" data-date="${iso}" aria-pressed="${on}">${top}<small>${bottom}</small></button>`;
  const html = days.map((iso) => button(iso, shortDay(iso), weekday(iso), iso === state.date)).join('') +
    (other
      ? button('', shortDay(state.date), weekday(state.date), true)
      : button('', '다른 날', desktop.matches ? '달력에서 고르기' : '달력', false));
  // 같으면 다시 그리지 않는다. 입력 칸을 벗어나며 버튼이 바뀌면 그 클릭이 사라진다.
  if (html !== datesHtml) { datesHtml = html; $('#dates').innerHTML = html; }
  $('#dateHelp').textContent = afterCutoff()
    ? '밤 9시가 지나서 모레부터 받을 수 있어요.'
    : '당일 주문은 안 돼요. 내일 받으려면 오늘 밤 9시까지 주문해 주세요.';
}

// 자주 고르는 시간은 버튼으로, 나머지는 '다른 시간' 칸에 고른 값을 보여 준다. 처음에는 아무것도 고르지 않는다.
let otherHtml = '';
function renderTimes() {
  let quick = false;
  $$('#timeChips [data-time]').forEach((b) => {
    const on = b.dataset.time === state.time;
    quick = quick || on;
    b.setAttribute('aria-pressed', on);
  });
  const other = Boolean(state.time) && !quick;
  const [half, clock] = other ? timeText(state.time).split(' ') : [];
  const html = other ? `${clock}<small>${half}</small>` : '다른 시간<small>직접 고르기</small>';
  if (html !== otherHtml) { otherHtml = html; $('#timeBtn').innerHTML = html; }
  $('#timeBtn').setAttribute('aria-pressed', other);
}

function render() {
  const d = delivery();
  const word = d ? '배달' : '픽업';
  if (d && state.time && (state.time < '10:00' || state.time > '19:00')) state.time = '';
  renderDates();
  $('[data-datelabel]').textContent = `${word} 날짜`;
  $('#timeLabel').textContent = d ? '배달 시간 (오전 10시~오후 7시)' : '픽업 시간';
  renderTimes();
  $('#qty').textContent = state.quantity;
  $('#minus').disabled = state.quantity <= 1;

  const z = zone();
  $('#addressGroup').hidden = !d;
  $('#zoneHint').hidden = z !== '';
  $('#zoneFree').hidden = z !== 'free';
  $('#zoneCall').hidden = z !== 'call';
  $('#zoneOut').hidden = z !== 'out';

  const set = desktop.matches
    ? [['구성', `${state.quantity}세트, ${packName()}`]]
    : [['구성', `크리스마스 테이블 ${state.quantity}세트`], ['포장', packName()]];
  const list = [...set, [`${word} 날짜`, whenText()], ['받는 방법', methodName()]];
  const f = form.elements;
  if (d && f.address.value) list.push(['배달 주소', addressText(f.address.value, f.addressDetail.value)]);
  if (!desktop.matches) list.push(['총 금액', won(total())]);
  $('#summaryRows').innerHTML = rows(list);
  $('#privacyText').textContent = `이름, 휴대폰 번호, ${d ? '배달 주소, ' : ''}입금자 이름을 주문 확인과 연락에만 써요.`;
  $$('[data-total]').forEach((el) => { el.textContent = won(total()); });
  renderButtons();
}

const packName = () => (form.elements.pack.value === 'gift' ? '포장박스' : '일반박스');

function renderButtons() {
  const view = document.body.dataset.view;
  const step = document.body.dataset.step;
  const blocked = delivery() && zone() === 'out';
  const bar = $('#barButton');
  const done = view === 'done' ? store.get(DONE) : null;
  const sliding = view === 'order' && step === 'info';
  bar.hidden = sliding;
  slide.hidden = !sliding;
  $('#dockReminder').hidden = !sliding;
  $('#ig').hidden = sliding || view === 'done';

  let [label, price, action, icon] = ['총 금액', total(), '다음', 'arrow'];
  if (done) [label, price, action, icon] = ['보내실 금액', done.total, ...(done.copied ? ['복사했어요', 'check'] : ['계좌번호 복사', 'copy'])];
  $('#barLabel').textContent = label;
  $('#barTotal').textContent = won(price);
  $('#barAction').textContent = action;
  bar.querySelectorAll('svg').forEach((svg) => svg.toggleAttribute('hidden', svg.dataset.icon !== icon));
  bar.disabled = view === 'order' && blocked;

  knob.disabled = sending || blocked;
  slide.classList.toggle('sent', sending);
  slide.classList.toggle('disabled', blocked);
  $$('.slide-label').forEach((el) => { el.textContent = sending ? '보내는 중' : '밀어서 주문하기'; });
  if (!drag) setSlide(sending ? 1 : 0);

  const submit = $('[data-submit]');
  submit.textContent = sending ? '보내는 중' : '주문하기';
  submit.disabled = sending || blocked;
}

/* ── 밀어서 주문하기 ── */
const slide = $('#slide');
const knob = $('#knob');
let drag = null;
const setSlide = (p) => slide.style.setProperty('--p', p);
function confirmSlide() {
  setSlide(1);
  form.requestSubmit();
  if (!sending) setSlide(0); // 빈 칸이 있으면 손잡이를 되돌린다
}
function nudge() {
  slide.classList.remove('nudge');
  void slide.offsetWidth;
  slide.classList.add('nudge');
}
knob.addEventListener('pointerdown', (e) => {
  if (knob.disabled || e.button) return;
  drag = { id: e.pointerId, x: e.clientX, travel: slide.clientWidth - 70, p: 0 };
  knob.setPointerCapture(e.pointerId);
  slide.classList.remove('nudge');
  slide.classList.add('dragging');
});
knob.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  drag.p = Math.min(1, Math.max(0, (e.clientX - drag.x) / drag.travel));
  setSlide(drag.p);
});
function endDrag(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const { p } = drag;
  drag = null;
  slide.classList.remove('dragging');
  if (e.type === 'pointerup' && p >= 0.9) return confirmSlide();
  setSlide(0);
  if (e.type === 'pointerup' && p < 0.05) nudge();
}
knob.addEventListener('pointerup', endDrag);
knob.addEventListener('pointercancel', endDrag);
// 키보드(Enter, Space)로 누르면 detail 이 0 이다. 손가락으로 톡 누른 것은 밀기로 치지 않는다.
knob.addEventListener('click', (e) => { if (e.detail === 0 && !sending) confirmSlide(); });
slide.addEventListener('click', (e) => { if (e.target !== knob && !knob.disabled && !knob.contains(e.target)) nudge(); });
new ResizeObserver(() => document.documentElement.style.setProperty('--dock', `${$('#dock').offsetHeight}px`)).observe($('#dock'));

/* ── 화면 이동 ── */
function show(route) {
  let view = 'intro';
  let step = 'options';
  const done = store.get(DONE);
  if (route === '#done' && done) view = 'done';
  else if (route === '#order' || route === '#info') view = 'order';
  if (view === 'order' && route === '#info' && (state.passedOptions || desktop.matches)) step = 'info';

  if (view === 'order') record('주문하기');
  else if (view === 'intro' && document.body.dataset.view === 'order') recordOptions();
  document.body.dataset.view = view;
  document.body.dataset.step = step;
  $('#intro').hidden = view !== 'intro';
  $('#order').hidden = view !== 'order';
  $('#done').hidden = view !== 'done';
  $('#stepTitle').textContent = step === 'info' ? '주문 정보' : '옵션 선택';
  $('#stepCount').textContent = step === 'info' ? '2 / 3' : '1 / 3';
  if (view === 'done') renderDone(done);
  render();
}

function go(route) {
  history.pushState({ inside: true }, '', route || location.pathname + location.search);
  show(route);
  scrollTo(0, 0);
}

function back() {
  if (history.state && history.state.inside) history.back();
  else go(document.body.dataset.step === 'info' ? '#order' : '');
}

addEventListener('popstate', () => {
  $$('dialog[open]').forEach((d) => d.close());
  show(location.hash);
});

$$('[data-start]').forEach((b) => b.addEventListener('click', () => go('#order')));
$$('[data-home]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); go(''); }));
$('#back').addEventListener('click', back);
$('#barButton').addEventListener('click', () => {
  if (document.body.dataset.view === 'done') return copyAccount();
  if (document.body.dataset.view === 'intro') return go('#order');
  if (document.body.dataset.step === 'options') {
    if (!report(checkOptions())) return;
    state.passedOptions = true;
    saveDraft();
    return go('#info');
  }
});

/* ── 입력 확인 ── */
function checkOptions() {
  const f = form.elements;
  const list = [];
  if (!state.time) list.push([f.timeBtn, `${delivery() ? '배달' : '픽업'} 시간을 선택해 주세요`]);
  if (!delivery()) return list;
  if (!f.address.value) list.push([f.postcode, '주소 검색을 눌러 배달 주소를 넣어 주세요']);
  else if (zone() === 'out') list.push([f.postcode, '서울 밖은 배달하지 않아요. 매장 픽업을 선택해 주세요']);
  else if (!f.addressDetail.value.trim()) list.push([f.addressDetail, '상세주소를 적어 주세요']);
  return list;
}

function checkInfo() {
  const f = form.elements;
  const digits = f.phone.value.replace(/\D/g, '');
  const list = [];
  if (!f.name.value.trim()) list.push([f.name, '이름을 적어 주세요']);
  if (!digits) list.push([f.phone, '휴대폰 번호를 적어 주세요']);
  else if (!/^01[016789]\d{7,8}$/.test(digits)) list.push([f.phone, '휴대폰 번호를 확인해 주세요']);
  if (!f.payer.value.trim()) list.push([f.payer, '입금자 이름을 적어 주세요']);
  if (!f.agree.checked) list.push([f.agree, '개인정보 수집에 동의해 주세요']);
  return list;
}

function errorSlot(input) {
  if (input.name === 'agree') return [input.closest('.agree'), input.closest('.agree').querySelector('.error')];
  if (input.name === 'postcode' || input.name === 'addressDetail') return [input.closest('.field'), $('#addressError')];
  return [input.closest('.field'), input.closest('.field').querySelector('.error')];
}

function clearError(input) {
  const [box, message] = errorSlot(input);
  box.classList.remove('invalid');
  message.hidden = true;
  input.classList.remove('invalid-first');
  input.removeAttribute('aria-invalid');
}

function clearErrors() {
  ['timeBtn', 'postcode', 'addressDetail', 'name', 'phone', 'payer', 'agree'].forEach((n) => clearError(form.elements[n]));
}

/* 문제를 모두 표시하고 첫 번째 칸으로 이동한다. 문제가 없으면 true. */
function report(problems) {
  clearErrors();
  problems.forEach(([input, text]) => {
    const [box, message] = errorSlot(input);
    box.classList.add('invalid');
    message.textContent = text;
    message.hidden = false;
    input.setAttribute('aria-invalid', 'true');
  });
  if (!problems.length) return true;
  record('막힘', problems.map(([, text]) => text).join(', '));
  const input = problems[0][0];
  if (input.name !== 'agree') input.classList.add('invalid-first');
  input.scrollIntoView({ block: 'center' });
  if (!input.readOnly) input.focus({ preventScroll: true });
  return false;
}

/* ── 선택과 입력 ── */
form.addEventListener('change', (e) => {
  if (e.target.name === 'method') clearError(form.elements.timeBtn); // '픽업/배달 시간' 문구가 어긋나지 않게
  clearFailure();
  render();
  saveDraft();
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
  if (['name', 'phone', 'payer', 'addressDetail', 'agree'].includes(t.name)) clearError(t);
  if (t.name === 'addressDetail') render();
  if (['name', 'phone', 'payer'].includes(t.name)) { record('정보 입력'); recordOptions(); }
  saveDraft();
});
form.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); e.target.blur(); }
});

$('#minus').addEventListener('click', () => { state.quantity = Math.max(1, state.quantity - 1); render(); saveDraft(); });
$('#plus').addEventListener('click', () => { state.quantity = Math.min(999, state.quantity + 1); render(); saveDraft(); });
$('#dates').addEventListener('click', (e) => {
  const b = e.target.closest('.date');
  if (!b) return;
  if (!b.dataset.date) return openCalendar();
  state.date = b.dataset.date;
  state.dateMoved = false;
  render();
  saveDraft();
});

/* ── 팝업 ── */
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
  month = state.date.slice(0, 7);
  renderCalendar();
  $('#calendar').showModal();
}
function renderCalendar() {
  const first = earliest();
  const [y, m] = month.split('-').map(Number);
  const start = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const length = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let html = '<span></span>'.repeat(start);
  for (let d = 1; d <= length; d++) {
    const iso = `${month}-${String(d).padStart(2, '0')}`;
    html += `<button type="button" data-date="${iso}" aria-pressed="${iso === state.date}" ${iso < first ? 'disabled' : ''}>${d}</button>`;
  }
  $('#days').innerHTML = html;
  $('#monthName').textContent = `${y}년 ${m}월`;
  $('#prevMonth').disabled = month <= first.slice(0, 7);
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
  state.date = b.dataset.date;
  state.dateMoved = false;
  $('#calendar').close();
  render();
  saveDraft();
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
function setTime(time) {
  state.time = time;
  state.timePicked = true;
  clearError(form.elements.timeBtn);
  render();
  saveDraft();
}
function chooseTime() {
  const { time } = wheel.children[wheelRow()].dataset; // 창을 닫으면 돌린 위치가 0 이 되므로 먼저 읽는다
  $('#times').close();
  setTime(time);
}
$$('#timeChips [data-time]').forEach((b) => b.addEventListener('click', () => setTime(b.dataset.time)));
$('#timeBtn').addEventListener('click', () => {
  const d = delivery();
  // 0:00 부터 센 30분 칸. 배달은 10:00~19:00, 픽업은 하루 종일.
  const [first, last] = d ? [20, 38] : [0, 47];
  const times = Array.from({ length: last - first + 1 }, (_, i) => halfHour(first + i));
  $('#timeTitle').textContent = d ? '배달 시간 고르기' : '픽업 시간 고르기';
  wheel.innerHTML = times.map((t, i) => `<div role="option" id="time-${i}" data-time="${t}">${timeText(t)}</div>`).join('');
  $('#times').showModal();
  moveWheel(times.indexOf(state.time || '18:00'), 'instant'); // 시작 위치일 뿐, '선택'을 눌러야 정해진다
  wheel.focus({ preventScroll: true });
});
wheel.addEventListener('scroll', () => markWheel(wheelRow()), { passive: true });
wheel.addEventListener('click', (e) => {
  const i = [...wheel.children].indexOf(e.target.closest('[role="option"]'));
  if (i >= 0) moveWheel(i, 'auto');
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
      oncomplete: (data) => {
        const f = form.elements;
        f.postcode.value = data.zonecode;
        f.address.value = data.roadAddress || data.autoRoadAddress || data.address;
        state.sido = data.sido;
        state.sigungu = data.sigungu;
        $('#search').close();
        clearError(f.postcode);
        render();
        saveDraft();
        if (zone() !== 'out') f.addressDetail.focus({ preventScroll: true });
        else record('막힘', '서울 밖 주소');
      }
    }).embed(box);
  } catch {
    box.textContent = '주소 검색을 열지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요. 계속 안 되면 010-7478-8829로 전화해 주세요.';
  }
}
$('#searchBtn').addEventListener('click', openSearch);
$$('[data-search]').forEach((el) => el.addEventListener('click', openSearch));

/* ── 주문 보내기 ── */
function showFailure(text) {
  $$('.failure').forEach((el) => {
    el.innerHTML = `<strong>주문이 접수되지 않았어요</strong><span>${escapeHtml(text)}</span>`;
    el.hidden = false;
  });
  const visible = $$('.failure').find((el) => el.offsetParent);
  if (visible) visible.scrollIntoView({ block: 'center' });
}
function clearFailure() {
  $$('.failure').forEach((el) => { el.hidden = true; });
}

function newId() {
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function payload() {
  const f = form.elements;
  const order = {
    pack: f.pack.value, quantity: state.quantity, method: f.method.value,
    date: state.date, time: state.time,
    name: f.name.value.trim(), phone: f.phone.value, payer: f.payer.value.trim(),
    agree: f.agree.checked, website: f.hp_field.value
  };
  if (delivery()) {
    Object.assign(order, {
      postcode: f.postcode.value, sido: state.sido, sigungu: state.sigungu,
      address: f.address.value, addressDetail: f.addressDetail.value.trim()
    });
  }
  return order;
}

const retry = () => (desktop.matches ? '주문하기를 다시 눌러 주세요' : '다시 밀어주세요');

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (sending) return;
  clearFailure();

  const options = checkOptions();
  if (desktop.matches) {
    if (!report([...options, ...checkInfo()])) return;
  } else if (options.length) {
    go('#order');
    return void report(options);
  } else if (!report(checkInfo())) {
    return;
  }

  render();
  if (state.dateMoved) {
    state.dateMoved = false;
    saveDraft();
    return showFailure(`받는 날짜가 바뀌었어요. 날짜를 확인하고 ${retry()}.`);
  }

  recordOptions();
  const order = payload();
  // 같은 내용을 다시 보내면 같은 번호를 써서, 시트에 두 줄이 생기지 않게 한다.
  const key = JSON.stringify(order);
  if (key !== requestKey) { requestKey = key; requestId = newId() + variantTag; }
  order.requestId = requestId;

  sending = true;
  renderButtons();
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
      showFailure(`${out.message || ''} 계속 안 되면 010-7478-8829로 전화해 주세요.`.trim());
      return;
    }
    finish(out, order);
  } catch {
    record('막힘', '주문 전송 실패');
    showFailure(`적어 주신 내용은 그대로 있어요. ${retry()}. 계속 안 되면 010-7478-8829로 전화해 주세요.`);
  } finally {
    clearTimeout(timer);
    sending = false;
    renderButtons();
  }
});

function finish(out, order) {
  record('주문 완료');
  store.set(DONE, {
    orderNo: out.orderNo, total: out.total, quantity: order.quantity, pack: packName(),
    delivery: order.method === 'delivery', when: whenText(), method: methodName(),
    address: order.address || '', addressDetail: order.addressDetail || ''
  });
  store.remove(DRAFT);
  form.reset();
  state = fresh();
  requestKey = '';
  history.replaceState({ inside: true }, '', '#done');
  show('#done');
  scrollTo(0, 0);
  $('#doneTitle').focus({ preventScroll: true });
}

function renderDone(done) {
  $('#doneTotal').textContent = won(done.total);
  $('#copyTotal').textContent = won(done.total);
  const list = [['구성', `${done.quantity}세트, ${done.pack}`], [`${done.delivery ? '배달' : '픽업'} 날짜`, done.when]];
  if (done.delivery) list.push(['받는 방법', done.method], ['배달 주소', addressText(done.address, done.addressDetail, desktop.matches ? ', ' : '\n')]);
  else list.push(['픽업 장소', CONFIG.pickupPlace]);
  $('#doneRows').innerHTML = rows(list);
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
  record('계좌 복사');
  const done = store.get(DONE);
  if (ok && !desktop.matches && done && !done.copied) {
    done.copied = true; // 휴대폰에서는 알림 대신 하단 버튼이 '복사했어요'로 바뀐다
    store.set(DONE, done);
    return renderButtons();
  }
  toast(ok ? '계좌번호를 복사했어요' : '계좌번호를 길게 눌러 복사해 주세요');
}
$('#copy').addEventListener('click', copyAccount);

document.addEventListener('click', (e) => {
  const call = e.target.closest('a[href^="tel:"]');
  if (!call) return;
  const where = call.classList.contains('call-intro') ? '첫 화면 문의'
    : document.body.dataset.view === 'done' ? '주문 문의' : '배달 상담';
  record('전화', where);
});

/* ── 캐러셀 ── */
const track = $('#track');
const slides = [...track.children];
const step = () => slides[1].offsetLeft - slides[0].offsetLeft;
const current = () => {
  if (track.scrollLeft >= track.scrollWidth - track.clientWidth - 2) return slides.length - 1;
  return Math.round(track.scrollLeft / step());
};
$('#dots').innerHTML = slides.map((_, i) =>
  `<button type="button" aria-label="${i + 1}번째 사진"><img src="img/dot-2.svg" alt=""></button>`).join('');
const dots = $$('#dots button');
function renderCarousel() {
  if (!track.clientWidth) return;
  const i = current();
  dots.forEach((b, n) => {
    b.firstChild.src = n === i ? 'img/dot-1.svg' : 'img/dot-2.svg';
    b.setAttribute('aria-current', n === i);
  });
  $('#prev').disabled = track.scrollLeft <= 2;
  $('#next').disabled = track.scrollLeft >= track.scrollWidth - track.clientWidth - 2;
}
dots.forEach((b, i) => b.addEventListener('click', () => track.scrollTo({ left: i * step() })));
$('#prev').addEventListener('click', () => track.scrollBy({ left: -step() }));
$('#next').addEventListener('click', () => track.scrollBy({ left: step() }));
track.addEventListener('scroll', renderCarousel, { passive: true });

/* ── 시작 ── */
desktop.addEventListener('change', () => { show(location.hash); renderCarousel(); });
// 화면을 켜 둔 채 밤 9시가 지나면 날짜를 다시 계산한다.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return render();
  if (document.body.dataset.view === 'order') recordOptions(); // 주문을 끝내지 않고 나갈 때 고른 옵션
});

loadDraft();
record('첫 화면');
show(location.hash);
renderCarousel();
addEventListener('load', renderCarousel);
