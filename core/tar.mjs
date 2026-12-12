const BLOCK = 512;
const decoder = new TextDecoder();

function readString(buf, start, len) {
  const slice = buf.subarray(start, start + len);
  const end = slice.indexOf(0);
  return decoder.decode(end === -1 ? slice : slice.subarray(0, end));
}

function readOctal(buf, start, len) {
  const s = readString(buf, start, len).trim();
  return s ? parseInt(s, 8) : 0;
}

function parsePax(data) {
  const out = {};
  const text = decoder.decode(data);
  let i = 0;
  while (i < text.length) {
    const sp = text.indexOf(' ', i);
    if (sp === -1) break;
    const len = parseInt(text.slice(i, sp), 10);
    if (!len) break;
    const record = text.slice(sp + 1, i + len - 1);
    const eq = record.indexOf('=');
    if (eq > 0) out[record.slice(0, eq)] = record.slice(eq + 1);
    i += len;
  }
  return out;
}

/**
 * Streams entries out of a gzip-compressed tarball.
 * `want(path, size)` decides whether file bytes are buffered; skipped files cost no memory.
 * Stops once `maxBytes` of decompressed input has been read.
 */
export async function* readTarGz(body, { want = () => true, maxBytes = 200 * 1024 * 1024 } = {}) {
  const stream = (body instanceof ReadableStream ? body : new Response(body).body)
    .pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();

  let buf = new Uint8Array(0);
  let total = 0;
  let done = false;

  async function fill(n) {
    while (buf.length < n && !done) {
      const r = await reader.read();
      if (r.done) { done = true; break; }
      total += r.value.length;
      if (total > maxBytes) { done = true; await reader.cancel().catch(() => {}); throw new Error('archive too large'); }
      const next = new Uint8Array(buf.length + r.value.length);
      next.set(buf);
      next.set(r.value, buf.length);
      buf = next;
    }
    return buf.length >= n;
  }

  function take(n) {
    const out = buf.subarray(0, n);
    buf = buf.subarray(n);
    return out;
  }

  async function skip(n) {
    while (n > 0) {
      if (buf.length === 0 && !(await fill(1))) return;
      const k = Math.min(n, buf.length);
      buf = buf.subarray(k);
      n -= k;
    }
  }

  let longName = null;
  let pax = null;

  while (await fill(BLOCK)) {
    const header = take(BLOCK);
    if (header.every((b) => b === 0)) break;

    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);
    const padded = Math.ceil(size / BLOCK) * BLOCK;

    if (type === 'L' || type === 'x' || type === 'g') {
      await fill(padded);
      const data = take(padded).slice(0, size);
      if (type === 'L') longName = readString(data, 0, data.length);
      else if (type === 'x') pax = parsePax(data);
      continue;
    }

    const prefix = readString(header, 345, 155);
    let path = readString(header, 0, 100);
    if (prefix) path = `${prefix}/${path}`;
    if (longName) path = longName;
    if (pax?.path) path = pax.path;
    longName = null;
    pax = null;

    const isFile = type === '0' || type === '\0' || type === '7';
    if (isFile && want(path, size)) {
      await fill(padded);
      const data = take(padded).slice(0, size);
      yield { path, size, data };
    } else {
      await skip(padded);
    }
  }
}

export function stripTopDir(path) {
  const i = path.indexOf('/');
  return i === -1 ? path : path.slice(i + 1);
}
