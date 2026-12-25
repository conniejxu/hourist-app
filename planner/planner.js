/* The Hourist on the web (Dec 22, 2026).
   The Hourist keeps its planner in iCloud, which a website can't read. So the web works from the
   same small snapshot the app already sends for the Claude connector (7 days back, 15 ahead): blocks,
   Top 3, to-dos, the day's mood/water/win, and this week's habits. It only exists while the person
   turns on "The Hourist on the web". What's added or checked off here waits on our server and
   lands in the app the next time it opens or wakes (server: hourist_web_* functions, hourist_inbox).
   Notebooks, journal, ink, reminders, widgets, and everything else stay in the app. */
'use strict';

const SUPABASE_URL = 'https://bkrhwgffmqufqlpgsssj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_-LWGYK6tH8J8PkJgu-_YEw_-Fl0L4aG';
const APP_STORE = 'https://apps.apple.com/us/app/the-hourist-planner-notes/id6842365926';
const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'hourist.web.session' },
});

const S = { session: null, state: null, day: null, view: 'planner', mode: 'loading', signStep: 'password', email: '', busy: false, err: '' };
const $ = (s, el = document) => el.querySelector(s);
const root = $('#root');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// No word left alone on a last line.
const kept = (s) => esc(s).replace(/ (\S+)$/, '&nbsp;$1');
function toast(m) { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 3400); }

/* ---------- dates ---------- */
const pad = (n) => String(n).padStart(2, '0');
const isoOf = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d, 12); };
const addDays = (iso, n) => { const d = dateOf(iso); d.setDate(d.getDate() + n); return isoOf(d); };
const todayISO = () => isoOf(new Date());
const dayName = (iso, style = 'short') => dateOf(iso).toLocaleDateString('en-US', { weekday: style });
const longDay = (iso) => dateOf(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
const shortDay = (iso) => dateOf(iso).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
// "14:30" -> "2:30 PM"
const time12 = (hm) => { if (!hm) return ''; const [h, m] = hm.split(':').map(Number); return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`; };
function ago(ts) {
  if (!ts) return '';
  const m = Math.round((Date.now() - new Date(ts)) / 60000);
  if (m < 2) return 'just now';
  if (m < 60) return `${m} minutes ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

/* ---------- server ---------- */
async function rpc(name, args) {
  const { data, error } = await sb.rpc(name, args || {});
  if (error) throw new Error(error.message);
  return data;
}
async function load() {
  // Ourist (shared plans) loads beside the planner; it works even with The Hourist on the web off.
  const o = typeof ouristLoad === 'function' ? ouristLoad() : null;
  try { S.state = await rpc('hourist_web_state'); S.err = ''; }
  catch (e) { S.err = e.message; }
  await o;
  const snap = S.state?.snapshot;
  const days = dayList();
  if (!S.day || !days.includes(S.day)) S.day = days.includes(todayISO()) ? todayISO() : days[0];
  render();
}
function dayList() {
  const snap = S.state?.snapshot, start = addDays(snap?.today || todayISO(), -7), out = [];
  for (let i = 0; i < 22; i++) out.push(addDays(start, i));
  return out;
}
async function queue(args, msg) {
  if (S.busy) return; S.busy = true;
  try { await rpc('hourist_web_queue', args); toast(msg); await load(); }
  catch (e) { toast(e.message); }
  finally { S.busy = false; }
}

/* ---------- sign in (email and password, or a one-time code) ---------- */
function vSignIn() {
  const code = S.signStep === 'code', sent = S.signStep === 'sent';
  return `<section class="sign card stack">
    <h1>Your planner, <em>on the web</em></h1>
    <p class="muted">${kept('Sign in with the account you use in The Hourist app.')}</p>
    ${S.err ? `<p class="err" role="alert">${esc(S.err)}</p>` : ''}
    <form id="signForm" class="stack" novalidate>
      <label>Email<input id="em" type="email" autocomplete="email" required value="${esc(S.email)}" ${sent ? 'readonly' : ''}></label>
      ${code || sent ? '' : `<label>Password<input id="pw" type="password" autocomplete="current-password" required></label>`}
      ${sent ? `<label>6-digit code<input id="cd" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>` : ''}
      <button class="btn" type="submit" ${S.busy ? 'disabled' : ''}>${sent ? 'Sign in' : code ? 'Email me a code' : 'Sign in'}</button>
    </form>
    <p class="small muted">${code || sent
      ? `<button class="link" type="button" data-act="usePw">Use my password instead</button>`
      : `${kept('No password saved yet?')} <button class="link" type="button" data-act="useCode">Email me a code</button>`}</p>
    <p class="small muted">${kept('New to The Hourist? Start in the app, then come back here.')} <a href="${APP_STORE}" target="_blank" rel="noopener">Get the app</a></p>
  </section>`;
}
async function onSign(e) {
  e.preventDefault(); if (S.busy) return;
  const email = ($('#em')?.value || '').trim().toLowerCase(); S.email = email; S.err = ''; S.busy = true;
  try {
    if (S.signStep === 'password') {
      const { error } = await sb.auth.signInWithPassword({ email, password: $('#pw').value });
      if (error) throw new Error("That email and password didn't match. New here, or no password saved yet? We can email you a code once, then save this password.");
    } else if (S.signStep === 'code') {
      const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: 'hourist://signin' } });
      if (error) throw new Error(/not found|signups not allowed/i.test(error.message) ? 'We couldn’t find that account. Sign up in The Hourist app first.' : error.message);
      S.signStep = 'sent';
    } else {
      const { error } = await sb.auth.verifyOtp({ email, token: $('#cd').value.trim(), type: 'email' });
      if (error) throw new Error('That code didn’t work. Check the newest email from The Hourist, or send a new one.');
    }
  } catch (err) { S.err = err.message; }
  S.busy = false; render();
}

