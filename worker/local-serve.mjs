// Local preview without workerd: node local-serve.mjs  ->  http://127.0.0.1:8794
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import worker from './src/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(here, 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };

const sqlite = new DatabaseSync(':memory:');
sqlite.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));
const load = path.join(here, '..', 'data', 'load.sql');
if (fs.existsSync(load)) sqlite.exec(fs.readFileSync(load, 'utf8'));

class Stmt {
  constructor(sql, args = []) { this.sql = sql; this.args = args; }
  bind(...args) { return new Stmt(this.sql, args); }
  async first() { return sqlite.prepare(this.sql).get(...this.args) ?? null; }
  async all() { return { results: sqlite.prepare(this.sql).all(...this.args) }; }
  async run() { sqlite.prepare(this.sql).run(...this.args); return { success: true }; }
}
const DB = { prepare: (sql) => new Stmt(sql) };

const env = { DB, SITE_URL: 'http://127.0.0.1:8794' };
const ctx = { waitUntil: () => {} };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1:8794');
    const file = path.join(PUBLIC, decodeURIComponent(url.pathname));
    if (file.startsWith(PUBLIC) && fs.existsSync(file) && fs.statSync(file).isFile()) {
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      return res.end(fs.readFileSync(file));
    }
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length && !['GET', 'HEAD'].includes(req.method) ? Buffer.concat(chunks) : undefined;
    const r = await worker.fetch(new Request(url, { method: req.method, headers: req.headers, body, redirect: 'manual' }), env, ctx);
    const headers = Object.fromEntries(r.headers);
    res.writeHead(r.status, headers);
    res.end(Buffer.from(await r.arrayBuffer()));
  })
  .listen(8794, '127.0.0.1', () => console.log('Yselo local http://127.0.0.1:8794'));
