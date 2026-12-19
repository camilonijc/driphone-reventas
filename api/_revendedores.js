// api/_revendedores.js — Lista de precios diaria y avisos de cambio para los revendedores.
// No es una ruta pública: Vercel ignora los archivos que empiezan con "_".
//
// - La lista se arma igual que en el panel (sección "Lista de precios para revendedores"):
//   lo Disponible en Stock_Web, al precio de reventa (columna precio_usd).
// - Revendedores: pestaña Reventas (A código, B nombre, C activo, D WhatsApp, E recibe lista).
// - Avisos de cambio: pestaña Avisos_Revendedores (A id, B fecha, C hora, D texto, E estado),
//   los carga el panel. Se mandan una sola vez a cada revendedor.
// - Cada envío queda en Estadisticas_Bot con motivo "Revendedores: …" y la clave en la
//   columna J ("lista:<fecha>" o "aviso:<id>"); eso evita mandar dos veces lo mismo.

import { enviarFila, fechaHoraArgentina } from "./bot-consulta.js";
import { datosContacto, guardarCampo, llamarManychat, mandarFlujo, normalizarTelefono, buscarPorTelefono } from "./_manychat.js";

// Flujos de ManyChat que empiezan con la plantilla de WhatsApp aprobada.
export const FLOW_LISTA = process.env.LISTA_REV_FLOW_NS || "content20261219153133_041163";
export const FLOW_AVISO = process.env.AVISO_REV_FLOW_NS || "content20261219153249_548875";
export const MOTIVO_LISTA = "Revendedores: lista";
export const MOTIVO_AVISO = "Revendedores: aviso";
const HORA_LISTA = 9 * 60 + 30; // 9:30
const HORA_FIN = 20 * 60; // después de las 20 no se manda nada
const AVISO_VIGENCIA_H = 10;
// La lista diaria arranca a salir sola desde esta fecha (serial de planilla; 46377 = lun 21/12/2026).
const LISTA_DESDE = Number(process.env.LISTA_REV_DESDE || 46377);

const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
async function leer(rango) {
  const url = `${SHEETS}/${process.env.SHEET_ID}/values/${encodeURIComponent(rango)}?key=${process.env.GOOGLE_API_KEY}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Google Sheets respondió ${r.status} (${rango})`);
  return (await r.json()).values || [];
}

export async function leerRevendedores() {
  const filas = await leer("Reventas!A2:E200");
  return filas
    .map((r) => ({
      codigo: String(r[0] || "").trim(),
      nombre: String(r[1] || "").trim(),
      activo: /^s[ií]/i.test(String(r[2] || "").trim()),
      tel: normalizarTelefono(r[3]),
      recibe: /^s[ií]/i.test(String(r[4] || "").trim()),
    }))
    .filter((r) => r.codigo && r.activo);
}

export async function leerAvisos() {
  const filas = await leer("Avisos_Revendedores!A2:F500").catch(() => []);
  return filas
    .map((r) => ({ id: String(r[0] || "").trim(), fecha: String(r[1] || "").trim(), hora: String(r[2] || "").trim(), texto: limpiarAviso(r[3]), estado: String(r[4] || "").trim(), solo: String(r[5] || "").trim().toUpperCase() }))
    .filter((a) => a.id && a.texto && !/cancel/i.test(a.estado));
}

// Las variables de una plantilla de WhatsApp no pueden tener saltos de línea ni tabs.
export function limpiarAviso(t) {
  return String(t || "").replace(/[\r\n\t]+/g, " ").replace(/\s{4,}/g, "   ").trim().slice(0, 300);
}

