const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function jar() {
  const document = { cookie: '' };
  const context = vm.createContext({ URL, document });
  vm.runInContext(readFileSync('web/cookies.js', 'utf8').replace('export class', 'globalThis.RuntimeCookies = class'), context);
  return { cookies: new context.RuntimeCookies('/app/test'), document };
}

test('multiple Set-Cookie headers survive; HttpOnly cookies stay out of document.cookie', () => {
  const { cookies, document } = jar();
  cookies.remember([
    ['Set-Cookie', 'csrftoken=token; Path=/app/test/; SameSite=Lax'],
    ['Set-Cookie', 'sessionid=secret; Path=/app/test/; HttpOnly'],
  ], 'http://localhost/app/test/');
  assert.match(cookies.header('http://localhost/app/test/admin/'), /csrftoken=token/);
  assert.match(cookies.header('http://localhost/app/test/admin/'), /sessionid=secret/);
  assert.match(document.cookie, /csrftoken=token/);
  assert.doesNotMatch(document.cookie, /secret/);
  assert.equal(cookies.header('http://localhost/app/other/'), '');
});

test('expiry, Max-Age precedence, secure cookies and path boundaries are honored', () => {
  const { cookies } = jar();
  cookies.remember([
    ['Set-Cookie', 'old=gone; Max-Age=0; Expires=Wed, 01 Jan 2099 00:00:00 GMT'],
    ['Set-Cookie', 'secure=yes; Secure; Path=/app/test/'],
    ['Set-Cookie', 'admin=yes; Path=/app/test/admin'],
  ], 'https://localhost/app/test/');
  assert.equal(cookies.header('http://localhost/app/test/'), '');
  assert.equal(cookies.header('https://localhost/app/test/administer/'), 'secure=yes');
  assert.equal(cookies.header('https://localhost/app/test/admin/'), 'admin=yes; secure=yes');
  cookies.remember([['Set-Cookie', 'admin=; Path=/app/test/admin; Max-Age=0']], 'https://localhost/app/test/');
  assert.equal(cookies.header('https://localhost/app/test/admin/'), 'secure=yes');
});

test('foreign domains are rejected and root paths are scoped to the runtime', () => {
  const { cookies } = jar();
  cookies.remember([
    ['Set-Cookie', 'bad=x; Domain=other.example'],
    ['Set-Cookie', 'local=yes; Path=/'],
  ], 'http://localhost/app/test/');
  assert.equal(cookies.header('http://localhost/app/test/'), 'local=yes');
  assert.equal(cookies.header('http://localhost/'), '');
});

test('native mirrors stay session-only while the jar honors server expiry', () => {
  const { cookies, document } = jar();
  cookies.remember([
    ['Set-Cookie', 'csrftoken=token; Path=/app/test/; Max-Age=3600'],
  ], 'http://localhost/app/test/');
  assert.equal(cookies.header('http://localhost/app/test/'), 'csrftoken=token');
  assert.doesNotMatch(document.cookie, /Expires|Max-Age/i);
  cookies.remember([
    ['Set-Cookie', 'csrftoken=; Path=/app/test/; Max-Age=0'],
  ], 'http://localhost/app/test/');
  assert.equal(cookies.header('http://localhost/app/test/'), '');
  assert.match(document.cookie, /Max-Age=0/);
});

test('disposing a jar clears credentials and removes only its native mirrors', () => {
  const { cookies, document } = jar();
  cookies.remember([
    ['Set-Cookie', 'csrftoken=token; Path=/app/test/; Secure'],
    ['Set-Cookie', 'sessionid=secret; Path=/app/test/; HttpOnly'],
  ], 'https://localhost/app/test/');
  cookies.clear();
  assert.equal(cookies.header('https://localhost/app/test/'), '');
  assert.equal(document.cookie, 'csrftoken=; Path=/app/test/; Max-Age=0; Secure');
  cookies.clear();
  assert.equal(cookies.cookies.size, 0);
});
