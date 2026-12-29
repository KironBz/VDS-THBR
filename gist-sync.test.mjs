// Pruebas de aceptación · Estándar GitHub Gist 2.0 · gameplay-tracker
// Uso:  node tests/gist-sync.test.mjs
// Todo es ficticio: API de GitHub simulada, almacenamiento y reloj falsos.
// El cifrado (PBKDF2 600 000 + AES-GCM) es el real de Node (Web Crypto).
import fs from "node:fs";
import { setImmediate as tick } from "node:timers/promises";

const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
const src = html.match(/<script id="motor">([\s\S]*?)<\/script>/)[1];
const M = new Function(src + "\nreturn {crearMotor,crearCifrado,validarDatos,normalizarLegado,etapasPara,K,PERFIL,ErrSync};")();

const TOKEN = "ghp_" + "A1b2C3d4E5".repeat(4).slice(0, 36);
const FRASE = "frase de prueba local 2026";
const FRASE2 = "otra frase distinta 2027!";

/* ---------------- dobles de prueba ---------------- */
class Almacen {
  constructor() { this.m = new Map(); this.fallar = false; this.escrituras = []; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { if (this.fallar) throw new Error("QuotaExceededError"); this.m.set(k, String(v)); this.escrituras.push(k); }
  removeItem(k) { this.m.delete(k); }
}

class Reloj {
  constructor() { this.t = Date.parse("2026-12-27T18:00:00Z"); this.timers = new Map(); this.id = 0; }
  now() { return this.t; }
  setTimeout(f, ms) { const id = ++this.id; this.timers.set(id, { f, at: this.t + ms }); return id; }
  clearTimeout(id) { this.timers.delete(id); }
  async avanzar(ms) {
    const fin = this.t + ms;
    for (;;) {
      const due = [...this.timers.entries()].filter(([, x]) => x.at <= fin).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.t = Math.max(this.t, due[1].at);
      this.timers.delete(due[0]);
      due[1].f();
      await tick();
    }
    this.t = fin;
  }
}

class GitHub {
  constructor() { this.gists = new Map(); this.log = []; this.reglas = []; this.n = 0; this.token = TOKEN; this.scopes = "gist"; }
  nuevoId() { return (++this.n).toString(16).padStart(32, "0"); }
  resp(status, datos, headers = {}) {
    const hs = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
    return { status, ok: status >= 200 && status < 300, headers: { get: (k) => hs[k.toLowerCase()] ?? null },
      json: async () => JSON.parse(JSON.stringify(datos)), text: async () => typeof datos === "string" ? datos : JSON.stringify(datos) };
  }
  completo(g) {
    const files = {};
    for (const [n, c] of Object.entries(g.files)) files[n] = { filename: n, content: c, truncated: false };
    return { id: g.id, public: g.public, description: g.description, files, truncated: false, updated_at: new Date(g.v * 1000 + 1.7e12).toISOString() };
  }
  conteo(metodo, prefijo) { return this.log.filter(r => r.metodo === metodo && r.ruta.startsWith(prefijo)).length; }
  escrituras() { return this.log.filter(r => r.metodo !== "GET").length; }
  regla(cuando, hacer, veces = 1) { this.reglas.push({ cuando, hacer, veces }); }
  async fetch(url, init = {}) {
    const u = new URL(url);
    const req = { metodo: init.method || "GET", ruta: u.pathname + u.search, cuerpo: init.body ? JSON.parse(init.body) : null, auth: init.headers && init.headers.Authorization, signal: init.signal };
    this.log.push({ metodo: req.metodo, ruta: req.ruta });
    for (const r of this.reglas) {
      if (r.veces > 0 && r.cuando(req)) { r.veces--; const res = await r.hacer(req, this); if (res) return res; }
    }
    return this.manejar(req);
  }
  manejar(req) {
    if (req.auth !== "Bearer " + this.token) return this.resp(401, { message: "Bad credentials" });
    const { metodo, ruta } = req;
    if (metodo === "GET" && ruta === "/user") return this.resp(200, { login: "tester" }, { "X-OAuth-Scopes": this.scopes });
    if (metodo === "GET" && ruta.startsWith("/gists?")) {
      return this.resp(200, [...this.gists.values()].reverse().map(g => ({ id: g.id, public: g.public, description: g.description, files: Object.fromEntries(Object.keys(g.files).map(n => [n, { filename: n }])) })));
    }
    if (metodo === "POST" && ruta === "/gists") {
      const g = { id: this.nuevoId(), public: req.cuerpo.public === true, description: req.cuerpo.description, files: {}, v: 1 };
      for (const [n, f] of Object.entries(req.cuerpo.files)) g.files[n] = f.content;
      this.gists.set(g.id, g);
      return this.resp(201, this.completo(g));
    }
    const m = ruta.match(/^\/gists\/([a-f0-9]+)$/);
    if (m) {
      const g = this.gists.get(m[1]);
      if (!g) return this.resp(404, { message: "Not Found" });
      if (metodo === "GET") return this.resp(200, this.completo(g));
      if (metodo === "PATCH") {
        const nuevos = { ...g.files };
        for (const [n, f] of Object.entries(req.cuerpo.files)) { if (f === null) delete nuevos[n]; else nuevos[n] = f.content; }
        if (!Object.keys(nuevos).length) return this.resp(422, { message: "Validation Failed" });
        g.files = nuevos; g.v++;
        return this.resp(200, this.completo(g));
      }
    }
    return this.resp(404, { message: "Not Found" });
  }
  unico() { return [...this.gists.values()][0]; }
}

const sinRed = () => { throw new TypeError("fetch failed"); };

function locksFalsos() {
  const ocupados = new Set();
  return { async request(nombre, opc, cb) {
    if (ocupados.has(nombre)) return cb(null);
    ocupados.add(nombre);
    try { return await cb({}); } finally { ocupados.delete(nombre); }
  } };
}

function dispositivo(gh, o = {}) {
  const almacen = o.almacen || new Almacen();
  const reloj = o.reloj || new Reloj();
  const red = { online: true };
  const motor = M.crearMotor({
    storage: almacen, fetch: (u, i) => gh.fetch(u, i), now: () => reloj.now(),
    setTimeout: (f, ms) => reloj.setTimeout(f, ms), clearTimeout: (i) => reloj.clearTimeout(i),
    locks: o.locks || null, online: () => red.online, uuid: () => crypto.randomUUID(), crypto, AbortController, tabId: o.tabId
  });
  motor.iniciar();
  return { motor, almacen, reloj, red, S: () => motor._interno.S(), rt: () => motor._interno.rt };
}

const ejemplo = (n = 1) => ({
  games: [{ id: "g1", name: "Juego Ñandú 🎮 " + n, color: "#D85A30" }],
  items: { g1: [
    { id: "v1", type: "vod", label: "Live áéíóú 🚀", parentId: null, status: 1 },
    { id: "p1", type: "gameplay", label: "Episodio 1", parentId: "v1", status: 2, episode: "1", playlist: "" },
    { id: "t1", type: "tiktok", label: "tt", parentId: "p1", status: 1 }
  ] }
});
function poner(d, datos) { d.S().data = datos; d.motor.registrarEdicion(); }
function editar(d, n) { d.motor.datos().games[0].name = "Juego editado " + n; d.motor.registrarEdicion(); }
const canon = (v) => JSON.stringify(v, (k, x) => x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(k2 => [k2, x[k2]])) : x);