/* ---------- La lista (misma lógica que el panel) ---------- */
function money(v) {
  if (v == null) return 0;
  const s = String(v).replace(/[$\s,]/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return 0;
  return parseFloat(s);
}
function nombreModelo(m, cat) {
  let t = String(m).trim();
  if (cat === "iPhone" && /^\d/.test(t)) t = "iPhone " + t.replace(/(\d+)\s*(PRO\s*MAX|PROMAX)/i, "$1 Pro Max").replace(/(\d+)\s*PRO\b/i, "$1 Pro");
  if (/^DUO$/i.test(t)) t = "iPhone Duo";
  return t;
}
const cap = (s) => String(s).toLowerCase().replace(/(^|\s)\S/g, (x) => x.toUpperCase());
const DIA = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"];
const CAT_ORDER = ["iPhone", "Samsung", "iPad", "Airpods", "Apple Watch", "MacBook"];
const CAT_ICON = { iPhone: "📱", Samsung: "📱", iPad: "⬛", Airpods: "🎧", "Apple Watch": "⌚", MacBook: "💻" };

export async function armarLista(ahora = new Date()) {
  const rows = await leer("Stock_Web!A1:P300");
  if (!rows.length) return null;
  const h = rows[0].map((x) => String(x).trim().toLowerCase());
  const ix = (n) => h.indexOf(n);
  const iM = ix("modelo"), iC = ix("capacidad"), iCol = ix("color"), iE = ix("estado_stock"), iP = ix("precio_usd"), iK = ix("categoria");
  const groups = new Map();
  rows.slice(1).forEach((r) => {
    if (String(r[iE] || "").trim().toLowerCase() !== "disponible") return;
    const precio = money(r[iP]); if (!precio) return;
    const cat = String(r[iK] || "Otros").trim(), modelo = nombreModelo(r[iM] || "", cat), capa = String(r[iC] || "").trim().toUpperCase();
    const k = cat + "|" + modelo + "|" + capa;
    if (!groups.has(k)) groups.set(k, { cat, modelo, capa, colores: [] });
    const col = String(r[iCol] || "").trim();
    groups.get(k).colores.push({ c: col ? cap(col) : "", p: precio });
  });
  const local = new Date(ahora.getTime() - 3 * 3600000);
  let txt = "*DR.IPHONE · LISTA REVENDEDORES*\n" + cap(DIA[local.getUTCDay()]) + " " + local.getUTCDate() + "/" + (local.getUTCMonth() + 1) + " · precios en USD · sellados\n";
  const cats = [...new Set([...groups.values()].map((g) => g.cat))].sort((a, b) => { const ra = CAT_ORDER.indexOf(a), rb = CAT_ORDER.indexOf(b); return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb); });
  for (const c of cats) {
    txt += "\n" + (CAT_ICON[c] || "•") + " *" + c.toUpperCase() + "*\n";
    [...groups.values()].filter((g) => g.cat === c).forEach((g) => {
      const precios = [...new Set(g.colores.map((x) => x.p))].sort((a, b) => a - b);
      const conColor = g.colores.filter((x) => x.c);
      if (precios.length === 1) {
        txt += "*" + g.modelo + (g.capa ? " " + g.capa : "") + "* — U$S " + precios[0].toLocaleString("es-AR") + "\n";
        if (conColor.length) txt += "   " + conColor.map((x) => x.c).join(" · ") + "\n";
      } else {
        txt += "*" + g.modelo + (g.capa ? " " + g.capa : "") + "*\n";
        precios.forEach((pr) => { txt += "   " + g.colores.filter((x) => x.p === pr).map((x) => x.c).join(" · ") + " — U$S " + pr.toLocaleString("es-AR") + "\n"; });
      }
    });
  }
  txt += "\nPrecios sujetos a cambio sin aviso. Consultá disponibilidad antes de cerrar.";
  return txt;
}

/* ---------- Contactos de ManyChat ---------- */
// Busca (o crea) el contacto de WhatsApp del revendedor en la cuenta de Dr.iPhone.
export async function contactoDe(rev) {
  if (!rev.tel) return null;
  const porCampo = await buscarPorTelefono(rev.tel).catch(() => null);
  if (porCampo) return porCampo;
  try {
    const d = await llamarManychat("/subscriber/createSubscriber", {
      method: "POST",
      body: { whatsapp_phone: "+" + rev.tel, first_name: rev.nombre || "", consent_phrase: "Revendedor de Dr.iPhone: recibe la lista de precios por WhatsApp" },
    });
    if (d?.id) { await guardarCampo(d.id, "bot_tel", rev.tel).catch(() => {}); return d.id; }
  } catch (e) {
    if (!/exist|already/i.test(e.message)) throw e;
  }
  const f = await llamarManychat(`/subscriber/findBySystemField?phone=${encodeURIComponent("+" + rev.tel)}`).catch(() => null);
  const id = (Array.isArray(f) ? f[0]?.id : f?.id) || null;
  if (id) await guardarCampo(id, "bot_tel", rev.tel).catch(() => {});
  return id;
}

