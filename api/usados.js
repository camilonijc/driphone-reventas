// api/usados.js — Lee los iPhones usados desde Google Sheets
// Hoja "Usados": A=codigo, B=modelo, C=capacidad, D=bateria, E=color,
//                F=estado_stock, G=caja, H=garantia, I=precio_usd,
//                J=precio_ars_efec, K=precio_ars_transf, L=estado (Excelente/Muy bueno/etc)

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Cache-Control", "s-maxage=120");

  const SHEET_ID = process.env.SHEET_ID;
  const API_KEY  = process.env.GOOGLE_API_KEY;
  const RANGE    = "Usados!A2:M300";
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${SHEET_ID}/values:batchGet?ranges=${encodeURIComponent(RANGE)}&ranges=${encodeURIComponent("Fotos_Usados!A2:G2000")}&key=${API_KEY}`;

  try {
    const r    = await fetch(url);
    const data = await r.json();
    const vr   = data.valueRanges || [];
    const rows = (vr[0] && vr[0].values) || [];

    // Fotos reales por equipo (pestaña Fotos_Usados, cargadas desde el panel):
    // A=codigo, B=modelo, C=orden, D=file_id, E=url, F=subida, G=estado (Activa/Borrada)
    const fotos = {};
    ((vr[1] && vr[1].values) || []).forEach(f => {
      const cod = String(f[0] || "").trim().toUpperCase();
      const url = String(f[4] || "").trim();
      if (!cod || !/^https:\/\//.test(url) || /borrad/i.test(f[6] || "")) return;
      (fotos[cod] = fotos[cod] || []).push({ orden: parseInt(f[2], 10) || 99, url });
    });

    const items = rows
      .filter(r => r[0] && r[1])
      .map(r => ({
        codigo:           r[0] || "",
        modelo:           r[1] || "",
        capacidad:        r[2] || "",
        bateria:          r[3] || "",
        color:            r[4] || "",
        estado_stock:     r[5] || "",
        caja:             r[6] || "",
        garantia:         r[7] || "",
        precio_usd:       parseFloat(r[8])  || 0,
        precio_ars_efec:  parseFloat((r[9]  || "0").replace(/\./g,"").replace(",","."))  || 0,
        precio_ars_transf:parseFloat((r[10] || "0").replace(/\./g,"").replace(",",".")) || 0,
        estado:           r[11] || "Excelente",
        imagen:           r[12] || "",
        fotos:            (fotos[String(r[0] || "").trim().toUpperCase()] || []).sort((a, b) => a.orden - b.orden).map(f => f.url),
      }));

    return res.status(200).json({ items });
  } catch(e) {
    console.error("usados error:", e);
    return res.status(500).json({ items: [], error: "Error al leer usados" });
  }
}
