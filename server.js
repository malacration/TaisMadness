const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const host = process.env.HOST || '0.0.0.0';
const port = Number(process.env.PORT || 3000);
const rootDir = __dirname;
const googleTokenUrl = 'https://oauth2.googleapis.com/token';

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.webp': 'image/webp'
};

let cachedGoogleToken = null;

function extractImageFromHtml(html, pageUrl) {
  function toAbsoluteUrl(value) {
    const candidate = String(value || '').trim();
    if (!candidate) return '';
    if (/^data:image\/|^about:|^javascript:/i.test(candidate)) return '';
    if (/(sprite|icon|logo|avatar|profile|placeholder|thumb)/i.test(candidate)) return '';
    try {
      return new URL(candidate, pageUrl).toString();
    } catch {
      return '';
    }
  }

  function firstAbsoluteFromList(candidates) {
    for (const candidate of candidates) {
      const absolute = toAbsoluteUrl(candidate);
      if (absolute) return absolute;
    }
    return '';
  }

  function extractMetaImages(key) {
    const patterns = [
      new RegExp(`<meta[^>]+property=["']${key}["'][^>]+content=["']([^"']+)["'][^>]*>`, 'ig'),
      new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${key}["'][^>]*>`, 'ig'),
      new RegExp(`<meta[^>]+name=["']${key}["'][^>]+content=["']([^"']+)["'][^>]*>`, 'ig'),
      new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${key}["'][^>]*>`, 'ig')
    ];
    const values = [];
    for (const pattern of patterns) {
      const matches = html.matchAll(pattern);
      for (const match of matches) {
        if (match?.[1]) values.push(match[1]);
      }
    }
    return values;
  }

  const metaCandidates = [
    ...extractMetaImages('og:image'),
    ...extractMetaImages('og:image:secure_url'),
    ...extractMetaImages('og:image:url'),
    ...extractMetaImages('twitter:image'),
    ...extractMetaImages('twitter:image:src')
  ];
  const metaImage = firstAbsoluteFromList(metaCandidates);
  if (metaImage) return metaImage;

  const linkImageMatches = html.matchAll(/<link[^>]+rel=["'][^"']*image_src[^"']*["'][^>]+href=["']([^"']+)["'][^>]*>/ig);
  const linkImages = Array.from(linkImageMatches, match => match?.[1]).filter(Boolean);
  const linkImage = firstAbsoluteFromList(linkImages);
  if (linkImage) return linkImage;

  const jsonLdMatches = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/ig);
  for (const jsonLdMatch of jsonLdMatches) {
    const rawJson = jsonLdMatch?.[1];
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson);
      const stack = Array.isArray(parsed) ? [...parsed] : [parsed];
      while (stack.length) {
        const node = stack.pop();
        if (!node || typeof node !== 'object') continue;
        const image = node.image;
        if (typeof image === 'string') {
          const imageUrl = toAbsoluteUrl(image);
          if (imageUrl) return imageUrl;
        }
        if (Array.isArray(image)) {
          const imageUrl = firstAbsoluteFromList(image);
          if (imageUrl) return imageUrl;
        }
        if (typeof image === 'object' && image?.url) {
          const imageUrl = toAbsoluteUrl(image.url);
          if (imageUrl) return imageUrl;
        }
        for (const value of Object.values(node)) {
          if (value && typeof value === 'object') stack.push(value);
        }
      }
    } catch {
      continue;
    }
  }

  const pictureMatches = html.matchAll(/<source[^>]+srcset=["']([^"']+)["'][^>]*>/ig);
  const pictureImages = Array.from(pictureMatches, match => match?.[1]?.split(',')[0]?.trim()?.split(/\s+/)?.[0]).filter(Boolean);
  const pictureImage = firstAbsoluteFromList(pictureImages);
  if (pictureImage) return pictureImage;

  const imageMatches = html.matchAll(/<img[^>]+(?:data-src|data-lazy-src|src)=["']([^"']+)["'][^>]*>/ig);
  const imgCandidates = Array.from(imageMatches, match => match?.[1]).filter(Boolean);
  return firstAbsoluteFromList(imgCandidates);
}