const datosDe = (d) => canon(d.motor.datos());
async function esperar(cond, ms = 60000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) throw new Error("tiempo agotado esperando"); await new Promise(r => setTimeout(r, 4)); }
}
const libre = (d) => esperar(() => !d.rt().enCurso);
async function nuevaCopia(gh, d, datos = ejemplo()) {
  poner(d, datos);
  const r = await d.motor.crearCopiaNueva({ token: TOKEN, frase: FRASE, frase2: FRASE });
  return r.gistId;
}
async function enlazado(gh, d, id) { await d.motor.vincularExistente({ token: TOKEN, gistId: id, frase: FRASE }); await libre(d); }
async function rechaza(promesa, codigo) {
  try { await promesa; } catch (e) { if (codigo && e.codigo !== codigo) throw new Error("código esperado " + codigo + ", fue " + e.codigo); return e; }
  throw new Error("se esperaba un rechazo");
}
function ok(c, msg) { if (!c) throw new Error("falló: " + msg); }
function igual(a, b, msg) { if (canon(a) !== canon(b)) throw new Error("no coincide: " + msg + "\n  " + canon(a) + "\n  " + canon(b)); }

/* formato independiente (sección 3/6) para la prueba de interoperabilidad */
const b64 = (u8) => Buffer.from(u8).toString("base64");
async function indepCifrar(obj, frase, formato) {
  const enc = new TextEncoder(), salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const km = await crypto.subtle.importKey("raw", enc.encode(frase), "PBKDF2", false, ["deriveKey"]);
  const k = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt }, km, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(formato), tagLength: 128 }, k, enc.encode(JSON.stringify(obj)));
  return JSON.stringify({ format: formato, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(ct)) });
}
async function indepDescifrar(texto, frase, formato) {
  const s = JSON.parse(texto), enc = new TextEncoder();
  const km = await crypto.subtle.importKey("raw", enc.encode(frase), "PBKDF2", false, ["deriveKey"]);
  const k = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", iterations: 600000, salt: Buffer.from(s.salt, "base64") }, km, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(s.iv, "base64"), additionalData: enc.encode(formato), tagLength: 128 }, k, Buffer.from(s.data, "base64"));
  return JSON.parse(new TextDecoder().decode(pt));
}

/* ---------------- ejecución ---------------- */
const resultados = [];
async function prueba(grupo, nombre, fn) {
  const t0 = Date.now();
  try {
    await Promise.race([fn(), new Promise((_, rej) => setTimeout(() => rej(new Error("tiempo límite de la prueba")), 120000))]);
    resultados.push({ grupo, nombre, estado: "aprobado", ms: Date.now() - t0 });
    console.log("  ✔", grupo + " · " + nombre);
  } catch (e) {
    resultados.push({ grupo, nombre, estado: "fallido", ms: Date.now() - t0, error: e.message });
    console.log("  ✘", grupo + " · " + nombre + "\n      " + String(e.message).split("\n").join("\n      "));
  }
}

const G1 = "1 Ediciones y envío único", G2 = "2 Cifrado", G3 = "3 Rechazos", G4 = "4 Secretos", G5 = "5 Dispositivo vacío",
  G6 = "6 Dos equipos", G7 = "7 Respuesta perdida", G8 = "8 Errores HTTP/red", G9 = "9 Almacenamiento y Gist anómalo",
  G10 = "10 Migración", G11 = "11 Interoperabilidad", G12 = "12 Tabla de decisión y otros";

/* ===== 1 ===== */
await prueba(G1, "tres ediciones en <1 min persisten tras recargar y se envían una sola vez", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  const p0 = gh.conteo("PATCH", "/gists/");
  editar(A, 1); await A.reloj.avanzar(10000);
  editar(A, 2); await A.reloj.avanzar(10000);
  editar(A, 3); await A.reloj.avanzar(30000);
  ok(gh.conteo("PATCH", "/gists/") === p0, "no debe enviar antes de 60 s desde el último cambio");
  const B = dispositivo(gh, { almacen: A.almacen, reloj: A.reloj });   // recarga
  ok(B.motor.datos().games[0].name === "Juego editado 3", "la última edición persiste");
  ok(B.S().__syncStatus.dataChanged === true && B.S().__syncStatus.revision >= 4, "pendiente y revisión aumentada");
  await A.reloj.avanzar(29999); ok(gh.conteo("PATCH", "/gists/") === p0, "aún no a 59,9 s");
  await A.reloj.avanzar(1); await libre(A);
  ok(gh.conteo("PATCH", "/gists/") === p0 + 1, "un solo envío tras la última espera");
  ok(A.S().__syncStatus.dataChanged === false && A.motor.estado().clave === "synced", "sincronizado");
});

/* ===== 2 ===== */
await prueba(G2, "dos cifrados del mismo objeto con acentos y emojis: salt/IV distintos y mismos datos", async () => {
  const c = M.crearCifrado({ appName: "gameplay-tracker", campo: "data", version: 1, validar: M.validarDatos });
  const d = ejemplo();
  const a = await c.cifrar(d, FRASE, null), b = await c.cifrar(d, FRASE, null);
  const sa = JSON.parse(a), sb = JSON.parse(b);
  ok(sa.salt !== sb.salt && sa.iv !== sb.iv && sa.data !== sb.data, "salt, IV y texto cifrado distintos");
  igual(await c.descifrar(a, FRASE, null), d, "copia A"); igual(await c.descifrar(b, FRASE, null), d, "copia B");
  ok(!a.includes("Ñandú") && !a.includes("🎮"), "el sobre no contiene texto legible");
  ok(Object.keys(sa).join() === "format,salt,iv,data" && sa.format === "gameplay-tracker.gist.v1", "forma del sobre");
});

