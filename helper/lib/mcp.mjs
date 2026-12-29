// Маленький клиент MCP (Streamable HTTP) с входом через браузер (OAuth 2.1 + PKCE).
// Нужен, чтобы генерация шла с подписки Krea / Magnific, без API-ключей.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { log, secs } from './log.mjs';

const b64 = b => Buffer.from(b).toString('base64url');
const PROTOCOL = '2025-06-18';

export class NeedLogin extends Error {}
class SessionLost extends Error {}

export class McpClient {
  constructor({ id, name, url, secretsDir, redirectUri }) {
    Object.assign(this, { id, name, url, redirectUri });
    this.file = path.join(secretsDir, `${id}.json`);
    this.store = null;
    this.session = null;
    this.ready = null;
    this.seq = 0;
  }

  async load() {
    if (!this.store) {
      try { this.store = JSON.parse(await fs.readFile(this.file, 'utf8')); } catch { this.store = {}; }
    }
    return this.store;
  }
  async save() {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    await fs.writeFile(this.file, JSON.stringify(this.store, null, 2), { mode: 0o600 });
  }
  async connected() { return Boolean((await this.load()).tokens?.access_token); }
  async logout() { this.store = {}; this.session = null; this.ready = null; await fs.rm(this.file, { force: true }); }

  // ---------- OAuth ----------
  async discover() {
    const u = new URL(this.url);
    const p = u.pathname.replace(/\/$/, '');
    const tryJson = async list => {
      for (const l of list) {
        try {
          const r = await fetch(l, { headers: { accept: 'application/json' } });
          if (r.ok) return await r.json();
        } catch { /* следующий адрес */ }
      }
      return null;
    };
    const res = await tryJson([
      `${u.origin}/.well-known/oauth-protected-resource${p}`,
      `${u.origin}/.well-known/oauth-protected-resource`,
    ]);
    const issuer = new URL(res?.authorization_servers?.[0] || u.origin);
    const ip = issuer.pathname.replace(/\/$/, '');
    const as = await tryJson([
      `${issuer.origin}/.well-known/oauth-authorization-server${ip}`,
      `${issuer.origin}${ip}/.well-known/oauth-authorization-server`,
      `${issuer.origin}/.well-known/openid-configuration${ip}`,
      `${issuer.origin}${ip}/.well-known/openid-configuration`,
    ]);
    if (!as) throw new Error(`${this.name}: не нашёл сервер входа`);
    return { as, scope: (res?.scopes_supported || []).join(' '), resource: res?.resource || this.url };
  }

