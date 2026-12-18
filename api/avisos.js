// api/avisos.js — "Entró el modelo que buscabas".
//
// Corre una vez por día (cron de Vercel, ver vercel.json). Busca en Estadisticas_Bot las
// consultas de los últimos DIAS_VIGENCIA días que quedaron sin stock (No / Parcial), vuelve
// a correr esa búsqueda contra el stock de hoy y, si ahora hay, le manda al contacto el
// flujo de ManyChat con la plantilla aprobada de WhatsApp. Cada aviso queda registrado en
// Estadisticas_Bot ("Aviso de ingreso"), y eso evita avisar dos veces lo mismo.
//
// GET /api/avisos?prueba=1 → muestra a quiénes se les avisaría, sin mandar nada.
//
// Variables de entorno: SHEET_ID, GOOGLE_API_KEY, MANYCHAT_TOKEN, BOT_LOG_URL.
// Opcionales: AVISO_FLOW_NS (flujo a mandar), CRON_SECRET (lo manda el cron de Vercel).

import { enviarFila, estadoDeBusqueda, fechaHoraArgentina, leerStock } from "./bot-consulta.js";
import { datosContacto, guardarCampo, hayManychat, mandarFlujo, ponerEtiqueta } from "./_manychat.js";

const DIAS_VIGENCIA = 10;
const MAX_POR_DIA = 40;
// Flujo "Aviso de ingreso" de ManyChat (empieza con la plantilla de WhatsApp).
const FLOW_NS = process.env.AVISO_FLOW_NS || "content20261211122456_321356";
const NO_AVISAR = "No avisar";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const prueba = req.query?.prueba === "1";
  if (!prueba && !autorizado(req)) return res.status(401).json({ error: "Solo el cron puede mandar avisos" });

  try {
    const [filas, stock] = await Promise.all([leerEstadisticas(), leerStock()]);
    const hoy = fechaHoraArgentina(new Date())[0];
    const avisos = elegirAvisos(filas, stock, hoy);

    if (prueba) {
      return res.status(200).json({
        prueba: true,
        flujoConfigurado: Boolean(FLOW_NS),
        cantidad: avisos.length,
        avisos: avisos.map((a) => ({ nombre: a.nombre || "(sin nombre)", buscaba: a.buscado, ahora: a.modelo, consulto: a.fecha })),
      });
    }
    if (!FLOW_NS || !hayManychat()) {
      return res.status(503).json({ error: "Falta AVISO_FLOW_NS o MANYCHAT_TOKEN", pendientes: avisos.length });
    }

    const resultado = { enviados: 0, salteados: 0, errores: 0 };
    for (const a of avisos.slice(0, MAX_POR_DIA)) {
      try {
        const info = await datosContacto(a.contacto);
        const etiquetas = (info?.tags || []).map((t) => t.name);
        if (etiquetas.includes(NO_AVISAR)) { resultado.salteados++; continue; }
        await guardarCampo(a.contacto, "bot_avisar", a.modelo);
        await mandarFlujo(a.contacto, FLOW_NS);
        await ponerEtiqueta(a.contacto, "Avisado").catch(() => {});
        await enviarFila([...fechaHoraArgentina(new Date()), "Aviso de ingreso", a.modelo, "Sí", "No", "", "", a.contacto, a.clave, a.nombre]);
        resultado.enviados++;
      } catch (e) {
        console.error("aviso error:", a.contacto, e.message);
        resultado.errores++;
      }
    }
    console.log("avisos:", JSON.stringify(resultado));
    return res.status(200).json(resultado);
  } catch (e) {
    console.error("avisos error:", e);
    return res.status(500).json({ error: e.message });
  }
}

function autorizado(req) {
  const secreto = process.env.CRON_SECRET;
  if (secreto) return req.headers?.authorization === `Bearer ${secreto}`;
  return /vercel-cron/i.test(String(req.headers?.["user-agent"] || ""));
}

async function leerEstadisticas() {
  const rango = encodeURIComponent("Estadisticas_Bot!A2:L");
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${process.env.SHEET_ID}/values/${rango}?valueRenderOption=UNFORMATTED_VALUE&key=${process.env.GOOGLE_API_KEY}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Google Sheets respondió ${r.status}`);
  return (await r.json()).values || [];
}

// Columnas: A fecha (número), B hora, C motivo, D modelo, E stock, F deriva, G abierto,
// H texto, I contacto, J clave de búsqueda, K nombre, L marca ("usados" o vacío).
export function elegirAvisos(filas, stock, hoy, dias = DIAS_VIGENCIA) {
  const recientes = filas
    .map((r, i) => ({
      orden: i,
      fecha: Number(r[0]) || 0,
      motivo: String(r[2] || ""),
      modelo: String(r[3] || ""),
      stock: String(r[4] || ""),
      contacto: String(r[8] || "").trim(),
      clave: String(r[9] || "").trim(),
      nombre: String(r[10] || "").trim(),
      marca: String(r[11] || "").trim(),
    }))
    // Los contactos de la cuenta de usados no reciben este aviso (es otra cuenta de ManyChat).
    .filter((f) => f.contacto && /^\d+$/.test(f.contacto) && f.fecha >= hoy - dias && f.marca !== "usados");

  const porContacto = new Map();
  for (const f of recientes) {
    if (!porContacto.has(f.contacto)) porContacto.set(f.contacto, []);
    porContacto.get(f.contacto).push(f);
  }

  const avisos = [];
  for (const [contacto, filasContacto] of porContacto) {
    // Ya sacó turno: no hace falta avisarle nada.
    if (filasContacto.some((f) => f.motivo === "Turno sacado")) continue;
    const yaAvisadas = new Set(filasContacto.filter((f) => f.motivo === "Aviso de ingreso").map((f) => sinPesos(f.clave)));
    // La búsqueda sin stock más reciente que no se le haya avisado ni respondido con stock después.
    const candidatas = filasContacto
      .filter((f) => f.motivo === "Consulta de producto" && (f.stock === "No" || f.stock === "Parcial") && f.clave)
      .filter((f) => !yaAvisadas.has(sinPesos(f.clave)))
      .filter((f) => !filasContacto.some((g) => g.orden > f.orden && sinPesos(g.clave) === sinPesos(f.clave) && g.stock === "Sí"))
      .reverse();
    const vistas = new Set();
    for (const f of candidatas) {
      const clave = sinPesos(f.clave);
      if (vistas.has(clave)) continue;
      vistas.add(clave);
      const ahora = estadoDeBusqueda(clave, stock.nuevos, stock.usados);
      if (!ahora) continue;
      const hay = ahora.stock === "Sí" || (ahora.stock === "Solo usado" && f.stock === "No");
      if (!hay) continue;
      avisos.push({ contacto, clave, nombre: f.nombre, buscado: f.modelo, modelo: ahora.modelo, fecha: fechaTexto(f.fecha) });
      break; // un aviso por contacto por día
    }
  }
  return avisos;
}

function sinPesos(clave) {
  return String(clave || "").split(";").filter((p) => p && !p.startsWith("ars=")).join(";");
}

function fechaTexto(serial) {
  const d = new Date((serial - 25569) * 86400000);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