/* ---------- not on yet ---------- */
function vTurnOn() {
  return `<section class="sign card stack">
    <h1>See your planner <em>here</em></h1>
    <p>${kept('The Hourist keeps your planner in your iCloud, so this page can’t read it on its own. Turn this on and the app sends a small copy of the weeks around today: your schedule, Top 3, to-dos, and habits.')}</p>
    <p class="muted">${kept('Anything you add or check off here goes to the app the next time it opens. Not your notebooks, journal pages, planner pages, recordings, or health data. Turn it off any time and the copy is deleted.')}</p>
    ${S.err ? `<p class="err" role="alert">${esc(S.err)}</p>` : ''}
    <button class="btn" data-act="on" ${S.busy ? 'disabled' : ''}>Turn on The Hourist on the web</button>
  </section>`;
}
function vWaitingForApp() {
  return `<section class="sign card stack">
    <h1>Now open <em>the app</em></h1>
    <p>${kept('Open The Hourist on your iPhone, iPad, or Mac, signed in with this account. It sends your planner here, and this page fills in.')}</p>
    <div class="app"><img src="qr-app-store.png" alt="QR code for The Hourist on the App Store"><p class="small muted">${kept('Need the newest version? Scan to open the App Store, then update The Hourist.')}</p></div>
    <div><button class="btn ghost sm" data-act="reload">Check again</button></div>
  </section>`;
}

