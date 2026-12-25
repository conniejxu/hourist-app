/* Ourist on the web (draft, Dec 25, 2026; not deployed).
   Ourist is the shared side of The Hourist: your people, shared calendars, and time requests.
   It uses the same live server functions as the app (hourist_share_*, hourist_sync_*, hourist_time_request_*),
   so what you do here shows in the app on its next sync, and the other way round.
   Plan limits (one person on Plus, up to six on Pro): once hourist-plans.sql is live, the server knows each
   person's plan (hourist_my_plan) and the web can invite, start sharing, and start shared calendars through the
   checked hourist_web_* functions. Until then (hourist_my_plan missing), those stay in the app, as before:
   the web still accepts invites, changes what people you already share with see, lowers or stops sharing,
   asks for time, answers requests, and adds to shared calendars.
   Loaded after planner.js, which it shares S, sb, rpc, esc, kept, toast, and render with. */
'use strict';

const LEVELS = {
  busy: { label: 'Busy only', detail: 'A block called Busy at that time, and nothing else.' },
  full: { label: 'Full details', detail: 'The title and notes, so they know what you’re up to.' },
  edit: { label: 'Can edit', detail: 'Full details, and they can change the time, title, and notes.' },
};
const OURIST_TIP = 'Ourist is the shared side of The Hourist: your people, shared calendars, and time requests. Connect with a partner or family who also use The Hourist, and choose what each person sees.';
const CONNECT = 'https://app.thehourist.com/connect';

const O = { overview: null, items: [], plan: null, made: null, err: '', loaded: false, open: null, removeAsk: null, lockNote: false };

/* ---------- server ---------- */
async function ouristLoad() {
  O.loading = true;
  try {
    // The plan check is optional: without hourist-plans.sql on the server, new sharing stays in the app.
    const [ov, items, plan] = await Promise.all([rpc('hourist_share_overview'), ouristPull(), rpc('hourist_my_plan').catch(() => null)]);
    O.overview = ov; O.items = items; O.plan = plan; O.err = '';
  } catch (e) { O.err = e.message; }
  O.loaded = true; O.loading = false;
}
async function ouristPull() {
  // Everything the server lets this person see, at their level (Busy only arrives as "Busy").
  let since = 0, out = new Map();
  for (let i = 0; i < 10; i++) {
    const r = await rpc('hourist_sync_pull', { p_since: since, p_limit: 1000 });
    for (const it of r.items || []) out.set(it.id, it);
    since = r.next;
    if (!r.more) break;
  }
  return [...out.values()].filter((x) => !x.deleted && x.owner);
}
async function ouristDo(fn, okMsg) {
  if (S.busy) return; S.busy = true;
  try { const r = await fn(); if (r && r.ok === false) throw new Error(reasonText(r.reason)); if (okMsg) toast(okMsg); }
  catch (e) { toast(reasonText(e.message)); }
  finally { S.busy = false; }
  await ouristLoad(); render();
}
function reasonText(r) {
  return ({ 'not found': 'We couldn’t find that invite. Check the code, or ask them for a new one.',
    expired: 'That invite has expired. Ask them for a new one.', accepted: 'That invite was already used.',
    cancelled: 'They cancelled that invite.', declined: 'That invite was declined.', 'own invite': 'That’s your own invite. Send it to the person you want to connect with.',
    'too many people': 'One of you is already sharing with as many people as you can.', 'calendar full': 'That calendar already has six people.',
    'plan limit': planLimitText(), 'too many invites': 'You have 20 invites waiting. Cancel one to send another.',
    'bad email': 'Check the email address.', 'bad username': 'Usernames are 3 to 24 letters, numbers, dots, or underscores.' }[r]) || r || 'Something went wrong. Try again.';
}

