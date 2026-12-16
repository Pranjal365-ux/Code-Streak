/* TDA Code Streak member portal. */
// Remove accidentally pasted credentials/tokens from the address bar and current history entry.
{
  const currentUrl = new URL(window.location.href);
  const sensitiveParams = ['password', 'access_token', 'refresh_token', 'token', 'apikey', 'secret', 'service_role'];
  if ([...currentUrl.searchParams.keys()].some((key) => sensitiveParams.includes(key.toLowerCase()))) {
    window.history.replaceState(null, document.title, `${currentUrl.pathname}${currentUrl.hash}`);
  }
}
const $ = (id) => document.getElementById(id);
const previewMode = false;
const configReady = typeof SUPABASE_URL === 'string' && /^https:\/\/.+\.supabase\.co$/.test(SUPABASE_URL)
  && typeof SUPABASE_ANON_KEY === 'string' && SUPABASE_ANON_KEY.length > 20 && !SUPABASE_ANON_KEY.includes('PASTE');
const db = configReady && window.supabase ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storage: window.localStorage } }) : null;
const IST = 'Asia/Kolkata';
const PTS = { Easy: 10, Medium: 20, Hard: 30 };
let currentMember = null;
let currentView = 'dashboard';
let portalData = null;
let boardPeriod = 'week';
let questionFilter = 'all';
let toastTimer = null;
let solutionVersions = [];
let contestCountdownTimer = null;
let manageUserSearch = '';

function istDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: IST, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const pick = (t) => parts.find((p) => p.type === t)?.value || '00';
  return `${pick('year')}-${pick('month')}-${pick('day')}`;
}
function addDays(iso, days) { const [y, m, d] = iso.split('-').map(Number); const dt = new Date(Date.UTC(y, m - 1, d + days)); return dt.toISOString().slice(0, 10); }
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function contestLink(value) {
  try {
    const url = new URL(String(value || ''));
    return url.protocol === 'https:' && !url.username && !url.password && ['leetcode.com','www.leetcode.com'].includes(url.hostname.toLowerCase()) && url.pathname.startsWith('/contest/') ? url.href : '';
  } catch { return ''; }
}
function parseCsv(text) {
  const rows = []; let row = []; let field = ''; let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted && ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
    else if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === ',') { row.push(field.trim()); field = ''; }
    else if (!quoted && (ch === '\n' || ch === '\r')) { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(field.trim()); if (row.some(Boolean)) rows.push(row); row = []; field = ''; }
    else field += ch;
  }
  row.push(field.trim()); if (row.some(Boolean)) rows.push(row);
  return rows;
}
function initials(name = 'Member') { return name.trim().split(/\s+/).slice(0, 2).map((x) => x[0]?.toUpperCase() || '').join('') || 'M'; }
function niceDate(iso, options = { weekday: 'short', day: 'numeric', month: 'short' }) { const [y, m, d] = iso.split('-').map(Number); return new Intl.DateTimeFormat('en-IN', { ...options, timeZone: IST }).format(new Date(Date.UTC(y, m - 1, d, 12))); }
function difficultyClass(value = '') { return String(value).toLowerCase(); }
function showToast(message) { const node = $('toast'); node.textContent = message; node.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => node.classList.add('hidden'), 3600); }
function showSelectedSolution() {
  const select = $('solution-view-language');
  const solution = solutionVersions[Number(select?.value)];
  if (!solution) return;
  $('solution-language-label').textContent = solution.language || 'Solution';
  $('solution-explanation').textContent = solution.explanation || '';
  $('solution-code').textContent = solution.code || '';
  const link = $('solution-link');
  if (solution.solution_url) { link.href = solution.solution_url; link.classList.remove('hidden'); }
  else { link.removeAttribute('href'); link.classList.add('hidden'); }
}
function setMessage(id, message = '', kind = 'error') { const node = $(id); if (!node) return; node.textContent = message; node.style.color = kind === 'success' ? 'var(--green)' : 'var(--red)'; }
async function readableFunctionError(error) {
  const fallback = error?.message || 'The Edge Function request failed.';
  if (error?.context instanceof Response) {
    try { const body = await error.context.clone().json(); if (body?.error || body?.message) return body.error || body.message; } catch {}
  }
  return fallback;
}
async function currentAccessToken() {
  const { data, error } = await db.auth.getSession();
  if (error) throw error;
  let session = data.session;
  if (!session) throw new Error('Your sign-in session expired. Sign out and sign in again, then retry.');
  if (!session.expires_at || session.expires_at * 1000 <= Date.now() + 60_000) {
    const { data: refreshed, error: refreshError } = await db.auth.refreshSession();
    if (refreshError || !refreshed.session) {
      throw new Error('Your sign-in session expired. Sign out and sign in again, then retry.');
    }
    session = refreshed.session;
  }
  return session.access_token;
}

function setScreen(screen) {
  document.body.classList.toggle('member-theme', screen === 'app');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#110b1d');
  $('auth-screen').classList.toggle('hidden', screen !== 'auth');
  $('password-screen').classList.toggle('hidden', screen !== 'password');
  $('app').classList.toggle('hidden', screen !== 'app');
}

async function signIn(event) {
  event.preventDefault();
  setMessage('login-message', '');
  if (!db) { setMessage('login-message', 'Live sign-in is not connected yet. Contact the TDA admin.'); return; }
  const email = $('login-email').value.trim().toLowerCase();
  const password = $('login-password').value;
  const button = $('login-form').querySelector('button[type="submit"]');
  button.disabled = true; button.textContent = 'Signing in…';
  try {
    const { data, error } = await db.auth.signInWithPassword({ email, password });
    if (error) throw error;
    const { data: member, error: profileError } = await db.rpc('get_my_account_status');
    if (profileError || !member) {
      await db.auth.signOut();
      throw new Error('This login is not linked to a member profile yet. Contact the TDA admin.');
    }
    currentMember = member;
    if (member.must_change_password) { setScreen('password'); return; }
    if (!member.username && member.role !== 'admin') { enterApp(); return; }
    await loadLivePortal();
    enterApp();
  } catch (error) {
    setMessage('login-message', error.message || 'Could not sign in. Check your learner ID and password.');
  } finally { button.disabled = false; button.innerHTML = 'Sign in <span aria-hidden="true">→</span>'; }
}

async function changeInitialPassword(event) {
  event.preventDefault();
  setMessage('password-message', '');
  const password = $('new-password').value;
  if (password.length < 12) return setMessage('password-message', 'Choose a password with at least 12 characters.');
  if (password !== $('confirm-password').value) return setMessage('password-message', 'The passwords do not match.');
  const button = $('password-form').querySelector('button[type="submit"]'); button.disabled = true; button.textContent = 'Saving…';
  try {
    const { error } = await db.functions.invoke('change-initial-password', { body: { new_password: password } });
    if (error) throw error;
    currentMember.must_change_password = false;
    if (!currentMember.username && currentMember.role !== 'admin') { enterApp(); return; }
    await loadLivePortal();
    enterApp();
  } catch (error) { setMessage('password-message', error.message || 'Could not update your password.'); }
  finally { button.disabled = false; button.textContent = 'Save password and continue →'; }
}