/* ---------- the planner ---------- */
function pendingFor(day) {
  const w = S.state?.waiting || [];
  return {
    adds: w.filter((x) => x.op === 'add' && x.day === day),
    done: new Map(w.filter((x) => x.op === 'complete').map((x) => [x.target_id, x])),
    moved: new Map(w.filter((x) => x.op === 'reschedule').map((x) => [x.target_id, x])),
    movedIn: w.filter((x) => x.op === 'reschedule' && x.day === day),
  };
}
const waitTag = (x) => `<span class="tag">Waiting for the app</span> <button class="link" data-act="undo" data-id="${x.id}">Undo</button>`;
function rowTodo(t, day, p) {
  const done = t.done || p.done.has(t.id), mv = p.moved.get(t.id);
  if (mv && mv.day !== day) return '';
  const can = !done && !mv;
  return `<li class="${done ? 'done' : ''}">
    <button class="chk ${done ? 'on' : ''}" ${can ? `data-act="done" data-kind="todo" data-id="${esc(t.id)}" data-title="${esc(t.title)}"` : 'disabled'} aria-label="${done ? 'Done' : 'Check off'}: ${esc(t.title)}"></button>
    <div class="t"><span class="ttl">${esc(t.title)}</span>${t.time ? `<small>${esc(t.time)}</small>` : ''}
      ${p.done.has(t.id) ? waitTag(p.done.get(t.id)) : mv ? waitTag(mv) : ''}
      ${can ? `<small><button class="link" data-act="move" data-id="${esc(t.id)}" data-title="${esc(t.title)}">Move to another day</button></small>` : ''}</div></li>`;
}
function rowBlock(b, p) {
  const done = b.done || p.done.has(b.id);
  return `<li class="${done ? 'done' : ''}"><span class="time">${b.allDay ? 'All day' : esc(b.start)}</span>
    <div class="t"><span class="ttl">${esc(b.title)}</span>${b.allDay ? '' : `<small>until ${esc(b.end)}</small>`}${p.done.has(b.id) ? waitTag(p.done.get(b.id)) : ''}</div>
    ${done ? '' : `<button class="link" data-act="done" data-kind="block" data-id="${esc(b.id)}" data-title="${esc(b.title)}">Done</button>`}</li>`;
}
/* Blend my Edits (Dec 23): when the app's switch is on, the snapshot carries editAreas
   (full Edit name -> area) and editsBlended. Blocks in those areas show as one list, tagged by Edit,
   all-day first, then by start time. To-dos carry no area, so only blocks blend. */