// ¿Este contacto de ManyChat es un revendedor? (para responder "Ver lista").
export async function esRevendedor(contacto, tel) {
  const revs = await leerRevendedores();
  let t = normalizarTelefono(tel);
  if (!t && contacto) {
    const info = await datosContacto(contacto).catch(() => null);
    t = normalizarTelefono(info?.whatsapp_phone || info?.phone || "");
    if (!t) {
      const campo = (info?.custom_fields || []).find((c) => c.name === "bot_tel");
      t = normalizarTelefono(campo?.value || "");
    }
  }
  return t ? revs.find((r) => r.tel === t) || null : null;
}

/* ---------- Qué hay que mandar ahora ---------- */
// filas: Estadisticas_Bot!A2:L sin formato. Devuelve la lista de envíos pendientes.
export function pendientes({ filas, revs, avisos, ahora = new Date() }) {
  const local = new Date(ahora.getTime() - 3 * 3600000);
  const dia = local.getUTCDay(), min = local.getUTCHours() * 60 + local.getUTCMinutes();
  const [hoy] = fechaHoraArgentina(ahora);
  if (dia === 0 || min >= HORA_FIN) return [];
  const hechas = new Set(filas.filter((f) => String(f[2] || "").startsWith("Revendedores:")).map((f) => String(f[8] || "").trim() + "|" + String(f[9] || "").trim()));
  const envios = [];
  const destinatarios = revs.filter((r) => r.recibe && r.tel);
  if (min >= HORA_LISTA && hoy >= LISTA_DESDE) {
    for (const r of destinatarios) if (!hechas.has(r.tel + "|lista:" + hoy)) envios.push({ tipo: "lista", rev: r, clave: "lista:" + hoy });
  }
  const limite = ahora.getTime() - AVISO_VIGENCIA_H * 3600000;
  for (const a of avisos) {
    const t = fechaAviso(a); if (!t || t < limite) continue;
    // Columna F "solo": si tiene un código, el aviso va únicamente a ese revendedor (para pruebas).
    for (const r of destinatarios.filter((x) => !a.solo || x.codigo.toUpperCase() === a.solo)) if (!hechas.has(r.tel + "|aviso:" + a.id)) envios.push({ tipo: "aviso", rev: r, clave: "aviso:" + a.id, texto: a.texto });
  }
  return envios;
}

// "19/12/2026" + "11:40" (hora de Argentina) → milisegundos.
function fechaAviso(a) {
  const m = a.fecha.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/), h = a.hora.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return 0;
  return Date.UTC(+m[3], +m[2] - 1, +m[1], (h ? +h[1] : 0) + 3, h ? +h[2] : 0);
}

export async function mandar(envio) {
  const id = await contactoDe(envio.rev);
  if (!id) throw new Error("No encontré el WhatsApp de " + (envio.rev.nombre || envio.rev.codigo));
  if (envio.rev.nombre) await llamarManychat("/subscriber/updateSubscriber", { method: "POST", body: { subscriber_id: Number(id), first_name: envio.rev.nombre.split(" ")[0] } }).catch(() => {});
  if (envio.tipo === "aviso") {
    if (!FLOW_AVISO) throw new Error("Falta el flujo del aviso");
    await guardarCampo(id, "aviso_revendedores", envio.texto);
    await mandarFlujo(id, FLOW_AVISO);
  } else {
    if (!FLOW_LISTA) throw new Error("Falta el flujo de la lista");
    await mandarFlujo(id, FLOW_LISTA);
  }
  await enviarFila([...fechaHoraArgentina(new Date()), envio.tipo === "aviso" ? MOTIVO_AVISO : MOTIVO_LISTA, envio.tipo === "aviso" ? envio.texto.slice(0, 80) : "", "", "No", "", "", envio.rev.tel, envio.clave, envio.rev.nombre, "revendedores"]);
  return id;
}