async function loadLivePortal() {
  if (!db) throw new Error('Database is not configured.');
  const { data, error } = await db.rpc('get_member_portal');
  if (error) throw new Error('Your account is signed in, but the member dashboard is not connected yet. Contact the TDA admin.');
  const { data: contestTotals, error: totalsError } = await db.rpc('get_leaderboard_contest_totals');
  if (totalsError) console.warn('Contest totals are not available for the leaderboard yet:', totalsError.message);
  portalData = data;
  const { data: contestEvents } = await db.from('contest_events').select('title,url,starts_at,event_type');
  const rows = Array.isArray(data?.contests) ? data.contests : [];
  const rowsByTitle = new Map(rows.map((contest) => [contest.title, contest]));
  const events = (contestEvents || []).map((event) => {
    const prior = rowsByTitle.get(event.title) || {};
    const starts = event.starts_at ? new Date(event.starts_at) : null;
    const end = starts ? starts.getTime() + 90 * 60 * 1000 : 0;
    const timingStatus = !starts ? 'unknown' : Date.now() < starts.getTime() ? 'upcoming' : Date.now() < end ? 'live' : 'completed';
    return { ...prior, title: event.title, day: prior.day || (starts ? istDate(starts) : ''), starts_at: event.starts_at, type: prior.type || event.event_type || 'LeetCode contest', time: prior.time || (starts ? new Intl.DateTimeFormat('en-IN',{hour:'numeric',minute:'2-digit',timeZone:IST}).format(starts)+' IST' : ''), status: timingStatus, url: event.url || prior.url };
  });
  const eventTitles = new Set(events.map((contest) => contest.title));
  portalData = { ...data, leaderboardContestTotals: contestTotals || [], contestEvents: contestEvents || [], contests: [...events, ...rows.filter((contest) => !eventTitles.has(contest.title))] };
  currentMember = { ...currentMember, ...(data?.member || {}) };
}

function enterApp() {
  setScreen('app');
  const name = currentMember?.name || 'Member';
  $('side-name').textContent = name;
  $('side-avatar').textContent = initials(name);
  $('top-avatar').textContent = initials(name);
  $('side-handle').textContent = currentMember?.username ? `@${currentMember.username}` : currentMember?.role === 'admin' ? 'Admin account' : 'Add LeetCode profile to unlock';
  const n = currentMember?.streak ?? 0;
  $('top-streak').textContent = `${n} day streak`;
  const now = new Date();
  $('today-label').textContent = new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'long', day: 'numeric', month: 'long' }).format(now);
  $('admin-nav').classList.toggle('hidden', currentMember?.role !== 'admin');
  const isAdmin = currentMember?.role === 'admin';
  if (isAdmin) currentView = 'admin';
  else if (!currentMember?.username) currentView = 'profile';
  document.querySelectorAll('[data-view]').forEach((button) => {
    const view = button.dataset.view;
    button.classList.toggle('hidden', isAdmin ? !['dashboard','leaderboard','admin','admin-users','profile'].includes(view) : ['admin','admin-users'].includes(view));
  });
  document.querySelector('.mobile-nav')?.classList.toggle('admin-mode', isAdmin);
  showView(currentView);
}

function navMarkup(active) {
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === active));
}
function showView(name) {
  if (contestCountdownTimer) { clearInterval(contestCountdownTimer); contestCountdownTimer = null; }
  const isAdmin = currentMember?.role === 'admin';
  if (isAdmin && !['dashboard','leaderboard','admin','admin-users','profile'].includes(name)) {
    name = 'admin';
    showToast('This section is not available to admin accounts.');
  }
  if (currentMember && !isAdmin && !currentMember.username && name !== 'profile') {
    name = 'profile';
    showToast('Add and verify your LeetCode profile to unlock the portal.');
  }
  if (['admin','admin-users'].includes(name) && currentMember?.role !== 'admin') name = 'dashboard';
  currentView = name; navMarkup(name);
  const root = $('view');
  const renderers = { dashboard: renderDashboard, questions: renderQuestions, progress: renderProgress, leaderboard: renderLeaderboard, contests: renderContests, profile: renderProfile, admin: renderAdmin, 'admin-users': renderAdminUsers };
  root.innerHTML = (renderers[name] || renderDashboard)();
  root.focus({ preventScroll: true });
  bindViewActions();
  if (name === 'contests') {
    updateContestCountdowns();
    contestCountdownTimer = setInterval(updateContestCountdowns, 1000);
  }
}

function memberData() { return portalData?.member || currentMember || { name: 'Member', streak: 0, solved: 0, points: 0, contestSolved: 0 }; }
function questionsData() { return portalData?.questions || []; }
function solutionActionMarkup(q) {
  const unlocked = Boolean(q.solved) || q.day < istDate();
  return unlocked
    ? `<button class="btn ghost small" data-action="view-solution" data-day="${escapeHtml(q.day)}">View optimal solution</button>`
    : `<span class="solution-lock-note">Solution unlocks after your verified solve or after ${escapeHtml(niceDate(addDays(q.day, 1), { day: 'numeric', month: 'short' }))} at 12:00 AM IST</span>`;
}
function todayQuestion() { return portalData?.today || null; }
function boardData() { return portalData?.leaderboards?.[boardPeriod] || portalData?.leaderboard || []; }
function leaderboardContestProblems(row) {
  const reported = Number(row.contest ?? row.contestSolved ?? row.contest_solved ?? row.contest_problems) || 0;
  const normalizedName = String(row.name || '').trim().toLocaleLowerCase();
  const aggregate = (portalData?.leaderboardContestTotals || []).find((item) => String(item.member_name || '').trim().toLocaleLowerCase() === normalizedName);
  const sharedCount = Number(aggregate?.contest_problems ?? aggregate?.all_problems) || 0;
  const ownFallback = row.isMe && !portalData?.leaderboardContestTotals?.length ? Number(memberData().contestSolved) || 0 : 0;
  return Math.max(reported, sharedCount, ownFallback);
}
function leaderboardPoints(row) { return (Number(row.points) || 0) + leaderboardContestProblems(row) * 15; }
function contestData() { return portalData?.contests || []; }
function contestTiming(contest) {
  const event = (portalData?.contestEvents || []).find((item) => item.title === contest.title);
  const startsAt = Date.parse(event?.starts_at || contest.starts_at || contest.held_at || '');
  if (!Number.isFinite(startsAt)) return { state: 'unknown', label: 'Start time unavailable' };
  const endsAt = Date.parse(event?.ends_at || contest.ends_at || '') || startsAt + 90 * 60 * 1000;
  const now = Date.now();
  const remaining = now < startsAt ? startsAt - now : endsAt - now;
  if (now >= endsAt) return { state: 'ended', label: 'Ended' };
  return { state: now < startsAt ? 'upcoming' : 'live', label: `${now < startsAt ? 'Starts in' : 'Ends in'} ${formatCountdown(remaining)}` };
}
function formatCountdown(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(seconds / 86400); const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60); const secs = seconds % 60;
  if (days) return `${days}d ${hours}h ${minutes}m`;
  if (hours) return `${hours}h ${minutes}m ${secs}s`;
  return `${minutes}m ${secs}s`;
}
function updateContestCountdowns() {
  document.querySelectorAll('[data-contest-clock]').forEach((node) => {
    const index = Number(node.dataset.contestClock);
    const contest = contestData()[index];
    if (!contest) return;
    const timing = contestTiming(contest);
    node.textContent = timing.label;
    node.dataset.state = timing.state;
    const card = node.closest('.contest-card');
    const state = card?.querySelector(`[data-contest-state="${index}"]`);
    if (state) state.textContent = timing.state === 'live' ? 'Live' : timing.state === 'upcoming' ? 'Upcoming' : timing.state === 'ended' ? 'Completed' : 'Time unavailable';
    const result = card?.querySelector(`[data-contest-result="${index}"]`);
    if (result && (contest.solved === undefined || contest.solved === null)) {
      result.innerHTML = timing.state === 'live'
        ? '<strong>In progress</strong><span>Result available when it ends</span>'
        : timing.state === 'ended'
          ? '<strong>Result pending</strong><span>Refresh to check LeetCode</span>'
          : '<strong>—</strong><span>Not started</span>';
    }
  });
}