/* ===== 3 ===== */
await prueba(G3, "variar frase, contenido, IV, formato o aplicación: rechazo, 0 escrituras locales de datos y 0 envíos", async () => {
  const c = M.crearCifrado({ appName: "gameplay-tracker", campo: "data", version: 1, validar: M.validarDatos });
  const otra = M.crearCifrado({ appName: "otra-app", campo: "data", version: 1, validar: M.validarDatos });
  const buena = await c.cifrar(ejemplo(), FRASE, null);
  const s = JSON.parse(buena);
  const flip = (t) => { const b = Buffer.from(t, "base64"); b[b.length - 1] ^= 1; return b.toString("base64"); };
  const variantes = {
    "frase distinta": [buena, FRASE2],
    "contenido alterado": [JSON.stringify({ ...s, data: flip(s.data) }), FRASE],
    "IV alterado": [JSON.stringify({ ...s, iv: flip(s.iv) }), FRASE],
    "formato distinto": [JSON.stringify({ ...s, format: "gameplay-tracker.gist.v2" }), FRASE],
    "otra aplicación": [await otra.cifrar(ejemplo(), FRASE, null), FRASE],
    "JSON ilegible": ["{esto no es json", FRASE]
  };
  for (const [nombre, [contenido, frase]] of Object.entries(variantes)) {
    let rechazo = false;
    try { await c.descifrar(contenido, frase, null); } catch { rechazo = true; }
    ok(rechazo, "la lectura debe rechazar: " + nombre);
  }
  // a nivel del motor: ningún envío ni escritura de datos
  for (const [nombre, [contenido, frase]] of Object.entries(variantes)) {
    const gh = new GitHub(), A = dispositivo(gh);
    const id = await nuevaCopia(gh, A);
    await libre(A);
    const antes = canon(A.motor.datos()); const resp0 = A.almacen.getItem(M.K.respaldos);
    const g = gh.unico(), n = Object.keys(g.files)[0]; g.files = { [n]: contenido }; g.v++;
    const w0 = gh.escrituras();
    if (nombre === "frase distinta") { A.motor.bloquear(); await A.motor.desbloquear({ token: TOKEN, frase: FRASE2 }); } else await A.motor.sincronizar({ manual: true });
    await libre(A);
    ok(gh.escrituras() === w0, "cero envíos: " + nombre);
    ok(canon(A.motor.datos()) === antes, "datos locales intactos: " + nombre);
    ok(A.almacen.getItem(M.K.respaldos) === resp0, "sin respaldos ni escrituras de datos: " + nombre);
    const e = A.motor.estado(); ok(e.clave === "error" || e.clave === "locked", "estado de error/bloqueado: " + nombre + " → " + e.clave);
    ok(A.S().__syncStatus.base !== null && datosDe(A) === antes, "una copia ilegible no se interpreta como base vacía: " + nombre);
  }
});

/* ===== 4 ===== */
await prueba(G4, "token como frase o anidado en datos: rechazo antes del envío y sin secretos en exportaciones, registros ni almacenamiento", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  poner(A, ejemplo());
  await rechaza(A.motor.crearCopiaNueva({ token: TOKEN, frase: TOKEN, frase2: TOKEN }), "frase-debil");
  await rechaza(A.motor.crearCopiaNueva({ token: TOKEN, frase: "ghp_" + "x".repeat(20), frase2: "ghp_" + "x".repeat(20) }), "frase-debil");
  await rechaza(A.motor.crearCopiaNueva({ token: TOKEN, frase: "corta", frase2: "corta" }), "frase-debil");
  ok(gh.log.length === 0, "ninguna solicitud antes del rechazo");
  // flujo normal: ningún secreto en almacenamiento, Gist ni bitácora
  await A.motor.crearCopiaNueva({ token: TOKEN, frase: FRASE, frase2: FRASE });
  const todo = [...A.almacen.m.values()].join("\n") + JSON.stringify(gh.unico().files) + JSON.stringify(A.motor.bitacora());
  ok(!todo.includes(TOKEN) && !todo.includes(FRASE), "sin token ni frase en almacenamiento, Gist o bitácora");
  ok(A.S().__credentials.token === null, "token no persistido");
  // token anidado en los datos
  A.motor.datos().items.g1[0].label = "mi token es " + TOKEN;
  A.motor.registrarEdicion();
  const w0 = gh.escrituras();
  await A.motor.sincronizar({ manual: true }); await libre(A);
  ok(gh.escrituras() === w0, "no se envía nada con una credencial anidada");
  ok(A.motor.estado().clave === "error", "queda en Error");
  await rechaza(A.motor.exportarLegible(), "credencial");
  await rechaza(A.motor.exportarCifrado(FRASE), "credencial");
  const reg = JSON.stringify(A.motor.bitacora()) + JSON.stringify(A.S().__syncStatus.lastError) + A.motor.estado().detalle;
  ok(!reg.includes(TOKEN), "el mensaje de error y el registro no contienen el secreto");
  // patrón de credencial sin conocer el token
  A.motor.datos().items.g1[0].label = "github_pat_" + "z".repeat(30); A.motor.registrarEdicion();
  await rechaza(A.motor.exportarLegible(), "credencial");
});

/* ===== 5 ===== */
await prueba(G5, "dispositivo vacío: se ofrece restaurar, el remoto se conserva y la descarga exige confirmación", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  const id = await nuevaCopia(gh, A);
  const remotoAntes = JSON.stringify(gh.unico().files);
  const B = dispositivo(gh);
  const w0 = gh.escrituras();
  await B.motor.vincularExistente({ token: TOKEN, gistId: id, frase: FRASE }); await libre(B);
  const e = B.motor.estado();
  ok(e.confirmacion && e.confirmacion.remoto.elementos === 3, "se muestra el resumen remoto");
  ok(B.motor.datos().games.length === 0, "aún no se aplicó nada");
  ok(gh.escrituras() === w0 && JSON.stringify(gh.unico().files) === remotoAntes, "el remoto no cambia");
  await B.motor.confirmarDescarga(); await libre(B);
  igual(B.motor.datos(), ejemplo(), "datos restaurados");
  ok(B.motor.listarRespaldos().length === 1, "respaldo local previo a la descarga");
  ok(B.motor.estado().clave === "synced" && gh.escrituras() === w0 && JSON.stringify(gh.unico().files) === remotoAntes, "sincronizado sin escribir");
});

/* ===== 6 ===== */
await prueba(G6, "edición en dos equipos: conflicto visible, nada se descarta y se conservan ambas versiones", async () => {
  const gh = new GitHub(), A = dispositivo(gh), B = dispositivo(gh);
  const id = await nuevaCopia(gh, A);
  await enlazado(gh, B, id); await B.motor.confirmarDescarga(); await libre(B);
  editar(A, "desde A"); await A.motor.sincronizar({ manual: true }); await libre(A);
  editar(B, "desde B");
  const w0 = gh.escrituras();
  await B.motor.sincronizar({ manual: true }); await libre(B);
  const e = B.motor.estado();
  ok(e.clave === "conflict" && e.conflicto.motivo === "ambos-cambiaron", "Conflicto");
  ok(gh.escrituras() === w0, "el envío automático se detuvo");
  ok(B.motor.datos().games[0].name === "Juego editado desde B", "la edición local sigue ahí");
  const dc = B.motor.datosConflicto();
  ok(dc.local.games[0].name.includes("desde B") && dc.remotas[0].games[0].name.includes("desde A"), "ambas versiones disponibles para descargar");
  await B.motor.resolverConflicto("local"); await libre(B);
  const r = B.motor.listarRespaldos()[0];
  ok(r.copias.length === 2, "ambas versiones respaldadas antes de sustituir");
  ok(B.motor.estado().clave === "synced", "resuelto");
  const C = dispositivo(gh); await enlazado(gh, C, id); await C.motor.confirmarDescarga(); await libre(C);
  ok(C.motor.datos().games[0].name === "Juego editado desde B", "el remoto quedó con la versión elegida");
});

