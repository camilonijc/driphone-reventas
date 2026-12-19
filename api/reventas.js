// api/reventas.js — Devuelve la lista de reventas activos
// Hoja "Reventas": A=codigo, B=nombre, C=activo (SI/NO)

import { armarLista, esRevendedor } from "./_revendedores.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");

  // /api/lista-revendedores → respuesta al botón "Ver lista" de WhatsApp (External Request de ManyChat).
  // ?c=<contact id> (y opcional &tel=). Devuelve { bot_respuesta } con la lista de hoy.
  if (req.query?.accion === "lista") {
    res.setHeader("Cache-Control", "no-store");
    try {
      const rev = await esRevendedor(req.query.c, req.query.tel);
      if (!rev) return res.status(200).json({ bot_respuesta: "Esta lista es solo para revendedores de Dr.iPhone. Si sos revendedor, avisale a Juan Cruz para que te sume 🙌" });
      const lista = await armarLista(new Date());
      return res.status(200).json({ bot_respuesta: lista || "Ahora no pude armar la lista, probá en un ratito 🙏" });
    } catch (e) {
      console.error("lista revendedores:", e);
      return res.status(200).json({ bot_respuesta: "Ahora no pude armar la lista, probá en un ratito 🙏" });
    }
  }

  const SHEET_ID = process.env.SHEET_ID;
  const API_KEY  = process.env.GOOGLE_API_KEY;
  const RANGE    = "Reventas!A2:C100";
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values/${RANGE}?key=${API_KEY}`;

  try {
    const r    = await fetch(url);
    const data = await r.json();
    const rows = data.values || [];

    const reventas = rows
      .filter(r => r[0] && (r[2] || "").toUpperCase() === "SI")
      .map(r => ({
        codigo: r[0].trim().toUpperCase(),
        nombre: r[1] || r[0],
      }));

    return res.status(200).json({ reventas });
  } catch(e) {
    console.error("reventas error:", e);
    return res.status(500).json({ reventas: [], error: "Error al leer reventas" });
  }
}