function renderHeader(title, sub, action = '') {
  return `<div class="page-heading"><div><div class="eyebrow">TDA Code Streak</div><h1>${title}</h1><p>${sub}</p></div>${action ? `<div class="heading-actions">${action}</div>` : ''}</div>`;
}
function statCard(label, value, foot) { return `<article class="stat-card"><div class="stat-top"><span>${label}</span></div><div class="stat-value tabular-nums">${value}</div><div class="stat-foot">${foot}</div></article>`; }
function weekDots() {
  const today = istDate();
  const mondayOffset = (new Date(`${today}T12:00:00+05:30`).getUTCDay() + 6) % 7;
  const monday = addDays(today, -mondayOffset);
  const solved = new Set(questionsData().filter((q) => q.solved).map((q) => q.day));
  return ['M','T','W','T','F','S','S'].map((w, i) => {
    const day = addDays(monday, i); const cls = `${solved.has(day) ? 'done' : day < today ? 'missed' : ''} ${day === today ? 'today' : ''}`;
    return `<div class="day-dot ${cls}">${w}<i>${Number(day.slice(-2))}</i></div>`;
  }).join('');
}
function miniLeaderboard() {
  return boardData().slice().sort((a,b)=>leaderboardPoints(b)-leaderboardPoints(a)||b.streak-a.streak||a.name.localeCompare(b.name)).slice(0, 4).map((m, i) => `<div class="leader-row"><span class="rank ${i===0?'gold':''}">${i+1}</span><div><div class="leader-name">${escapeHtml(m.name)}</div><div class="leader-sub">${m.streak} day streak · ${m.solved} questions</div></div><div class="leader-points">${leaderboardPoints(m)}<small class="muted"> pts</small></div></div>`).join('');
}
function renderDashboard() {
  const m = memberData(); const q = todayQuestion(); const contestNext = contestData().find((c) => c.status === 'upcoming');
  const solvedCount = questionsData().filter((x) => x.solved).length;
  const dailyMarkup = q ? `<article class="daily-card"><div class="daily-top"><span class="eyebrow">Today · ${niceDate(istDate())}</span><span class="difficulty ${difficultyClass(q.difficulty)}">${escapeHtml(q.difficulty)}</span></div><h2>${escapeHtml(q.title)}</h2><p>${escapeHtml(q.note || 'Complete the assigned LeetCode problem. Accepted submissions are matched to this date.')}</p><div class="daily-meta"><span>${q.points ?? PTS[q.difficulty] ?? 0} points</span><span>Daily question</span><span>Accepted submission check</span></div><div class="daily-actions"><a class="btn" href="https://leetcode.com/problems/${encodeURIComponent(q.slug)}/" target="_blank" rel="noopener">Open LeetCode problem</a><button class="btn secondary" data-action="refresh-status">Check completion</button>${solutionActionMarkup(q)}</div><div class="progress-strip"><div><strong id="today-status">${q.solved ? 'Accepted solve recorded' : 'Waiting for an accepted submission'}</strong><div class="progress-track"><span style="width:${q.solved ? 100 : 14}%"></span></div></div><span>${q.solved ? 'Complete' : 'Auto-check every 5 min · check now'}</span></div></article>` : `<article class="panel"><div class="eyebrow">Today’s question</div><h2>No question scheduled</h2><p class="muted">The TDA admin has not added today’s LeetCode problem yet.</p></article>`;
  return `${renderHeader(`Hello, ${escapeHtml((m.name || 'Member').split(' ')[0])}`, 'Your scheduled challenge, verified activity, and current standings.')}
    <section class="grid stats-grid">${statCard('Current streak', `${m.streak ?? 0}<small> days</small>`, 'Keep the daily rhythm going', '✦')}${statCard('Questions solved', m.solved ?? solvedCount, 'Verified daily challenges', '▤')}${statCard('Your points', m.points ?? 0, 'Daily + contest points', '✧')}${statCard('Contest problems', m.contestSolved ?? 0, 'Across weekly contests', '♜')}</section>
    <section class="grid two-col"><div>
      ${dailyMarkup}
      <article class="panel"><div class="panel-head"><div><h2>This week</h2><small class="muted">Your verified activity · IST</small></div><button class="text-link" data-view-link="progress">View calendar →</button></div><div class="week-dots">${weekDots()}</div></article>
    </div><div class="grid"><article class="panel streak-panel"><div class="panel-head"><div><div class="eyebrow">Daily activity</div><h2>Current streak</h2></div></div><div class="streak-number">${m.streak ?? 0}<small> days</small></div><p class="muted">${(m.streak ?? 0) > 0 ? 'Based on accepted submissions for scheduled questions.' : 'Complete a scheduled question to start your streak.'}</p><div class="week-dots">${weekDots()}</div><button class="btn secondary small" data-view-link="progress">View progress</button></article>
      <article class="panel"><div class="panel-head"><h2>Leaderboard</h2><button class="text-link" data-view-link="leaderboard">Full leaderboard</button></div><div class="leader-list">${miniLeaderboard()}</div></article>
      <article class="panel"><div class="panel-head"><h2>Next contest</h2><button class="text-link" data-view-link="contests">Weekly contests</button></div>${contestNext ? `<div class="mini-contest"><div class="contest-date">${niceDate(contestNext.day)} · ${escapeHtml(contestNext.time)}</div><h3>${escapeHtml(contestNext.title)}</h3><p>${escapeHtml(contestNext.type)} · Results sync from LeetCode.</p></div>` : '<div class="empty-state"><strong>No upcoming contest</strong>New contest details will appear here after scheduling.</div>'}</article>
    </div></section>`;
}

function renderQuestions() {
  const qs = questionsData().slice().sort((a,b) => b.day.localeCompare(a.day));
  const rows = qs.filter((q) => questionFilter === 'all' || (questionFilter === 'solved' ? q.solved : !q.solved)).map((q) => `<article class="question-row"><div class="question-day">${niceDate(q.day, { weekday:'short', day:'numeric', month:'short' })}</div><div><div class="question-title">${escapeHtml(q.title)}</div><p><span class="difficulty ${difficultyClass(q.difficulty)}">${escapeHtml(q.difficulty)}</span> · ${q.points ?? PTS[q.difficulty] ?? 0} points · <span class="mono question-slug">${escapeHtml(q.slug)}</span></p>${solutionActionMarkup(q)}</div><div class="question-status ${q.solved?'status-ok':'status-pending'}">${q.solved?'Complete':'Not complete'}</div></article>`).join('');
  return `${renderHeader('Daily questions', 'Scheduled LeetCode problems with completion matched to accepted submissions.')}
    <section class="panel"><div class="panel-head"><div><h2>Challenge history</h2><small class="muted">Dates and completion are matched in India Standard Time.</small></div><div class="tabs"><button class="tab ${questionFilter==='all'?'active':''}" data-question-filter="all">All</button><button class="tab ${questionFilter==='solved'?'active':''}" data-question-filter="solved">Complete</button><button class="tab ${questionFilter==='open'?'active':''}" data-question-filter="open">To do</button></div></div><div class="question-list">${rows || `<div class="empty-state"><strong>${qs.length ? 'No questions match this filter' : 'No questions scheduled yet'}</strong>${qs.length ? 'Choose another filter to view the scheduled questions.' : 'Questions will appear here after the TDA admin adds them.'}</div>`}</div></section>
    <div class="legend"><span><i></i> Complete on LeetCode</span><span>Updates on request or during scheduled sync</span></div>`;
}