await prueba(G6, "usar remota en un conflicto respalda ambas y no pierde la local", async () => {
  const gh = new GitHub(), A = dispositivo(gh), B = dispositivo(gh);
  const id = await nuevaCopia(gh, A);
  await enlazado(gh, B, id); await B.motor.confirmarDescarga(); await libre(B);
  editar(A, "A"); await A.motor.sincronizar({ manual: true }); await libre(A);
  editar(B, "B"); await B.motor.sincronizar({ manual: true }); await libre(B);
  await B.motor.resolverConflicto({ remota: 0 }); await libre(B);
  ok(B.motor.datos().games[0].name.includes("A"), "se aplicó la remota");
  const copias = B.motor.listarRespaldos()[0].copias.map(c => c.etiqueta);
  ok(copias.includes("local") && copias.includes("remota-1"), "local y remota respaldadas");
  const rec = B.motor.datosRespaldo(B.motor.listarRespaldos()[0].id, 0);
  ok(rec.games[0].name.includes("B"), "la versión local es recuperable");
});

await prueba(G6, "edición durante una subida: se conserva la edición nueva y queda otra pasada pendiente", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  editar(A, "antes");
  gh.regla(r => r.metodo === "PATCH", () => { A.motor.datos().games[0].name = "Editado durante la subida"; A.motor.registrarEdicion(); return null; });
  await A.reloj.avanzar(60000); await libre(A);
  ok(A.S().__syncStatus.dataChanged === true, "la edición nueva sigue pendiente");
  ok(A.motor.datos().games[0].name === "Editado durante la subida", "no se descartó");
  ok(A.reloj.timers.size >= 1, "hay otra pasada programada");
  await A.reloj.avanzar(60000); await libre(A);
  ok(A.S().__syncStatus.dataChanged === false, "segunda pasada confirmada");
  ok(Object.values(gh.unico().files).length === 1, "un solo archivo remoto");
  const dato = await M.crearCifrado({ appName: "gameplay-tracker", campo: "data", version: 1, validar: M.validarDatos }).descifrar(Object.values(gh.unico().files)[0], FRASE, null);
  ok(dato.games[0].name === "Editado durante la subida", "el remoto contiene la edición nueva");
});

/* ===== 7 ===== */
await prueba(G7, "respuesta perdida al crear: se localiza el Gist y no se duplica", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  poner(A, ejemplo());
  gh.regla(r => r.metodo === "POST", (req, g) => { g.manejar(req); sinRed(); });
  const r = await A.motor.crearCopiaNueva({ token: TOKEN, frase: FRASE, frase2: FRASE });
  ok(gh.gists.size === 1 && gh.conteo("POST", "/gists") === 1, "un solo Gist, un solo POST");
  ok(r.gistId === gh.unico().id && A.motor.estado().clave === "synced", "vinculado y verificado");
});

await prueba(G7, "respuesta perdida al crear sin que llegara: no hay duplicado automático y se comprueba antes de crear otro", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  poner(A, ejemplo());
  gh.regla(r => r.metodo === "POST", () => sinRed());
  await rechaza(A.motor.crearCopiaNueva({ token: TOKEN, frase: FRASE, frase2: FRASE }));
  ok(gh.gists.size === 0 && gh.conteo("POST", "/gists") === 1, "sin reintento automático");
  ok(A.almacen.getItem(M.K.creando) !== null, "queda la marca de creación incierta");
  await A.motor.crearCopiaNueva({ token: TOKEN, frase: FRASE, frase2: FRASE });
  ok(gh.gists.size === 1, "ahora sí, una acción explícita crea uno");
});

await prueba(G7, "respuesta perdida al actualizar (sí se aplicó): comprueba y no repite", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  editar(A, "x");
  gh.regla(r => r.metodo === "PATCH", (req, g) => { g.manejar(req); sinRed(); });
  await A.reloj.avanzar(60000); await libre(A);
  ok(gh.conteo("PATCH", "/gists/") === 1, "un solo PATCH");
  ok(Object.keys(gh.unico().files).length === 1 && A.motor.estado().clave === "synced", "un archivo y sincronizado");
});

await prueba(G7, "respuesta perdida al actualizar (no se aplicó): reintenta tras 7 s sin duplicar", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  editar(A, "y");
  gh.regla(r => r.metodo === "PATCH", () => sinRed());
  await A.reloj.avanzar(60000); await libre(A);
  ok(A.motor.estado().clave === "offline" && A.S().__syncStatus.retryCount === 1, "reintento programado");
  await A.reloj.avanzar(7000); await libre(A);
  ok(gh.conteo("PATCH", "/gists/") === 2 && Object.keys(gh.unico().files).length === 1 && A.motor.estado().clave === "synced", "segundo intento correcto, un archivo");
});

/* ===== 8 ===== */
await prueba(G8, "sin red: pausa sin solicitudes y reanuda con una lectura al reconectar", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  editar(A, "offline");
  A.red.online = false; A.motor.alCambiarConexion();
  const n0 = gh.log.length;
  await A.reloj.avanzar(120000); await libre(A);
  ok(gh.log.length === n0 && A.motor.estado().clave === "offline", "ninguna solicitud sin red");
  A.red.online = true; A.motor.alCambiarConexion(); await libre(A);
  ok(gh.log.slice(n0)[0].metodo === "GET", "primero lee");
  ok(A.motor.estado().clave === "synced", "sincronizó al volver");
});

