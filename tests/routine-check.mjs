// 오늘의 흐름(평일 루틴) / 블록 배치 / 새벽 4시 자동 넘기기 동작 테스트
// 실행: PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers node tests/routine-check.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/npm-tools/node_modules/playwright']) {
  try { ({ chromium } = require(p)); break; } catch {}
}
if (!chromium) { console.error('playwright not found'); process.exit(1); }

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
let n = 0;
let browser;
try { browser = await chromium.launch(); } catch { browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }); }

// 기준 날짜: 2026-12-01(화)  /  12-02(수)  /  12-05(토)
const at = (date, hm) => `${date}T${hm}:00+09:00`;

async function fresh(initial, now) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 900 }, timezoneId: 'Asia/Seoul' });
  const page = await ctx.newPage();
  await page.clock.setFixedTime(new Date(now));
  const state = { data: initial || { todos: [], history: {}, rules: {} }, saves: 0 };
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/todos') {
      if (route.request().method() === 'POST') { state.data = JSON.parse(route.request().postData()); state.saves++; return route.fulfill({ json: { ok: true } }); }
      return route.fulfill({ json: state.data });
    }
    if (url.hostname === 'localhost' && url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: html });
    return route.abort();
  });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('http://localhost/');
  await page.waitForSelector('#addInput');
  await page.waitForTimeout(450);
  return { page, state, errors, ctx };
}
const settle = page => page.waitForTimeout(450);
const ok = async (name, now, fn, initial) => {
  const t = await fresh(initial, now);
  try { await fn(t); } finally { assert.deepEqual(t.errors, [], 'page errors'); await t.ctx.close(); }
  n++; console.log('ok', n, name);
};
const td = (id, text, date, extra = {}) => ({ id, text, date, slot: 'before', createdAt: 1, ...extra });
const lines = async page => page.$$eval('#routineCard .rt-line', els => els.map(e => ({
  cls: e.className.replace('rt-line ', ''), time: e.querySelector('.rt-time').textContent, name: e.querySelector('.rt-name').textContent
})));

await ok('11:30 → 지난 줄(기상) · 지금(골든타임) · 다음(출근·수업) 세 줄', at('2026-12-01', '11:30'), async ({ page }) => {
  const l = await lines(page);
  assert.deepEqual(l.map(x => x.cls), ['prev', 'cur', 'next']);
  assert.deepEqual(l.map(x => x.name), ['기상·아침 식사', '골든타임', '출근·수업']);
  assert.equal(await page.locator('.rt-line.cur .rt-now').textContent(), '지금');
  assert.equal(await page.locator('.rt-line.cur .rt-place').count(), 1);   // 골든타임엔 배치 버튼
  assert.equal(await page.locator('.rt-line.prev .rt-place, .rt-line.next .rt-place').count(), 0);
});

await ok('23:40 → 집안일 · 자유시간(지금, 메뉴 칩 4개 + 추가) · 세수·양치', at('2026-12-01', '23:40'), async ({ page }) => {
  const l = await lines(page);
  assert.deepEqual(l.map(x => x.name), ['집안일', '자유시간', '세수·양치']);
  assert.equal(await page.locator('.rt-line.cur .rt-chip:not(.add)').count(), 4);
  assert.equal(await page.locator('.rt-line.cur .rt-chip.add').count(), 1);
});

await ok('00:30(수 새벽)은 아직 화요일 하루: 자유시간이 지금, 출근 전 블록으로 안 넘어감', at('2026-12-02', '00:30'), async ({ page }) => {
  const l = await lines(page);
  assert.deepEqual(l.map(x => x.name), ['집안일', '자유시간', '세수·양치']);
  assert.equal(l[1].cls, 'cur');
});

await ok('01:10 → 마지막 블록(침대)이 지금, 다음 줄 없음', at('2026-12-02', '01:10'), async ({ page }) => {
  const l = await lines(page);
  assert.deepEqual(l.map(x => x.cls), ['prev', 'cur']);
  assert.equal(l[1].name, '침대·오디오북');
});

await ok('05:00 (기상 전) → 지금 줄 없이 첫 두 블록만 다음으로', at('2026-12-02', '05:00'), async ({ page }) => {
  const l = await lines(page);
  assert.deepEqual(l.map(x => x.cls), ['next', 'next']);
  assert.deepEqual(l.map(x => x.name), ['기상·아침 식사', '골든타임']);
});