function calendarMarkup() {
  const today = istDate(); const [y,m] = today.split('-').map(Number); const first = new Date(y,m-1,1); const start = (first.getDay()+6)%7; const days = new Date(y,m,0).getDate();
  const qMap = new Map(questionsData().map((q) => [q.day, q]));
  const lead = '<div class="calendar-day blank"></div>'.repeat(start);
  let body = '';
  for(let d=1;d<=days;d++) { const day=`${today.slice(0,8)}${String(d).padStart(2,'0')}`; const q=qMap.get(day); const cls=q?.solved?'verified':q?.manual?'manual':q&&!q.solved&&day<today?'missed':''; body += `<div class="calendar-day ${cls} ${day===today?'today':''}" title="${q?`${q.title} · ${q.solved?'completed':q.manual?'admin note only':'not completed'}`:day}">${d}</div>`; }
  return `${lead}${body}`;
}
function renderProgress() {
  const m=memberData(); const qs=questionsData(); const solved=qs.filter(q=>q.solved).length; const points=qs.filter(q=>q.solved).reduce((n,q)=>n+(q.points??PTS[q.difficulty]??0),0);
  return `${renderHeader('My progress', 'Your completed questions, streak, and points. Daily completions are matched against LeetCode.')}
    <section class="grid stats-grid">${statCard('Current streak', `${m.streak??0}<small> days</small>`, 'Based on scheduled daily questions', '✦')}${statCard('Questions completed', solved, 'Matched to the assigned question and date', '✓')}${statCard('Daily points', points, 'Easy 10 · Medium 20 · Hard 30', '✧')}${statCard('Best streak', m.bestStreak??Math.max(m.streak??0,8), 'Your personal record', '♛')}</section>
    <section class="panel"><div class="panel-head"><div><h2>${new Intl.DateTimeFormat('en-IN',{month:'long',year:'numeric',timeZone:IST}).format(new Date())}</h2><small class="muted">A filled day means you completed the assigned daily challenge.</small></div><button class="btn ghost small" data-view-link="questions">Question history</button></div><div class="calendar-month"><div class="calendar-weekday">Mon</div><div class="calendar-weekday">Tue</div><div class="calendar-weekday">Wed</div><div class="calendar-weekday">Thu</div><div class="calendar-weekday">Fri</div><div class="calendar-weekday">Sat</div><div class="calendar-weekday">Sun</div>${calendarMarkup()}</div><div class="legend"><span><i></i> Completed question</span><span><i class="legend-manual"></i> Admin note (does not count)</span><span>Dashed = missed assigned question</span></div></section>`;
}

function renderLeaderboard() {
  const rows=boardData().slice().sort((a,b)=>leaderboardPoints(b)-leaderboardPoints(a)||b.streak-a.streak||a.name.localeCompare(b.name));
  const filtered=rows.filter((r)=>!$('leader-search')||r.name.toLowerCase().includes($('leader-search').value.toLowerCase()));
  return `${renderHeader('Leaderboard', 'Friendly competition, verified daily progress, and weekly contest points.')}
    <section class="panel"><div class="panel-head"><div><h2>Leaderboard</h2><small class="muted">Selected-period daily points plus all-time contest points (15 per solve).</small></div><div class="tabs"><button class="tab ${boardPeriod==='week'?'active':''}" data-board-period="week">This week</button><button class="tab ${boardPeriod==='month'?'active':''}" data-board-period="month">December</button><button class="tab ${boardPeriod==='all'?'active':''}" data-board-period="all">All time</button></div></div><div class="panel-head"><input id="leader-search" class="search" type="search" placeholder="Search members" aria-label="Search members"><span class="muted small">${filtered.length} members</span></div><div class="table-wrap"><table class="data-table"><thead><tr><th>Rank</th><th>Member</th><th class="right">Streak</th><th class="right">Solved</th><th class="right">Contest problems</th><th class="right">Points</th></tr></thead><tbody>${filtered.map((r,i)=>`<tr><td>${i+1}</td><td>${escapeHtml(r.name)}${r.isMe?' <span class="muted">· You</span>':''}</td><td class="right tabular-nums">${r.streak}</td><td class="right tabular-nums">${r.solved}</td><td class="right tabular-nums">${leaderboardContestProblems(r)}</td><td class="right tabular-nums"><strong>${leaderboardPoints(r)}</strong></td></tr>`).join('')||'<tr><td colspan="6"><div class="empty-state compact-empty"><strong>No members found</strong>Try another name.</div></td></tr>'}</tbody></table></div><div class="legend"><span>Daily points: Easy 10 · Medium 20 · Hard 30</span><span>Contest points: 15 per problem solved</span><span>Contest solves are shown across all contests</span></div></section>`;
}

function renderContests() {
  const contests=contestData().slice().sort((a,b)=>a.day.localeCompare(b.day));
  const nextContest=contests.find((contest)=>contest.status==='upcoming');
  return `${renderHeader('Weekly contests', 'Compete on LeetCode each week. Refresh to check your latest contest solves.')}
    <section class="grid stats-grid">${statCard('Problems solved', memberData().contestSolved??0, 'Across tracked contests')}${statCard('Contest points', (memberData().contestSolved??0)*15, '15 points per accepted problem')}${statCard('Contests with results', contests.filter(c=>c.status==='completed'&&c.solved!==undefined&&c.solved!==null).length, 'Results stored for your account')}${statCard('Next contest', nextContest?niceDate(nextContest.day,{weekday:'short',day:'numeric',month:'short'}):'—', nextContest?nextContest.time:'No upcoming contest')}</section>
    <section class="panel"><div class="panel-head"><div><h2>Contest schedule and results</h2><small class="muted">Times shown in IST. Refresh to check your latest LeetCode results.</small></div><div class="heading-actions" style="flex-wrap:wrap"><button class="btn ghost small" data-action="refresh-contest-results">Refresh contests now</button><a class="btn ghost small" href="https://leetcode.com/contest/" target="_blank" rel="noopener">LeetCode contests</a></div></div><div class="contest-list">${contests.map((c,index)=>{const link=contestLink(c.url);const timing=contestTiming(c);const hasResult=c.solved!==undefined&&c.solved!==null;return `<article class="contest-card"><div class="contest-datebox"><strong>${c.day.slice(-2)}</strong><span>${new Intl.DateTimeFormat('en-IN',{month:'short',timeZone:IST}).format(new Date(`${c.day}T12:00:00+05:30`))}</span></div><div class="contest-detail"><h3>${escapeHtml(c.title)}</h3><p>${escapeHtml(c.type)} · ${escapeHtml(c.time)} · <span data-contest-state="${index}">${timing.state==='live'?'Live':timing.state==='upcoming'?'Upcoming':timing.state==='ended'?'Completed':'Time unavailable'}</span></p><span class="contest-countdown" data-contest-clock="${index}" data-state="${timing.state}" aria-live="off">${escapeHtml(timing.label)}</span>${link?`<a class="text-link" href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Open contest</a>`:''}</div><div class="contest-result" data-contest-result="${index}">${c.status==='completed'?`<strong>${hasResult?`${c.solved} solved`:'Result unavailable'}</strong><span>${c.rank?`Rank ${c.rank}`:hasResult?'Synced from LeetCode':'Refresh to check LeetCode'}</span>`:c.status==='live'?'<strong>In progress</strong><span>Result available after the contest</span>':'<strong>—</strong><span>Not started</span>'}</div></article>`;}).join('') || '<div class="empty-state"><strong>No contests scheduled</strong>The TDA admin can add a contest link from Admin tools.</div>'}</div></section>`;
}

