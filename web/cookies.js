// Synthetic responses do not install native HttpOnly cookies. Keep an explicit
// jar per launcher; mirror non-HttpOnly cookies for application JavaScript.
export class RuntimeCookies {
  constructor(prefix) {
    this.prefix = prefix;
    this.cookies = new Map();
  }

  remember(headers, requestURL) {
    const url = new URL(requestURL);
    for (const [name, value] of headers) {
      if (name.toLowerCase() !== 'set-cookie') continue;
      const [pair, ...parts] = value.split(';');
      const separator = pair.indexOf('=');
      if (separator < 1) continue;
      const attributes = Object.fromEntries(parts.map((part) => {
        const [key, ...rest] = part.trim().split('=');
        return [key.toLowerCase(), rest.length ? rest.join('=') : true];
      }));
      const domain = String(attributes.domain || url.hostname).replace(/^\./, '').toLowerCase();
      if (domain !== url.hostname) continue; // This proof of concept is host-only.
      const path = String(attributes.path || url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1));
      // Cookies must stay within this virtual application's URL space.
      const scopedPath = path === this.prefix || path.startsWith(`${this.prefix}/`) ? path : `${this.prefix}/`;
      const cookie = {
        name: pair.slice(0, separator).trim(), value: pair.slice(separator + 1),
        path: scopedPath, secure: !!attributes.secure, httpOnly: !!attributes.httponly,
        expires: attributes.expires ? Date.parse(attributes.expires) : Infinity,
      };
      if (Number.isNaN(cookie.expires)) cookie.expires = Infinity;
      if ('max-age' in attributes && /^-?\d+$/.test(String(attributes['max-age']))) {
        cookie.expires = Date.now() + Number(attributes['max-age']) * 1000;
      }
      const key = `${cookie.path}\n${cookie.name}`;
      if (cookie.expires <= Date.now()) this.cookies.delete(key);
      else this.cookies.set(key, cookie);
      if (!cookie.httpOnly) {
        let serialized = `${cookie.name}=${cookie.value}; Path=${cookie.path}; SameSite=Lax`;
        if (cookie.secure) serialized += '; Secure';
        // Native mirrors are session cookies; server expiry stays in this jar.
        if (cookie.expires <= Date.now()) serialized += '; Max-Age=0';
        document.cookie = serialized;
      }
    }
  }

  header(requestURL) {
    const url = new URL(requestURL);
    return [...this.cookies.values()]
      .filter((cookie) => cookie.expires > Date.now()
        && (!cookie.secure || url.protocol === 'https:')
        && (url.pathname === cookie.path || url.pathname.startsWith(cookie.path.endsWith('/') ? cookie.path : `${cookie.path}/`)))
      .sort((a, b) => b.path.length - a.path.length)
      .map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
  }

  clear() {
    for (const cookie of this.cookies.values()) {
      if (!cookie.httpOnly) {
        document.cookie = `${cookie.name}=; Path=${cookie.path}; Max-Age=0${cookie.secure ? '; Secure' : ''}`;
      }
    }
    this.cookies.clear();
  }
}