const editShort = (n) => String(n).replace(/^The /, '').replace(/ Edit$/, '');
const startMinutes = (s) => { const m = /^(\d{1,2}):(\d{2})\s*([AP]M)$/i.exec(String(s || '').trim()); if (!m) return 24 * 60; let h = Number(m[1]) % 12; if (/p/i.test(m[3])) h += 12; return h * 60 + Number(m[2]); };
function blendedEdits(snap, blocks) {
  const areas = snap.editAreas || {};
  if (!snap.editsBlended || !Object.keys(areas).length) return null;
  const byArea = {};
  for (const [name, area] of Object.entries(areas)) (byArea[area] ||= []).push(editShort(name));
  return blocks.filter((b) => byArea[b.area])
    .map((b) => ({ b, tags: byArea[b.area] }))
    .sort((x, y) => (y.b.allDay ? 1 : 0) - (x.b.allDay ? 1 : 0) || startMinutes(x.b.start) - startMinutes(y.b.start));
}
function vBlended(rows, day, today) {
  if (!rows) return '';
  const items = rows.map(({ b, tags }) => `<li class="${b.done ? 'done' : ''}"><span class="time">${b.allDay ? 'All day' : esc(b.start)}</span>
    <div class="t"><span class="ttl">${esc(b.title)}</span><small>${tags.map(esc).join(', ')}</small></div></li>`).join('');
  return `<section class="card sec"><h2>Your Edits <em>${day === today ? 'today' : esc(dayName(day, 'long'))}</em></h2>
    <ul class="list">${items || `<li class="empty">${kept('Nothing from your Edits on this day. Add a block in the app and pick its area.')}</li>`}</ul></section>`;
}
function vPlanner() {
  const st = S.state, snap = st.snapshot || {}, days = dayList(), day = S.day, d = snap.days?.[day] || {}, p = pendingFor(day);
  const today = snap.today || todayISO();
  const strip = days.map((x) => `<button class="day ${x === today ? 'today' : ''}" data-act="day" data-day="${x}" aria-current="${x === day}"><span>${dayName(x)}</span><b>${dateOf(x).getDate()}</b></button>`).join('');
  const top3 = d.top3 || [], todos = d.todos || [], blocks = d.blocks || [];
  const addTodos = p.adds.filter((x) => x.kind === 'todo'), addBlocks = p.adds.filter((x) => x.kind === 'block');
  const movedIn = p.movedIn.filter((x) => x.day === day);
  const habits = snap.habits || [];
  const life = [d.mood && `<span><b>Mood</b> ${esc(d.mood)}</span>`, d.water && `<span><b>Water</b> ${esc(d.water)}</span>`, d.win && `<span><b>Win</b> ${esc(d.win)}</span>`].filter(Boolean).join('');
  return `<div class="hero"><div><p class="muted small">${esc(snap.planner || 'Your planner')} · from your app ${esc(ago(st.updated_at))}</p><h1>${day === today ? 'Today, ' : ''}<em>${esc(longDay(day))}</em></h1></div>
    <button class="btn ghost sm" data-act="reload">Refresh</button></div>
  <nav class="days" aria-label="Days">${strip}</nav>
  <div class="grid">
    <div class="stack">
      <section class="card sec"><h2>Top <em>3</em></h2><ul class="list">${top3.map((t) => rowTodo(t, day, p)).join('') || '<li class="empty">Nothing picked for this day.</li>'}</ul></section>
      <section class="card sec"><h2>To-<em>dos</em></h2><ul class="list">
        ${todos.map((t) => rowTodo(t, day, p)).join('')}
        ${movedIn.map((x) => `<li><span class="chk" aria-hidden="true"></span><div class="t">${esc(x.title)} ${waitTag(x)}</div></li>`).join('')}
        ${addTodos.map((x) => `<li><span class="chk" aria-hidden="true"></span><div class="t">${esc(x.title)}${x.start_time ? `<small>${time12(x.start_time)}</small>` : ''} ${waitTag(x)}</div></li>`).join('')}
        ${todos.length || addTodos.length || movedIn.length ? '' : '<li class="empty">No to-dos yet.</li>'}</ul>
        <form id="addTodo" class="addrow"><input id="tdT" maxlength="200" placeholder="Add a to-do for ${esc(shortDay(day))}" aria-label="New to-do" required><button class="btn sm" type="submit">Add</button></form>
        <div class="addmore"><label>Time, if any<input id="tdTime" type="time"></label></div>
      </section>
    </div>
    <div class="stack">
      <section class="card sec"><h2><em>Schedule</em></h2><ul class="list">
        ${blocks.map((b) => rowBlock(b, p)).join('')}
        ${addBlocks.map((x) => `<li><span class="time">${time12(x.start_time)}</span><div class="t">${esc(x.title)}<small>${x.minutes} min</small> ${waitTag(x)}</div></li>`).join('')}
        ${blocks.length || addBlocks.length ? '' : '<li class="empty">Nothing scheduled.</li>'}</ul>
        <form id="addBlock" class="stack" style="margin-top:12px"><input id="bkT" maxlength="200" placeholder="Add a block" aria-label="New block" required>
          <div class="addmore"><label>Starts<input id="bkS" type="time" required></label><label>For<select id="bkM">${[15, 30, 45, 60, 90, 120, 180].map((m) => `<option value="${m}" ${m === 60 ? 'selected' : ''}>${m < 60 ? m + ' min' : m / 60 + (m === 60 ? ' hour' : ' hours')}</option>`).join('')}</select></label>
          <label style="align-self:end"><button class="btn sm" type="submit" style="width:100%">Add block</button></label></div></form>
      </section>
      ${typeof ouristDayCard === 'function' ? ouristDayCard(day) : ''}
      ${vBlended(blendedEdits(snap, blocks), day, today)}
      ${life ? `<section class="card sec"><h2>The <em>day</em></h2><div class="mood">${life}</div></section>` : ''}
      <section class="card sec"><h2>This week's <em>habits</em></h2>${habits.length ? `<ul class="list">${habits.map((h) => { const pct = Math.min(100, Math.round(100 * (h.doneThisWeek || 0) / Math.max(1, h.weeklyTarget || 1))); return `<li><div class="t">${esc(h.name)}<small>${h.doneThisWeek || 0} of ${h.weeklyTarget || 0} this week</small><div class="bar"><i style="width:${pct}%"></i></div></div></li>`; }).join('')}</ul><p class="small muted" style="margin-top:8px">${kept('Log habits in the app.')}</p>` : `<p class="empty">${kept('No habits yet. Add them in the app.')}</p>`}</section>
      <section class="card sec stack"><h2>In the <em>app</em></h2><p class="small muted">${kept('Notebooks, journal, ink, reminders, widgets, Edit pages, money, and the full year live in The Hourist app. Changes made here reach it the next time it opens.')}</p>
        <div class="app"><img src="qr-app-store.png" alt="QR code for The Hourist on the App Store"><a class="btn sm" href="${APP_STORE}" target="_blank" rel="noopener">Open in the App Store</a></div></section>
    </div>
  </div>
  <p class="small muted" style="margin:28px 0 40px">${kept('This page shows a week back and two weeks ahead.')} <button class="link" data-act="off">Turn off The Hourist on the web</button></p>`;
}