await ok('토요일엔 루틴을 쉬는 날 문구만', at('2026-12-05', '11:30'), async ({ page }) => {
  assert.equal(await page.locator('#routineCard .rt-line').count(), 0);
  assert.match(await page.locator('#routineCard .rt-rest').textContent(), /쉬는 날/);
});

await ok('루틴 데이터 없는 옛 저장본도 기본 루틴으로 열리고, 열기만 해서는 저장하지 않음', at('2026-12-01', '11:30'), async ({ page, state }) => {
  assert.equal(await page.locator('#routineCard .rt-line').count(), 3);
  assert.equal(state.saves, 0);
}, { todos: [td('a', '아무거나', '2026-12-01')], history: {}, rules: {} });

await ok('배치: 버튼 → 오늘 목록에서 고르기 → 블록 아래에 보이고 block이 저장됨', at('2026-12-01', '11:30'), async ({ page, state }) => {
  await page.click('.rt-line.cur .rt-place');
  await page.waitForSelector('#rtSheet.show');
  assert.equal(await page.locator('#rtPickList .rt-pick').count(), 3);
  assert.equal(await page.locator('#rtPickOk').textContent(), '0개 배치하기');
  await page.click('#rtPickList .rt-pick[data-id="b"]');
  await page.click('#rtPickList .rt-pick[data-id="c"]');
  assert.equal(await page.locator('#rtPickOk').textContent(), '2개 배치하기');
  await page.click('#rtPickOk');
  await settle(page);
  assert.equal(await page.locator('#rtSheet.show').count(), 0);
  const placed = state.data.todos.filter(t => t.block === 'b-gold').map(t => t.id).sort();
  assert.deepEqual(placed, ['b', 'c']);
  assert.equal(await page.locator('.rt-line.cur .rt-item').count(), 2);
  // 원래 목록에도 블록 이름표가 붙어서 보임
  assert.equal(await page.locator('#item-b .blk-tag').textContent(), '골든타임');
}, { todos: [td('a', '가', '2026-12-01'), td('b', '나', '2026-12-01'), td('c', '다', '2026-12-01', { slot: 'after' })], history: {}, rules: {} });

await ok('배치: 목록은 검→파→빨 순서, 다시 열면 이미 배치한 건 체크돼 있고 해제하면 풀림', at('2026-12-01', '11:30'), async ({ page, state }) => {
  await page.click('.rt-line.cur .rt-place');
  const kinds = await page.$$eval('#rtPickList .rt-pick .t', els => els.map(e => e.className));
  assert.match(kinds[0], /k-one/); assert.match(kinds[1], /k-var/); assert.match(kinds[2], /k-fix/);
  assert.equal(await page.locator('#rtPickList .rt-pick.on').count(), 1);
  await page.click('#rtPickList .rt-pick.on');
  await page.click('#rtPickOk');
  await settle(page);
  assert.equal(state.data.todos.filter(t => t.block).length, 0);
  assert.equal(await page.locator('.rt-line.cur .rt-item').count(), 0);
}, { todos: [td('x', '빨강고정', '2026-12-01', { fixed: true }), td('y', '파랑주기', '2026-12-01', { isRecurringType: true }), td('z', '검정', '2026-12-01', { block: 'b-gold' })], history: {}, rules: {} });

await ok('배치: 내일 탭에서 내일 할일을 미리 배치', at('2026-12-01', '23:40'), async ({ page, state }) => {
  await page.click('.rt-line.cur .rt-place');
  // 오늘 탭엔 내일 할일이 없음
  assert.equal(await page.locator('#rtPickList .rt-pick').count(), 1);
  await page.click('#rtSheet .slot-btn[data-which="tomorrow"]');
  assert.equal(await page.locator('#rtPickList .rt-pick').count(), 1);
  assert.equal(await page.locator('#rtPickList .rt-pick .t').textContent(), '내일 첫 일');
  await page.click('#rtPickList .rt-pick');
  await page.click('#rtPickOk');
  await settle(page);
  const t = state.data.todos.find(x => x.id === 'tm');
  assert.equal(t.block, 'b-free');
  // 아직 내일 일이라 오늘 카드에는 안 보임
  assert.equal(await page.locator('.rt-line.cur .rt-item').count(), 0);
}, { todos: [td('t0', '오늘 일', '2026-12-01'), td('tm', '내일 첫 일', '2026-12-02')], history: {}, rules: {} });

