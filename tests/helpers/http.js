export function createCookieJar() {
  const cookies = new Map();

  return {
    capture(response) {
      const headerValues =
        typeof response.headers.getSetCookie === 'function'
          ? response.headers.getSetCookie()
          : [response.headers.get('set-cookie')].filter(Boolean);

      for (const header of headerValues) {
        if (!header) continue;
        const [pair] = header.split(';');
        const separator = pair.indexOf('=');
        if (separator === -1) continue;
        const name = pair.slice(0, separator).trim();
        const value = pair.slice(separator + 1).trim();
        const expired = /max-age=0/i.test(header) || /expires=thu, 01 jan 1970/i.test(header);
        if (!value || expired) cookies.delete(name);
        else cookies.set(name, value);
      }
    },

    header() {
      return [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
    },

    get(name) {
      return cookies.get(name) ?? null;
    },

    clear() {
      cookies.clear();
    }
  };
}

export async function request(baseUrl, path, { method = 'GET', body, jar } = {}) {
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (jar) {
    const cookie = jar.header();
    if (cookie) headers.cookie = cookie;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    redirect: 'manual',
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  jar?.capture(response);

  const contentType = response.headers.get('content-type') ?? '';
  let data = null;
  if (contentType.includes('application/json')) {
    data = await response.json();
  } else {
    data = await response.text();
  }

  return { status: response.status, headers: response.headers, data };
}