async function fetchPreviewImage(url) {
  const targetUrl = String(url || '').trim();
  if (!targetUrl) {
    throw new Error('URL do anúncio não informada.');
  }

  let normalizedUrl;
  try {
    normalizedUrl = new URL(targetUrl).toString();
  } catch {
    throw new Error('URL do anúncio inválida.');
  }

  if (/\.(avif|gif|jpe?g|png|webp)(\?|#|$)/i.test(normalizedUrl)) {
    return normalizedUrl;
  }

  const requestProfiles = [
    {
      'User-Agent': 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7'
    },
    {
      'User-Agent': 'WhatsApp/2.24.0 A',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7'
    },
    {
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7'
    }
  ];

  let lastError = null;

  for (const headers of requestProfiles) {
    try {
      const response = await fetch(normalizedUrl, {
        redirect: 'follow',
        headers
      });

      if (!response.ok) {
        lastError = new Error(`Falha ao ler anúncio (${response.status}).`);
        continue;
      }

      const contentType = response.headers.get('content-type') || '';
      if (contentType.startsWith('image/')) {
        return response.url || normalizedUrl;
      }

      const html = await response.text();
      const imageUrl = extractImageFromHtml(html, response.url || normalizedUrl);
      if (imageUrl) return imageUrl;
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError) {
    throw lastError;
  }
  throw new Error('Não foi possível encontrar uma imagem para o anúncio.');
}

function readRequestBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', chunk => {
      body += chunk;
      if (body.length > 1024 * 1024) {
        reject(new Error('Payload muito grande.'));
        request.destroy();
      }
    });
    request.on('end', () => resolve(body));
    request.on('error', reject);
  });
}

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload));
}

function columnIndexToLetter(index) {
  let current = index + 1;
  let result = '';

  while (current > 0) {
    const remainder = (current - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    current = Math.floor((current - 1) / 26);
  }

  return result;
}

function escapeSheetName(name) {
  return String(name).replace(/'/g, "''");
}

function getGoogleCredentials() {
  const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL;
  const privateKey = process.env.GOOGLE_PRIVATE_KEY?.replace(/\\n/g, '\n');

  if (!email || !privateKey) {
    throw new Error('Defina GOOGLE_SERVICE_ACCOUNT_EMAIL e GOOGLE_PRIVATE_KEY para editar a planilha.');
  }

  return { email, privateKey };
}

function createJwtAssertion(email, privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({
    iss: email,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: googleTokenUrl,
    exp: now + 3600,
    iat: now
  })).toString('base64url');
  const unsignedToken = `${header}.${payload}`;
  const signature = crypto.createSign('RSA-SHA256').update(unsignedToken).sign(privateKey, 'base64url');
  return `${unsignedToken}.${signature}`;
}

async function getGoogleAccessToken() {
  if (cachedGoogleToken && cachedGoogleToken.expiresAt > Date.now() + 60_000) {
    return cachedGoogleToken.accessToken;
  }

  const { email, privateKey } = getGoogleCredentials();
  const assertion = createJwtAssertion(email, privateKey);
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion
  });

  const response = await fetch(googleTokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Falha ao autenticar no Google (${response.status}): ${errorText}`);
  }

  const tokenData = await response.json();
  cachedGoogleToken = {
    accessToken: tokenData.access_token,
    expiresAt: Date.now() + (tokenData.expires_in || 3600) * 1000
  };

  return cachedGoogleToken.accessToken;
}

async function updateSheetCell({ sheetId, tabName, rowNumber, columnIndex, value }) {
  const accessToken = await getGoogleAccessToken();
  const columnLetter = columnIndexToLetter(columnIndex);
  const range = `'${escapeSheetName(tabName)}'!${columnLetter}${rowNumber}`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;

  const response = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=utf-8'
    },
    body: JSON.stringify({
      range,
      majorDimension: 'ROWS',
      values: [[value]]
    })
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Falha ao atualizar a planilha (${response.status}): ${errorText}`);
  }
}

async function updateSheetTitle({ sheetId, tabName, rowNumber, titleColumnIndex, title }) {
  return updateSheetCell({
    sheetId,
    tabName,
    rowNumber,
    columnIndex: titleColumnIndex,
    value: title
  });
}