/* ---------- who's who ---------- */
const meId = () => O.overview?.me?.id;
const personOf = (id) => (O.overview?.people || []).find((p) => p.id === id);
const calendarOf = (id) => (O.overview?.calendars || []).find((c) => c.id === id);
const shown = (map) => map?.['*'] && map['*'] !== 'none' ? map['*'] : null;
const levelLabel = (l) => (LEVELS[l]?.label || 'Nothing');
const hm = (d) => d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/* What other people and shared calendars have on one day, sorted by time. */
function theirItems(day) {
  const me = meId();
  return O.items.filter((x) => x.owner !== me || x.calendar_id)
    .filter((x) => isoOf(new Date(x.start)) <= day && isoOf(new Date(x.end)) >= day)
    .sort((a, b) => (b.all_day ? 1 : 0) - (a.all_day ? 1 : 0) || new Date(a.start) - new Date(b.start));
}
function whoseLabel(x) {
  if (x.calendar_id) return calendarOf(x.calendar_id)?.name || 'Shared calendar';
  return personOf(x.owner)?.name || 'Someone';
}
const canChange = (x) => x.level === 'edit' || x.level === 'member';

function itemRow(x) {
  const s = new Date(x.start), e = new Date(x.end);
  return `<li><span class="time">${x.all_day ? 'All day' : esc(hm(s))}</span>
    <div class="t"><span class="ttl">${esc(x.title)}</span><small>${esc(whoseLabel(x))}${x.all_day ? '' : ` · until ${esc(hm(e))}`}${x.level === 'busy' ? ' · Busy only' : ''}</small></div>
    ${canChange(x) ? `<button class="link" data-act="o-edit" data-id="${esc(x.id)}">Change</button>` : ''}</li>`;
}

/* ---------- beside your schedule on the planner ---------- */
function ouristDayCard(day) {
  if (!O.loaded || !O.overview) return '';
  const has = (O.overview.people || []).length || (O.overview.calendars || []).length;
  if (!has) return '';
  const rows = theirItems(day);
  return `<section class="card sec"><h2>From <em>Ourist</em> ${infoTip()}</h2>
    <ul class="list">${rows.map(itemRow).join('') || `<li class="empty">${kept('Nothing from your people or shared calendars on this day.')}</li>`}</ul></section>`;
}
function infoTip() {
  return `<button class="info" type="button" data-act="o-tip" aria-label="What is Ourist?" aria-expanded="${O.open === 'tip'}">i</button>${O.open === 'tip' ? `<span class="tipbox" role="note">${kept(OURIST_TIP)}</span>` : ''}`;
}

/* ---------- the Ourist page ---------- */
function vOurist() {
  if (!O.loaded) { if (!O.loading && S.session) ouristLoad().then(render); return '<p class="muted">Loading…</p>'; }
  if (O.err) return `<section class="sign card stack"><p class="err">${esc(O.err)}</p><div><button class="btn sm" data-act="reload">Try again</button></div></section>`;
  const ov = O.overview, people = ov.people || [], cals = ov.calendars || [];
  const asks = (ov.requests || []).filter((r) => r.status === 'pending');
  const toMe = asks.filter((r) => r.to === meId()), fromMe = asks.filter((r) => r.from === meId());
  const today = todayISO(), week = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  return `<div class="hero"><div><p class="muted small">Your Hourist</p><h1>Our<em>ist</em> ${infoTip()}</h1>
    <p class="muted" style="margin-top:8px;max-width:620px">${kept('When your partner or family also have The Hourist, see each other’s plans here and in the app. Pick what each person sees, and share calendars like Family or Home.')}</p></div>
    <button class="btn ghost sm" data-act="reload">Refresh</button></div>
  <div class="grid">
    <div class="stack">
      ${(ov.invites_in || []).length ? `<section class="card sec"><h2>Invites <em>for you</em></h2><ul class="list">${ov.invites_in.map(vInviteIn).join('')}</ul></section>` : ''}
      ${toMe.length ? `<section class="card sec"><h2>Asked for <em>your time</em></h2><ul class="list">${toMe.map(vAskIn).join('')}</ul></section>` : ''}
      <section class="card sec"><h2>Your <em>people</em></h2><ul class="list">${people.map(vPerson).join('') || `<li class="empty">${kept('No one yet. Invite your partner or family from Ourist in the app, or paste a code they sent you below.')}</li>`}</ul></section>
      <section class="card sec"><h2>The next <em>7 days</em></h2>${week.map((d) => { const r = theirItems(d); return r.length ? `<h3 class="dayhead">${esc(shortDay(d))}</h3><ul class="list">${r.map(itemRow).join('')}</ul>` : ''; }).join('') || `<p class="empty">${kept('Nothing shared with you this week yet.')}</p>`}</section>
    </div>
    <div class="stack">
      <section class="card sec"><h2>Shared <em>calendars</em></h2><ul class="list">${cals.map(vCalendar).join('') || `<li class="empty">${kept(O.plan?.can_start_calendar ? 'No shared calendars yet. Start one, like Family or Home.' : 'No shared calendars yet. Start one, like Family or Home, in Ourist in the app.')}</li>`}</ul>${vStartCalendar()}</section>
      ${fromMe.length ? `<section class="card sec"><h2>You <em>asked</em></h2><ul class="list">${fromMe.map(vAskOut).join('')}</ul></section>` : ''}
      ${(ov.invites_out || []).length ? `<section class="card sec"><h2>Invites <em>you sent</em></h2><ul class="list">${ov.invites_out.map(vInviteOut).join('')}</ul></section>` : ''}
      <section class="card sec stack"><h2>Have a <em>code?</em></h2><p class="small muted">${kept('Paste the code from an invite link to connect.')}</p>
        <form id="oCode" class="addrow"><input id="oCodeIn" maxlength="40" placeholder="hic_…" aria-label="Invite code" autocomplete="off" required><button class="btn sm" type="submit">Check</button></form>
        ${O.peek ? vPeek() : ''}</section>
      ${vInviteCard()}
    </div>
  </div>`;
}