await ok('카드에서 완료 체크: 할일이 사라지고 변동 주기 완료 기록이 쌓임', at('2026-12-01', '11:30'), async ({ page, state }) => {
  await page.click('.rt-line.cur .rt-item[data-id="v"] .check');
  await page.waitForTimeout(700);
  assert.equal(state.data.todos.some(t => t.id === 'v'), false);
  assert.equal(state.data.history['영양제'].length, 2);
  assert.equal(state.data.history['영양제'][1].date, '2026-12-01');
  assert.equal(await page.locator('.rt-line.cur .rt-item').count(), 0);
}, { todos: [td('v', '영양제', '2026-12-01', { isRecurringType: true, block: 'b-gold' })], history: { '영양제': [{ date: '2026-11-27', slot: 'before' }] }, rules: {} });

await ok('하루 지나면 자동으로 넘김: 어제 배치 할일 → 오늘 출근전, 배치 풀림, 안내 문구', at('2026-12-02', '11:30'), async ({ page, state }) => {
  const t = state.data.todos.find(x => x.id === 'old');
  assert.equal(t.date, '2026-12-02');
  assert.equal(t.slot, 'before');
  assert.equal('block' in t, false);
  assert.ok(state.saves >= 1);
  assert.equal(await page.locator('.rt-line.cur .rt-item').count(), 0);
  // 배치 안 한 어제 할일은 그대로 '놓친 할일'(1개)로 남고, 넘긴 할일은 거기 없음
  assert.equal(state.data.todos.find(x => x.id === 'plain').date, '2026-12-01');
  assert.equal(await page.locator('#overduePanel .overdue-item').count(), 1);
  assert.match(await page.locator('#overduePanel .overdue-text').textContent(), /배치 안 한 일/);
}, { todos: [td('old', '못한 일', '2026-12-01', { slot: 'after', block: 'b-free' }), td('plain', '배치 안 한 일', '2026-12-01')], history: {}, rules: {} });

await ok('새벽 4시 전에는 안 넘어감: 00:30에 어제(화) 배치 할일이 카드에 남고 놓친 할일 칸에도 안 뜸', at('2026-12-02', '00:30'), async ({ page, state }) => {
  const t = state.data.todos.find(x => x.id === 'keep');
  assert.equal(t.date, '2026-12-01');
  assert.equal(t.block, 'b-free');
  assert.equal(state.saves, 0);
  assert.equal(await page.locator('.rt-line.cur .rt-item').count(), 1);
  assert.equal(await page.locator('#overduePanel .overdue-item').count(), 0);
}, { todos: [td('keep', '자유시간에 할 일', '2026-12-01', { slot: 'after', block: 'b-free' })], history: {}, rules: {} });

await ok('새벽 4시가 지나면 넘어감: 04:30에 어제 배치 할일이 오늘로', at('2026-12-02', '04:30'), async ({ page, state }) => {
  const t = state.data.todos.find(x => x.id === 'keep');
  assert.equal(t.date, '2026-12-02');
  assert.equal('block' in t, false);
}, { todos: [td('keep', '자유시간에 할 일', '2026-12-01', { slot: 'after', block: 'b-free' })], history: {}, rules: {} });

await ok('며칠 앱을 안 열었어도 하루씩 쌓지 않고 오늘로 한 번에 모음 (주말이면 하루 칸)', at('2026-12-05', '12:00'), async ({ page, state }) => {
  const t = state.data.todos.find(x => x.id === 'w');
  assert.equal(t.date, '2026-12-05');
  assert.equal(t.slot, 'weekend');
  assert.equal('block' in t, false);
}, { todos: [td('w', '오래된 배치', '2026-12-01', { block: 'b-gold' })], history: {}, rules: {} });

await ok('이동 아이콘으로 다른 날로 옮기면 배치가 풀림', at('2026-12-01', '11:30'), async ({ page, state }) => {
  await page.selectOption('#item-m .act select', '2026-12-03|before');
  await settle(page);
  const t = state.data.todos.find(x => x.id === 'm');
  assert.equal(t.date, '2026-12-03');
  assert.equal('block' in t, false);
}, { todos: [td('m', '옮길 일', '2026-12-01', { block: 'b-gold' })], history: {}, rules: {} });

