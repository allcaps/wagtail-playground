const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

function jar(prefix = '/app/test') {
  const document = { cookie: '' };
  const context = vm.createContext({ URL, document });
  vm.runInContext(readFileSync('web/cookies.js', 'utf8').replace('export class', 'globalThis.RuntimeCookies = class'), context);
  return { cookies: new context.RuntimeCookies(prefix), document };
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

test('saved project cookies restore under a new runtime path without exposing HttpOnly values', () => {
  const { cookies } = jar();
  cookies.remember([
    ['Set-Cookie', 'sessionid=secret; Path=/app/test/; HttpOnly'],
    ['Set-Cookie', 'csrftoken=token; Path=/app/test/; Max-Age=3600'],
    ['Set-Cookie', 'admin=yes; Path=/app/test/admin'],
  ], 'http://localhost/app/test/');
  const saved = structuredClone(cookies.snapshot());
  const expiry = saved.find((cookie) => cookie.name === 'csrftoken').expires;
  cookies.clear();
  const reopened = jar('/app/new');
  reopened.cookies.restore(saved, 'http://localhost');
  assert.match(reopened.cookies.header('http://localhost/app/new/admin/'), /sessionid=secret/);
  assert.match(reopened.cookies.header('http://localhost/app/new/admin/'), /admin=yes/);
  assert.equal(reopened.cookies.header('http://localhost/app/test/admin/'), '');
  assert.equal(reopened.cookies.header('http://other.example/app/new/admin/'), '');
  assert.match(reopened.document.cookie, /Path=\/app\/new\//);
  assert.doesNotMatch(reopened.document.cookie, /secret/);
  assert.equal(reopened.cookies.snapshot().find((cookie) => cookie.name === 'csrftoken').expires, expiry);
});

test('expired and foreign-host saved cookies are discarded and secure scope survives restoration', () => {
  const { cookies } = jar();
  cookies.remember([['Set-Cookie', 'secure=yes; Path=/app/test/; Secure; Max-Age=3600']], 'https://localhost/app/test/');
  const saved = structuredClone(cookies.snapshot());
  const reopened = jar('/app/new');
  reopened.cookies.restore([null, { ...saved[0], expires: Date.now() - 1 }, { ...saved[0], host: 'other.example' }], 'https://localhost');
  assert.equal(reopened.cookies.header('https://localhost/app/new/'), '');
  reopened.cookies.restore(saved, 'https://localhost');
  assert.equal(reopened.cookies.header('http://localhost/app/new/'), '');
  assert.equal(reopened.cookies.header('https://localhost/app/new/'), 'secure=yes');
});

test('logout removes the saved session so it cannot return on reopening', () => {
  const { cookies } = jar();
  cookies.remember([['Set-Cookie', 'sessionid=secret; Path=/app/test/; HttpOnly']], 'http://localhost/app/test/');
  cookies.remember([['Set-Cookie', 'sessionid=; Path=/app/test/; HttpOnly; Max-Age=0']], 'http://localhost/app/test/');
  const reopened = jar('/app/new');
  reopened.cookies.restore(structuredClone(cookies.snapshot()), 'http://localhost');
  assert.equal(reopened.cookies.header('http://localhost/app/new/'), '');
});