function renderProfile() {
  const m=memberData();
  const requiresLink = !m.username && m.role !== 'admin';
  const linkNotice = requiresLink ? '<div class="link-required" role="alert"><strong>Link your LeetCode profile to continue</strong><span>This is required before you can view questions, your streak, contests, or the leaderboard. Enter your public LeetCode username below and save it.</span></div>' : '';
  const accountOptions = m.username || m.role === 'admin' ? `<div class="admin-box"><h3>Change sign-in email</h3><p>New email changes require confirmation through Supabase before the new address can be used.</p><div class="field"><label for="profile-new-email">New email</label><input id="profile-new-email" type="email" autocomplete="email" value="${m.role === 'admin' ? 'admin@TDA.com' : ''}" placeholder="name@example.com"></div><button class="btn ghost small" data-action="change-email">Send confirmation</button></div><div class="admin-box"><h3>Change your password</h3><p>Use a private password of at least 12 characters. Don’t reuse your registration number.</p><div class="field"><label for="profile-new-password">New password</label><input id="profile-new-password" type="password" autocomplete="new-password" minlength="12"></div><div class="field"><label for="profile-confirm-password">Confirm new password</label><input id="profile-confirm-password" type="password" autocomplete="new-password" minlength="12"></div><button class="btn ghost small" data-action="change-password">Update password</button></div><div class="admin-box"><h3>Password and sign-in help</h3><p>Use your institutional learner ID. Never share your password or registration number. Contact the TDA admin for an account reset.</p><button class="btn ghost small" data-action="password-help">Get account help</button></div>` : '';
  const leetcodeMessage = m.role === 'admin' ? 'Optional for admins. Members need a public LeetCode username before they can use the portal.' : 'Enter your public LeetCode username. We check that the profile exists before unlocking the portal. Keep the profile public so accepted solutions and contest results can sync.';
  return `${renderHeader('My profile', requiresLink ? 'First, link your public LeetCode profile.' : 'Manage your LeetCode link and member account.')}${linkNotice}
    <section class="profile-grid"><article class="panel profile-card"><div class="avatar">${initials(m.name)}</div><h2>${escapeHtml(m.name||'Member')}</h2><p>ManComm · December DSA challenge</p><span class="pill">${m.role==='admin'?'Administrator':'Member account'}</span></article><article class="panel"><div class="panel-head"><h2>Account details</h2></div><div class="profile-detail"><span class="muted">Sign-in</span><strong>Institutional learner ID</strong></div><div class="profile-detail"><span class="muted">LeetCode username</span><strong>${m.username?`@${escapeHtml(m.username)}`:m.role==='admin'?'Optional for admin':'Required to continue'}</strong></div><div class="profile-detail"><span class="muted">Verification</span><strong>LeetCode accepted submissions</strong></div><div class="admin-box ${requiresLink?'link-required-box':''}"><h3>${m.username?'LeetCode profile':m.role==='admin'?'Optional LeetCode profile':'Required: add your LeetCode profile'}</h3><p>${leetcodeMessage}</p><div class="field"><label for="profile-username">LeetCode username</label><input id="profile-username" type="text" autocomplete="off" placeholder="e.g. your_leetcode_handle" value="${escapeHtml(m.username||'')}"></div><button class="btn small" data-action="save-username">${m.username?'Update username':m.role==='admin'?'Link optional profile':'Verify and continue'}</button></div>${accountOptions}</article></section>`;
}

function renderAdmin() {
  if (memberData().role !== 'admin') return `${renderHeader('Admin tools','You do not have admin access.') }<div class="empty-state"><strong>Restricted area</strong>Sign in with the TDA admin account to continue.</div>`;
  const scheduled = questionsData().slice().sort((a,b)=>a.day.localeCompare(b.day));
  const scheduledContests = (portalData?.contestEvents || []).map(event=>({title:event.title,day:event.starts_at?istDate(new Date(event.starts_at)):'Date unavailable',type:event.event_type})).sort((a,b)=>a.day.localeCompare(b.day));
  return `${renderHeader('Admin tools','Manage daily questions, contests, and verification.')}
    <section class="grid two-col">
      <div class="grid admin-column">
        <article class="panel"><div class="panel-head"><h2>Question schedule</h2><span class="pill">Admin only</span></div><p class="muted">Add one LeetCode problem per date. Use the official slug and difficulty.</p><textarea id="question-schedule" class="search" style="max-width:none;min-height:125px;resize:vertical" placeholder="2026-12-16,valid-parentheses,Easy\n2026-12-17,merge-intervals,Medium"></textarea><button class="btn small" data-action="save-questions">Save schedule</button></article>
        <article class="panel"><div class="panel-head"><h2>Scheduled questions</h2><span class="pill">${scheduled.length} total</span></div><div class="question-list">${scheduled.map(q=>`<div class="question-row"><div class="question-day">${niceDate(q.day)}</div><div><div class="question-title">${escapeHtml(q.title)}</div><p>${escapeHtml(q.difficulty)} · ${escapeHtml(q.slug)}</p></div><button class="btn ghost small danger-action" data-action="delete-question" data-day="${escapeHtml(q.day)}">Delete</button></div>`).join('')||'<div class="empty-state">No scheduled questions.</div>'}</div></article>
        <article class="panel"><div class="panel-head"><h2>Weekly contests</h2></div><p class="muted">Paste a LeetCode contest link and fetch its official title and start date. The link opens for members; their solved count syncs from LeetCode contest history after results are available.</p><div class="field"><label for="contest-url">LeetCode contest link</label><input id="contest-url" type="url" placeholder="https://leetcode.com/contest/weekly-contest-483/" required></div><button class="btn ghost small" data-action="resolve-contest">Fetch title and date</button><p id="contest-fetch-status" class="muted" role="status" aria-live="polite"></p><div class="field"><label for="contest-title">Contest title from LeetCode</label><input id="contest-title" type="text" placeholder="Paste a contest link first" maxlength="120" readonly></div><div class="field"><label for="contest-start">Start time (IST)</label><input id="contest-start" type="text" placeholder="Fetched from LeetCode" readonly><input id="contest-start-iso" type="hidden"></div><button id="save-contest" class="btn small" data-action="save-contest" disabled>Add contest</button><a class="btn ghost small" style="margin-left:8px" href="https://leetcode.com/contest/" target="_blank" rel="noopener">Find contest ↗</a></article>
        <article class="panel"><div class="panel-head"><h2>Scheduled contests</h2><span class="pill">${scheduledContests.length} total</span></div><div class="question-list">${scheduledContests.map(c=>`<div class="question-row"><div class="question-day">${escapeHtml(c.day)}</div><div><div class="question-title">${escapeHtml(c.title)}</div><p>${escapeHtml(c.type||'LeetCode contest')}</p></div><button class="btn ghost small danger-action" data-action="delete-contest" data-title="${escapeHtml(c.title)}">Delete</button></div>`).join('')||'<div class="empty-state">No scheduled contests.</div>'}</div></article>
      </div>
      <article class="panel"><div class="panel-head"><h2>Add optimal solution</h2><span class="pill">Admin only</span></div><p class="muted">Save one solution for this question and language. Repeat with another language to add another option. Members can view saved solutions after their LeetCode-verified solve or after that date ends at midnight IST.</p><div class="field"><label for="solution-day">Question date</label><select id="solution-day" class="search" style="max-width:none"><option value="">Choose a scheduled question</option>${scheduled.map(q=>`<option value="${escapeHtml(q.day)}">${escapeHtml(q.day)} · ${escapeHtml(q.title)}</option>`).join('')}</select></div><div class="field"><label for="solution-language">Solution language</label><select id="solution-language" class="search" style="max-width:none"><option>Python 3</option><option>C++</option><option>Java</option><option>JavaScript</option><option>TypeScript</option><option>C</option><option>C#</option><option>Go</option><option>Rust</option><option>Kotlin</option><option>Swift</option><option>Ruby</option><option>PHP</option><option>Other</option></select></div><div class="field"><label for="solution-code">Optimal solution code</label><textarea id="solution-code" class="search" style="max-width:none;min-height:190px;resize:vertical" maxlength="30000" placeholder="Paste the solution code"></textarea></div><div class="field"><label for="solution-explanation">Explanation (optional)</label><textarea id="solution-explanation" class="search" style="max-width:none;min-height:90px;resize:vertical" maxlength="10000" placeholder="Briefly explain the approach and complexity"></textarea></div><div class="field"><label for="solution-url">LeetCode editorial link (optional)</label><input id="solution-url" type="url" placeholder="https://leetcode.com/.../"></div><button class="btn small" data-action="save-question-solution">Save solution</button></article>
    </section>`;
}

