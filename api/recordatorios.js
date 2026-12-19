// api/recordatorios.js — Recordatorio del turno a quien consultó un equipo en stock.
//
// Lo llama cada 15 minutos un workflow de GitHub Actions (.github/workflows/recordatorios.yml).
// Busca en Estadisticas_Bot a quienes consultaron un modelo que había en stock, no
// sacaron turno, no pidieron hablar con una persona y no volvieron a escribir en las
// últimas HORAS_ESPERA horas. Si el equipo sigue en stock, les manda una sola vez el
// link del turno. Solo se manda con el local abierto y dentro de las 24 h de WhatsApp.
// Cada envío queda en Estadisticas_Bot como "Recordatorio de turno".
//
// GET /api/recordatorios?prueba=1 → muestra a quiénes se les mandaría, sin mandar nada.
//
// No necesita clave: solo manda los recordatorios que ya corresponden, y cada uno una vez.

import { enviarFila, estaAbierto, estadoDeBusqueda, fechaHoraArgentina, leerStock, turnoCompra } from "./bot-consulta.js";
import { contexto, hayManychat, mandarTexto } from "./_manychat.js";
import { leerAvisos, leerRevendedores, mandar as mandarRevendedor, pendientes as pendientesRevendedores } from "./_revendedores.js";

const HORAS_ESPERA = 2;
const HORAS_MAX = 22; // la ventana de WhatsApp es de 24 h desde el último mensaje del cliente
const DIAS_SIN_REPETIR = 10;
const MAX_POR_VEZ = 25;
const MOTIVO = "Recordatorio de turno";
// Motivos que no son mensajes del cliente (no cuentan como "volvió a escribir").
const DEL_SISTEMA = new Set([MOTIVO, "Aviso de ingreso", "Turno sacado", "Revendedores: lista", "Revendedores: aviso"]);

let ultimaVez = 0;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const prueba = req.query?.prueba === "1";
  const ahora = new Date();
  if (!prueba && ahora - ultimaVez < 5 * 60000) return res.status(200).json({ salteado: "corrió hace menos de 5 minutos" });
  if (!prueba) ultimaVez = +ahora;

  try {
    // Lista diaria y avisos de cambio para revendedores (no dependen del horario del local).
    const filas = await leerEstadisticas();
    const rev = await revendedores(filas, ahora, prueba).catch((e) => ({ error: e.message }));
    if (!prueba && !estaAbierto(ahora)) return res.status(200).json({ salteado: "local cerrado", revendedores: rev });
    const stock = await leerStock();
    const lista = elegirRecordatorios(filas, stock, ahora);
    if (prueba) {
      return res.status(200).json({ prueba: true, revendedores: rev, abierto: estaAbierto(ahora), cantidad: lista.length, recordatorios: lista.map((r) => ({ nombre: r.nombre || "(sin nombre)", modelo: r.modelo, consulto: r.cuando })) });
    }
    if (!hayManychat()) return res.status(503).json({ error: "Falta MANYCHAT_TOKEN" });

    const resultado = { enviados: 0, errores: 0 };
    for (const r of lista.slice(0, MAX_POR_VEZ)) {
      try {
        // Cada contacto se escribe desde la cuenta de ManyChat de su marca.
        await contexto.run({ marca: r.marca || "driphone" }, () => mandarTexto(r.contacto, mensaje(r)));
        await enviarFila([...fechaHoraArgentina(new Date()), MOTIVO, r.modelo, r.stock, "No", "Abierto", "", r.contacto, r.clave, r.nombre, r.marca === "usados" ? "usados" : ""]);
        resultado.enviados++;
      } catch (e) {
        console.error("recordatorio error:", r.contacto, e.message);
        resultado.errores++;
      }
    }
    console.log("recordatorios:", JSON.stringify(resultado));
    return res.status(200).json({ ...resultado, revendedores: rev });
  } catch (e) {
    console.error("recordatorios error:", e);
    return res.status(500).json({ error: e.message });
  }
}

async function revendedores(filas, ahora, prueba) {
  const [revs, avisos] = await Promise.all([leerRevendedores(), leerAvisos()]);
  const envios = pendientesRevendedores({ filas, revs, avisos, ahora });
  if (prueba) return { pendientes: envios.map((e) => ({ tipo: e.tipo, a: e.rev.nombre, texto: e.texto })) };
  const r = { enviados: 0, errores: [] };
  for (const e of envios.slice(0, 40)) {
    try { await mandarRevendedor(e); r.enviados++; }
    catch (err) { console.error("revendedores:", e.rev.nombre, err.message); r.errores.push(e.rev.nombre + ": " + err.message.slice(0, 120)); }
  }
  return r;
}