await ok('블록 수정: 전체 보기 연필 → 시간·이름·내용 고치기, 줄 순서도 시간순으로 바뀜', at('2026-12-01', '11:30'), async ({ page, state }) => {
  await page.click('#rtToggle');
  assert.equal(await page.locator('#routineCard .rt-row').count(), 8);
  await page.click('.rt-row[data-block="b-work"] .rt-pencil');
  await page.waitForSelector('#rtSheet.show');
  await page.fill('#rtbTime', '13:00');
  await page.fill('#rtbTitle', '출근 준비');
  await page.fill('#rtbNote', '샤워 포함');
  await page.click('#rtbSave');
  await settle(page);
  const b = state.data.routine.blocks.find(x => x.id === 'b-work');
  assert.equal(b.time, '13:00'); assert.equal(b.title, '출근 준비'); assert.equal(b.note, '샤워 포함');
  // 13:00 블록이 11:00 다음 줄로
  const l = await lines(page);
  assert.equal(l.find(x => x.cls === 'next').name, '출근 준비');
});

await ok('블록 추가·삭제: 삭제하면 배치된 할일은 남고 배치만 풀림, 빈 이름은 거절', at('2026-12-01', '11:30'), async ({ page, state }) => {
  await page.click('#rtToggle');
  await page.click('#routineCard .rt-btn:has-text("블록 추가")');
  await page.fill('#rtbTime', '12:00');
  await page.click('#rtbSave');
  assert.equal(await page.locator('#rtSheet.show').count(), 1);          // 이름이 비어 저장 안 됨
  await page.fill('#rtbTitle', '점심');
  await page.check('#rtbPlace');
  await page.click('#rtbSave');
  await settle(page);
  assert.ok(state.data.routine.blocks.some(b => b.title === '점심' && b.time === '12:00' && b.place === true));
  // 골든타임 삭제
  page.once('dialog', d => d.accept());
  await page.click('.rt-row[data-block="b-gold"] .rt-pencil');
  await page.click('#rtSheet .btn:has-text("삭제")');
  await settle(page);
  assert.equal(state.data.routine.blocks.some(b => b.id === 'b-gold'), false);
  const t = state.data.todos.find(x => x.id === 'g');
  assert.ok(t); assert.equal('block' in t, false);
}, { todos: [td('g', '골든 일', '2026-12-01', { block: 'b-gold' })], history: {}, rules: {} });

await ok('빈 시간 메뉴: 아이콘·이름으로 항목 추가, 이름 비우면 저장 때 빠짐, 삭제', at('2026-12-01', '23:40'), async ({ page, state }) => {
  await page.click('.rt-line.cur .rt-chip.add');
  await page.waitForSelector('#rtSheet.show');
  assert.equal(await page.locator('#rtMenuList .rt-mrow').count(), 5);   // 기본 4 + 새 줄
  await page.locator('#rtMenuList .rt-mrow').nth(4).locator('select').selectOption('🌿');
  await page.locator('#rtMenuList .rt-mrow').nth(4).locator('input').fill('산책');
  await page.click('#rtMenuAdd');                                            // 빈 줄 하나 더 (저장 때 빠짐)
  await page.locator('#rtMenuList .rt-mrow').nth(0).locator('button').click();   // 첫 항목 삭제
  await page.click('#rtMenuSave');
  await settle(page);
  const m = state.data.routine.menu;
  assert.deepEqual(m.map(x => x.label), ['퍼즐', '15분 정리', '연락', '산책']);
  assert.equal(m[3].icon, '🌿');
  assert.match(await page.locator('.rt-line.cur .rt-chips').textContent(), /🌿 산책/);
});

await ok('루틴을 쓰는 요일 토글(화요일 끄면 쉬는 날) + 3대 원칙 수정·삭제', at('2026-12-01', '11:30'), async ({ page, state }) => {
  await page.click('#rtToggle');
  await page.click('.rt-full .wd button[data-d="2"]');
  await settle(page);
  assert.equal(state.data.routine.days.includes(2), false);
  assert.match(await page.locator('#routineCard .rt-rest').textContent(), /쉬는 날/);
  // 원칙 수정
  const r = page.locator('.rt-rule').first();
  await r.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.type('아침에 가계부');
  await page.keyboard.press('Enter');
  await settle(page);
  assert.equal(state.data.routine.rules[0], '아침에 가계부');
  // 비우면 삭제
  const before = state.data.routine.rules.length;
  const r2 = page.locator('.rt-rule').first();
  await r2.click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  await settle(page);
  assert.equal(state.data.routine.rules.length, before - 1);
});