await prueba(G8, "5xx: tres reintentos tras 7, 15 y 20 s y luego reintento manual", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  editar(A, "5xx");
  const g0 = gh.conteo("GET", "/gists/");
  gh.regla(r => r.metodo === "GET" && r.ruta.startsWith("/gists/"), (req, g) => g.resp(503, { message: "x" }), 99);
  await A.reloj.avanzar(60000); await libre(A);
  ok(A.S().__syncStatus.retryCount === 1 && Date.parse(A.S().__syncStatus.nextRetryAt) - A.reloj.now() === 7000, "primer reintento a 7 s y guardado");
  await A.reloj.avanzar(7000); await libre(A);
  ok(A.S().__syncStatus.retryCount === 2 && Date.parse(A.S().__syncStatus.nextRetryAt) - A.reloj.now() === 15000, "segundo a 15 s");
  await A.reloj.avanzar(15000); await libre(A);
  ok(A.S().__syncStatus.retryCount === 3 && Date.parse(A.S().__syncStatus.nextRetryAt) - A.reloj.now() === 20000, "tercero a 20 s");
  await A.reloj.avanzar(20000); await libre(A);
  ok(gh.conteo("GET", "/gists/") - g0 === 4, "intento inicial + 3 reintentos");
  const e = A.motor.estado();
  ok(e.clave === "error" && e.errorManual && A.S().__syncStatus.nextRetryAt === null, "error con reintento manual");
  await A.reloj.avanzar(300000); ok(gh.conteo("GET", "/gists/") - g0 === 4, "no reintenta más solo");
  gh.reglas.length = 0;
  await A.motor.sincronizar({ manual: true }); await libre(A);
  ok(A.motor.estado().clave === "synced" && A.S().__syncStatus.retryCount === 0, "el reintento manual funciona y reinicia el contador");
});

await prueba(G8, "timeout de 20 s se trata como error temporal", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  editar(A, "lento");
  gh.regla(r => r.metodo === "GET" && r.ruta.startsWith("/gists/"), (req) => new Promise((_, rej) => req.signal.addEventListener("abort", () => rej(new Error("abortado")))));
  await A.reloj.avanzar(60000);            // dispara la sincronización y la solicitud queda colgada
  await A.reloj.avanzar(20000); await libre(A);
  ok(A.S().__syncStatus.retryCount === 1 && A.S().__syncStatus.lastError.code === "timeout", "timeout → reintento programado");
});

await prueba(G8, "401: retira el token, conserva vínculo y datos", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  const id = await nuevaCopia(gh, A);
  editar(A, "401"); const antes = datosDe(A);
  gh.regla(r => r.ruta.startsWith("/gists/"), (req, g) => g.resp(401, { message: "Bad credentials" }));
  await A.motor.sincronizar({ manual: true }); await libre(A);
  const e = A.motor.estado();
  ok(e.clave === "locked" && !e.hayToken, "bloqueado sin token");
  ok(A.S().__credentials.gistId === id && datosDe(A) === antes, "vínculo y datos preservados");
  await A.motor.desbloquear({ token: TOKEN, frase: FRASE }); await libre(A);
  ok(A.motor.estado().clave === "synced", "con otro token vuelve a sincronizar");
});

await prueba(G8, "403 por permisos, 404 y 422: se informa, no se reintenta y nunca se crea otro Gist", async () => {
  for (const [codigo, esperado] of [[403, "permisos"], [404, "no-encontrado"], [422, "solicitud"]]) {
    const gh = new GitHub(), A = dispositivo(gh);
    await nuevaCopia(gh, A);
    editar(A, "x" + codigo);
    const post0 = gh.conteo("POST", "/gists"), g0 = gh.conteo("GET", "/gists/");
    const rutaOp = codigo === 422 ? (r) => r.metodo === "PATCH" : (r) => r.metodo === "GET" && r.ruta.startsWith("/gists/");
    gh.regla(rutaOp, (req, g) => g.resp(codigo, { message: "no" }), 99);
    await A.reloj.avanzar(60000); await libre(A);
    const e = A.motor.estado();
    ok(e.clave === "error" && A.S().__syncStatus.lastError.code === esperado, codigo + " → error " + esperado);
    ok(A.S().__syncStatus.retryCount === 0 && A.reloj.timers.size === 0, codigo + ": sin reintentos automáticos");
    await A.reloj.avanzar(600000);
    ok(gh.conteo("POST", "/gists") === post0, codigo + ": no se crea otro Gist");
    ok(codigo === 422 ? gh.conteo("PATCH", "/gists/") === 1 : gh.conteo("GET", "/gists/") - g0 === 1, codigo + ": una sola solicitud");
  }
});

await prueba(G8, "429/403 por límite: respeta Retry-After; sin cabeceras espera al menos 60 s", async () => {
  let gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A); editar(A, "429");
  gh.regla(r => r.metodo === "GET" && r.ruta.startsWith("/gists/"), (req, g) => g.resp(429, { message: "rate" }, { "Retry-After": 30 }));
  await A.reloj.avanzar(60000); await libre(A);
  ok(Date.parse(A.S().__syncStatus.nextRetryAt) - A.reloj.now() === 30000, "Retry-After 30 s");
  await A.reloj.avanzar(30000); await libre(A);
  ok(A.motor.estado().clave === "synced", "reintenta y sincroniza");

  gh = new GitHub(); A = dispositivo(gh);
  await nuevaCopia(gh, A); editar(A, "403");
  gh.regla(r => r.metodo === "GET" && r.ruta.startsWith("/gists/"), (req, g) => g.resp(403, "You have exceeded a secondary rate limit"));
  await A.reloj.avanzar(60000); await libre(A);
  ok(Date.parse(A.S().__syncStatus.nextRetryAt) - A.reloj.now() >= 60000, "sin cabeceras: ≥ 60 s");

  gh = new GitHub(); A = dispositivo(gh);
  await nuevaCopia(gh, A); editar(A, "reset");
  const reset = Math.floor(A.reloj.now() / 1000) + 90;
  gh.regla(r => r.metodo === "GET" && r.ruta.startsWith("/gists/"), (req, g) => g.resp(403, { message: "x" }, { "X-RateLimit-Remaining": 0, "X-RateLimit-Reset": reset }));
  await A.reloj.avanzar(60000); await libre(A);
  ok(Math.abs(Date.parse(A.S().__syncStatus.nextRetryAt) - reset * 1000) <= 1000, "X-RateLimit-Reset respetado (hora absoluta)");
});

/* ===== 9 ===== */
await prueba(G9, "localStorage lleno: Sin guardar, la edición sigue en memoria y se puede exportar", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  poner(A, ejemplo());
  A.almacen.fallar = true;
  editar(A, "sin cuota");
  ok(A.motor.estado().sinGuardar === true, "Sin guardar");
  ok(A.motor.datos().games[0].name === "Juego editado sin cuota", "la edición sigue en memoria");
  const exp = JSON.parse(await A.motor.exportarLegible());
  ok(exp.data.games[0].name === "Juego editado sin cuota", "exportable");
  A.almacen.fallar = false; editar(A, "ya cabe");
  ok(A.motor.estado().sinGuardar === false, "se recupera al volver a haber espacio");
});