// "iPhone 18 Pro Max borgona" → "iPhone 18 Pro Max Borgoña".
export function lindo(modelo) {
  return String(modelo || "").replace(/\bborgona\b/gi, "borgoña").replace(/(\s)([a-zñ])/g, (m, a, b) => a + b.toUpperCase()).replace(/\bIphone\b/g, "iPhone").replace(/\bIpad\b/g, "iPad").replace(/\b(\d+)Gb\b/gi, "$1GB");
}

function mensaje(r) {
  // Sin el nombre: en WhatsApp muchos perfiles no tienen el nombre real.
  return `¡Hola! 👋 ¿Pudiste pensarlo? El *${lindo(r.modelo)}* que consultaste sigue disponible.\n\nSi querés venir a verlo, reservá tu turno acá:\n${turnoCompra(r.contacto).split("\n")[1]}\n\nSi ya lo resolviste, ignorá este mensaje 🙌`;
}

async function leerEstadisticas() {
  const rango = encodeURIComponent("Estadisticas_Bot!A2:L");
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${process.env.SHEET_ID}/values/${rango}?valueRenderOption=UNFORMATTED_VALUE&key=${process.env.GOOGLE_API_KEY}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Google Sheets respondió ${r.status}`);
  return (await r.json()).values || [];
}

// Fecha (número de serie de Sheets) + hora ("14:05" o fracción de día) → milisegundos,
// tomando la fecha y hora como de Argentina (UTC-3).
export function momento(fecha, hora) {
  const f = Number(fecha);
  if (!f) return 0;
  let min = 0;
  if (typeof hora === "number") min = Math.round((hora % 1) * 1440);
  else {
    const m = String(hora || "").match(/(\d{1,2}):(\d{2})/);
    if (m) min = +m[1] * 60 + +m[2];
  }
  return (Math.floor(f) - 25569) * 86400000 + (min + 180) * 60000;
}

export function elegirRecordatorios(filas, stock, ahora = new Date(), revisar = estadoDeBusqueda) {
  const t = +ahora;
  const porContacto = new Map();
  filas.forEach((r, i) => {
    const contacto = String(r[8] || "").trim();
    if (!/^\d+$/.test(contacto)) return;
    const f = { orden: i, ts: momento(r[0], r[1]), motivo: String(r[2] || ""), modelo: String(r[3] || ""), stock: String(r[4] || ""), deriva: String(r[5] || ""), contacto, clave: String(r[9] || "").trim(), nombre: String(r[10] || "").trim(), marca: String(r[11] || "").trim() === "usados" ? "usados" : "" };
    if (!f.ts || t - f.ts > DIAS_SIN_REPETIR * 86400000) return;
    if (!porContacto.has(contacto)) porContacto.set(contacto, []);
    porContacto.get(contacto).push(f);
  });

  const lista = [];
  for (const [contacto, fs] of porContacto) {
    if (fs.some((f) => f.motivo === "Turno sacado" || f.motivo === MOTIVO)) continue;
    const delCliente = fs.filter((f) => !DEL_SISTEMA.has(f.motivo));
    if (!delCliente.length) continue;
    const ultimo = delCliente[delCliente.length - 1];
    const desde = t - ultimo.ts;
    if (desde < HORAS_ESPERA * 3600000 || desde > HORAS_MAX * 3600000) continue;
    // Lo atiende (o pidió) una persona: no se le manda nada automático.
    if (delCliente.some((f) => f.deriva === "Sí" && t - f.ts < 24 * 3600000)) continue;
    const consulta = [...delCliente].reverse().find((f) => f.motivo === "Consulta de producto" && (f.stock === "Sí" || f.stock === "Solo usado") && /(^|;)(i|c)=/.test(f.clave) && t - f.ts <= HORAS_MAX * 3600000);
    if (!consulta) continue;
    const hoy = revisar(consulta.clave, consulta.marca === "usados" ? [] : stock.nuevos, stock.usados);
    if (!hoy || !hoy.modelo || (hoy.stock !== "Sí" && hoy.stock !== "Solo usado")) continue;
    lista.push({ contacto, marca: consulta.marca, clave: consulta.clave, nombre: consulta.nombre || ultimo.nombre, modelo: hoy.modelo || consulta.modelo, stock: hoy.stock, cuando: new Date(consulta.ts).toISOString() });
  }
  return lista;
}
