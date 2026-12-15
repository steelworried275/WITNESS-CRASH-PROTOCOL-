const chunkSize = 6 * 1024 * 1024;
const base64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export type TusTarget = {
  url: string;
  /** Identifies the upload destination and account across restarts. */
  destinationId: string;
  headers?: Readonly<Record<string, string>>;
  metadata?: Readonly<Record<string, string>>;
};

type TusSource = {
  size: number;
  read: (offset: number, length: number) => Uint8Array<ArrayBuffer> | Promise<Uint8Array<ArrayBuffer>>;
};

type TusRequest = (url: string, init: RequestInit) => Promise<Pick<Response, 'headers' | 'status'>>;

function encodeMetadata(value: string) {
  const bytes = new TextEncoder().encode(value);
  let encoded = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const left = bytes[index];
    const middle = bytes[index + 1] ?? 0;
    const right = bytes[index + 2] ?? 0;
    encoded += base64[left >> 2] + base64[((left & 3) << 4) | (middle >> 4)];
    encoded += index + 1 < bytes.length ? base64[((middle & 15) << 2) | (right >> 6)] : '=';
    encoded += index + 2 < bytes.length ? base64[right & 63] : '=';
  }
  return encoded;
}

function responseOffset(headers: Headers, limit: number) {
  const raw = headers.get('Upload-Offset');
  const offset = Number(raw);
  if (raw === null || !/^\d+$/.test(raw) || !Number.isSafeInteger(offset) || offset > limit) {
    throw new Error('Le serveur a renvoyé une position de reprise invalide.');
  }
  return offset;
}

export async function uploadTus(
  request: TusRequest,
  target: TusTarget,
  source: TusSource,
  resumeUrl: string | undefined,
  remember: (url: string) => Promise<void>,
) {
  const endpoint = new URL(target.url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) {
    throw new Error('L’URL d’envoi doit utiliser HTTPS.');
  }
  const headers = { ...target.headers, 'Tus-Resumable': '1.0.0' };
  function resourceUrl(location: string) {
    const resource = new URL(location, endpoint);
    if (resource.origin !== endpoint.origin || resource.username || resource.password) {
      throw new Error('Le serveur a renvoyé une URL d’envoi non autorisée.');
    }
    return resource.href;
  }
  async function send(url: string, init: RequestInit) {
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 90_000);
    try {
      return await request(url, {
        ...init, signal: abort.signal, redirect: 'error', credentials: 'omit',
      });
    } finally {
      clearTimeout(timeout);
    }
  }

  let url = resumeUrl && resourceUrl(resumeUrl);
  let offset = 0;
  if (url) {
    const response = await send(url, { method: 'HEAD', headers });
    if (response.status === 404 || response.status === 410) {
      url = undefined;
    } else {
      if (response.status !== 200 && response.status !== 204) {
        throw new Error(`Reprise de l’envoi refusée (HTTP ${response.status}).`);
      }
      if (response.headers.get('Upload-Length') !== String(source.size)) {
        throw new Error('La taille du clip a changé depuis le début de l’envoi.');
      }
      offset = responseOffset(response.headers, source.size);
    }
  }
  if (!url) {
    const metadata = Object.entries(target.metadata ?? {}).map(([key, value]) => {
      if (!/^[a-zA-Z0-9_-]+$/.test(key)) throw new Error('Métadonnée d’envoi invalide.');
      return value ? `${key} ${encodeMetadata(value)}` : key;
    }).join(',');
    const response = await send(endpoint.href, {
      method: 'POST',
      // Expo's Android transport substitutes a one-byte body when POST has no explicit body.
      body: new Uint8Array(0),
      headers: {
        ...headers,
        'Upload-Length': String(source.size),
        ...(metadata ? { 'Upload-Metadata': metadata } : {}),
      },
    });
    const location = response.headers.get('Location');
    if (response.status !== 201 || !location) {
      throw new Error(`Création de l’envoi refusée (HTTP ${response.status}).`);
    }
    url = resourceUrl(location);
    await remember(url);
  }
  while (offset < source.size) {
    const count = Math.min(chunkSize, source.size - offset);
    const bytes = await source.read(offset, count);
    if (bytes.byteLength !== count) throw new Error('Lecture incomplète du clip local.');
    const response = await send(url, {
      method: 'PATCH',
      headers: {
        ...headers,
        'Content-Type': 'application/offset+octet-stream',
        'Upload-Offset': String(offset),
      },
      body: bytes,
    });
    if (response.status !== 204) throw new Error(`Envoi interrompu (HTTP ${response.status}).`);
    const next = responseOffset(response.headers, source.size);
    if (next !== offset + count) throw new Error('Position d’envoi inattendue.');
    offset = next;
  }
}
