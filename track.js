'use strict';

/* 화면 이용 기록. 이름·연락처·주소·입력한 글은 담지 않는다.
   기록은 모아서 보내며, 실패해도 주문에는 영향이 없다. 이름과 속성은 apps-script/Code.gs 의 허용 목록과 같아야 한다. */
window.BT = (() => {
  const IDLE = 30 * 60 * 1000;
  const TICK = 250;
  const params = new URLSearchParams(location.search);
  const clean = (value) => String(value || '').replace(/[^\w.-]/g, '').slice(0, 40);
  const newId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const read = (area, key) => { try { return JSON.parse(window[area].getItem(key)); } catch { return null; } };
  const write = (area, key, value) => { try { window[area].setItem(key, JSON.stringify(value)); } catch { /* 저장이 막힌 브라우저 */ } };

  const host = location.hostname;
  // 손님용 주소가 아니면(내 컴퓨터, 미리보기 주소) 시험으로 본다.
  const preview = ['localhost', '127.0.0.1', '[::1]'].includes(host) || host.endsWith('.brixtree.pages.dev');
  const test = preview || params.getAll('from').includes('test');
  const debug = params.has('debug');
  const variant = window.BT_VARIANT || (params.has('b') ? 'B' : 'A');
  const experiment = window.BT_EXPERIMENT || '';
  const ua = navigator.userAgent;
  const width = innerWidth;

  const context = {
    variant,
    experiment,
    from: test ? 'test' : clean(params.get('from')).slice(0, 20),
    source: clean(params.get('utm_source')),
    medium: clean(params.get('utm_medium')),
    campaign: clean(params.get('utm_campaign') || params.get('campaign_id')),
    ad: clean(params.get('utm_content') || params.get('ad_id')),
    device: /Android|iPhone|iPad|iPod|Mobile/i.test(ua) ? '휴대폰' : 'PC',
    viewport: width < 360 ? '~359' : width < 375 ? '360' : width < 390 ? '375' : width < 430 ? '390' : width < 600 ? '430' : width < 1024 ? '600' : '1024',
    inapp: /Instagram/i.test(ua) ? 'instagram' : /KAKAOTALK/i.test(ua) ? 'kakao' : /daangn|karrot|TowneersApp/i.test(ua) ? 'daangn' : /NAVER\(/i.test(ua) ? 'naver' : ''
  };

  /* 방문(세션): 30분 동안 아무 일이 없으면 새 방문. 다른 광고 링크로 다시 들어와도 새 방문. */
  const key = [variant, context.from, context.source, context.medium, context.campaign, context.ad, experiment].join('|');
  let session = read('localStorage', 'bt-session') || read('sessionStorage', 'bt-session');
  if (!session || Date.now() - session.last > IDLE || (location.search && session.key !== key)) {
    session = { id: newId(), key, last: Date.now(), start: Date.now() };
  }
  const saveSession = () => {
    session.last = Date.now();
    write('localStorage', 'bt-session', session);
    write('sessionStorage', 'bt-session', session);
  };
  saveSession();

  const pageViewId = newId();
  const started = performance.now();
  const queue = [];
  const sent = new Set();
  let endpoint = '';
  let version = '';
  let page = 'intro';
  let timer = 0;

  const active = () => !test || Boolean(window.__stub); // __stub 는 preview/ 사본에만 있다

  function ev(name, props = {}) {
    const item = { e: name, id: newId(), t: new Date().toISOString(), ms: Math.round(performance.now() - started), page, p: props };
    if (debug) { console.log('[bt]', name, props); (window.__events = window.__events || []).push(item); }
    saveSession();
    if (!active()) return;
    queue.push(item);
    if (!timer) timer = setTimeout(flush, 4000);
  }
  function once(onceKey, name, props) {
    if (sent.has(onceKey)) return false;
    sent.add(onceKey);
    ev(name, props);
    return true;
  }
  function flush(leaving) {
    clearTimeout(timer);
    timer = 0;
    while (queue.length && endpoint) {
      const body = JSON.stringify({
        type: 'visit', action: 'events', visitId: session.id, pageViewId, version,
        ...context, events: queue.splice(0, 20)
      });
      try {
        if (leaving === true && navigator.sendBeacon && navigator.sendBeacon(endpoint, body)) continue;
        fetch(endpoint, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body }).catch(() => {});
      } catch { /* 기록은 버려도 된다 */ }
    }
  }

  /* ── 지금까지 본 것 (하단 버튼 클릭과 이탈 기록에 붙인다) ── */
  const seen = { section: '', button: '', step: 'pdp', scroll: 0, cta: false, contents: false, store: false, reviews: false, naver: false, instagram: false, time: false, ordered: false };
  const images = new Set([1]);
  const reviews = new Set();
  const snapshot = () => ({
    last_section: seen.section, scroll_depth: seen.scroll, images_seen: images.size,
    contents_seen: seen.contents, store_seen: seen.store, reviews_seen: seen.reviews, review_count: reviews.size,
    naver_out: seen.naver, instagram_out: seen.instagram
  });

  /* ── 화면에 실제로 보였는지: 0.25초마다 확인한다. 프로그램이 움직인 스크롤 중에는 세지 않는다. ── */
  const watches = [];
  let auto = false;
  let autoY = 0;
  let still = 0;
  let moved = false;
  let byButton = false; // 버튼으로 이동한 뒤 손님이 직접 움직이기 전
  function autoScroll() {
    auto = true;
    autoY = scrollY;
    still = 0;
    moved = false;
    byButton = true;
  }
  // 손님이 직접 만지면 그때부터는 손님의 스크롤이다.
  ['touchstart', 'wheel', 'keydown'].forEach((type) => addEventListener(type, (e) => { if (type !== 'keydown' || e.key !== 'Enter') auto = byButton = false; }, { passive: true }));
  // 자동 이동은 움직이다가 0.5초 멈추면 끝난 것으로 본다. 늦게 시작하는 기기가 있어, 안 움직이면 3초까지 기다린다.
  function settle() {
    if (scrollY === autoY) still += 1;
    else { still = 0; moved = true; }
    autoY = scrollY;
    if ((moved && still >= 2) || still >= 12) auto = false;
  }

  function ratioOf(w) {
    const r = w.el.getBoundingClientRect();
    if (!r.width || !r.height) return 0;
    const dock = document.getElementById('dock');
    const fixed = dock && !w.el.closest('#dock') && getComputedStyle(dock).position === 'fixed' ? dock.offsetHeight : 0;
    let left = 0, right = innerWidth, top = 0, bottom = innerHeight - fixed;
    if (w.clip) {
      const c = w.clip.getBoundingClientRect();
      left = Math.max(left, c.left); right = Math.min(right, c.right);
    }
    const h = Math.max(0, Math.min(r.bottom, w.el.closest('#dock') ? innerHeight : bottom) - Math.max(r.top, top));
    const x = Math.max(0, Math.min(r.right, right) - Math.max(r.left, left));
    return (h / Math.min(r.height, bottom)) * (x / Math.min(r.width, innerWidth));
  }
  function watch(el, options) {
    if (el) watches.push({ el, ratio: 0.5, min: 1000, run: 0, total: 0, reported: 0, viewed: false, on: false, ...options });
  }
  let lastTick = performance.now();
  function tick() {
    const now = performance.now();
    const dt = Math.min(now - lastTick, TICK * 2);
    lastTick = now;
    if (document.hidden) return;
    if (auto) return settle();
    const dialog = document.querySelector('dialog[open]');
    watches.forEach((w) => {
      const on = (!dialog || dialog.contains(w.el)) && ratioOf(w) >= w.ratio;
      if (on) {
        w.run += dt;
        w.total += dt;
        if (w.section) seen.section = w.section;
        if (!w.viewed && w.run >= w.min) { w.viewed = true; if (w.view) w.view(); }
      } else {
        if (w.on && w.viewed && w.exit) w.exit(Math.round(w.total));
        w.run = 0;
      }
      w.on = on;
    });
  }
  setInterval(tick, TICK);
  // 머문 시간은 누적값으로 보낸다. 모을 때는 같은 방문·항목의 가장 큰 값을 쓴다.
  function engagement() {
    watches.forEach((w) => {
      if (!w.engage || w.total < 1000 || w.total - w.reported < 500) return;
      w.reported = w.total;
      w.engage(Math.round(w.total));
    });
  }

  /* ── 외부로 나갔다가 돌아온 경우 ── */
  let away = null;
  function external(destination, placement) {
    away = { destination, placement, at: Date.now(), left: false };
  }
  function comeBack() {
    if (!away || !away.left) return;
    const gone = Date.now() - away.at;
    if (gone < IDLE) ev('external_link_return', { external_destination: away.destination, placement: away.placement, return_duration_ms: gone });
    away = null;
  }

  let activeMs = 0;
  let visibleSince = document.hidden ? 0 : performance.now();
  function leave() {
    if (away) away.left = true;
    if (!visibleSince) return;
    activeMs += performance.now() - visibleSince;
    visibleSince = 0;
    engagement();
    ev('session_summary', {
      ...snapshot(), last_button: seen.button, last_step: seen.step, active_ms: Math.round(activeMs),
      cta_clicked: seen.cta, time_selected: seen.time, ordered: seen.ordered
    });
    flush(true);
  }
  function back() {
    visibleSince = visibleSince || performance.now();
    lastTick = performance.now();
    saveSession();
    comeBack();
  }
  document.addEventListener('visibilitychange', () => (document.hidden ? leave() : back()));
  addEventListener('pagehide', () => { ev('page_exit', { last_section: seen.section, last_step: seen.step }); leave(); flush(true); });
  addEventListener('pageshow', (e) => { if (e.persisted) back(); });

  return {
    test, preview, debug, context, seen, images, reviews, newId, pageViewId,
    get sessionId() { return session.id; },
    init(config) { endpoint = config.endpoint; version = config.version; },
    page(name) { page = name; },
    ev, once, flush, watch, autoScroll, external, snapshot,
    get programmatic() { return auto; },
    get byButton() { return byButton; }
  };
})();
