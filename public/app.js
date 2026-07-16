const $ = (id) => document.getElementById(id);
let previewText = '';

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

async function doRewrite() {
  const text = $('send-text').value.trim();
  if (!text) return;
  setBusy(true, 'Rewriting…');
  try {
    const { rewritten } = await api('/api/rewrite', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    previewText = rewritten;
    $('preview-text').textContent = rewritten;
    $('preview-box').hidden = false;
    setStatus('');
  } catch {
    setStatus('Rewrite failed, please try again.');
  } finally {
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
$('tab-inbox').onclick = () => { show('inbox'); loadInbox().catch(() => {}); };
$('refresh-btn').onclick = () => loadInbox().catch(() => {});
$('preview-btn').onclick = doRewrite;
$('regen-btn').onclick = doRewrite;

$('send-text').oninput = () => {
  $('preview-box').hidden = true; // edited text invalidates the previous preview
};

$('send-btn').onclick = async () => {
  setBusy(true, 'Sending…');
  try {
    await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ recipient_id: Number($('send-to').value), body: previewText }),
    });
    $('send-text').value = '';
    $('preview-box').hidden = true;
    setStatus('Sent ✓');
  } catch {
    setStatus('Send failed, please try again.');
  } finally {
    setBusy(false);
  }
};

async function init() {
  const people = await api('/api/people');
  fillSelect($('login-name'), people, true);
  fillSelect($('send-to'), people.filter((p) => p.ready), false);
  try {
    await api('/api/me');
    show('send');
  } catch {
    show('login');
  }
}

init();