function renderAdminUsers() {
  if (memberData().role !== 'admin') return `${renderHeader('Manage users','You do not have admin access.')}<div class="empty-state"><strong>Restricted area</strong>Sign in with the TDA admin account to continue.</div>`;
  const people = portalData?.adminMembers || [];
  const members = people.filter(m => m.role !== 'admin');
  const filteredMembers = members.filter(m => `${m.name} ${m.username || ''} ${m.id}`.toLocaleLowerCase().includes(manageUserSearch.trim().toLocaleLowerCase()));
  return `${renderHeader('Manage users','Create member accounts or remove a member account.')}
    <section class="grid two-col">
      <article class="panel"><div class="panel-head"><div><h2>Member accounts</h2><small class="muted">${members.length} accounts · first sign-in uses the temporary registration number password</small></div></div><div class="field"><label for="member-file">Sanitized member CSV</label><input id="member-file" class="search file-input" type="file" accept=".csv,text/csv" aria-label="Choose sanitized member CSV"><small class="field-help">CSV columns: name, learner ID email, registration number. The registration number is not saved to the member table.</small></div><button class="btn secondary small" data-action="provision-members">Create member accounts</button><p id="member-import-status" class="form-status" role="status" aria-live="polite">Add LeetCode usernames later in member profiles. Do not include phone numbers or unrelated IDs.</p></article>
      <article class="panel"><div class="panel-head"><div><h2>Manage member accounts</h2><small class="muted">Delete only when an account should be permanently removed.</small></div></div><div class="field"><label for="manage-user-search">Find a member</label><input id="manage-user-search" class="search" style="max-width:none" type="search" value="${escapeHtml(manageUserSearch)}" placeholder="Search name, username, or account ID"></div><div class="table-wrap"><table class="data-table user-table"><thead><tr><th>Member</th><th>LeetCode</th><th class="right">Account ID</th><th class="right">Action</th></tr></thead><tbody>${filteredMembers.map(m=>`<tr><td><strong>${escapeHtml(m.name)}</strong></td><td>${m.username?`<span class="mono">@${escapeHtml(m.username)}</span>`:'<span class="muted">Not linked</span>'}</td><td class="right tabular-nums">${escapeHtml(m.id)}</td><td class="right"><button class="btn ghost small danger-action" data-action="delete-member" data-member-id="${escapeHtml(m.id)}" data-member-name="${escapeHtml(m.name)}">Delete</button></td></tr>`).join('')||`<tr><td colspan="4"><div class="empty-state compact-empty"><strong>${members.length?'No members match this search':'No member accounts yet'}</strong>${members.length?'Try a different name, username, or ID.':'Create accounts from the CSV form.'}</div></td></tr>`}</tbody></table></div></article>
    </section>`;
}