await ok('배치는 변동 주기·고정 기능과 섞이지 않음: 고정 주기 완료 시 기존 재생성 그대로', at('2026-12-01', '11:30'), async ({ page, state }) => {
  await page.click('.rt-line.cur .rt-item[data-id="f"] .check');
  await page.waitForTimeout(700);
  const next = state.data.todos.filter(t => t.fixed && t.text === '빨래');
  assert.ok(next.length >= 1);
  assert.equal(next[0].date, '2026-12-08');
  assert.ok(next.every(t => !('block' in t)));
}, { todos: [td('f', '빨래', '2026-12-01', { fixed: true, block: 'b-gold' })], history: {}, rules: { '빨래': { type: 'cycle', days: 7, slot: 'before' } } });

await ok('14:41(출근·수업 중)에도 전체 보기의 "배치"로 골든타임에 내일 할일을 미리 배치', at('2026-12-01', '14:41'), async ({ page, state }) => {
  assert.equal(await page.locator('.rt-line.cur .rt-place').count(), 0);   // 지금 줄엔 배치 버튼 없음
  await page.click('#rtToggle');
  assert.equal(await page.locator('.rt-row .rt-badge').count(), 3);         // 골든타임·집안일·자유시간
  await page.click('.rt-row[data-block="b-gold"] .rt-badge');
  await page.waitForSelector('#rtSheet.show');
  assert.match(await page.locator('#rtSheet h3').textContent(), /골든타임에 배치/);
  assert.match(await page.locator('#rtSheet .slot-btn.selected').textContent(), /내일/);   // 11:00은 이미 지났으니 내일이 기본
  assert.equal(await page.locator('#rtPickList .rt-pick .t').textContent(), '내일 수업 준비');
  await page.click('#rtPickList .rt-pick');
  await page.click('#rtPickOk');
  await settle(page);
  assert.equal(state.data.todos.find(x => x.id === 'tm').block, 'b-gold');
}, { todos: [td('t0', '오늘 일', '2026-12-01'), td('tm', '내일 수업 준비', '2026-12-02')], history: {}, rules: {} });

await ok('아직 시작 전인 블록(05:00의 골든타임)은 오늘이 기본', at('2026-12-02', '05:00'), async ({ page }) => {
  await page.click('#rtToggle');
  await page.click('.rt-row[data-block="b-gold"] .rt-badge');
  assert.match(await page.locator('#rtSheet .slot-btn.selected').textContent(), /오늘/);
});

await ok('퇴근 직후(22:40): "내일 할일 한꺼번에 배치" → 내일 할일마다 블록을 골라 한 번에 저장', at('2026-12-01', '22:40'), async ({ page, state }) => {
  assert.equal(await page.locator('.rt-line.cur .rt-name').textContent(), '퇴근 직후·저녁 식사');
  await page.click('.rt-line.cur button[data-plan="1"]');
  await page.waitForSelector('#rtSheet.show');
  assert.match(await page.locator('#rtSheet h3').textContent(), /내일 할일 배치/);
  assert.equal(await page.locator('#rtPlanList .rt-plan').count(), 3);             // 내일 할일만 (오늘 할일은 없음)
  const opts = await page.locator('#rtPlanList .rt-plan').first().locator('option').allTextContents();
  assert.deepEqual(opts, ['배치 안 함', '골든타임', '집안일', '자유시간']);
  await page.locator('.rt-plan[data-id="a"] select').selectOption('b-gold');
  await page.locator('.rt-plan[data-id="b"] select').selectOption('b-gold');
  await page.locator('.rt-plan[data-id="c"] select').selectOption('b-chore');
  await page.click('#rtPlanOk');
  await settle(page);
  const by = id => state.data.todos.find(x => x.id === id);
  assert.equal(by('a').block, 'b-gold'); assert.equal(by('b').block, 'b-gold'); assert.equal(by('c').block, 'b-chore');
  assert.equal('block' in by('today'), false);
}, { todos: [td('today', '오늘 일', '2026-12-01'), td('a', '내일 가', '2026-12-02'), td('b', '내일 나', '2026-12-02'), td('c', '내일 다', '2026-12-02', { slot: 'after' })], history: {}, rules: {} });

