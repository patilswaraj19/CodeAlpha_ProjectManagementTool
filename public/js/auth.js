import { apiFetch, showToast } from './api.js';

const params = new URLSearchParams(window.location.search);
const next = params.get('next') || '/index.html';
const safeNext = next.startsWith('/') && !next.startsWith('//') ? next : '/index.html';

function selectTab(mode) {
  const isLogin = mode !== 'register';
  document.querySelector('#tab-login').setAttribute('aria-selected', String(isLogin));
  document.querySelector('#tab-register').setAttribute('aria-selected', String(!isLogin));
  document.querySelector('#panel-login').hidden = !isLogin;
  document.querySelector('#panel-register').hidden = isLogin;
  document.querySelector('#auth-alert').hidden = true;
}

function showError(msg) {
  const el = document.querySelector('#auth-alert');
  el.textContent = msg;
  el.hidden = false;
}

document.querySelector('#tab-login').addEventListener('click', () => selectTab('login'));
document.querySelector('#tab-register').addEventListener('click', () => selectTab('register'));

document.querySelector('#fill-demo-btn').addEventListener('click', () => {
  document.querySelector('#login-identifier').value = 'demo@flowboard.app';
  document.querySelector('#login-password').value = 'Demo@1234';
  document.querySelector('#login-submit').focus();
});

document.querySelector('#login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  document.querySelector('#auth-alert').hidden = true;
  const payload = Object.fromEntries(new FormData(e.currentTarget).entries());
  try {
    await apiFetch('/api/auth/login', { method: 'POST', body: payload });
    showToast('Signed in!', 'success');
    window.location.href = safeNext;
  } catch (err) {
    showError(err.message);
  }
});

document.querySelector('#register-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  document.querySelector('#auth-alert').hidden = true;
  const payload = Object.fromEntries(new FormData(e.currentTarget).entries());
  try {
    await apiFetch('/api/auth/register', { method: 'POST', body: payload });
    showToast('Account created!', 'success');
    window.location.href = safeNext;
  } catch (err) {
    showError(err.message);
  }
});