function sendFile(filePath, response) {
  const extension = path.extname(filePath).toLowerCase();
  const contentType = mimeTypes[extension] || 'application/octet-stream';

  fs.createReadStream(filePath)
    .on('open', () => {
      response.writeHead(200, { 'Content-Type': contentType });
    })
    .on('error', () => {
      response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      response.end('Erro interno ao ler arquivo.');
    })
    .pipe(response);
}

function resolvePath(urlPath) {
  const decodedPath = decodeURIComponent(urlPath.split('?')[0]);
  const normalizedPath = path.normalize(decodedPath).replace(/^(\.\.[/\\])+/, '');
  return path.join(rootDir, normalizedPath);
}

const server = http.createServer((request, response) => {
  if (request.method === 'GET' && request.url?.startsWith('/api/preview-image')) {
    const requestUrl = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
    fetchPreviewImage(requestUrl.searchParams.get('url'))
      .then(imageUrl => {
        sendJson(response, 200, { ok: true, imageUrl });
      })
      .catch(error => {
        sendJson(response, 400, { ok: false, error: error.message });
      });
    return;
  }

  if (request.method === 'POST' && request.url === '/api/title') {
    readRequestBody(request)
      .then(body => {
        const payload = JSON.parse(body || '{}');
        const sheetId = String(payload.sheetId || '').trim();
        const tabName = String(payload.tabName || '').trim();
        const title = String(payload.title || '').trim();
        const rowNumber = Number(payload.rowNumber);
        const titleColumnIndex = Number(payload.titleColumnIndex);

        if (!sheetId || !tabName || !title) {
          throw new Error('sheetId, tabName e title são obrigatórios.');
        }

        if (!Number.isInteger(rowNumber) || rowNumber < 2) {
          throw new Error('rowNumber inválido.');
        }

        if (!Number.isInteger(titleColumnIndex) || titleColumnIndex < 0) {
          throw new Error('titleColumnIndex inválido.');
        }

        return updateSheetTitle({ sheetId, tabName, rowNumber, titleColumnIndex, title });
      })
      .then(() => {
        sendJson(response, 200, { ok: true });
      })
      .catch(error => {
        sendJson(response, 400, { ok: false, error: error.message });
      });
    return;
  }

  if (request.method === 'POST' && request.url === '/api/image-cache') {
    readRequestBody(request)
      .then(body => {
        const payload = JSON.parse(body || '{}');
        const sheetId = String(payload.sheetId || '').trim();
        const tabName = String(payload.tabName || '').trim();
        const imageUrl = String(payload.imageUrl || '').trim();
        const rowNumber = Number(payload.rowNumber);

        if (!sheetId || !tabName || !imageUrl) {
          throw new Error('sheetId, tabName e imageUrl são obrigatórios.');
        }

        if (!Number.isInteger(rowNumber) || rowNumber < 2) {
          throw new Error('rowNumber inválido.');
        }

        return updateSheetCell({
          sheetId,
          tabName,
          rowNumber,
          columnIndex: 12,
          value: imageUrl
        });
      })
      .then(() => {
        sendJson(response, 200, { ok: true });
      })
      .catch(error => {
        sendJson(response, 400, { ok: false, error: error.message });
      });
    return;
  }

  const requestPath = request.url === '/' ? '/index.html' : request.url;
  const filePath = resolvePath(requestPath);

  if (!filePath.startsWith(rootDir)) {
    response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Acesso negado.');
    return;
  }

  fs.stat(filePath, (error, stats) => {
    if (!error && stats.isFile()) {
      sendFile(filePath, response);
      return;
    }

    const fallbackPath = path.join(rootDir, 'index.html');
    fs.stat(fallbackPath, (fallbackError, fallbackStats) => {
      if (fallbackError || !fallbackStats.isFile()) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        response.end('Arquivo não encontrado.');
        return;
      }

      sendFile(fallbackPath, response);
    });
  });
});

server.listen(port, host, () => {
  console.log(`Servidor disponível em http://localhost:${port}`);
});