function bindViewActions() {
  document.querySelectorAll('[data-view]').forEach((b)=>b.onclick=()=>showView(b.dataset.view));
  document.querySelectorAll('[data-view-link]').forEach((b)=>b.onclick=()=>showView(b.dataset.viewLink));
  document.querySelectorAll('[data-action="close-solution"]').forEach((b)=>b.onclick=()=>$('solution-dialog')?.close());
  const solutionLanguage=$('solution-view-language');
  if(solutionLanguage)solutionLanguage.onchange=showSelectedSolution;
  document.querySelectorAll('[data-action="view-solution"]').forEach((b)=>b.onclick=async()=>{
    if(!db)return showToast('The Supabase connection is unavailable.');
    b.disabled=true;b.textContent='Loading solution…';
    try {
      const {data,error}=await db.rpc('get_my_question_solution',{p_day:b.dataset.day});
      if(error)throw error;
      solutionVersions=Array.isArray(data)?data:(data?[data]:[]);
      if(!solutionVersions.length)return showToast('The admin has not added a solution for this question yet.');
      const languageSelect=$('solution-view-language');
      languageSelect.replaceChildren(...solutionVersions.map((solution,index)=>{const option=document.createElement('option');option.value=String(index);option.textContent=solution.language;return option;}));
      const question=questionsData().find(q=>q.day===b.dataset.day);
      $('solution-heading').textContent=`Optimal solution${question?.title?` · ${question.title}`:''}`;
      languageSelect.value='0';
      showSelectedSolution();
      $('solution-dialog').showModal();
    } catch(e) {
      const message=e.message||'Could not load the solution.';
      showToast(message.includes('solution_locked')?'Solution unlocks after your verified solve or after the question date ends at midnight IST.':message);
    } finally {b.disabled=false;b.textContent='View optimal solution';}
  });
  document.querySelectorAll('[data-board-period]').forEach((b)=>b.onclick=()=>{boardPeriod=b.dataset.boardPeriod;showView('leaderboard');});
  document.querySelectorAll('[data-question-filter]').forEach((b)=>b.onclick=()=>{questionFilter=b.dataset.questionFilter;showView('questions');});
  const search=$('leader-search'); if(search) search.oninput=()=>{const value=search.value;showView('leaderboard');const next=$('leader-search');next.value=value;next.focus();next.setSelectionRange(value.length,value.length);};
  const userSearch=$('manage-user-search'); if(userSearch) userSearch.oninput=()=>{manageUserSearch=userSearch.value;showView('admin-users');const next=$('manage-user-search');next.focus();next.setSelectionRange(manageUserSearch.length,manageUserSearch.length);};
  document.querySelectorAll('[data-action="refresh-status"]').forEach((b)=>b.onclick=async()=>{if(previewMode){showToast('Preview only: no LeetCode check was made.');return;}b.disabled=true;b.textContent='Checking…';try{const {data,error}=await db.functions.invoke('sync',{body:{}});if(error)throw error;if(data?.error)throw new Error(data.error);await loadLivePortal();showView(currentView);showToast(data?.cooldown?'Checked recently; showing latest verified progress.':`LeetCode checked: ${data?.ok ?? 0} account updated.`);}catch(e){showToast(e.message||'Could not check LeetCode right now.');}finally{b.disabled=false;b.textContent='Check verification';}});
  document.querySelectorAll('[data-action="refresh-contest-results"]').forEach((b)=>b.onclick=async()=>{if(previewMode){showToast('Preview only: no LeetCode check was made.');return;}b.disabled=true;b.textContent='Refreshing…';try{const {data,error}=await db.functions.invoke('sync',{body:{}});if(error)throw error;if(data?.error)throw new Error(data.error);await loadLivePortal();showView('contests');showToast(`Contest results refreshed from LeetCode (${data?.checked??0} account checked).`);}catch(e){showToast(e.message||'Could not refresh contest results.');}finally{b.disabled=false;b.textContent='Refresh contests now';}});
  document.querySelectorAll('[data-action="save-username"]').forEach((b)=>b.onclick=async()=>{
    const username=$('profile-username')?.value.trim();
    if(!username)return showToast('Enter your LeetCode username first.');
    if(!db)return showToast('The Supabase connection is unavailable.');
    b.disabled=true;b.textContent='Checking profile…';
    try {
      const accessToken=await currentAccessToken();
      const {data:verified,error:verifyError}=await db.functions.invoke('sync',{body:{action:'verify_username',username},headers:{Authorization:`Bearer ${accessToken}`}});
      if(verifyError)throw new Error(await readableFunctionError(verifyError));
      if(verified?.error)throw new Error(verified.error);
      if(!verified?.username)throw new Error('The deployed sync function is outdated. Update it in Supabase before linking profiles.');
      const {error}=await db.rpc('set_my_leetcode_username',{p_username:verified.username});
      if(error)throw error;
      currentMember.username=verified.username;
      $('side-handle').textContent=`@${verified.username}`;
      await loadLivePortal();enterApp();showView('profile');
      b.textContent='Checking activity…';
      try {
        const {data,error:syncError}=await db.functions.invoke('sync',{body:{}});
        if(syncError)throw new Error(await readableFunctionError(syncError));
        if(data?.error)throw new Error(data.error);
        await loadLivePortal();enterApp();showView('profile');
        showToast(data?.failed?`Profile linked; LeetCode sync reported ${data.failed} issue. The dashboard will retry on schedule.`:'LeetCode profile linked and checked.');
      } catch(syncError) { showToast(`Profile linked. The initial sync failed: ${syncError.message||'unknown error'}. It will retry on schedule.`); }
    } catch(e) { showToast(e.message||'Could not verify your LeetCode username.'); }
    finally { b.disabled=false;b.textContent=currentMember?.username?'Update username':'Verify and continue'; }
  });
  document.querySelectorAll('[data-action="change-password"]').forEach((b)=>b.onclick=async()=>{const password=$('profile-new-password')?.value||'';const confirm=$('profile-confirm-password')?.value||'';if(password.length<12)return showToast('Use at least 12 characters for your new password.');if(password!==confirm)return showToast('The new passwords do not match.');if(!db||previewMode)return showToast('Preview only: no password was changed.');b.disabled=true;try{const {error}=await db.auth.updateUser({password});if(error)throw error;$('profile-new-password').value='';$('profile-confirm-password').value='';showToast('Password updated. Use the new password next time you sign in.');}catch(e){showToast(e.message||'Could not update the password.');}finally{b.disabled=false;}});
  document.querySelectorAll('[data-action="change-email"]').forEach((b)=>b.onclick=async()=>{const email=$('profile-new-email')?.value.trim()||'';if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return showToast('Enter a complete email address.');if(!db||previewMode)return showToast('The Supabase connection is unavailable.');b.disabled=true;b.textContent='Sending…';try{const {error}=await db.auth.updateUser({email});if(error)throw error;showToast('Confirmation sent. Follow the links Supabase emails to your current and new addresses.');}catch(e){showToast(e.message||'Could not request the email change.');}finally{b.disabled=false;b.textContent='Send confirmation';}});
  document.querySelectorAll('[data-action="save-questions"]').forEach((b)=>b.onclick=async()=>{if(!db||previewMode)return showToast('Preview only: questions were not saved.');const questions=($('question-schedule')?.value||'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean).map(line=>{const [day,problem,difficulty,title]=line.split(/[\t,]/).map(x=>x.trim());const slug=problem?.match(/problems\/([^/?#]+)/)?.[1]||problem;return {day,slug,difficulty,title};});if(!questions.length)return showToast('Add at least one question row.');if(questions.some(q=>!q.day||!q.slug||!q.difficulty))return showToast('Use: YYYY-MM-DD, problem slug or link, Easy/Medium/Hard.');b.disabled=true;try{const {data,error}=await db.rpc('admin_upsert_questions',{p_questions:questions});if(error)throw error;await loadLivePortal();showView('admin');showToast(`${data} question${data===1?'':'s'} saved.`);}catch(e){showToast(e.message||'Could not save the schedule.');}finally{b.disabled=false;}});
  document.querySelectorAll('[data-action="save-question-solution"]').forEach((b)=>b.onclick=async()=>{
    const day=$('solution-day')?.value;
    const language=$('solution-language')?.value.trim();
    const code=$('solution-code')?.value;
    const explanation=$('solution-explanation')?.value||'';
    const solutionUrl=$('solution-url')?.value.trim()||null;
    if(!day)return showToast('Choose a scheduled question date.');
    if(!language||!code.trim())return showToast('Enter the solution language and code.');
    if(solutionUrl){try{const u=new URL(solutionUrl);if(u.protocol!=='https:'||!['leetcode.com','www.leetcode.com'].includes(u.hostname.toLowerCase()))throw new Error();}catch{return showToast('Use a valid HTTPS LeetCode editorial link, or leave it blank.');}}
    if(!db)return showToast('The Supabase connection is unavailable.');
    b.disabled=true;b.textContent='Saving…';
    try {
      const {error}=await db.rpc('admin_upsert_question_solution',{p_day:day,p_language:language,p_code:code,p_explanation:explanation,p_solution_url:solutionUrl});
      if(error)throw error;
      $('solution-code').value='';$('solution-explanation').value='';$('solution-url').value='';
      showToast('Optimal solution saved. It stays locked until verified or the IST cutoff.');
    } catch(e) {showToast(e.message||'Could not save the solution.');}
    finally {b.disabled=false;b.textContent='Save solution';}
  });
  document.querySelectorAll('[data-action="delete-question"]').forEach((b)=>b.onclick=async()=>{if(!confirm(`Delete the scheduled question for ${b.dataset.day}? Verified solve records for that date will also be removed.`))return;if(!db||previewMode)return showToast('Preview only: no question was deleted.');b.disabled=true;try{const {error}=await db.rpc('admin_delete_question',{p_day:b.dataset.day});if(error)throw error;await loadLivePortal();showView('admin');showToast('Question and linked solve records deleted.');}catch(e){showToast(e.message||'Could not delete the question.');}finally{b.disabled=false;}});
  document.querySelectorAll('[data-action="delete-contest"]').forEach((b)=>b.onclick=async()=>{const title=b.dataset.title;if(!confirm(`Delete “${title}” for all members? Its schedule entry, LeetCode results, and related points will be removed. Future syncs will keep it deleted until you add it again.`))return;if(!db)return showToast('The Supabase connection is unavailable.');b.disabled=true;try{const {error}=await db.rpc('admin_delete_contest_event',{p_title:title});if(error)throw error;await loadLivePortal();showView('admin');showToast('Contest and all its saved results deleted.');}catch(e){showToast(e.message||'Could not delete the contest.');}finally{b.disabled=false;}});
  document.querySelectorAll('[data-action="manual-mark"]').forEach((b)=>b.onclick=async()=>{const memberId=Number($('manual-member')?.value);const day=$('manual-day')?.value;if(!memberId||!day)return showToast('Choose a member and scheduled date.');if(!db||previewMode)return showToast('Preview only: no admin note was saved.');b.disabled=true;try{const {error}=await db.rpc('admin_mark_manual_solve',{p_member_id:memberId,p_day:day});if(error)throw error;await loadLivePortal();showView('admin');showToast('Admin note saved. Verified points and streaks are unchanged.');}catch(e){showToast(e.message||'Could not save the admin note.');}finally{b.disabled=false;}});
  document.querySelectorAll('[data-action="delete-member"]').forEach((b)=>b.onclick=async()=>{const memberId=Number(b.dataset.memberId);const name=b.dataset.memberName||'this member';if(!memberId||!confirm(`Permanently delete ${name} and all their progress and contest results? This cannot be undone.`))return;if(prompt(`Type DELETE ${name} to confirm:`)!==`DELETE ${name}`)return showToast('Deletion cancelled: confirmation text did not match.');if(!db)return showToast('The Supabase connection is unavailable.');b.disabled=true;b.textContent='Deleting…';try{const {data,error}=await db.functions.invoke('delete-member',{body:{member_id:memberId}});if(error)throw new Error(await readableFunctionError(error));if(data?.error)throw new Error(data.error);await loadLivePortal();showView('admin');showToast(`${name} and their account data were deleted.`);}catch(e){showToast(e.message||'Could not delete this member.');}finally{b.disabled=false;b.textContent='Delete';}});
  document.querySelectorAll('[data-action="resolve-contest"]').forEach((b)=>b.onclick=async()=>{const url=contestLink($('contest-url')?.value.trim());const status=$('contest-fetch-status');if(!url){status.textContent='Enter a valid LeetCode contest URL first.';return;}if(!db)return showToast('The Supabase connection is unavailable.');b.disabled=true;b.textContent='Fetching…';status.textContent='Fetching the official contest details from LeetCode…';try{const {data,error}=await db.functions.invoke('sync',{body:{action:'resolve_contest',url}});if(error)throw new Error(await readableFunctionError(error));if(data?.error)throw new Error(data.error);if(!data?.title||!data?.starts_at)throw new Error('The deployed sync function is outdated. Update it in Supabase before fetching contest details.');$('contest-title').value=data.title;$('contest-start-iso').value=data.starts_at;$('contest-start').value=new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:IST}).format(new Date(data.starts_at));$('save-contest')?.removeAttribute('disabled');status.textContent='Title and start time loaded from LeetCode.';}catch(e){const message=e.message||'Could not fetch contest details.';status.textContent=message.includes('link_a_leetcode_username_first')?'The deployed sync function is outdated. Redeploy the latest supabase/sync.ts; contest lookup does not require an admin LeetCode username.':message;}finally{b.disabled=false;b.textContent='Fetch title and date';}});
  $('contest-url')?.addEventListener('input',()=>{if($('contest-title'))$('contest-title').value='';if($('contest-start'))$('contest-start').value='';if($('contest-start-iso'))$('contest-start-iso').value='';$('save-contest')?.setAttribute('disabled','');$('contest-fetch-status').textContent='';});
  document.querySelectorAll('[data-action="save-contest"]').forEach((b)=>b.onclick=async()=>{const title=$('contest-title')?.value.trim();const startsAt=$('contest-start-iso')?.value;const url=contestLink($('contest-url')?.value.trim());if(!title||!startsAt||!url)return showToast('Fetch the contest details from a valid LeetCode link first.');if(!db)return showToast('The Supabase connection is unavailable.');b.disabled=true;try{const {error}=await db.rpc('admin_upsert_contest_event',{p_title:title,p_starts_at:startsAt,p_url:url});if(error)throw error;await loadLivePortal();showView('admin');showToast('Contest link and fetched date added.');}catch(e){showToast(e.message||'Could not save the contest.');}finally{b.disabled=false;}});
  document.querySelectorAll('[data-action="provision-members"]').forEach((b)=>b.onclick=async()=>{
    if(!db||previewMode)return showToast('Preview only: no accounts were created.');
    const input=$('member-file'), file=input?.files?.[0];
    if(!file)return showToast('Choose the sanitized member CSV first.');
    if(file.size>500_000)return showToast('CSV is too large. Choose the roster-only file.');
    let parsed;
    try { parsed=parseCsv(await file.text()); } catch { return showToast('Could not read that CSV file.'); }
    if(parsed.length && /name/i.test(parsed[0][0]||'') && /(email|learner)/i.test(parsed[0][1]||'')) parsed=parsed.slice(1);
    const rows=parsed.map((r)=>({name:r[0]||'',email:(r[1]||'').toLowerCase(),initial_password:r[2]||''}));
    if(!rows.length)return showToast('The selected CSV has no member rows.');
    if(rows.some(r=>!r.name||!/^\S+@\S+\.\S+$/.test(r.email)||r.initial_password.length<8))return showToast('Each CSV row needs name, learner ID email, and registration number (at least 8 characters).');
    if(rows.length>115)return showToast('Import at most 115 rows in one pass (114 roster members plus one demo account).');
    if(new Set(rows.map(r=>r.email)).size!==rows.length)return showToast('The CSV contains duplicate email addresses. Remove duplicates before importing.');
    const status=$('member-import-status');b.disabled=true;let created=0,skipped=0,failed=[];
    try {
      for(let i=0;i<rows.length;i+=20){
        status.textContent=`Creating accounts ${Math.min(i+20,rows.length)} of ${rows.length}…`;
        const {data,error}=await db.functions.invoke('provision-members',{body:{members:rows.slice(i,i+20)}});
        if(error)throw error;
        created+=data?.created||0;skipped+=data?.skipped||0;failed.push(...(data?.failures||[]));
      }
      status.textContent=`Done: ${created} created, ${skipped} already provisioned, ${failed.length} need review.${failed.length?' '+failed.map(f=>`${f.email}: ${f.reason}`).join('; '):''}`;
      input.value='';showToast(`Account import finished: ${created} created, ${skipped} skipped, ${failed.length} need review.`);
    } catch(e) {
      status.textContent='Import stopped. No passwords are shown here. Check the Edge Function response, then retry only rows that were not created.';
      showToast(e.message||'Account import failed.');
    } finally { b.disabled=false; }
  });
  document.querySelectorAll('[data-action="password-help"]').forEach((b)=>b.onclick=()=>showToast('Contact the TDA admin to reset your member password.'));
  document.querySelectorAll('[data-action="admin-placeholder"]').forEach((b)=>b.onclick=()=>showToast('This admin action will be wired during the database phase.'));
}

document.querySelectorAll('[data-toggle-password]').forEach((b)=>b.addEventListener('click',()=>{const field=$(b.dataset.togglePassword);field.type=field.type==='password'?'text':'password';b.setAttribute('aria-label',field.type==='password'?'Show password':'Hide password');}));
$('login-form').addEventListener('submit', signIn);
$('password-form').addEventListener('submit', changeInitialPassword);
$('logout-button').addEventListener('click',async()=>{if(db&&!previewMode) await db.auth.signOut();currentMember=null;portalData=null;setScreen('auth');$('login-form').reset();});
$('top-avatar').addEventListener('click',()=>showView('profile'));
$('mobile-menu').addEventListener('click',()=>showToast('Use the navigation bar at the bottom of the screen.'));

window.TDA_APP_READY = Boolean(db);
if (db) {
  $('login-fallback')?.classList.add('hidden');
  $('login-email').disabled = false;
  $('login-password').disabled = false;
  $('login-form').querySelector('button[type="submit"]').disabled = false;
} else if ($('login-fallback')) {
  $('login-fallback').textContent = 'Sign-in is unavailable because the Supabase client or config.js did not load. The details were not sent.';
}

if (db) {
  $('auth-screen').classList.add('hidden');
  db.auth.getSession().then(async({data,error})=>{
    if(error) throw error;
    if(!data.session){$('auth-screen').classList.remove('hidden');return;}
    const {data:member,error:memberError}=await db.rpc('get_my_account_status');
    if(memberError||!member) throw memberError||new Error('This signed-in account is not linked to a member profile.');
    currentMember=member;
    if(member.must_change_password){setScreen('password');return;}
    if(!member.username && member.role !== 'admin'){enterApp();return;}
    await loadLivePortal();enterApp();
  }).catch((error)=>{
    $('auth-screen').classList.remove('hidden');
    setMessage('login-message',`Your session is saved, but the member dashboard could not load: ${error.message||'unknown error'}. Refresh to retry or sign out and try again.`);
  });
}