  async startLogin() {
    await this.load();
    const { as, scope, resource } = await this.discover();
    if (!this.store.client || this.store.client.redirect !== this.redirectUri) {
      if (!as.registration_endpoint) throw new Error(`${this.name}: сервис не разрешает подключать новые приложения автоматически`);
      const r = await fetch(as.registration_endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Card Studio (local)',
          redirect_uris: [this.redirectUri],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          ...(scope ? { scope } : {}),
        }),
      });
      if (!r.ok) throw new Error(`${this.name}: регистрация приложения не прошла (${r.status}) ${(await r.text()).slice(0, 200)}`);
      const c = await r.json();
      this.store.client = { id: c.client_id, secret: c.client_secret, redirect: this.redirectUri };
    }
    const verifier = b64(crypto.randomBytes(32));
    const state = `${this.id}.${b64(crypto.randomBytes(16))}`;
    this.pending = { verifier, state, resource, token_endpoint: as.token_endpoint };
    await this.save();
    const q = new URL(as.authorization_endpoint);
    const params = {
      response_type: 'code', client_id: this.store.client.id, redirect_uri: this.redirectUri, state,
      code_challenge: b64(crypto.createHash('sha256').update(verifier).digest()), code_challenge_method: 'S256', resource,
      ...(scope ? { scope } : {}),
    };
    for (const [k, v] of Object.entries(params)) q.searchParams.set(k, v);
    return q.toString();
  }

  async finishLogin({ code, state }) {
    const p = this.pending;
    if (!p || p.state !== state) throw new Error('Вход устарел, начните ещё раз');
    this.pending = null; this.session = null; this.ready = null;
    this.store.auth = { token_endpoint: p.token_endpoint, resource: p.resource };
    await this.token({ grant_type: 'authorization_code', code, redirect_uri: this.redirectUri, code_verifier: p.verifier });
    log(this.name, 'вход выполнен через браузер, по аккаунту с подпиской');
  }

  async token(body) {
    const { client, auth } = this.store;
    const form = new URLSearchParams({ ...body, client_id: client.id, resource: auth.resource });
    if (client.secret) form.set('client_secret', client.secret);
    const r = await fetch(auth.token_endpoint, { method: 'POST', body: form, headers: { accept: 'application/json' } });
    const t = await r.json().catch(() => ({}));
    if (r.status >= 500) throw new Error(`${this.name}: сервер входа не отвечает (${r.status}), попробуйте позже`);
    if (!r.ok || !t.access_token) {
      delete this.store.tokens; await this.save(); // интерфейс снова покажет кнопку входа
      throw new NeedLogin(`${this.name}: вход не подтверждён, подключите заново`);
    }
    this.store.tokens = {
      access_token: t.access_token,
      refresh_token: t.refresh_token || this.store.tokens?.refresh_token,
      expires_at: t.expires_in ? Date.now() + t.expires_in * 1000 : null,
    };
    await this.save();
  }

  async refresh() {
    const rt = this.store.tokens?.refresh_token;
    if (!rt) throw new NeedLogin(`${this.name}: нужно войти заново`);
    if (!this.refreshing) log(this.name, 'продлеваю вход');
    // Несколько генераций идут сразу, а refresh-токен часто одноразовый: обновляем один раз на всех.
    this.refreshing ||= this.token({ grant_type: 'refresh_token', refresh_token: rt }).finally(() => { this.refreshing = null; });
    return this.refreshing;
  }

  // ---------- JSON-RPC ----------
  async post(msg, retried = false) {
    await this.load();
    const t = this.store.tokens;
    if (!t?.access_token) throw new NeedLogin(`${this.name} не подключён`);
    if (t.expires_at && t.expires_at < Date.now() + 30_000 && !retried) { await this.refresh(); return this.post(msg, true); }
    const r = await fetch(this.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        authorization: `Bearer ${this.store.tokens.access_token}`,
        'mcp-protocol-version': PROTOCOL,
        ...(this.session && msg.method !== 'initialize' ? { 'mcp-session-id': this.session } : {}),
      },
      body: JSON.stringify(msg),
      signal: AbortSignal.timeout(180_000),
    });
    if (r.status === 401 && !retried) { await this.refresh(); return this.post(msg, true); }
    if (r.status === 401) throw new NeedLogin(`${this.name}: нужно войти заново`);
    if (r.status === 404 && this.session) { this.session = null; this.ready = null; throw new SessionLost(`${this.name}: сеанс закончился, попробуйте ещё раз`); }
    if (!r.ok) throw new Error(`${this.name}: ошибка ${r.status} ${(await r.text()).slice(0, 300)}`);
    const sid = r.headers.get('mcp-session-id');
    if (sid) this.session = sid;
    if (msg.id === undefined) { await r.arrayBuffer(); return null; }
    if ((r.headers.get('content-type') || '').includes('text/event-stream')) return this.readSse(r, msg.id);
    return r.json();
  }

  async readSse(r, id) {
    const dec = new TextDecoder();
    let buf = '';
    for await (const chunk of r.body) {
      buf += dec.decode(chunk, { stream: true }).replace(/\r/g, '');
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const data = buf.slice(0, i).split('\n').filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n');
        buf = buf.slice(i + 2);
        if (!data) continue;
        const m = JSON.parse(data);
        if (m.id === id && (m.result || m.error)) return m;
      }
    }
    throw new Error(`${this.name}: соединение оборвалось до ответа`);
  }

  init() {
    this.ready ||= (async () => {
      const m = await this.post({
        jsonrpc: '2.0', id: ++this.seq, method: 'initialize',
        params: { protocolVersion: PROTOCOL, capabilities: {}, clientInfo: { name: 'card-studio', version: '1.0.0' } },
      });
      if (m.error) throw new Error(`${this.name}: ${m.error.message}`);
      await this.post({ jsonrpc: '2.0', method: 'notifications/initialized' });
    })().catch(e => { this.ready = null; throw e; });
    return this.ready;
  }

  /** Вызвать инструмент; возвращает разобранный JSON ответа (или текст). */
  async call(name, args = {}) {
    // Цену и готовность программа спрашивает постоянно, в журнал они попадают только с ошибкой.
    const quiet = /^(simulate_cost|get_job|get_model_schema)$/.test(name) || args.input && args.preflight, from = Date.now();
    if (!quiet) log(this.name, `запрос ${name} на ${new URL(this.url).host}`);
    try {
      const r = await this.request(name, args);
      if (!quiet) log(this.name, `ответ ${name} получен за ${secs(from)}`);
      return r;
    } catch (e) { log(this.name, `ошибка ${name}: ${e.message}`); throw e; }
  }
  async request(name, args) {
    const go = async () => { await this.init(); return this.post({ jsonrpc: '2.0', id: ++this.seq, method: 'tools/call', params: { name, arguments: args } }); };
    const m = await go().catch(e => { if (e instanceof SessionLost) return go(); throw e; });
    if (m.error) throw new Error(`${this.name}: ${m.error.message}`);
    const text = (m.result.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n');
    if (m.result.isError) throw new Error(`${this.name}: ${text.slice(0, 400)}`);
    if (m.result.structuredContent) return m.result.structuredContent;
    for (const c of m.result.content || []) {
      if (c.type === 'text') { try { return JSON.parse(c.text); } catch { /* не JSON */ } }
    }
    return text;
  }
}