/* ---------- account bits ---------- */
function vWho() {
  if (!S.session) return '';
  return `<span>${esc(S.session.user.email || '')}</span><button class="link" data-act="pw">Password</button><button class="link" data-act="out">Sign out</button>`;
}

/* Planner or Ourist: two views, so a two-part switch. */
function vTabs() {
  if (typeof vOurist !== 'function') return '';
  return `<div class="tabs"><div class="seg" role="group" aria-label="View"><button type="button" data-act="view" data-view="planner" aria-pressed="${S.view === 'planner'}">Planner</button><button type="button" data-act="view" data-view="ourist" aria-pressed="${S.view === 'ourist'}">Ourist</button></div></div>`;
}
function render() {
  $('#who').innerHTML = vWho();
  if (!S.session) { root.innerHTML = vSignIn(); $('#signForm').addEventListener('submit', onSign); return; }
  if (S.view === 'ourist' && typeof vOurist === 'function') { root.innerHTML = vTabs() + vOurist(); ouristForms(); return; }
  if (!S.state) { root.innerHTML = S.err ? `<section class="sign card"><p class="err">${esc(S.err)}</p><p style="margin-top:12px"><button class="btn sm" data-act="reload">Try again</button></p></section>` : '<p class="muted">Loading…</p>'; return; }
  if (!S.state.on) { root.innerHTML = vTabs() + vTurnOn(); return; }
  if (!S.state.snapshot) { root.innerHTML = vTabs() + vWaitingForApp(); return; }
  root.innerHTML = vTabs() + vPlanner();
  $('.day[aria-current=true]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  $('#addTodo')?.addEventListener('submit', (e) => {
    e.preventDefault(); const title = $('#tdT').value.trim(); if (!title) return;
    queue({ p_kind: 'todo', p_op: 'add', p_title: title, p_day: S.day, p_start_time: $('#tdTime').value || null }, 'Added. It goes to the app next time it opens.');
  });
  $('#addBlock')?.addEventListener('submit', (e) => {
    e.preventDefault(); const title = $('#bkT').value.trim(), start = $('#bkS').value; if (!title || !start) return;
    queue({ p_kind: 'block', p_op: 'add', p_title: title, p_day: S.day, p_start_time: start, p_minutes: +$('#bkM').value }, 'Added. It goes to the app next time it opens.');
  });
}

document.addEventListener('click', async (e) => {
  const t = e.target.closest('[data-act]'); if (!t) return;
  const a = t.dataset.act;
  if (a.startsWith('o-') && typeof ouristAct === 'function') return ouristAct(t);
  if (a === 'view') { S.view = t.dataset.view; return render(); }
  if (a === 'useCode') { S.signStep = 'code'; S.email = $('#em')?.value.trim() || S.email; S.err = ''; return render(); }
  if (a === 'usePw') { S.signStep = 'password'; S.err = ''; return render(); }
  if (a === 'day') { S.day = t.dataset.day; return render(); }
  if (a === 'reload') { S.state = S.state && { ...S.state }; return load(); }
  if (a === 'out') { await sb.auth.signOut({ scope: 'local' }); return; }
  if (a === 'on' || a === 'off') {
    if (a === 'off' && !confirmOff()) return;
    S.busy = true; render();
    try { await rpc('hourist_web_set', { p_on: a === 'on' }); toast(a === 'on' ? 'Turned on.' : 'Turned off. The copy on our server is deleted.'); }
    catch (err) { S.err = err.message; }
    S.busy = false; return load();
  }
  if (a === 'done') return queue({ p_kind: t.dataset.kind, p_op: 'complete', p_title: t.dataset.title, p_day: S.day, p_target_id: t.dataset.id }, 'Checked off. The app catches up next time it opens.');
  if (a === 'undo') { try { await rpc('hourist_web_unqueue', { p_id: +t.dataset.id }); toast('Taken back.'); } catch (err) { toast(err.message); } return load(); }
  if (a === 'move') return openMove(t.dataset.id, t.dataset.title);
  if (a === 'pw') return openPassword();
});