function vInviteIn(i) {
  const what = i.kind === 'calendar' ? `invited you to the ${i.calendar_name || 'shared'} calendar` : `wants to share calendars with you (${levelLabel(i.level)})`;
  return `<li><div class="t"><span class="ttl">${esc(i.from_name)} ${esc(what)}</span>
    <small>${kept('Saying yes is free. You choose later what, if anything, they see of yours.')}</small>
    <div style="margin-top:8px"><button class="btn sm" data-act="o-accept" data-id="${esc(i.id)}">Say yes</button> <button class="btn ghost sm" data-act="o-decline" data-id="${esc(i.id)}">No thanks</button></div></div></li>`;
}
function vInviteOut(i) {
  const to = i.to_handle ? `@${i.to_handle}` : i.by_email ? 'By email' : 'By link';
  return `<li><div class="t"><span class="ttl">${esc(to)}</span><small>${esc(levelLabel(i.level))} · until ${esc(shortDay(isoOf(new Date(i.expires_at))))}</small></div>
    <button class="link" data-act="o-cancelinv" data-id="${esc(i.id)}">Cancel</button></li>`;
}
function askWhen(r) { const s = new Date(r.start), e = new Date(r.end); return `${shortDay(isoOf(s))}, ${hm(s)} to ${hm(e)}`; }
function vAskIn(r) {
  return `<li><div class="t"><span class="ttl">${esc(r.from_name)}: ${esc(r.title || 'Some of your time')}</span><small>${esc(askWhen(r))}${r.note ? ` · ${esc(r.note)}` : ''}</small>
    <div style="margin-top:8px"><button class="btn sm" data-act="o-ask-yes" data-id="${esc(r.id)}">Yes, add it</button> <button class="btn ghost sm" data-act="o-ask-no" data-id="${esc(r.id)}">Not then</button></div></div></li>`;
}
function vAskOut(r) {
  return `<li><div class="t"><span class="ttl">${esc(r.to_name)}: ${esc(r.title || 'Some of their time')}</span><small>${esc(askWhen(r))} · waiting for them</small></div>
    <button class="link" data-act="o-ask-cancel" data-id="${esc(r.id)}">Cancel</button></li>`;
}
function vPerson(p) {
  const theirs = shown(p.they_share), mine = shown(p.i_share), open = O.open === `p:${p.id}`;
  return `<li><div class="t"><span class="ttl">${esc(p.name)}${p.handle ? ` <small style="display:inline">@${esc(p.handle)}</small>` : ''}</span>
    <small>Shares with you: ${esc(levelLabel(theirs))} · Sees of yours: ${esc(levelLabel(mine))}</small>
    <div style="margin-top:6px"><button class="link" data-act="o-open" data-id="p:${esc(p.id)}" aria-expanded="${open}">${open ? 'Close' : 'Choose what they see'}</button>${theirs ? ` · <button class="link" data-act="o-open" data-id="ask:${esc(p.id)}">Ask for time</button>` : ''}</div>
    ${open ? vPersonPanel(p, mine) : ''}${O.open === `ask:${p.id}` ? vAskForm(p) : ''}</div></li>`;
}
function vPersonPanel(p, mine) {
  const rows = Object.entries(LEVELS).map(([k, v]) => {
    // Raising what someone sees is fine. Starting to share with someone new needs a free spot on your plan
    // (checked on the server); without the server's plan record, that step stays in the app.
    const can = !!mine || (O.plan ? O.plan.sharing_with < O.plan.max_people : false);
    return `<label class="opt"><input type="radio" name="lv-${esc(p.id)}" value="${k}" ${mine === k ? 'checked' : ''} ${can ? '' : 'disabled'} data-act="o-level" data-id="${esc(p.id)}"><span><b>${esc(v.label)}</b><small>${kept(v.detail)}</small></span></label>`;
  }).join('');
  return `<div class="card stack" style="margin-top:10px;padding:14px">
    ${rows}
    <label class="opt"><input type="radio" name="lv-${esc(p.id)}" value="none" ${mine ? '' : 'checked'} data-act="o-level" data-id="${esc(p.id)}"><span><b>Nothing</b><small>${kept('They don’t see your plans. You still see theirs.')}</small></span></label>
    ${mine ? '' : `<p class="small muted">${kept('To start sharing with them, open Ourist in the app.')}</p>`}
    <div><button class="link" data-act="o-remove" data-id="${esc(p.id)}">${O.removeAsk === p.id ? 'Tap again to remove them' : 'Remove from your people'}</button></div></div>`;
}
function vAskForm(p) {
  return `<form class="card stack oAsk" data-id="${esc(p.id)}" style="margin-top:10px;padding:14px">
    <label>What for<input name="title" maxlength="120" placeholder="Like Dinner out" required></label>
    <div class="addmore"><label>Day<input name="day" type="date" min="${todayISO()}" value="${todayISO()}" required></label><label>Starts<input name="start" type="time" required></label>
      <label>For<select name="min">${[30, 60, 90, 120, 180].map((m) => `<option value="${m}" ${m === 60 ? 'selected' : ''}>${m < 60 ? m + ' min' : m / 60 + (m === 60 ? ' hour' : ' hours')}</option>`).join('')}</select></label></div>
    <label>Note, if any<input name="note" maxlength="300"></label>
    <div><button class="btn sm" type="submit">Ask ${esc(p.name)}</button></div>
    <p class="small muted">${kept('When they say yes, it goes on both of your calendars.')}</p></form>`;
}
function vCalendar(c) {
  const open = O.open === `c:${c.id}`;
  const room = O.plan && (c.members || []).length < O.plan.max_calendar;
  const invite = room ? ` · <button class="link" data-act="o-calinvite" data-id="${esc(c.id)}">Invite to it</button>` : '';
  const made = O.made && O.made.calendar === c.id ? vMadeLink() : '';
  return `<li><span class="dot" style="background:#${esc(c.color)}"></span><div class="t"><span class="ttl">${esc(c.name)}</span>
    <small>${(c.members || []).map((m) => esc(m.name)).join(', ')}</small>
    <div style="margin-top:6px"><button class="link" data-act="o-open" data-id="c:${esc(c.id)}">${open ? 'Close' : 'Add to it'}</button> · <button class="link" data-act="o-leave" data-id="${esc(c.id)}">${O.removeAsk === c.id ? 'Tap again to leave' : 'Leave'}</button>${invite}</div>
    ${made}${open ? vAddToCalendar(c) : ''}</div></li>`;
}
function vAddToCalendar(c, x) {
  const s = x ? new Date(x.start) : null, mins = x ? Math.max(15, Math.round((new Date(x.end) - s) / 60000)) : 60;
  return `<form class="card stack oCal" data-cal="${esc(c?.id || x?.calendar_id || '')}" data-id="${esc(x?.id || '')}" style="margin-top:10px;padding:14px">
    <label>Title<input name="title" maxlength="300" value="${esc(x?.title || '')}" required></label>
    <div class="addmore"><label>Day<input name="day" type="date" value="${s ? isoOf(s) : todayISO()}" required></label><label>Starts<input name="start" type="time" value="${s ? `${pad(s.getHours())}:${pad(s.getMinutes())}` : ''}" required></label>
      <label>For<input name="min" type="number" min="5" max="1440" step="5" value="${mins}" aria-label="Minutes"></label></div>
    <label>Notes<input name="notes" maxlength="1000" value="${esc(x?.notes || '')}"></label>
    <div><button class="btn sm" type="submit">${x ? 'Save' : 'Add'}</button> <button class="btn ghost sm" type="button" data-act="o-open" data-id="">Cancel</button></div></form>`;
}
/* Inviting, once the server knows the plan. */
function planLimitText() {
  const p = O.plan?.plan;
  if (p === 'pro') return 'You’re sharing with six people, the most Ourist allows.';
  if (p === 'plus') return 'Plus shares with one person and calendars of two. Hourist Pro shares with up to six.';
  return 'Sharing your own plans comes with Plus: one person with Plus, up to six with Pro. Saying yes is free.';
}
function vInviteCard() {
  const p = O.plan;
  if (!p) return `<section class="card sec stack"><h2>Invite <em>someone</em></h2><p class="small muted">${kept('Invite new people and start shared calendars in Ourist in the app, where your plan is checked. One person comes with Plus, and up to six with Pro. Saying yes is free.')}</p></section>`;
  const made = O.made && !O.made.calendar ? vMadeLink() : '';
  // Pro at six people: just the fact, no offer.
  if (!p.can_invite && p.plan === 'pro') {
    return `<section class="card sec stack"><h2>Invite <em>someone</em></h2><p class="small muted">${kept(planLimitText())}</p>${made}</section>`;
  }
  // No room on this plan: the form shows with a Plus tag, and what the plan covers is said only
  // after a tap on Send invite or Make a link, as in the app (Dec 25, 2026).
  const locked = !p.can_invite;
  const unseen = locked && p.plan === 'free' && !p.known ? ' Already have Plus or Pro? Open The Hourist once, and it shows here.' : '';
  const lockNote = locked && O.lockNote ? `<p class="small" role="status">${kept(planLimitText() + unseen)}</p>` : '';
  const levels = Object.entries(LEVELS).map(([k, v]) => `<label class="opt"><input type="radio" name="level" value="${k}" ${k === 'busy' ? 'checked' : ''}><span><b>${esc(v.label)}</b><small>${kept(v.detail)}</small></span></label>`).join('');
  const left = p.max_people - p.sharing_with - p.open_invites;
  const lead = locked ? 'Invite by email or username, or make a link to send yourself.'
    : `Invite by email or username, or make a link to send yourself. You can share with ${left === 1 ? 'one more person' : `${left} more people`}.`;
  const tag = locked ? `<span class="tag">${p.plan === 'plus' ? 'Pro' : 'Plus'}</span>` : '';
  return `<section class="card sec stack"><h2>Invite <em>someone</em>${tag}</h2>
    <p class="small muted">${kept(lead)}</p>
    <form id="oInvite" class="stack"><label>Email or username<input name="to" maxlength="120" placeholder="name@example.com or @username" autocomplete="off"></label>
      <fieldset class="stack" style="border:0;padding:0;margin:0"><legend class="small muted">What they see of yours</legend>${levels}</fieldset>
      <div><button class="btn sm" type="submit" name="how" value="send">Send invite</button> <button class="btn ghost sm" type="submit" name="how" value="link">Make a link</button></div></form>${lockNote}${made}</section>`;
}
function vMadeLink() {
  const m = O.made, url = `${CONNECT}?c=${m.code}`;
  const sent = m.emailed === true ? 'We emailed them the link. ' : m.emailed === false ? 'The email didn’t go out, so send them this link. ' : '';
  return `<div class="stack" style="margin-top:10px"><p class="small">${kept(sent + 'Anyone with this link can connect with you for 14 days.')}</p>
    <div class="addrow"><input readonly value="${esc(url)}" aria-label="Invite link"><button class="btn sm" type="button" data-act="o-copy">Copy</button></div></div>`;
}
function vStartCalendar() {
  if (!O.plan?.can_start_calendar) return '';
  return `<form id="oNewCal" class="addrow" style="margin-top:10px"><input name="name" maxlength="40" placeholder="Family, Home…" aria-label="New shared calendar name" required><button class="btn sm" type="submit">Start</button></form>`;
}
function vPeek() {
  const p = O.peek;
  if (!p.ok) return `<p class="err">${esc(reasonText(p.reason))}</p>`;
  const what = p.kind === 'calendar' ? `${p.from_name} invited you to the ${p.calendar || 'shared'} calendar.` : `${p.from_name} wants to share calendars with you. They’d show you ${levelLabel(p.level).toLowerCase()}.`;
  return `<div class="stack"><p>${kept(what)}</p><div><button class="btn sm" data-act="o-acceptcode">Say yes</button></div></div>`;
}