await prueba(G9, "estado local dañado al iniciar: se aísla el original, arranca vacío y nunca sube", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  const id = await nuevaCopia(gh, A);
  const crudo = A.almacen.getItem(M.K.estado);
  const roto = crudo.replace('"data"', '"datos"');
  const al = new Almacen(); al.m.set(M.K.estado, roto);
  const B = dispositivo(gh, { almacen: al, reloj: A.reloj });
  ok(B.motor.estado().aviso.tipo === "estado-danado", "aviso de estado dañado");
  ok([...al.m.keys()].some(k => k.startsWith(M.K.aislado)) && [...al.m.entries()].find(([k]) => k.startsWith(M.K.aislado))[1] === roto, "original aislado intacto");
  ok(B.S().__credentials.gistId === id && B.S().__syncStatus.base === null, "se rescata el ID, sin base");
  const w0 = gh.escrituras();
  await B.motor.desbloquear({ token: TOKEN, frase: FRASE }); await libre(B);
  ok(B.motor.estado().confirmacion, "pide confirmación para descargar");
  await B.reloj.avanzar(600000);
  ok(gh.escrituras() === w0, "un estado vacío de emergencia nunca activa una subida");
  const al2 = new Almacen(); al2.m.set(M.K.estado, "{{no json");
  const C = dispositivo(gh, { almacen: al2 }); ok(C.motor.estado().aviso.tipo === "estado-danado", "JSON roto");
});

await prueba(G9, "Gist con archivos ajenos, truncado o público: se rechaza y no se escribe", async () => {
  const casos = {
    "archivo ajeno": (g) => { g.files["notas.txt"] = "hola"; },
    "archivo truncado": (g) => { g.__trunc = true; },
    "gist público": (g) => { g.public = true; }
  };
  for (const [nombre, mut] of Object.entries(casos)) {
    const gh = new GitHub(), A = dispositivo(gh);
    await nuevaCopia(gh, A); editar(A, nombre);
    mut(gh.unico());
    if (nombre === "archivo truncado") gh.regla(r => r.metodo === "GET" && r.ruta.startsWith("/gists/"), (req, g) => { const o = g.completo(gh.unico()); const n = Object.keys(o.files)[0]; o.files[n].truncated = true; return g.resp(200, o); }, 9);
    const w0 = gh.escrituras();
    await A.motor.sincronizar({ manual: true }); await libre(A);
    ok(A.motor.estado().clave === "error" && A.S().__syncStatus.lastError.code === "gist-invalido", nombre + " → gist-invalido");
    ok(gh.escrituras() === w0 && A.S().__syncStatus.dataChanged === true, nombre + ": sin escrituras y con cambios conservados");
  }
});

await prueba(G9, "JSON remoto roto no se interpreta como base vacía", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A); editar(A, "z");
  const g = gh.unico(); g.files[Object.keys(g.files)[0]] = "{roto";
  const w0 = gh.escrituras();
  await A.motor.sincronizar({ manual: true }); await libre(A);
  ok(gh.escrituras() === w0 && A.motor.estado().clave === "error", "error sin escribir");
  ok(A.motor.datos().items.g1.length === 3, "datos locales íntegros");
});

await prueba(G9, "archivos múltiples válidos: conflicto de revisión, no se elige por orden de nombre", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  const c = M.crearCifrado({ appName: "gameplay-tracker", campo: "data", version: 1, validar: M.validarDatos });
  const otra = ejemplo(); otra.games[0].name = "Otra copia";
  gh.unico().files["gameplay-tracker-" + crypto.randomUUID() + ".json"] = await c.cifrar(otra, FRASE, null);
  const w0 = gh.escrituras();
  await A.motor.sincronizar({ manual: true }); await libre(A);
  const e = A.motor.estado();
  ok(e.clave === "conflict" && e.conflicto.motivo === "multiples" && e.conflicto.remotas.length === 2, "conflicto con ambas copias");
  ok(gh.escrituras() === w0, "sin escrituras");
});

/* ===== 10 ===== */
function legado(gh, contenido) {
  const g = { id: gh.nuevoId(), public: false, description: "viejo", files: { "bohork-tracker.json": contenido }, v: 1 };
  gh.gists.set(g.id, g); return g;
}
const viejo = () => JSON.stringify({
  games: [{ id: "crash", name: "Crash", color: "#D85A30", extra: 1 }, { id: "kameo", name: "Kameo", color: "#7F77DD" }],
  items: {
    crash: [
      { id: "c1", type: "vod", label: "Historia", parentId: null, status: 3 },
      { id: "c2", type: "tiktok", label: "tt", parentId: null, status: 2 },
      { id: "c3", type: "tiktok", label: "tt4", parentId: "c1", status: 4 },     // estado fuera de rango
      { id: "c4", type: "tiktok", label: "huérfano", parentId: "gp-borrado", status: 1 }
    ],
    kameo: [{ id: "k1", type: "vod", label: "Live 01", parentId: null, status: 1 }]
  }
});

await prueba(G10, "migración con fallo a mitad: el vínculo/credenciales anteriores quedan accesibles y la subida pausada", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  const antiguo = legado(gh, viejo());
  A.almacen.setItem(M.K.legToken, TOKEN); A.almacen.setItem(M.K.legGist, antiguo.id);
  const prev = await A.motor.migracionPreparar({ gistId: antiguo.id, token: "" });
  ok(prev.anterior.elementos === 4 && prev.ajustes.huerfanos === 1 && prev.ajustes.estadosAjustados === 1 && prev.ajustes.camposDescartados === 1, "resumen y ajustes informados");
  ok(prev.localVacio, "local vacío");
  const original = JSON.stringify(antiguo.files);
  gh.regla(r => r.metodo === "GET" && r.ruta.startsWith("/gists/") && r.ruta.slice(8) !== antiguo.id, (req, g) => g.resp(500, { message: "x" }), 1);
  const e = await rechaza(A.motor.migracionEjecutar({ usar: "anterior", frase: FRASE, frase2: FRASE }));
  ok(A.S().__credentials.gistId === null, "no se cambió el vínculo");
  ok(A.almacen.getItem(M.K.legGist) === antiguo.id && A.almacen.getItem(M.K.legToken) === TOKEN, "credenciales anteriores accesibles");
  ok(JSON.stringify(antiguo.files) === original, "el Gist anterior no se tocó");
  ok(A.reloj.timers.size === 0 && A.motor.datos().games.length === 0, "sin subida automática y sin datos a medias");
  ok(/[a-f0-9]{32}/.test(e.message) && e.message.includes("vínculo anterior sigue intacto"), "el error informa el ID del Gist nuevo y que el vínculo anterior sigue intacto");
});