// Small inline panels instead of browser dialogs.
function confirmOff() {
  if (S.offAsked) { S.offAsked = false; return true; }
  S.offAsked = true; toast('Tap Turn off again to delete the copy on our server.');
  setTimeout(() => (S.offAsked = false), 6000); return false;
}
function openMove(id, title) {
  const days = dayList().filter((x) => x >= (S.state.snapshot?.today || todayISO()) && x !== S.day);
  const box = document.createElement('div');
  box.className = 'card stack'; box.style.marginTop = '10px';
  box.innerHTML = `<label>Move “${esc(title)}” to<select id="mvD">${days.map((x) => `<option value="${x}">${esc(shortDay(x))}</option>`).join('')}</select></label><div><button class="btn sm" id="mvGo">Move</button> <button class="btn ghost sm" id="mvX">Cancel</button></div>`;
  const li = document.querySelector(`[data-act="move"][data-id="${CSS.escape(id)}"]`)?.closest('li');
  (li || root).after(box);
  box.querySelector('#mvX').onclick = () => box.remove();
  box.querySelector('#mvGo').onclick = () => queue({ p_kind: 'todo', p_op: 'reschedule', p_title: title, p_day: box.querySelector('#mvD').value, p_target_id: id }, 'Moved. The app catches up next time it opens.');
}
function openPassword() {
  root.insertAdjacentHTML('afterbegin', `<section class="card stack" id="pwBox" style="max-width:420px;margin:0 auto 18px"><h3>Save a <em>password</em></h3><p class="small muted">${kept('Use it to sign in here and in the app.')}</p><label>New password<input id="npw" type="password" autocomplete="new-password" minlength="8"></label><div><button class="btn sm" id="pwGo">Save</button> <button class="btn ghost sm" id="pwX">Cancel</button></div></section>`);
  $('#pwX').onclick = () => $('#pwBox').remove();
  $('#pwGo').onclick = async () => {
    const v = $('#npw').value;
    if (v.length < 8) return toast('Use at least 8 characters, and one you don’t use anywhere else.');
    const { error } = await sb.auth.updateUser({ password: v });
    if (error) return toast(/reauth|nonce/i.test(error.message) ? 'For safety, sign in with an emailed code first, then save the password.' : error.message);
    $('#pwBox').remove(); toast('Password saved.');
  };
}

/* ---------- get-the-app bar ---------- */
(() => { let hide = false; try { hide = localStorage.getItem('hourist.web.getbar') === 'x'; } catch {} const bar = $('#getbar'); if (!hide) bar.hidden = false;
  $('#getx').onclick = () => { bar.hidden = true; try { localStorage.setItem('hourist.web.getbar', 'x'); } catch {} }; })();

/* ---------- start ---------- */
sb.auth.onAuthStateChange((_ev, session) => {
  const was = S.session?.user?.id; S.session = session;
  if (!session) { S.state = null; render(); return; }
  if (was !== session.user.id) { S.state = null; render(); load(); }
});
sb.auth.getSession().then(({ data }) => { S.session = data.session; if (S.session) load(); else render(); });
// Pick up what the app sends while this page is open.
setInterval(() => { if (S.session && !document.hidden && !S.busy && !document.activeElement?.matches('input,select')) load(); }, 60000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.session) load(); });