/* ---------- actions ---------- */
function ouristAct(t) {
  const a = t.dataset.act, id = t.dataset.id;
  if (a === 'o-tip') { O.open = O.open === 'tip' ? null : 'tip'; return render(); }
  if (a === 'o-open') { O.open = O.open === id || !id ? null : id; return render(); }
  if (a === 'o-accept') return ouristDo(() => rpc('hourist_share_accept', { p_invite: id }), 'Connected. Their plans show here and in the app.');
  if (a === 'o-decline') return ouristDo(() => rpc('hourist_share_decline', { p_invite: id }), 'Declined.');
  if (a === 'o-cancelinv') return ouristDo(() => rpc('hourist_share_cancel_invite', { p_invite: id }), 'Invite cancelled.');
  if (a === 'o-ask-yes') return ouristDo(() => rpc('hourist_time_request_respond', { p_id: id, p_accept: true }), 'Said yes. It goes on both calendars.');
  if (a === 'o-ask-no') return ouristDo(() => rpc('hourist_time_request_respond', { p_id: id, p_accept: false }), 'We let them know.');
  if (a === 'o-ask-cancel') return ouristDo(() => rpc('hourist_time_request_cancel', { p_id: id }), 'Ask cancelled.');
  if (a === 'o-acceptcode') { const code = O.peekCode; O.peek = null; return ouristDo(() => rpc('hourist_share_accept', { p_code: code }), 'Connected. Their plans show here and in the app.'); }
  if (a === 'o-level') {
    const level = t.value, p = personOf(id), mine = shown(p?.i_share);
    if (O.plan) return ouristDo(() => rpc('hourist_web_grant_set', { p_viewer: id, p_level: level }),
      level === 'none' ? 'They no longer see your plans.' : `They now see ${levelLabel(level)}.`);
    if (!mine && level !== 'none') { toast('To start sharing with them, open Ourist in the app.'); return render(); }
    return ouristDo(() => rpc('hourist_share_grant_set', { p_viewer: id, p_category: '*', p_level: level }), level === 'none' ? 'They no longer see your plans.' : `They now see ${levelLabel(level)}.`);
  }
  if (a === 'o-copy') {
    const url = `${CONNECT}?c=${O.made?.code}`;
    return navigator.clipboard.writeText(url).then(() => toast('Link copied.'), () => toast('Select the link and copy it.'));
  }
  if (a === 'o-calinvite') {
    return ouristDo(async () => { const r = await rpc('hourist_web_invite', { p_level: 'full', p_calendar: id }); O.made = { code: r.code, calendar: id }; return r; },
      'Link made. Send it to who you want in this calendar.');
  }
  if (a === 'o-remove' || a === 'o-leave') {
    if (O.removeAsk !== id) { O.removeAsk = id; setTimeout(() => { if (O.removeAsk === id) { O.removeAsk = null; render(); } }, 6000); return render(); }
    O.removeAsk = null;
    return a === 'o-remove'
      ? ouristDo(() => rpc('hourist_share_remove', { p_other: id }), 'Removed. You stop seeing each other’s plans.')
      : ouristDo(() => rpc('hourist_share_calendar_leave', { p_id: id }), 'You left that calendar.');
  }
  if (a === 'o-edit') {
    const x = O.items.find((i) => i.id === id); if (!x) return;
    const li = t.closest('li'); document.querySelector('.oCal.editing')?.remove();
    li.insertAdjacentHTML('beforeend', vAddToCalendar(null, x).replace('class="card stack oCal"', 'class="card stack oCal editing"'));
  }
}
function ouristForms() {
  document.querySelectorAll('form.oAsk').forEach((f) => f.addEventListener('submit', (e) => {
    e.preventDefault(); const v = Object.fromEntries(new FormData(f)), start = new Date(`${v.day}T${v.start}`);
    const end = new Date(start.getTime() + Number(v.min) * 60000);
    ouristDo(() => rpc('hourist_time_request_send', { p_to: f.dataset.id, p_start: start.toISOString(), p_end: end.toISOString(), p_title: v.title.trim(), p_note: (v.note || '').trim() }), 'Asked. You’ll see their answer here and in the app.')
      .then(() => { O.open = null; render(); });
  }));
  $('#oInvite')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!O.plan?.can_invite) { O.lockNote = true; render(); return; }
    const f = e.target, how = e.submitter?.value || 'send', to = f.to.value.trim(), level = f.level.value || 'busy';
    const email = to.includes('@') && !to.startsWith('@') ? to : null, handle = !email && to ? to.replace(/^@/, '').toLowerCase() : null;
    if (how === 'send' && !to) { toast('Add their email or username, or make a link.'); return; }
    ouristDo(async () => {
      const r = await rpc('hourist_web_invite', { p_email: how === 'send' ? email : null, p_handle: how === 'send' ? handle : null, p_level: level });
      let emailed;
      if (how === 'send' && email) {
        // The same invite email the app sends, from The Hourist's own address, after the server checks it's yours.
        const { data, error } = await sb.functions.invoke('hourist-share-email', { body: { invite_id: r.id, email, code: r.code } });
        emailed = !error && data?.ok === true;
      }
      O.made = { code: r.code, emailed };
      return r;
    }, how === 'send' ? (handle ? `Invite sent to @${handle}. It shows in Ourist for them.` : 'Invite made.') : 'Link made. Send it to who you want to connect with.');
  });
  $('#oNewCal')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = e.target.elements.namedItem('name').value.trim(); if (!name) return;
    ouristDo(() => rpc('hourist_web_calendar_save', { p_id: crypto.randomUUID(), p_name: name, p_color: '8FAF8F' }), `Started ${name}. Invite people to it below.`);
  });
  $('#oCode')?.addEventListener('submit', async (e) => {
    e.preventDefault(); const code = ($('#oCodeIn').value.match(/hic_[0-9a-f]{32}/) || [''])[0];
    if (!code) return toast('That doesn’t look like an invite code. It starts with hic_.');
    try { O.peek = await rpc('hourist_share_invite_peek', { p_code: code }); O.peekCode = code; } catch (err) { toast(err.message); }
    render();
  });
}
// Shared-calendar items and Can edit items: add or change. Same rules as the app (newest change wins).
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form.oCal'); if (!f) return;
  e.preventDefault(); const v = Object.fromEntries(new FormData(f));
  const start = new Date(`${v.day}T${v.start}`), end = new Date(start.getTime() + Math.max(5, Number(v.min) || 60) * 60000);
  const old = f.dataset.id ? O.items.find((i) => i.id === f.dataset.id) : null, id = old?.id || crypto.randomUUID();
  const row = { id, calendar_id: f.dataset.cal || old?.calendar_id || null, source_id: old ? undefined : `web-${id}`, category: old?.category || null,
    start: start.toISOString(), end: end.toISOString(), all_day: false, title: v.title.trim(), notes: v.notes || '', visibility: 'full', updated_at: new Date().toISOString(), deleted: false };
  ouristDo(async () => {
    const r = await rpc('hourist_sync_push', { p_items: [row] });
    if ((r.rejected || []).length) throw new Error('That change didn’t go through. You may no longer be able to edit it.');
    if ((r.stale || []).length) throw new Error('Someone changed it more recently. We kept their change.');
  }, old ? 'Saved. It shows in the app on its next sync.' : 'Added to the calendar.').then(() => { O.open = null; render(); });
});

// planner.js can sign in and start loading before this file is read, so catch up once here.
if (S.session && !O.loading && !O.loaded) ouristLoad().then(render);