await prueba(G10, "migración correcta: cifra, verifica, enlaza, registra la base e informa sobre el Gist anterior", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  const antiguo = legado(gh, viejo());
  A.almacen.setItem(M.K.legToken, TOKEN); A.almacen.setItem(M.K.legGist, antiguo.id);
  await A.motor.migracionPreparar({ gistId: antiguo.id, token: "" });
  const r = await A.motor.migracionEjecutar({ usar: "anterior", frase: FRASE, frase2: FRASE });
  ok(r.gistAnterior === antiguo.id && A.S().__credentials.gistId === r.gistId && A.S().__syncStatus.base, "vínculo y base registrados");
  ok(A.motor.estado().clave === "synced", "sincronizado");
  const nuevo = gh.gists.get(r.gistId);
  ok(nuevo.public === false && !JSON.stringify(nuevo.files).includes("Crash"), "Gist secreto y cifrado");
  ok(A.motor.datos().items.crash.find(i => i.id === "c3").status === 3 && !A.motor.datos().items.crash.some(i => i.id === "c4"), "estado ajustado y huérfano omitido");
  ok(A.almacen.getItem(M.K.migrado) === antiguo.id && A.motor.legado().migrado, "marcada como migrada");
  ok(JSON.stringify(antiguo.files["bohork-tracker.json"]) === JSON.stringify(viejo()), "el Gist anterior sigue intacto (decisión del usuario)");
  A.motor.retirarTokenGuardado(); ok(!A.motor.legado().hayToken, "se puede retirar el token guardado");
});

await prueba(G10, "esquema anterior desconocido: se detiene y no se crea nada", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  for (const contenido of ['{"foo":1}', "no json", JSON.stringify({ games: [{ id: "a", name: "A", color: "rojo" }], items: { a: [] } }), JSON.stringify({ format: "x.gist.v1", salt: "", iv: "", data: "" })]) {
    const g = legado(gh, contenido);
    const e = await rechaza(A.motor.migracionPreparar({ gistId: g.id, token: TOKEN }));
    ok(["esquema", "ya-cifrado"].includes(e.codigo), "se detiene: " + contenido.slice(0, 20));
  }
  ok(gh.conteo("POST", "/gists") === 0, "nada creado");
});

/* ===== 11 ===== */
await prueba(G11, "un lector independiente del formato abre nuestro sobre y nosotros abrimos el suyo", async () => {
  const c = M.crearCifrado({ appName: "gameplay-tracker", campo: "data", version: 1, validar: M.validarDatos });
  const d = ejemplo();
  const nuestro = await c.cifrar(d, FRASE, null);
  const plano = await indepDescifrar(nuestro, FRASE, "gameplay-tracker.gist.v1");
  ok(plano.__metadata.appName === "gameplay-tracker" && plano.__metadata.version === 1 && Object.keys(plano).join() === "__metadata,data", "forma del paquete B");
  igual(plano.data, d, "datos");
  const suyo = await indepCifrar({ __metadata: { appName: "gameplay-tracker", version: 1, lastSync: new Date().toISOString() }, data: d }, FRASE, "gameplay-tracker.gist.v1");
  igual(await c.descifrar(suyo, FRASE, null), d, "nuestro lector abre el suyo");
  const yess = await indepCifrar({ __metadata: { appName: "yess", version: 1, lastSync: new Date().toISOString() }, book: { x: 1 } }, FRASE, "yess.gist.v1");
  let rechazo = false; try { await c.descifrar(yess, FRASE, null); } catch { rechazo = true; }
  ok(rechazo, "un sobre de otra aplicación (YESS) se rechaza");
});

/* ===== 12 ===== */
await prueba(G12, "remoto igual a la base sin cambios locales: confirma coincidencia sin escribir", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  const w0 = gh.escrituras();
  await A.motor.sincronizar({ manual: true }); await libre(A);
  ok(gh.escrituras() === w0 && A.motor.estado().clave === "synced" && A.motor.estado().ultimaComprobacion, "sin escrituras, fecha de comprobación");
});

await prueba(G12, "remoto distinto sin cambios locales: respalda local, aplica y actualiza la base", async () => {
  const gh = new GitHub(), A = dispositivo(gh), B = dispositivo(gh);
  const id = await nuevaCopia(gh, A);
  await enlazado(gh, B, id); await B.motor.confirmarDescarga(); await libre(B);
  editar(A, "nuevo"); await A.motor.sincronizar({ manual: true }); await libre(A);
  await B.motor.sincronizar({ manual: true }); await libre(B);
  ok(B.motor.datos().games[0].name === "Juego editado nuevo" && B.motor.estado().clave === "synced", "aplicada");
  ok(B.motor.listarRespaldos().some(e => e.motivo === "antes-de-aplicar-remota"), "respaldo previo");
});

await prueba(G12, "primera vinculación con datos propios distintos: conflicto, nunca sustitución automática", async () => {
  const gh = new GitHub(), A = dispositivo(gh), B = dispositivo(gh);
  const id = await nuevaCopia(gh, A);
  const otro = ejemplo(); otro.games[0].name = "Propio de B"; poner(B, otro);
  const w0 = gh.escrituras();
  await B.motor.vincularExistente({ token: TOKEN, gistId: id, frase: FRASE }); await libre(B);
  ok(B.motor.estado().clave === "conflict" && B.motor.estado().conflicto.motivo === "sin-base", "conflicto sin base");
  await B.reloj.avanzar(600000); ok(gh.escrituras() === w0, "ni siquiera tras esperar");
});

await prueba(G12, "primera vinculación con datos iguales: solo registra la base", async () => {
  const gh = new GitHub(), A = dispositivo(gh), B = dispositivo(gh);
  const id = await nuevaCopia(gh, A); poner(B, ejemplo());
  const w0 = gh.escrituras();
  await B.motor.vincularExistente({ token: TOKEN, gistId: id, frase: FRASE }); await libre(B);
  ok(B.motor.estado().clave === "synced" && gh.escrituras() === w0 && B.S().__syncStatus.dataChanged === false, "coincide, sin escribir");
});

await prueba(G12, "cambiar frase: abre con la anterior, verifica la nueva y exige estar sincronizado", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  const id = await nuevaCopia(gh, A);
  await rechaza(A.motor.cambiarFrase({ actual: FRASE2, nueva: "una frase nueva larga 1", nueva2: "una frase nueva larga 1" }), "frase");
  await rechaza(A.motor.cambiarFrase({ actual: FRASE, nueva: "una frase nueva larga 1", nueva2: "distinta distinta 1" }), "frase-distinta");
  editar(A, "sucio");
  await rechaza(A.motor.cambiarFrase({ actual: FRASE, nueva: "una frase nueva larga 1", nueva2: "una frase nueva larga 1" }), "sincroniza-primero");
  await A.motor.sincronizar({ manual: true }); await libre(A);
  await A.motor.cambiarFrase({ actual: FRASE, nueva: "una frase nueva larga 1", nueva2: "una frase nueva larga 1" });
  const B = dispositivo(gh);
  await rechaza(B.motor.vincularExistente({ token: TOKEN, gistId: id, frase: FRASE }), "frase");
  await B.motor.vincularExistente({ token: TOKEN, gistId: id, frase: "una frase nueva larga 1" }); await libre(B);
  ok(B.motor.estado().confirmacion, "se abre con la frase nueva");
});