await ok('한꺼번에 배치: 이미 배치한 건 미리 선택돼 있고 "배치 안 함"으로 바꾸면 풀림, 전체 보기 버튼으로도 열림', at('2026-12-01', '14:41'), async ({ page, state }) => {
  await page.click('#rtToggle');
  await page.click('#rtPlanBtn');
  await page.waitForSelector('#rtSheet.show');
  assert.equal(await page.locator('.rt-plan[data-id="a"] select').inputValue(), 'b-free');
  await page.locator('.rt-plan[data-id="a"] select').selectOption('');
  await page.click('#rtPlanOk');
  await settle(page);
  assert.equal('block' in state.data.todos.find(x => x.id === 'a'), false);
}, { todos: [td('a', '내일 가', '2026-12-02', { block: 'b-free' })], history: {}, rules: {} });

await ok('내일 할일이 없으면 안내 문구', at('2026-12-01', '22:40'), async ({ page }) => {
  await page.click('.rt-line.cur button[data-plan="1"]');
  assert.match(await page.locator('#rtPlanList').textContent(), /내일 할일이 아직 없어요/);
});

await ok('다음날 11:30에는 전날 밤 배치한 할일이 골든타임 아래에 그대로 보임(넘어가지 않음)', at('2026-12-02', '11:30'), async ({ page, state }) => {
  assert.equal(await page.locator('.rt-line.cur .rt-item .item-text').textContent(), '내일 첫 일');
  assert.equal(state.data.todos.find(x => x.id === 'tm').block, 'b-gold');
}, { todos: [td('tm', '내일 첫 일', '2026-12-02', { block: 'b-gold' })], history: {}, rules: {} });

await ok('이미 저장돼 있던 루틴(바로가기 항목 없음)도 퇴근 직후 바로가기가 생기고 옛 기본 문구는 새 문구로', at('2026-12-01', '22:40'), async ({ page }) => {
  assert.equal(await page.locator('.rt-line.cur button[data-plan="1"]').count(), 1);
  assert.match(await page.locator('.rt-line.cur .rt-note').textContent(), /내일 할일을 골든타임·집안일·자유시간에 미리 배치/);
}, { todos: [], history: {}, rules: {}, routine: { days: [1,2,3,4,5], menu: [], rules: [], blocks: [
  { id: 'b-gold', time: '11:00', title: '골든타임', note: '', place: true, menu: false },
  { id: 'b-home', time: '22:30', title: '퇴근 직후·저녁 식사', note: '수업 노트 닫기 · 내일 골든타임에 첫 할 일 하나만 배치 · 23시 이후 수업 준비·업무 금지', place: false, menu: false } ] } });

await ok('직접 고친 퇴근 직후 문구는 그대로 둠', at('2026-12-01', '22:40'), async ({ page }) => {
  assert.equal(await page.locator('.rt-line.cur .rt-note').textContent(), '내가 쓴 문구');
}, { todos: [], history: {}, rules: {}, routine: { days: [1,2,3,4,5], menu: [], rules: [], blocks: [
  { id: 'b-gold', time: '11:00', title: '골든타임', note: '', place: true, menu: false },
  { id: 'b-home', time: '22:30', title: '퇴근 직후·저녁 식사', note: '내가 쓴 문구', place: false, menu: false, link: 'b-gold' } ] } });

await ok('지나간 블록(골든타임)에 배치한 할일 내용도 지난 줄·전체 보기에 보이고, 거기서 완료할 수 있음', at('2026-12-01', '14:41'), async ({ page, state }) => {
  assert.equal(await page.locator('.rt-line.prev .rt-item .item-text').textContent(), '수업 준비');
  assert.equal(await page.locator('.rt-line.prev .rt-item').count(), 1);
  await page.click('#rtToggle');
  assert.equal(await page.locator('.rt-full .rt-item .item-text').textContent(), '수업 준비');
  await page.click('.rt-line.prev .rt-item .check');
  await page.waitForTimeout(700);
  assert.equal(state.data.todos.some(x => x.id === 'g1'), false);
  assert.equal(await page.locator('.rt-item').count(), 0);
}, { todos: [td('g1', '수업 준비', '2026-12-01', { block: 'b-gold' })], history: {}, rules: {} });

await ok('다음 줄(자유시간 전 시간대)에 배치한 할일도 미리 보임', at('2026-12-01', '23:10'), async ({ page }) => {
  assert.equal(await page.locator('.rt-line.next .rt-item .item-text').textContent(), '영화 보기');
}, { todos: [td('m1', '영화 보기', '2026-12-01', { slot: 'after', block: 'b-free' })], history: {}, rules: {} });

console.log(`\n${n} routine tests passed`);
await browser.close();
