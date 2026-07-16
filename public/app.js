const $ = (id) => document.getElementById(id);
const MBTI_TYPES = [
  'ISTJ', 'ISFJ', 'INFJ', 'INTJ', 'ISTP', 'ISFP', 'INFP', 'INTP',
  'ESTP', 'ESFP', 'ENFP', 'ENTP', 'ESTJ', 'ESFJ', 'ENFJ', 'ENTJ',
];
let originalText = '';
let rewrittenText = '';

// which version the sender chose to send: 'original' or 'rewritten'
const chosenVersion = () =>
  document.querySelector('input[name="version"]:checked')?.value ?? 'rewritten';
const chosenText = () => (chosenVersion() === 'original' ? originalText : rewrittenText);

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'content-type': 'application/json' }, ...opts });
  if (res.status === 401 && path !== '/api/login') {
    show('login');
    throw new Error('unauthorized');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'request failed');
  return data;
}

function show(view) {
  for (const v of ['login', 'send', 'inbox']) $('view-' + v).hidden = v !== view;
  $('topbar').hidden = view === 'login';
  $('tab-send').classList.toggle('active', view === 'send');
  $('tab-inbox').classList.toggle('active', view === 'inbox');
}

function fillSelect(sel, people, useName) {
  sel.replaceChildren(
    ...people.map((p) => {
      const o = document.createElement('option');
      o.value = useName ? p.name : String(p.id);
      o.textContent = p.name;
      return o;
    })
  );
}

function setStatus(msg) {
  $('send-status').textContent = msg;
  $('send-status').hidden = !msg;
}

function setBusy(busy, msg) {
  for (const id of ['preview-btn', 'regen-btn', 'send-btn']) $(id).disabled = busy;
  if (busy) setStatus(msg);
}

async function loadInbox() {
  const msgs = await api('/api/inbox');
  $('inbox-empty').hidden = msgs.length > 0;
  $('inbox-list').replaceChildren(
    ...msgs.map((m) => {
      const li = document.createElement('li');
      const p = document.createElement('p');
      p.textContent = m.body;
      const date = document.createElement('span');
      date.className = 'date';
      date.textContent = m.date;
      li.append(p, date);
      return li;
    })
  );
}

async function loadMbti() {
  const counts = await api('/api/mbti');
  $('mbti-summary').hidden = counts.length === 0;
  $('mbti-list').replaceChildren(
    ...counts.map((c) => {
      const li = document.createElement('li');
      const type = document.createElement('span');
      type.className = 'mbti';
      type.textContent = c.mbti;
      const n = document.createElement('span');
      n.className = 'count';
      n.textContent = '×' + c.count;
      li.append(type, n);
      return li;
    })
  );
}

function updatePreviewText() {
  $('preview-text').textContent = chosenText();
}

function selectVersion(value) {
  const radio = document.querySelector(`input[name="version"][value="${value}"]`);
  if (radio) radio.checked = true;
  updatePreviewText();
}

async function doRewrite() {
  const text = $('send-text').value.trim();
  if (!text) return;
  originalText = text;
  setBusy(true, 'Rewriting…');
  try {
    const { rewritten } = await api('/api/rewrite', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    rewrittenText = rewritten;
    $('version-rewritten').disabled = false;
    selectVersion('rewritten');
    setStatus('');
  } catch {
    // rewrite failed — fall back to letting the sender send their original
    rewrittenText = '';
    $('version-rewritten').disabled = true;
    selectVersion('original');
    setStatus('Rewrite failed — you can still send your original.');
  } finally {
    $('preview-box').hidden = false;
    setBusy(false);
  }
}

$('login-btn').onclick = async () => {
  $('login-error').hidden = true;
  try {
    await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ name: $('login-name').value, pin: $('login-pin').value }),
    });
    $('login-pin').value = '';
    show('send');
  } catch {
    $('login-error').textContent = 'Login failed — wrong PIN?';
    $('login-error').hidden = false;
  }
};

$('logout-btn').onclick = async () => {
  try { await api('/api/logout', { method: 'POST' }); } catch {}
  show('login');
};

$('tab-send').onclick = () => show('send');
const refreshInbox = () => { loadInbox().catch(() => {}); loadMbti().catch(() => {}); };
$('tab-inbox').onclick = () => { show('inbox'); refreshInbox(); };
$('refresh-btn').onclick = refreshInbox;
$('preview-btn').onclick = doRewrite;
$('regen-btn').onclick = doRewrite;
for (const r of document.querySelectorAll('input[name="version"]')) r.onchange = updatePreviewText;

$('send-text').oninput = () => {
  $('preview-box').hidden = true; // edited text invalidates the previous preview
};

$('send-btn').onclick = async () => {
  const body = chosenText();
  if (!body) return;
  const mbti = $('send-mbti').value || null;
  setBusy(true, 'Sending…');
  try {
    await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify({
        recipient_id: Number($('send-to').value),
        body,
        mbti,
      }),
    });
    $('send-text').value = '';
    $('send-mbti').value = '';
    $('preview-box').hidden = true;
    setStatus('Sent ✓');
  } catch {
    setStatus('Send failed, please try again.');
  } finally {
    setBusy(false);
  }
};

function fillMbtiSelect(sel) {
  const none = document.createElement('option');
  none.value = '';
  none.textContent = '— none —';
  sel.replaceChildren(none, ...MBTI_TYPES.map((t) => {
    const o = document.createElement('option');
    o.value = t;
    o.textContent = t;
    return o;
  }));
}

async function init() {
  const people = await api('/api/people');
  fillSelect($('login-name'), people, true);
  fillSelect($('send-to'), people.filter((p) => p.ready), false);
  fillMbtiSelect($('send-mbti'));
  try {
    await api('/api/me');
    show('send');
  } catch {
    show('login');
  }
}

init();