await prueba(G12, "exportar/importar: cifrado y legible, vista previa, respaldo y edición pendiente", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  poner(A, ejemplo());
  const cif = await A.motor.exportarCifrado(FRASE);
  const leg = await A.motor.exportarLegible();
  ok(!cif.includes("Ñandú") && leg.includes("Ñandú"), "cifrado opaco, legible legible");
  ok(!/token|__credentials|__syncStatus/i.test(leg), "el legible no lleva credenciales ni estado interno");
  const B = dispositivo(gh);
  await rechaza(B.motor.importarPreparar(cif), "necesita-frase");
  const p1 = await B.motor.importarPreparar(cif, FRASE); igual(p1.data, ejemplo(), "cifrado");
  const p2 = await B.motor.importarPreparar(leg); igual(p2.data, ejemplo(), "legible");
  const conCred = JSON.parse(leg); conCred.__credentials = { token: TOKEN }; conCred.__syncStatus = { x: 1 };
  const p3 = await B.motor.importarPreparar(JSON.stringify(conCred)); igual(p3.data, ejemplo(), "credenciales entrantes ignoradas");
  B.motor.importarConfirmar(p2);
  ok(B.S().__syncStatus.dataChanged === true && B.motor.listarRespaldos().length === 1, "edición pendiente con respaldo previo");
  for (const malo of ['{"foo":1}', "no json", JSON.stringify({ __metadata: { appName: "otra", version: 1, lastSync: new Date().toISOString() }, data: ejemplo() }),
    JSON.stringify({ __metadata: { appName: "gameplay-tracker", version: 9, lastSync: new Date().toISOString() }, data: ejemplo() })])
    await rechaza(B.motor.importarPreparar(malo));
  const rest = B.motor.listarRespaldos()[0]; B.motor.restaurarRespaldo(rest.id, 0);
  ok(B.motor.datos().games.length === 0, "restaurar un respaldo funciona");
});

await prueba(G12, "bloquear elimina secretos de memoria y cancela operaciones pendientes", async () => {
  const gh = new GitHub(), A = dispositivo(gh);
  await nuevaCopia(gh, A);
  ok(A.motor.estado().sesionAbierta, "sesión abierta");
  editar(A, "b"); A.motor.bloquear();
  ok(!A.motor._interno.sesion.token && !A.motor._interno.sesion.frase && A.reloj.timers.size === 0, "sin secretos y sin temporizadores");
  const w0 = gh.escrituras(); await A.reloj.avanzar(600000);
  ok(gh.escrituras() === w0 && A.motor.estado().clave === "locked", "no envía mientras está bloqueado");
  A.motor.desvincular();
  ok(A.S().__credentials.gistId === null && A.S().__syncStatus.base === null && A.motor.datos().games.length === 1 && gh.gists.size === 1, "desvincular limpia ID y base, conserva datos y Gist");
});

await prueba(G12, "dos pestañas: un solo proceso de sincronización por vínculo (Web Locks)", async () => {
  const gh = new GitHub(), locks = locksFalsos();
  const A = dispositivo(gh, { locks, tabId: "a" });
  const id = await nuevaCopia(gh, A);
  const B = dispositivo(gh, { almacen: A.almacen, reloj: A.reloj, locks, tabId: "b" });
  await B.motor.desbloquear({ token: TOKEN, frase: FRASE }); await libre(B);
  editar(A, "carrera");
  let maxSimultaneos = 0, vivos = 0;
  gh.regla(r => r.metodo === "PATCH", async () => { vivos++; maxSimultaneos = Math.max(maxSimultaneos, vivos); await new Promise(r => setTimeout(r, 30)); vivos--; return null; }, 9);
  await Promise.all([A.motor.sincronizar({ manual: true }), (async () => { await tick(); return B.motor.sincronizar({ manual: true }); })()]);
  await libre(A); await libre(B);
  ok(maxSimultaneos <= 1 && gh.conteo("PATCH", "/gists/") === 1, "una sola escritura");
});

await prueba(G12, "sin Web Locks: el arrendamiento limita la escritura a una pestaña", async () => {
  const gh = new GitHub();
  const A = dispositivo(gh, { tabId: "a" });
  const id = await nuevaCopia(gh, A);
  const B = dispositivo(gh, { almacen: A.almacen, reloj: A.reloj, tabId: "b" });
  await B.motor.desbloquear({ token: TOKEN, frase: FRASE }); await libre(B);
  editar(A, "lease");
  A.almacen.setItem(M.K.lease, JSON.stringify({ tab: "b", hasta: A.reloj.now() + 30000 }));   // B tiene el arrendamiento
  const w0 = gh.escrituras();
  await A.motor.sincronizar({ manual: true }); await libre(A);
  ok(gh.escrituras() === w0, "A no escribe mientras B tiene el arrendamiento");
  A.reloj.t += 31000;                                                                         // caduca
  await A.motor.sincronizar({ manual: true }); await libre(A);
  ok(gh.escrituras() === w0 + 1, "al caducar, A escribe");
});

await prueba(G12, "validador estricto: rechaza huérfanos, ids repetidos, campos ajenos y estados fuera de rango", async () => {
  const mut = (f) => { const d = ejemplo(); f(d); return M.validarDatos(d); };
  ok(M.validarDatos(ejemplo()) === true, "válido");
  ok(mut(d => { d.items.g1[2].parentId = "no-existe"; }) === false, "huérfano");
  ok(mut(d => { d.items.g1[1].id = "v1"; }) === false, "id repetido");
  ok(mut(d => { d.items.g1[0].extra = 1; }) === false, "campo ajeno");
  ok(mut(d => { d.items.g1[2].status = 4; }) === false, "estado fuera de rango (tiktok con padre: máx. 3)");
  ok(mut(d => { d.games[0].color = "rojo"; }) === false, "color inválido");
  ok(mut(d => { d.items.g1[2].parentId = "t1"; }) === false, "tiktok dentro de tiktok");
  ok(mut(d => { delete d.items.g1; }) === false, "juego sin lista");
  ok(mut(d => { d.items.g1[0].token = "x"; }) === false, "claves sospechosas");
});

/* ---------------- resumen ---------------- */
const aprob = resultados.filter(r => r.estado === "aprobado").length;
console.log("\n" + "=".repeat(72));
console.log("Resumen: " + aprob + "/" + resultados.length + " aprobadas, " + (resultados.length - aprob) + " fallidas");
fs.writeFileSync(new URL("./resultados.json", import.meta.url), JSON.stringify(resultados, null, 2));
process.exit(aprob === resultados.length ? 0 : 1);
