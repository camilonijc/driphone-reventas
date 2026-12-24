import { contexto, guardarCampo, hayManychat, marcaActual, normalizarTelefono, ponerEtiqueta, quitarEtiqueta } from "./_manychat.js";

// api/bot-consulta.js — Respuestas del bot de WhatsApp (ManyChat) de Dr.iPhone.
//
// ManyChat hace POST con el contacto completo ("Full Contact Data") o con
// { "q": "<mensaje del cliente>", ... }, y usa de la respuesta:
//   respuesta -> texto para mandar al cliente
//   tipo      -> saludo | humano | comprar | canje | canje_recibido | pase_informacion |
//                pago | dolar | ubicacion | horario | garantia | producto |
//                sin_resultado | cierre | web_turno
//
// web_turno: el cliente llegó desde un botón de WhatsApp de la web; se le ofrece el
// turno y, si responde que sí, el próximo mensaje manda el link.
//
// ManyChat también manda prev con el tipo anterior: si era "canje", el mensaje actual
// son los datos del equipo del cliente.
//   deriva    -> "si" cuando hay que asignarle la charla a JC
//   abierto   -> "si" | "no", según el horario del local
//   enviar    -> "no" cuando no hay que mandar nada (foto, audio, mensaje repetido,
//                solo emojis o un agradecimiento como "gracias" u "ok"): cada mensaje
//                que manda el bot se paga a Meta.
//   modelo    -> contexto del último producto consultado (ManyChat lo devuelve en "modelo")
//   menu      -> siempre "no": los modelos se ven en la web en vez de en botones
//   ultimo    -> el mensaje actual (ManyChat lo devuelve en "ultimo" para detectar repetidos)
//
// Solo informa precio público en USD. Nunca lee ni devuelve precios de reventa,
// costos ni valores en pesos.

const WEB = "www.iphoneneuquen.com";
const AVISO_PERSONA = "Si preferís, escribí *persona* y te atiende alguien del equipo.";
const MAX_LINEAS = 5;
// Pide los precios en pesos ("en pesos", "ars", "por transferencia").
const PIDE_PESOS = /\b(pesos|ars|transferencia|transferir|transferencias|transf)\b/;
// "¿Hay entrega inmediata?", "¿lo tenés para hoy?", "¿está en stock?".
const PIDE_INMEDIATA = /\b((lo|la|los|las) (tenes|tienen|tiene|tendras|tendran)|sigue(n)? (disponible|disponibles|en stock)|segu(i|is) teniendo|siguen teniendo|(esta|estan) disponibles?|stock disponible|entrega inmediata|inmediat\w*|para (hoy|ya|ahora)|lo (tenes|tienen|tenés) (ya|hoy|ahora|en (el )?local)|(esta|estan|tenes|tienen|hay) (en )?stock|en mano|para retirar|retir(o|arlo|ar) (hoy|ya|ahora)|(lo )?puedo (retirar|pasar a buscar)\w*|disponible (hoy|ya|ahora))\b/;
// "¿Cuánto sale?", "¿qué precio?": con un modelo consultado antes, se responde ese modelo.
// Cierre de cada respuesta de producto: se ofrece el turno en vez de "escribí comprar".
const OFRECE_TURNO = "¿Querés venir a verlo? Respondé *sí* y te paso el link para sacar turno: elegís el día y el horario que te quede cómodo.";
const OFRECE_TURNO_CERRADO = "Ahora estamos cerrados, pero ya podés dejar reservado tu turno: respondé *sí* y te paso el link para elegir día y horario.";
// Después de ver un equipo: "si ese", "me interesa", "quiero ese", "lo quiero".
const INTERES_EN_ESE = /^(si |dale |bueno )?(ese|este|esa|esta|ese mismo|ese me gusta|me gusta ese|quiero ese|quiero este|me interesa|me interesan|me interesa ese|me interesa este|me encanta|me sirve ese|ese quiero|ese esta bien)( (me interesa|quiero|dale|gracias|mucho|demasiado|bastante))*$/;
// Quiere ir al local: "para ir a verlo", "en un rato paso", "mañana lo retiro", "¿puedo ir hoy?".
const QUIERE_IR = /\b(ir a ver(lo|la|los)?|queria ir|quiero ir|puedo ir|puedo pasar|podria ir|podria pasar|paso (hoy|manana|mas tarde|a la tarde|a la manana|en un rato|despues|el lunes|el sabado)|en un rato paso|mas tarde paso|manana paso|hoy paso|pasar (hoy|manana|a verlo|por el local)|voy (hoy|manana|a la tarde|mas tarde)|ir (hoy|manana|mas temprano)|(manana|hoy) (lo |la )?retiro|lo retiro|retirarlo|pasarlo a buscar|cuando puedo ir|a que hora puedo ir)\b/;
const PIDE_PRECIO = /\b(precio|precios|cuanto (es|sale|cuesta|vale|esta|seria|saldria)|cuento cuesta|que precio|valor|valores)\b/;
// Solo "pesos"/"ars" alcanza para retomar el modelo consultado antes ("¿y en pesos?").
const PESOS_SOLO = /\b(pesos|ars)\b/;
// En vez de listar modelos en el chat, se manda a la web, que siempre está actualizada.
const VER_WEB = `Todo el stock actualizado, con precios y fotos, está en la web:
• Nuevos: www.iphoneneuquen.com/nuevos
• Usados: www.iphoneneuquen.com/usados

Cuando elijas, tocá *Consultar por WhatsApp* en el equipo o escribime el modelo (por ejemplo *iPhone 17 256GB*). Si ya sabés lo que querés, escribí *turno*.`;
const TIMBRE = "Tocá el timbre negro por favor, ya te van a atender.";
// Después de estos no se contesta un audio, foto o mensaje repetido: ya se le contestó,
// lo atiende una persona o no hace falta (un sticker después de "gracias").
const SIN_AVISO_MEDIA = new Set(["media", "canje_media", "humano", "canje_recibido", "reparacion", "fotos", "factura", "mayorista", "cierre", "llegada", "error"]);

// El id del contacto va en el link para que Calendly lo devuelva al sacar el turno
// (api/calendly-webhook.js) y se le ponga la etiqueta "Turno compra".
export const turnoCompra = (contacto) => `Para sacar tu turno podés hacerlo desde este link:
https://calendly.com/driphoneneuquen/compra-directa${contacto ? `?utm_content=${contacto}` : ""}

En caso de encontrarse ocupado el horario, consultar para un sobreturno. Normalmente no hay inconvenientes.

⚠️ *Importante:* sacar el turno *no te guarda el equipo*. La única forma de reservarlo es dejando una *seña* antes de venir. Si querés señarlo, escribí *persona*.`;

const PASE_INFORMACION = `📲 ¿Venís a hacer un canje y querés que te pasemos la información al equipo nuevo?

Para hacerlo rápido y sin vueltas, necesitamos que vengas con esto listo:

✅ Sabé tu contraseña de iCloud (Apple ID). Sin ella no podemos pasar tus datos ni desvincular el equipo.

✅ Restablecé el Face ID:
Andá a Ajustes > Face ID y código > Restablecer Face ID.
Así no vamos a necesitar tu cara durante el proceso y el pase de información sale mucho más rápido.

⚠️ ¿No te aparece disponible la opción "Restablecer Face ID"?
Eso pasa porque tenés activada la Protección en caso de robo. En ese caso, primero desactivala:
Ajustes > Face ID y código > Protección en caso de robo > Desactivar.
Después de eso ya vas a poder restablecer el Face ID.

💡 Te recomendamos hacerlo en tu casa antes de venir, porque fuera de tu casa el iPhone puede pedirte esperar 1 hora por seguridad.`;

const COLORES = {
  black: ["black", "negro", "negra", "midnight", "medianoche"],
  white: ["white", "blanco", "blanca", "starlight"],
  blue: ["blue", "azul", "celeste", "sky"],
  pink: ["pink", "rosa", "rosado", "rosada"],
  green: ["green", "verde"],
  orange: ["orange", "naranja"],
  silver: ["silver", "plata", "plateado", "plateada"],
  purple: ["purple", "violet", "violeta", "lavender", "lavanda"],
  desert: ["desert", "desierto"],
  natural: ["natural"],
  borgona: ["borgona", "burgundy", "bordo", "bordeaux", "vino"],
  glaciar: ["glaciar", "glacier"],
  citrus: ["citrus"],
};

const CATEGORIAS = [
  { nombre: "Samsung", regex: /\b(samsung|galaxy|s\s?26|ultra)\b/ },
  { nombre: "iPad", regex: /\b(ipad|ipads|tablet|tablets)\b/ },
  { nombre: "Airpods", regex: /\b(airpods?|auriculares?)\b/ },
  { nombre: "Apple Watch", regex: /\b(apple\s?watch|watch|reloj)\b/ },
  { nombre: "MacBook", regex: /\b(macbook|mac|notebook)\b/ },
  { nombre: "Airtag", regex: /\bair\s?tags?\b/ },
];

const PALABRAS_VACIAS = new Set([
  "hola", "buenas", "buen", "dia", "tardes", "noches", "tenes", "tienen", "tenés", "hay",
  "precio", "precios", "cuanto", "cuesta", "sale", "vale", "valor", "stock", "disponible",
  "el", "la", "los", "las", "un", "una", "de", "del", "en", "por", "para", "con", "me",
  "que", "quiero", "busco", "estoy", "buscando", "nuevo", "nuevos", "nueva", "sellado",
  "usado", "usados", "usada", "gb", "tb", "apple", "iphone", "iphones", "gracias",
]);

// /api/bot-usados (cuenta @iphoneusados.nqn) llega acá con ?marca=usados (ver vercel.json):
// misma lógica, pero solo usados, links de la web de usados y su propia cuenta de ManyChat.
// Va en este mismo archivo porque el plan Hobby de Vercel permite hasta 12 funciones.
export default function handler(req, res) {
  if (req.query?.marca === "usados") return contexto.run({ marca: "usados" }, () => atender(req, res));
  return atender(req, res);
}

async function atender(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST" && req.method !== "GET") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const { q: qCrudo, prev: previo, ultimo, modelo: modeloPrevio, id, tel, nombre } = leerEntrada(req);
  const q = qCrudo.slice(0, 300);
  const contacto = id.match(/^\d+$/)?.[0] || "";
  const telefono = normalizarTelefono(tel);

  // Botón "Ver lista" de la plantilla diaria para revendedores (solo Dr.iPhone).
  if (marcaActual() !== "usados" && /^ver (la )?lista$/i.test(q.trim()) && (contacto || telefono)) {
    try {
      const { esRevendedor, armarLista } = await import("./_revendedores.js");
      if (await esRevendedor(contacto, telefono)) {
        const lista = (await armarLista(new Date())) || "Ahora no pude armar la lista, probá en un ratito 🙏";
        return res.status(200).json({ respuesta: lista, tipo: "lista_rev", deriva: "no", abierto: "si", enviar: "si", menu: "no", modelo: "-", ultimo: "lista_rev" });
      }
    } catch (e) { console.error("ver lista:", e); }
  }

  try {
    const r0 = await responder(q, new Date(), previo, { ultimo, modelo: modeloPrevio, contacto });
    const { registro, ...respuesta } = marcaActual() === "usados" ? await adaptarUsados(r0) : r0;
    // ManyChat guarda tel en bot_tel: sirve para encontrar al contacto cuando saca turno.
    if (telefono) respuesta.tel = telefono;
    if (req.method === "POST") {
      await Promise.all([
        registrarConsulta(respuesta, registro, q, contacto, nombre),
        etiquetarAvisar(contacto, respuesta, registro),
        avisarCanje(contacto, respuesta, registro),
        respuesta.tipo === "sorteo" && contacto && hayManychat() ? Promise.race([ponerEtiqueta(contacto, "Sorteo"), new Promise((r) => setTimeout(r, 3000))]).catch(() => {}) : null,
      ]);
    }
    return res.status(200).json(respuesta);
  } catch (e) {
    console.error("bot-consulta error:", e);
    return res.status(200).json(salida(
      "error",
      `En este momento no puedo consultar el stock. Podés verlo en ${WEB}. ${AVISO_PERSONA}`,
    ));
  }
}

// Acepta dos formatos:
// 1) "Full Contact Data" de ManyChat (recomendado): ManyChat arma el JSON del contacto
//    completo y bien escapado, con last_input_text y los campos bot_* en custom_fields.
//    Así un mensaje con comillas o saltos de línea ya no rompe la consulta.
// 2) El formato viejo { q, prev, ultimo, modelo, id, tel }, armado a mano en ManyChat.
export function leerEntrada(req) {
  let body = req.body ?? {};
  if (typeof body === "string") {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const query = req.query ?? {};
  const cf = normalizarCustomFields(body.custom_fields);
  const viejo = (nombre) => limpiarCampo(body[nombre] ?? query[nombre]);
  const deContacto = (valor) => limpiarCampo(valor);
  const esContacto = body.custom_fields !== undefined || body.last_input_text !== undefined;
  if (!esContacto) {
    return { q: viejo("q"), prev: viejo("prev"), ultimo: viejo("ultimo"), modelo: viejo("modelo"), id: viejo("id"), tel: viejo("tel"), nombre: viejo("nombre") };
  }
  return {
    q: deContacto(body.last_input_text),
    prev: deContacto(cf.bot_tipo),
    ultimo: deContacto(cf.bot_ultimo),
    modelo: deContacto(cf.bot_modelo),
    id: deContacto(body.id),
    tel: deContacto(body.whatsapp_phone ?? body.phone ?? cf.bot_tel),
    nombre: deContacto(body.first_name ?? body.name),
  };
}

// ManyChat puede mandar custom_fields como objeto { nombre: valor } o como lista
// [{ name, value }]. Se devuelven siempre como objeto.
function normalizarCustomFields(cf) {
  if (!cf) return {};
  if (Array.isArray(cf)) return Object.fromEntries(cf.map((c) => [c?.name, c?.value]));
  return cf;
}

// ManyChat deja el texto "{{campo}}" cuando el campo está vacío.
function limpiarCampo(valor) {
  const texto = String(valor ?? "").trim();
  return /^\{\{.*\}\}$/.test(texto) ? "" : texto;
}

export async function responder(q, ahora = new Date(), previo = "", extra = {}) {
  const r = await responderSinContexto(q, ahora, previo, extra);
  return {
    ...r,
    enviar: r.enviar || "si",
    // Ya no se mandan los menús de botones: el cliente va a la web a ver los modelos.
    menu: r.menu || "no",
    modelo: r.modelo || extra.modelo || "-",
    ultimo: q,
  };
}

async function responderSinContexto(q, ahora, previo, extra) {
  const texto = normalizar(q);
  const abierto = estaAbierto(ahora);

  // Sin texto o igual al mensaje anterior: ManyChat repite el último texto cuando el
  // cliente manda fotos, audios o stickers. No se contesta para no repetir respuestas.
  // Se contesta una sola vez (hasta que vuelva a escribir) y nunca si ya lo atiende una persona.
 // Un saludo repetido ("Hola" dos veces) es un saludo, no una foto: se contesta normal.
  const esSaludo = /^(hola+|holis|buenas|buen dia|buenos dias|buenas tardes|buenas noches)\b/.test(texto) && texto.length <= 30;
  if (!texto || (texto === normalizar(extra.ultimo) && !esSaludo)) {
    if (previo === "canje" || previo === "canje_reintento") {
      return salida("canje_media", `No puedo ver fotos ni escuchar audios 🙏 Para cotizar tu iPhone necesito los datos escritos.\n\n${FORMATO_CANJE}`, abierto);
    }
    if (!SIN_AVISO_MEDIA.has(previo)) {
      return salida("media", `Si me mandaste un audio o una foto, no los puedo ver 🙏 ¿Me lo escribís?\n\n${AVISO_PERSONA}`, abierto);
    }
    return { ...salida(previo || "sin_texto", "", abierto), enviar: "no" };
  }

  // Solo emojis o signos ("👍", "🙏", "!!"): no se contesta. Cada mensaje del bot se paga.
  if (!/[a-z0-9]/.test(texto)) {
    return { ...salida(previo || "sin_texto", "", abierto), enviar: "no" };
  }

  if (texto.length <= 60 && /\b(llegue|ya llegue|ya estoy|estoy abajo|abajo|estoy afuera|estoy a fuera|aca afuera|afuera|a fuera|en la puerta|estoy aca|aca estoy|estoy en el local|estoy en la oficina)\b/.test(texto)) {
    return salida("llegada", TIMBRE, abierto);
  }

  if (texto.length <= 60 && /\b(voy desde|voy para (alla|ahi)|voy en camino|en camino|ya salgo|salgo para|estoy yendo|estoy llegando|llego en|llegando)\b/.test(texto)) {
    return salida("llegada", "¡Te esperamos! Cuando llegues, tocá el timbre negro.", abierto);
  }

  // Sorteo de fin de año: "SORTEO" (o "quiero participar") anota al contacto.
  if (SORTEO.activo && texto.length <= 80 && /\b(sorteo|sortean|sorteos|quiero participar|participo|participar)\b/.test(texto)) {
    return salida(ahora.getTime() < SORTEO.hasta ? "sorteo" : "sorteo_fin", ahora.getTime() < SORTEO.hasta ? mensajeSorteo() : SORTEO_TERMINADO, abierto);
  }

  if (/\b(person\w*|perosna|presona|pesona|humano|humana|asesor\w*|vendedor\w*|operador\w*|juan|atienda|atiende alguien|hablar con alguien|hablo con|sos (un )?bot|sos juan|atendiendo vos)\b/.test(texto)) {
    return salida("humano", mensajeDerivacion(abierto, "Te paso con una persona del equipo."), abierto, true);
  }

  // Mensaje armado por los botones de WhatsApp de la web: se ofrece directo el turno.
  const deWeb = mensajeDeWeb(texto);
  if (deWeb) return responderDesdeWeb(deWeb, abierto);

  // Link de la bio de Instagram @iphoneusados.nqn: "Hola! Vengo de la cuenta de usados".
  if (/\bvengo de (la cuenta de )?(los )?usados\b|\bvengo de iphoneusados\b/.test(texto) || (marcaActual() === "usados" && /\bvengo de (instagram|ig|insta)\b/.test(texto))) return responderIgUsados(abierto, /pesos|ars/.test(texto));

  // Después de ofrecerle el turno: si dice que sí, se manda el link. Si escribe otra
  // cosa, se analiza el mensaje normalmente.
  const ofrecioEquipo = ["web_turno", "inmediata", "ig_usados", "producto"].includes(previo);
  const vioEquipo = ofrecioEquipo || Boolean(leerContexto(extra.modelo) && !String(previo).startsWith("canje"));
  if ((ofrecioEquipo && esAfirmativo(texto)) || (vioEquipo && INTERES_EN_ESE.test(texto.replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim()))) {
    return salida("comprar", `${turnoCompra(extra.contacto)}\n\n${siguePersona(abierto)}`, abierto, true);
  }
  // "Me interesa" o "sí" sin un equipo de referencia: se pregunta el modelo.
  const textoPlano = texto.replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
  if (!vioEquipo && ["", "-", "saludo", "sin_resultado", "pide_modelo"].includes(previo || "") && (INTERES_EN_ESE.test(textoPlano) || esAfirmativo(texto))) {
    return salida("pide_modelo", `¡Dale! ¿Qué modelo te interesa? Escribime el modelo (por ejemplo *iPhone 17 256GB*) y te confirmo precio y disponibilidad.\n\n${VER_WEB}`, abierto);
  }
  if (texto.length <= 90 && QUIERE_IR.test(texto) && !esConsultaCanje(texto) && !/\b(cambi\w*|canje|permuta|entregar mi|dejar mi)\b/.test(texto)) {
    return salida("comprar", `¡Dale! ${turnoCompra(extra.contacto)}\n\n${siguePersona(abierto)}`, abierto, true);
  }
  if (ofrecioEquipo && esNegativo(texto)) {
    return { ...salida("cierre", "", abierto), enviar: "no" };
  }

  // Si el mensaje anterior pidió los datos del canje, este mensaje son esos datos.
  // Después de pedirle los datos del canje: si se reconoce el modelo, se guardan los datos
  // para cotizar; si no, se le vuelve a mostrar el formato una sola vez.
  // Un saludo o un mensaje sin nada de un iPhone corta el canje y se responde normal.
  const pareceCanje = /\b(iphone|modelo|capacidad|bateria|gb|tb|caja|pro|max|plus|mini|\d{2})\b/.test(texto);
  if ((previo === "canje" || previo === "canje_reintento" || previo === "canje_media" || texto === "canje recibido") && (pareceCanje || texto === "canje recibido" || !esSaludo)) {
    const datos = datosCanje(texto);
    if (noTomamos(datos.clave)) return salida("canje_no", mensajeNoTomamos(datos.modelo), abierto);
    if (!datos.modelo && (previo === "canje" || previo === "canje_media")) {
      return salida("canje_reintento", `No llegué a ver el modelo 🙏 ${FORMATO_CANJE}`, abierto);
    }
    return { ...salida("canje_recibido", mensajeCanjeRecibido(abierto, datos), abierto, true), registro: registroCanje(datos, q, extra.contacto) };
  }

  if (/\b(pase de (informacion|datos)|pasar (la )?(informacion|info|datos)|pasen (la )?(informacion|info|datos))\b/.test(texto)) {
    return salida("pase_informacion", PASE_INFORMACION, abierto);
  }

  const esCanje = esConsultaCanje(texto);

  if (esCanje) {
    // Si ya mandó modelo y batería en el mismo mensaje, se toman como los datos del canje.
    const datos = datosCanje(texto);
    if (noTomamos(datos.clave)) return salida("canje_no", mensajeNoTomamos(datos.modelo), abierto);
    if (datos.modelo && datos.bateria) {
      return { ...salida("canje_recibido", mensajeCanjeRecibido(abierto, datos), abierto, true), registro: registroCanje(datos, q, extra.contacto) };
    }
    return salida("canje", `¡Dale! ${FORMATO_CANJE}`, abierto);
  }

  if (/\b(cambiar(le)? (la |el )?(pantalla|bateria|modulo|camara|vidrio|tapa|pin)|cambio de (pantalla|bateria|modulo|camara)|reparar|reparan|reparacion|reparaciones|arreglar|arreglan|arreglo|hacen arreglos|arreglos hacen|se (me )?rompio|service|servicio tecnico|tecnico|no carga|no prende|se mojo|me (esta )?fallando|falla|fallas|se bloquea|se traba|se tilda|se apaga solo)\b/.test(texto)) {
    return salida("reparacion", mensajeDerivacion(abierto, "Por reparaciones o service te responde una persona del equipo."), abierto, true);
  }

  if (/\b(quiero (comprar|comprarlo|llevarlo|reservar|reservarlo|ese|este)|lo quiero|lo compro|me lo llevo|comprar|comprarlo|reservar|reserva|reservas|reservame|reservarmelo|sena|senar|turno|turnos|ir a verlo|pasar a verlo|verlo y comprarlo|ir a buscarlo|pasar a buscarlo|buscarlo|lo busco|como hago para (verlo|comprarlo|comprar))\b/.test(texto)) {
    return salida("comprar", `${turnoCompra(extra.contacto)}\n\n${siguePersona(abierto)}`, abierto, true);
  }

  if (/\b(foto|fotos|imagen|imagenes|video|videos)\b/.test(texto)) {
    return salida("fotos", mensajeDerivacion(abierto, "Las fotos de cada usado están en www.iphoneneuquen.com/usados (tocá el equipo). Los nuevos son sellados en caja. Si querés fotos o un video de un equipo puntual, te las manda una persona del equipo."), abierto, true);
  }

  if (/\b(cargador|cargadores|cable|cables|fuente|incluye|viene con|vienen con|templado|funda|fundas|accesorio|accesorios|power ?bank|power bam)\b/.test(texto)) {
    return salida("accesorios", "Los iPhone nuevos vienen sellados en su caja con el cable USB-C. Apple ya no incluye el cargador (la fuente).\n\nNosotros vendemos *cargadores originales a US$ 60*. Si querés sumarlo, avisanos cuando saques el turno o al venir al local.\n\nPor fundas u otros accesorios, escribí *persona*.", abierto);
  }

  if (/\b(factura|facturas|facturan|facturacion)\b/.test(texto)) {
    return salida("factura", mensajeDerivacion(abierto, "Por facturación te responde una persona del equipo."), abierto, true);
  }

  if (/\b(por mayor|mayorista|mayoristas|para revender|para emprender)\b/.test(texto)) {
    return salida("mayorista", mensajeDerivacion(abierto, "Por ventas por mayor te responde una persona del equipo."), abierto, true);
  }

  if (/\b(cotizacion|dolar|tipo de cambio)\b/.test(texto)) {
    const { cotizaciones } = await leerStock();
    return salida("dolar", `${textoCotizaciones(cotizaciones)}\n\nDecime qué modelo te interesa y te paso el precio en pesos.`, abierto);
  }

  const preguntaPago = /\b(cuotas?|tarjeta|tarjetas|financiacion|financiar|financian|mercado ?pago|credito|debito|formas? de pago|medios? de pago|metodos? de pago|metedos? de|metodos? de transferencia|como pago|como se paga|se puede pagar|se puede abonar|como (se )?puede abonar|abonar)\b/.test(texto);
  const mencionaPago = /\b(efectivo|transferencia|transferir|crypto|cripto|usdt|dolares|billetes)\b/.test(texto);
  const ctx = leerContexto(extra.modelo);
  const consulta = completarConContexto(interpretarProducto(texto), ctx, texto);
  consulta.pesos = PIDE_PESOS.test(texto) || (ctx?.ars === "1" && consulta.hayPedido && !/\b(dolares|usd|u\$s)\b/.test(texto));

  if (preguntaPago || (mencionaPago && !consulta.hayPedido)) {
    return salida(
      "pago",
      `No aceptamos cuotas ni ningún método de financiación.\n\nPrecios en USD: solo en efectivo.\nPesos: efectivo y transferencia. Decime qué modelo te interesa y te paso el precio en pesos.\nCrypto: USDT.`,
      abierto,
    );
  }

  // "¿Precio en pesos?" sin modelo (ni uno consultado antes): se pasa la cotización y se pide el modelo.
  if (PESOS_SOLO.test(texto) && !consulta.hayPedido) {
    const { cotizaciones } = await leerStock();
    return salida("pago", `¡Sí! Podés pagar en pesos, en efectivo o por transferencia.\n\n${textoCotizaciones(cotizaciones)}\n\nDecime qué modelo te interesa y te paso el precio exacto en pesos.`, abierto);
  }

  // Entrega inmediata: si el equipo pedido (o el que consultó antes) está en stock, se
  // confirma y se ofrece el turno. Si no está, sigue la respuesta normal de producto.
  if (PIDE_INMEDIATA.test(texto) && !/\b(feriado|atendiendo|abiertos|abren)\b/.test(texto)) {
    if (!consulta.hayPedido) {
      return salida("pide_modelo", "¡Sí! Todo lo que tenemos en stock es entrega inmediata: lo retirás en el local con turno.\n\n¿Qué modelo te interesa? Así te confirmo si está.", abierto);
    }
    try {
      const { nuevos, usados } = await leerStock();
      const resultado = salida(...respuestaProducto(consulta, nuevos, usados));
      const { modelo, stock } = datosProducto(consulta, resultado);
      if (stock === "Sí") {
        return {
          ...salida("inmediata", `¡Sí! El ${[nombreConsulta(consulta), consulta.capacidad?.toUpperCase(), consulta.color ? titulo(String(consulta.color).toUpperCase()) : ""].filter(Boolean).join(" ")} está en stock, es entrega inmediata ✅\n\n¿Querés sacar un turno para venir a buscarlo? Respondé *sí* y te paso el link. Si tenés otra consulta, escribila.`, abierto),
          modelo: contextoDe(consulta),
          registro: { modelo, stock },
        };
      }
    } catch (e) {
      console.error("bot-consulta inmediata error:", e);
    }
  }

  if (/\b(garantia|garantias)\b/.test(texto)) {
    return salida(
      "garantia",
      "Nuevos: 12 meses de garantía oficial Apple, válida en MacStation, iPoint y OneClick en todo el país.\nUsados: 30 días de garantía.",
      abierto,
    );
  }

  if (/\b(donde|ubicacion|ubicados|direccion|local|oficina|como llego)\b/.test(texto)) {
    return salida("ubicacion", "Estamos en Elordi 82, Neuquén Capital.\n\nLunes a viernes de 9:30 a 18:30.\nSábados de 11 a 14.\n\nPara pasar a comprar hay que sacar turno. Escribí *turno* y te paso el link.", abierto);
  }

  if (/\b(horario|horarios|hora|abren|abierto|abiertos|cierran|atienden|atendiendo|feriado)\b/.test(texto)) {
    return salida("horario", "Atendemos de lunes a viernes de 9:30 a 18:30 y los sábados de 11 a 14.", abierto);
  }

  if (/\b(menu|opciones|ayuda|empezar|inicio)\b/.test(texto)) return salida("saludo", saludo(), abierto);

  if (!consulta.hayPedido) {
    // Agradecimientos y confirmaciones cortas ("gracias", "ok", "dale", "listo"): no se
    // contesta, para no gastar mensajes en un "¡De nada!".
    if (esSoloCierre(texto)) {
      return { ...salida("cierre", "", abierto), enviar: "no" };
    }
    if (/\b(hol+a+s?|buenas|buen dia|buenos dias|buenas tardes|buenas noches|hey|que tal|como va|como andas|como estas|como esta|todo bien|una consulta|consulta|consultita|consultar|amigo|amiga|querido|querida|estas)\b/.test(texto)) {
      return salida("saludo", saludo(), abierto);
    }
    if (PIDE_PRECIO.test(texto) || /\b(lista|listado|catalogo|que tenes|que tienen|que hay|que modelos)\b/.test(texto)) {
      return salida("pide_modelo", `¡Dale! ${VER_WEB}`, abierto);
    }
    return salida(
      "sin_resultado",
      `No te entendí bien. ${VER_WEB}\n\n${AVISO_PERSONA}`,
      abierto,
    );
  }

  // "Productos nuevos" o "iPhone nuevo" sin modelo (o el botón del menú): se pregunta cuál.
  if (!consulta.iphone && !consulta.categoria && !consulta.pideUsados && !consulta.bateria
    && !consulta.capacidad && !consulta.color && (consulta.pideNuevos || consulta.pideIphone)) {
    // Sin modelo ni categoría: en vez de listar todo, se manda a la web.
    return salida("pide_modelo", `¡Dale! ${VER_WEB}`, abierto);
  }

  const { nuevos, usados } = await leerStock();
  const resultado = salida(...respuestaProducto(consulta, nuevos, usados), abierto);
  const registro = datosProducto(consulta, resultado);
  // Si el equipo está, se ofrece el turno (responde "sí"). Fuera de horario, se ofrece dejarlo reservado.
  if (resultado.tipo === "producto" && ["Sí", "Solo usado", "Parcial"].includes(registro.stock)) {
    resultado.tipo = "inmediata";
    if (!abierto) resultado.respuesta = resultado.respuesta.replace(OFRECE_TURNO, OFRECE_TURNO_CERRADO);
  }
  return { ...resultado, modelo: contextoDe(consulta), registro };
}

// El mensaje es solo un agradecimiento o una confirmación ("gracias!", "ok dale",
// "perfecto muchas gracias", "👍 listo"): todas sus palabras son de cierre.
const PALABRAS_CIERRE = new Set([
  "gracias", "graciass", "gracia", "grax", "muchas", "mil", "genial", "perfecto", "perfecta", "dale",
  "ok", "okey", "oka", "okk", "listo", "lista", "joya", "barbaro", "buenisimo", "buenisima", "excelente",
  "de", "nada", "entendido", "entiendo", "bueno", "buena", "chau", "saludos", "abrazo", "igualmente",
  "vos", "tambien", "re", "bien", "jaja", "jajaja", "ah", "aa", "oh", "va", "vale", "ya", "esta",
]);
function esSoloCierre(texto) {
  const palabras = texto.split(" ").filter((p) => /[a-z0-9]/.test(p));
  if (!palabras.length || palabras.length > 6) return false;
  if (!palabras.some((p) => /^(gracias|graciass|gracia|grax|genial|perfect[oa]|dale|ok|okey|oka|okk|list[oa]|joya|barbaro|buenisim[oa]|excelente|entendido|chau|saludos)$/.test(p))) return false;
  return palabras.every((p) => PALABRAS_CIERRE.has(p));
}

const AFIRMATIVO = /^(si+|sii+|s|dale|ok|okey|oka|bueno|claro|obvio|de una|si dale|dale si|si por favor|si porfa|porfa|quiero|si quiero|quiero turno|turno|un turno|sacar turno|si gracias|perfecto|genial|joya|me sirve|va)( (dale|gracias|porfa|por favor|quiero|claro))*$/;
function esAfirmativo(texto) {
  return AFIRMATIVO.test(texto.replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim());
}
function esNegativo(texto) {
  return /^(no+|nop|no gracias|no por ahora|por ahora no|todavia no|solo consultaba|solo queria saber|era solo una consulta|no por el momento)( gracias)?$/.test(texto.replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim());
}

// "Hola Dr.iPhone! 👋 Me interesa el 17 256GB BLACK. ¿Está disponible?" (botones de la
// web, nuevos y usados) o "Hola Dr.iPhone! Quiero consultar." (botón general).
export function mensajeDeWeb(texto) {
  // Web de usados: "Hola! Me interesa el iPhone 15 128GB Azul (batería 100%) que vi en la web."
  if (/^hola\b.*\bme interesa\b.*\bque vi en la web\b/.test(texto)) {
    const u = texto.match(/me interesa (?:el |la )?(.+?)(?: que vi en la web)/);
    return u ? { producto: u[1].replace(/[^a-z0-9% ]/g, " ").replace(/\s+/g, " ").trim(), usado: true } : null;
  }
  if (!/^hola dr ?iphone\b/.test(texto)) return null;
  const m = texto.match(/me interesa (?:el |la )?(.+?)(?: esta disponible|$)/);
  if (m) return { producto: m[1].replace(/[^a-z0-9% ]/g, " ").replace(/\s+/g, " ").trim(), usado: /\bbateria\b/.test(m[1]) };
  if (/quiero consultar/.test(texto)) return { producto: "", usado: /\busad/.test(texto) };
  return null;
}

// Viene de la cuenta de Instagram de usados: se le muestran los usados en stock, del
// más barato al más caro, y se le ofrece el turno.
async function responderIgUsados(abierto, pesos = false) {
  const cierre = "Si te interesa alguno, escribime el modelo o respondé *sí* y te paso el link para sacar turno y venir a verlo.";
  try {
    const { usados } = await leerStock();
    const disp = usados.filter((f) => f.disponible && f.precio > 0).sort((a, b) => a.precio - b.precio).slice(0, 10);
    if (!disp.length) return { ...salida("ig_usados", `¡Hola! Gracias por escribirnos desde @iphoneusados.nqn 👋\n\nAhora no tenemos usados en stock, pero entran seguido. Contame qué modelo buscás y te avisamos.`, abierto), registro: { modelo: "Usados (IG)", stock: "No" } };
    return { ...salida("ig_usados", `¡Hola! Gracias por escribirnos desde @iphoneusados.nqn 👋\n\nEstos son los usados que tenemos hoy, todos revisados y con garantía:\n\n${armarLista(disp, pesos)}\n\n${cierre}`, abierto), registro: { modelo: "Usados (IG)", stock: "Sí" } };
  } catch (e) {
    console.error("bot-consulta ig usados error:", e);
    return { ...salida("ig_usados", `¡Hola! Gracias por escribirnos desde @iphoneusados.nqn 👋\n\nMirá los usados que tenemos hoy en www.iphoneneuquen.com/usados\n\n${cierre}`, abierto), registro: { modelo: "Usados (IG)", stock: "" } };
  }
}

async function responderDesdeWeb(web, abierto) {
  const pregunta = "¿Querés sacar un turno para venir a buscarlo? Respondé *sí* y te paso el link. Si tenés otra consulta, escribila.";
  if (!web.producto) {
    return salida("web_turno", `¡Hola! Gracias por escribirnos desde la web 👋\n\n¿Querés sacar un turno para venir al local? Respondé *sí* y te paso el link. Si tenés una consulta, escribila.`, abierto);
  }
  let consulta = interpretarProducto(web.producto);
  if (web.usado) consulta = { ...consulta, pideUsados: true, pideNuevos: false };
  else consulta = { ...consulta, pideNuevos: !consulta.categoria ? true : consulta.pideNuevos };
  const nombre = [nombreConsulta(consulta), consulta.capacidad?.toUpperCase()].filter(Boolean).join(" ");
  try {
    const { nuevos, usados } = await leerStock();
    const [tipo, texto] = respuestaProducto(consulta, nuevos, usados);
    const exacto = tipo === "producto" && !texto.startsWith("De ");
    if (!exacto) {
      return {
        ...salida("sin_resultado", `¡Hola! Ese equipo justo se vendió y ya no lo tenemos 😕\n\n${VER_WEB}\n\n${AVISO_PERSONA}`, abierto),
        modelo: contextoDe(consulta),
        registro: { modelo: nombre, stock: "No" },
      };
    }
    return {
      ...salida("web_turno", `¡Hola! Sí, el ${nombre} está disponible ✅\n\n${pregunta}`, abierto),
      modelo: contextoDe(consulta),
      registro: { modelo: nombre, stock: "Sí" },
    };
  } catch (e) {
    console.error("bot-consulta web stock error:", e);
    return { ...salida("web_turno", `¡Hola! Gracias por escribirnos desde la web 👋\n\n${pregunta}`, abierto), modelo: contextoDe(consulta) };
  }
}

// ===== Cuenta de usados (@iphoneusados.nqn, WhatsApp 299 332-1815) =====
// Cuando ande el dominio propio, cambiar a "iphoneusadosnqn.com.ar".
export const WEB_USADOS = process.env.WEB_USADOS || "iphoneusadosnqn.com.ar";
const WA_DRIPHONE = "wa.me/5492993286202";

// Pasa una respuesta del bot de Dr.iPhone al tono y los links de la cuenta de usados.
export function textoUsados(t) {
  return String(t || "")
    .replace(/Soy el asistente virtual de Dr\.?iPhone/g, "Soy el asistente de *usados.* · iPhone usados en Neuquén")
    .replace(/tocá \*Consultar por WhatsApp\* en el equipo/g, "tocá *Lo quiero* en el equipo")
    .replace(/Gracias por escribirnos desde @iphoneusados\.nqn/g, "Gracias por escribirnos")
    .replace(/\n?• Nuevos: www\.iphoneneuquen\.com\/nuevos/g, "")
    .replace(/• Usados: www\.iphoneneuquen\.com\/usados/g, `• ${WEB_USADOS}`)
    .replace(/www\.iphoneneuquen\.com\/canje/g, `${WEB_USADOS}/#canje`)
    .replace(/www\.iphoneneuquen\.com\/(usados|nuevos)/g, WEB_USADOS)
    .replace(/www\.iphoneneuquen\.com/g, WEB_USADOS)
    // En la cuenta de usados no se habla de "nuevo": se responde directo con los usados.
    .replace(/(En nuevo no (tengo|tenemos) [^.]*\.|El [^.]* ya no se fabrica, así que nuevo no lo tenemos\.) Pero sí tenemos usado:/g, "¡Sí! Esto es lo que tenemos:")
    .replace(/El ([^.]*) ya no se fabrica, así que nuevo no lo tenemos, y usado tampoco hay ahora\./g, "Ahora no tenemos el $1.")
    .replace(/, ni nuevo ni usado\./g, ".")
    .replace(/\*Usados\*\n/g, "")
    .replace(/Dr\.?iPhone/g, "usados.");
}

// Adapta la respuesta y, si buscó un modelo que solo hay nuevo, le pasa el contacto de Dr.iPhone.
async function adaptarUsados(r) {
  if (String(r.tipo || "").startsWith("sorteo")) return r; // el sorteo es igual en las dos cuentas
  const out = { ...r, respuesta: textoUsados(r.respuesta) };
  const clave = r.registro && !r.registro.canje ? r.modelo : "";
  if (clave && clave !== "-" && r.registro?.stock !== "Sí") {
    try {
      const { nuevosOcultos = [] } = await leerStock();
      const nuevo = estadoDeBusqueda(clave, nuevosOcultos, []);
      if (nuevo && nuevo.stock === "Sí") {
        out.respuesta += `\n\nSi lo buscás *nuevo y sellado*, lo tiene Dr.iPhone (mismo local): ${WA_DRIPHONE}`;
      }
    } catch (e) {
      console.error("bot-usados nuevos error:", e);
    }
  }
  return out;
}

function salida(tipo, respuesta, abierto = false, deriva = false) {
  return { respuesta, tipo, deriva: deriva ? "si" : "no", abierto: abierto ? "si" : "no" };
}

function saludo() {
  return `¡Hola! Soy el asistente virtual de Dr.iPhone 👋\n\n${VER_WEB}\n\nPara canje escribí *canje*. ${AVISO_PERSONA}`;
}

function esConsultaCanje(texto) {
  if (/\b(dolar|tipo de cambio)\b/.test(texto)) return false;
  if (/\b(canje\w*|permuta|permutar|permutan|parte de pago|entrego|entregar? mi|tomas? mi|toman mi|tomarias|reciben mi|vendo mi|vender mi|quiero vender|cuanto (me )?(lo )?(das|dan|pagas|pagan|tomas|toman|tomarias|tomarian|ofreces|ofrecen|recibis|reciben|recibirias|recibirian)|en cuanto (me )?(lo )?(recib\w*|tom\w*)|cuanto vale mi|cuanto sale mi|caje|conje|plan canje|lo reciben|me lo (toman|reciben)|en que valor|(a|en) cuanto (me|nos) (lo |los )?(recib\w*|tom\w*)|cuanto me (podrias|podes|pueden|podrian) dar)\b/.test(texto)) return true;
  if (/^(lo )?reciben$/.test(texto)) return true;
  if (/\b(cotizar|cotizarme|cotizame|cotizamelo|cotizas|cotizan|cotizen|cotice)\b/.test(texto)) return true;
  return /\bcotizacion\b/.test(texto) && /\b(iphone|celu|celular|telefono|equipo|mi|usado|\d{2})\b/.test(texto);
}

const FORMATO_CANJE = `Para cotizar tu iPhone, copiá este mensaje, completalo y mandámelo:

Modelo:
Capacidad:
Batería:
Detalles o arreglos:
Caja:

Ejemplo:
Modelo: iPhone 15 Pro
Capacidad: 128GB
Batería: 87%
Detalles o arreglos: ninguno
Caja: sí

(La batería la ves en Ajustes > Batería > Estado de la batería.)`;

// Lo que se pudo leer del mensaje con los datos del canje.
function datosCanje(texto) {
  const clave = claveIphone(texto);
  const capacidad = extraerCapacidad(texto);
  const m = texto.match(/bateria\s*:?\s*(?:al |de )?(\d{2,3})|(\d{2,3})\s*%/);
  const n = m ? Number(m[1] || m[2]) : 0;
  return {
    clave: clave || "",
    modelo: clave ? nombreIphone(clave) : "",
    capacidad: capacidad ? capacidad.toUpperCase() : "",
    bateria: n >= 50 && n <= 100 ? n : null,
  };
}

// iPhone 11 y 12, en todas sus versiones (mini, Pro, Pro Max), no se toman en canje.
function noTomamos(clave) {
  return /^1[12](?!\d)/.test(String(clave || ""));
}

function mensajeNoTomamos(modelo) {
  return `¡Gracias por escribirnos! 🙌 Por ahora no tomamos el ${modelo || "iPhone 11 o 12"} como parte de pago: los iPhone 11 y 12, en todas sus versiones, no los recibimos. Tomamos desde el iPhone 13 en adelante.\n\nSi querés ver opciones para tu próximo iPhone, escribí el modelo que te interesa o mirá ${WEB}.`;
}

function registroCanje(datos, mensaje, contacto) {
  const modelo = [datos.modelo, datos.capacidad, datos.bateria ? `${datos.bateria}%` : ""].filter(Boolean).join(" ");
  return { modelo, stock: "", canje: true, texto: mensaje, contacto: contacto || "" };
}

// El enlace de turno de canje lo manda JC cuando el cliente acepta el valor.
function mensajeCanjeRecibido(abierto, datos = {}) {
  const eq = [datos.modelo, datos.capacidad, datos.bateria ? `al ${datos.bateria}%` : ""].filter(Boolean).join(" ");
  const que = eq ? `de tu ${eq}` : "de tu equipo";
  return abierto
    ? `¡Gracias! Ya recibimos los datos ${que}. En breve te contestamos por acá con el valor de canje.`
    : `¡Gracias! Ya recibimos los datos ${que}. Ahora estamos cerrados: te contestamos con el valor de canje apenas abramos.`;
}

function siguePersona(abierto) {
  return abierto
    ? "Si tenés alguna duda, una persona del equipo te responde por acá."
    : "Si tenés alguna duda, te responde una persona del equipo cuando abramos.";
}

function mensajeDerivacion(abierto, inicio) {
  if (abierto) return `${inicio} Te responde en breve.`;
  return `${inicio} Ahora estamos cerrados: te contesta apenas abramos.\n\nAtendemos de lunes a viernes de 9:30 a 18:30 y los sábados de 11 a 14.`;
}

function normalizar(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[¿?¡!.,;:()"'*]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extraerColor(texto) {
  const palabras = texto.split(" ");
  for (const [color, nombres] of Object.entries(COLORES)) {
    if (nombres.some((n) => palabras.includes(n))) return color;
  }
  return null;
}

function colorDeFila(fila) {
  return extraerColor(normalizar(fila.color));
}

function extraerCapacidad(texto) {
  const m = texto.match(/\b(64|128|256|512)\s*(?:gb|g|gigas?)?\b|\b([12])\s*(?:tb|tera)\b/);
  if (!m) return null;
  return m[1] ? `${m[1]}gb` : `${m[2]}tb`;
}

function capacidadDeFila(fila) {
  const m = normalizar(fila.capacidad).replace(/\s/g, "");
  const conAlmacenamiento = m.match(/(64|128|256|512)gb|([12])tb/);
  return conAlmacenamiento ? conAlmacenamiento[0] : m;
}

// Convierte "17 ProMax", "16PM" o "iphone 16 pro max" en una clave común: "17promax".
function claveIphone(texto) {
  const limpio = texto
    .replace(/\b(64|128|256|512)\s*(gb|g|gigas?)?\b/g, " ")
    .replace(/\biphone\b/g, " ");
  const m = limpio.match(/\b(1[1-9]|2\d)\s*(e|plus)?\s*(pro\s*max|promax|pm|pro)?\b/);
  if (!m) return null;
  const variante = (m[3] || "").replace(/\s/g, "").replace("pm", "promax");
  return `${m[1]}${m[2] || ""}${variante}`;
}

function interpretarProducto(texto) {
  const categoria = CATEGORIAS.find((c) => c.regex.test(texto))?.nombre || null;
  const iphone = categoria ? null : claveIphone(texto);
  const pideIphone = /\biphones?\b/.test(texto);
  const pideUsados = /\b(usado|usados|usada|segunda mano)\b/.test(texto) || Boolean(extraerBateria(texto));
  const pideNuevos = /\b(nuevo|nuevos|nueva|sellado|sellados)\b/.test(texto);

  return {
    texto,
    categoria,
    iphone,
    pideIphone,
    pideUsados,
    pideNuevos,
    color: extraerColor(texto),
    capacidad: extraerCapacidad(texto),
    bateria: extraerBateria(texto),
    hayPedido: Boolean(categoria || iphone || pideIphone || pideUsados || pideNuevos),
  };
}

// "90%", "batería 90" o "90 de batería" -> 90 (se buscan usados con esa batería o más).
function extraerBateria(texto) {
  const m = texto.match(/\b(\d{2,3})\s*%|\bbateria (?:de |del |al )?(\d{2,3})\b|\b(\d{2,3}) (?:de |%)?bateria\b/);
  const n = m ? Number(m[1] || m[2] || m[3]) : 0;
  return n >= 70 && n <= 100 ? n : null;
}

// Contexto del último producto consultado, guardado en ManyChat como texto corto.
function contextoDe(c) {
  const partes = [];
  if (c.iphone) partes.push(`i=${c.iphone}`);
  if (c.categoria) partes.push(`c=${c.categoria}`);
  if (c.pideIphone) partes.push("p=1");
  if (c.pideUsados) partes.push("u=1");
  if (c.pideNuevos) partes.push("n=1");
  if (c.capacidad) partes.push(`cap=${c.capacidad}`);
  if (c.color) partes.push(`col=${c.color}`);
  if (c.bateria) partes.push(`bat=${c.bateria}`);
  if (c.pesos) partes.push("ars=1");
  return partes.join(";") || "-";
}

function leerContexto(texto) {
  const datos = Object.fromEntries(String(texto || "").split(";")
    .map((p) => p.split("=")).filter((p) => p.length === 2));
  if (!datos.i && !datos.c && !datos.p && !datos.u && !datos.n) return null;
  return datos;
}

// "En color azul", "¿ese es pro?" o "con más de 90%" después de consultar un modelo:
// se completa con el modelo anterior.
function completarConContexto(consulta, ctx, texto) {
  if (!ctx) return consulta;
  const variante = texto.match(/\b(pro max|promax|pro|plus|max)\b/)?.[1];
  if (consulta.hayPedido) {
    return consulta.bateria && !consulta.iphone && !consulta.categoria && ctx.i
      ? { ...consulta, iphone: ctx.i, pideUsados: true }
      : consulta;
  }
  const preguntaColor = (/\bcolor(es)?\b/.test(texto) || PESOS_SOLO.test(texto) || PIDE_INMEDIATA.test(texto) || PIDE_PRECIO.test(texto)) && (ctx.i || ctx.c);
  if (!consulta.color && !consulta.capacidad && !consulta.bateria && !(variante && ctx.i) && !preguntaColor) return consulta;

  let iphone = ctx.i || null;
  if (iphone && variante) {
    const base = iphone.match(/^\d+/)[0];
    iphone = base + ({ "pro max": "promax", max: "promax", promax: "promax", pro: "pro", plus: "plus" }[variante]);
  }
  return {
    ...consulta,
    iphone,
    categoria: ctx.c || null,
    pideIphone: ctx.p === "1",
    pideUsados: ctx.u === "1" || Boolean(consulta.bateria),
    pideNuevos: ctx.n === "1" && !consulta.bateria,
    capacidad: consulta.capacidad || ctx.cap || null,
    color: consulta.color || ctx.col || null,
    bateria: consulta.bateria || (ctx.bat ? Number(ctx.bat) : null),
    hayPedido: true,
  };
}

// Un iPhone puntual ("tenés el 16 Pro?"): primero lo que hay en nuevo; si en nuevo no hay,
// se ofrece el usado. Si el modelo ni figura en Stock_Web, se aclara que ya no se fabrica.
function respuestaIphone(consulta, nuevos, usados) {
  const nombre = nombreConsulta(consulta);
  const delModeloN = nuevos.filter((f) => esIphone(f) && claveFila(f) === consulta.iphone);
  const delModeloU = usados.filter((f) => claveFila(f) === consulta.iphone);
  const coincide = (f) => coincideCapacidad(f, consulta) && coincideColor(f, consulta);
  const nuevosExactos = delModeloN.filter((f) => f.disponible && coincide(f));
  const nuevosOtros = delModeloN.filter((f) => f.disponible);
  const usadosDisp = delModeloU.filter((f) => f.disponible);
  const usadosExactos = usadosDisp.filter(coincide);
  const seFabrica = delModeloN.length > 0;

  if (nuevosExactos.length) {
    const lista = armarLista(nuevosExactos, consulta.pesos);
    if (!usadosDisp.length) return ["producto", lista];
    const extra = `También tenemos ${usadosDisp.length === 1 ? "1 usado" : `${usadosDisp.length} usados`} de ese modelo: www.iphoneneuquen.com/usados`;
    const lineas = lista.split("\n");
    const i = lineas.findIndex((l) => /^(Precios en USD|Dólares:)/.test(l));
    lineas.splice(i >= 0 ? i : lineas.length - 1, 0, extra, "");
    return ["producto", lineas.join("\n")];
  }
  if (usadosDisp.length) {
    const intro = nuevosOtros.length
      ? `En nuevo no tengo ${nombre} con esas características.`
      : seFabrica
        ? `En nuevo no tenemos ${nombre} disponible ahora.`
        : `El ${nombre} ya no se fabrica, así que nuevo no lo tenemos.`;
    const lista = usadosExactos.length ? usadosExactos : usadosDisp;
    return ["producto", `${intro} Pero sí tenemos usado:\n\n${armarLista(nuevosOtros.length ? [...nuevosOtros, ...lista] : lista, consulta.pesos)}`];
  }
  if (nuevosOtros.length) {
    return ["producto", `De ${nombre} con esas características no tengo disponible ahora, pero sí esto:\n\n${armarLista(nuevosOtros, consulta.pesos)}`];
  }
  const intro = seFabrica
    ? `Por ahora no tenemos ${nombre}, ni nuevo ni usado.`
    : `El ${nombre} ya no se fabrica, así que nuevo no lo tenemos, y usado tampoco hay ahora.`;
  // Quien busca un modelo viejo suele buscar algo económico: se le ofrecen los usados más baratos.
  const baratos = seFabrica ? [] : usados.filter((f) => f.disponible && f.precio > 0).sort((a, b) => a.precio - b.precio).slice(0, 3);
  if (baratos.length) {
    return ["sin_resultado", `${intro}\n\nSi buscás algo económico, esto es lo más barato que tenemos hoy en usados, con garantía:\n\n${armarLista(baratos, consulta.pesos)}`];
  }
  return ["sin_resultado", `${intro} Entran usados todas las semanas: mirá www.iphoneneuquen.com/usados.\n\n${AVISO_PERSONA}`];
}

// Apple no lanzó el iPhone 18 base (solo 18 Pro y 18 Pro Max): a quien pregunta por el
// "18" se le pasan esos dos en vez de decirle que no hay.
const SIN_MODELO_BASE = { "18": ["18pro", "18promax"] };

function respuestaSinBase(consulta, nuevos, usados) {
  const claves = SIN_MODELO_BASE[consulta.iphone];
  const filas = [...(consulta.pideUsados ? [] : nuevos.filter(esIphone)), ...(consulta.pideNuevos ? [] : usados)]
    .filter((f) => claves.includes(claveFila(f)) && f.disponible);
  const exactas = filas.filter((f) => coincideCapacidad(f, consulta) && coincideColor(f, consulta));
  const intro = `Apple todavía no sacó el iPhone ${consulta.iphone} "común": por ahora salieron el *iPhone ${consulta.iphone} Pro* y el *iPhone ${consulta.iphone} Pro Max*.`;
  if (filas.length) {
    return ["producto", `${intro} Esto es lo que tenemos:\n\n${armarLista(exactas.length ? exactas : filas, consulta.pesos)}`];
  }
  return ["sin_resultado", `${intro} Ahora no tenemos ninguno de los dos disponible. Podés ver todo el catálogo en ${WEB}.\n\n${AVISO_PERSONA}`];
}

function respuestaProducto(consulta, nuevos, usados) {
  if (SIN_MODELO_BASE[consulta.iphone]) return respuestaSinBase(consulta, nuevos, usados);
  if (consulta.iphone &&!consulta.pideUsados && !consulta.bateria && !consulta.pideNuevos) {
    return respuestaIphone(consulta, nuevos, usados);
  }
  let candidatosNuevos = consulta.pideUsados || consulta.bateria ? [] : nuevos;
  let candidatosUsados = consulta.pideNuevos || consulta.categoria ? [] : usados;

  if (consulta.iphone) {
    candidatosNuevos = candidatosNuevos.filter((f) => esIphone(f) && claveFila(f) === consulta.iphone);
    candidatosUsados = candidatosUsados.filter((f) => claveFila(f) === consulta.iphone);
  } else if (consulta.categoria) {
    candidatosNuevos = filtrarCategoria(candidatosNuevos, consulta);
  } else if (consulta.pideIphone) {
    candidatosNuevos = candidatosNuevos.filter(esIphone);
  }

  const elegidos = [...candidatosNuevos, ...candidatosUsados];
  const conTodo = elegidos.filter((f) => coincideCapacidad(f, consulta) && coincideColor(f, consulta)
    && coincideBateria(f, consulta));
  const disponiblesExactos = conTodo.filter((f) => f.disponible);
  const nombre = nombreConsulta(consulta);

  // Consulta general ("usados", "Samsung", "iPad") con muchas opciones: a la web.
  if (!consulta.iphone && disponiblesExactos.length > MAX_LINEAS) {
    return ["producto", `Tenemos ${disponiblesExactos.length} opciones de ${nombre} disponibles. ${VER_WEB}`];
  }

  if (disponiblesExactos.length) {
    return ["producto", armarLista(disponiblesExactos, consulta.pesos)];
  }

  const alternativas = elegidos.filter((f) => f.disponible);
  if (alternativas.length) {
    return ["producto", `De ${nombre} con esas características no tengo disponible ahora, pero sí esto:\n\n${armarLista(alternativas, consulta.pesos)}`];
  }

  if (elegidos.length) {
    return ["sin_resultado", `Por ahora no tenemos ${nombre} disponible. Podés ver todo el catálogo en ${WEB}.\n\n${AVISO_PERSONA}`];
  }

  return ["sin_resultado", `No encontré ${nombre}. Podés ver todo el catálogo en ${WEB}.\n\n${AVISO_PERSONA}`];
}

function datosProducto(consulta, resultado) {
  const modelo = [nombreConsulta(consulta), consulta.capacidad?.toUpperCase(), consulta.color]
    .filter(Boolean).join(" ");
  let stock = "Sí";
  if (resultado.tipo !== "producto") stock = "No";
  else if (resultado.respuesta.startsWith("De ")) stock = "Parcial";
  else if (/^(En nuevo|El iPhone .* ya no se fabrica)/.test(resultado.respuesta)) stock = "Solo usado";
  return { modelo, stock };
}

function esIphone(fila) {
  return fila.categoria === "iPhone" && /^\d/.test(String(fila.modelo).trim());
}

function claveFila(fila) {
  const texto = normalizar(fila.modelo);
  return claveIphone(texto) || texto.replace(/\s/g, "");
}

function filtrarCategoria(filas, consulta) {
  const deCategoria = filas.filter((f) => f.categoria === consulta.categoria
    || (consulta.categoria === "Airtag" && /airtag/.test(normalizar(f.modelo))));
  const vocabulario = new Set(deCategoria.flatMap((f) => normalizar(f.modelo).split(" ")));
  const pedidas = consulta.texto.split(" ").filter((p) =>
    vocabulario.has(p) && !PALABRAS_VACIAS.has(p) && !/^(samsung|ipad|airpods|watch|macbook)$/.test(p));
  if (!pedidas.length) return deCategoria;
  const coinciden = deCategoria.filter((f) => {
    const modelo = normalizar(f.modelo).split(" ");
    return pedidas.every((p) => modelo.includes(p));
  });
  return coinciden.length ? coinciden : deCategoria;
}

function coincideCapacidad(fila, consulta) {
  return !consulta.capacidad || capacidadDeFila(fila) === consulta.capacidad;
}

function coincideBateria(fila, consulta) {
  return !consulta.bateria || (parseInt(String(fila.bateria), 10) || 0) >= consulta.bateria;
}

function coincideColor(fila, consulta) {
  return !consulta.color || colorDeFila(fila) === consulta.color;
}

function nombreConsulta(consulta) {
  if (consulta.iphone) return nombreIphone(consulta.iphone);
  if (consulta.categoria) return consulta.categoria;
  if (consulta.pideUsados) return "usados";
  if (consulta.pideNuevos) return "nuevos";
  if (consulta.pideIphone) return "iPhone";
  return "ese producto";
}

function armarLista(filas, pesos = false) {
  const nuevos = filas.filter((f) => !f.esUsado);
  const usados = filas.filter((f) => f.esUsado);
  const lineas = [];

  if (nuevos.length) {
    lineas.push("*Nuevos, sellados*");
    nuevos.slice(0, MAX_LINEAS).forEach((f) => lineas.push(lineaNuevo(f, pesos)));
  }
  if (usados.length) {
    if (lineas.length) lineas.push("");
    lineas.push("*Usados*");
    usados.slice(0, MAX_LINEAS).forEach((f) => lineas.push(lineaUsado(f, pesos)));
  }

  const ocultos = Math.max(0, nuevos.length - MAX_LINEAS) + Math.max(0, usados.length - MAX_LINEAS);
  lineas.push("");
  if (ocultos) lineas.push(`Hay ${ocultos} opciones más en ${WEB}.`);
  lineas.push(pesos
    ? `Dólares: solo en efectivo. Pesos: efectivo o transferencia.\n\n${OFRECE_TURNO}`
    : `Precios en USD, en efectivo.\n\n${OFRECE_TURNO}`);
  return lineas.join("\n");
}

function lineaNuevo(f, pesos = false) {
  const nombre = esIphone(f) ? nombreIphone(f.modelo) : titulo(f.modelo);
  const partes = [nombre, f.capacidad, titulo(f.color)].filter(Boolean).join(" ");
  return `• ${partes}: US$ ${precioTexto(f.precio)}${pesos ? lineaPesos(f) : ""}`;
}

function lineaUsado(f, pesos = false) {
  const partes = [nombreIphone(f.modelo), f.capacidad, titulo(f.color)].filter(Boolean).join(" ");
  const bateria = f.bateria ? `, batería ${f.bateria}` : "";
  return `• ${partes}${bateria}: US$ ${precioTexto(f.precio)}${pesos ? lineaPesos(f) : ""}`;
}

// Mismos valores que muestra la web: nuevos = precio × cotización del día (efectivo y
// transferencia de Stock_Web); usados = los pesos cargados en la hoja Usados.
function lineaPesos(f) {
  if (!f.arsEf && !f.arsTr) return "\n   En pesos: consultar";
  const partes = [];
  if (f.arsEf) partes.push(`Efectivo $${precioTexto(f.arsEf)}`);
  if (f.arsTr) partes.push(`Transferencia $${precioTexto(f.arsTr)}`);
  return `\n   ${partes.join(" · ")}`;
}

function textoCotizaciones(cot) {
  const lineas = ["*Cotización de hoy*"];
  if (cot.nuevos) lineas.push(`Nuevos: efectivo $${precioTexto(cot.nuevos.ef)} · transferencia $${precioTexto(cot.nuevos.tr)}`);
  if (cot.usados) lineas.push(`Usados: efectivo $${precioTexto(cot.usados.ef)} · transferencia $${precioTexto(cot.usados.tr)}`);
  if (lineas.length === 1) return `La cotización del día está en ${WEB}.`;
  return lineas.join("\n");
}

function nombreIphone(modelo) {
  const clave = claveIphone(normalizar(modelo)) || normalizar(modelo);
  const m = clave.match(/^(\d+)(e|plus)?(promax|pro)?/);
  if (!m) return `iPhone ${titulo(modelo)}`;
  const sufijo = { e: "e", plus: " Plus" }[m[2]] || "";
  const variante = { promax: " Pro Max", pro: " Pro" }[m[3]] || "";
  return `iPhone ${m[1]}${sufijo}${variante}`;
}

function precioTexto(valor) {
  return String(valor).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

function titulo(s) {
  const texto = String(s || "").trim();
  if (texto !== texto.toUpperCase() || /\d/.test(texto)) return texto;
  return texto.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

async function leerStock() {
  const [filasNuevos, filasUsados] = await Promise.all([
    leerHoja("Stock_Web!A2:N300"),
    leerHoja("Usados!A2:L300"),
  ]);
  const nuevos = parsearNuevos(filasNuevos);
  const usados = parsearUsados(filasUsados);
  const cotizaciones = cotizacionesDe(nuevos, usados);
  // En la cuenta de usados no se ofrecen equipos nuevos (se derivan a Dr.iPhone).
  if (marcaActual() === "usados") return { nuevos: [], usados, cotizaciones, nuevosOcultos: nuevos };
  return { nuevos, usados, cotizaciones };
}

// Nuevos: la web usa la cotización de la primera fila "Disponible" de Stock_Web para todo.
// Usados: se deduce de los pesos cargados en la hoja Usados (primer equipo en stock con pesos).
export function cotizacionesDe(nuevos, usados) {
  const n = nuevos.find((f) => f.estadoWeb === "Disponible");
  const u = usados.find((f) => f.disponible && f.arsEf && f.arsTr) || usados.find((f) => f.arsEf && f.arsTr && f.precio);
  return {
    nuevos: n ? { ef: n.cot, tr: n.cotTr } : null,
    usados: u ? { ef: Math.round(u.arsEf / u.precio), tr: Math.round(u.arsTr / u.precio) } : null,
  };
}

async function leerHoja(rango) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${process.env.SHEET_ID}/values/${encodeURIComponent(rango)}?key=${process.env.GOOGLE_API_KEY}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Google Sheets respondió ${r.status}`);
  return (await r.json()).values || [];
}

export function parsearNuevos(filas) {
  const filasWeb = filas.filter((r) => r[0] && r[1]);
  const primera = filasWeb.find((r) => r[7] === "Disponible");
  const cot = parseFloat(primera?.[6]) || 1455;
  const cotTr = parseFloat(primera?.[13]) || Math.round(cot * 1.2);
  return filasWeb
    .map((r) => {
      const precio = parseFloat(r[12]) || parseFloat(r[5]) || 0;
      const estado = String(r[7] || "").trim().toLowerCase();
      const cantidad = parseInt(r[11], 10) || 0;
      return {
        estadoWeb: r[7],
        cot,
        cotTr,
        arsEf: Math.round(precio * cot),
        arsTr: Math.round(precio * cotTr),
        modelo: r[1],
        capacidad: String(r[2] || "").trim(),
        color: r[3] || "",
        categoria: r[10] || "",
        precio,
        esUsado: false,
        disponible: estado === "disponible" && cantidad > 0 && precio > 0,
      };
    });
}

export function parsearUsados(filas) {
  return filas
    .filter((r) => r[0] && r[1])
    .map((r) => {
      const precio = parseFloat(r[8]) || 0;
      return {
        arsEf: Math.round(pesosHoja(r[9])),
        arsTr: Math.round(pesosHoja(r[10])),
        modelo: r[1],
        capacidad: String(r[2] || "").trim(),
        bateria: String(r[3] || "").trim(),
        color: r[4] || "",
        categoria: "iPhone",
        precio,
        esUsado: true,
        disponible: String(r[5] || "").trim() === "EN STOCK" && precio > 0,
      };
    });
}

// Igual que la web: "552.000" o "552000" → 552000.
function pesosHoja(valor) {
  return parseFloat(String(valor || "0").replace(/\./g, "").replace(",", ".")) || 0;
}

// Horario de Neuquén (UTC-3): lunes a viernes 9:30–18:30 y sábados 11–14.
// No contempla feriados.
export function estaAbierto(fecha) {
  const local = new Date(fecha.getTime() - 3 * 60 * 60 * 1000);
  const dia = local.getUTCDay();
  const minutos = local.getUTCHours() * 60 + local.getUTCMinutes();
  if (dia >= 1 && dia <= 5) return minutos >= 570 && minutos < 1110;
  if (dia === 6) return minutos >= 660 && minutos < 840;
  return false;
}

// Sorteo de fin de año (AirPods 4). Se participa siguiendo las dos cuentas y escribiendo SORTEO.
export const SORTEO = {
  // Activo desde el 19/12. Para pausarlo: SORTEO_ACTIVO=no en Vercel.
  activo: process.env.SORTEO_ACTIVO !== "no",
  hasta: Date.UTC(2027, 0, 1, 3, 0), // 31/12/2026 23:59 de Argentina
  premio: "AirPods 4 nuevos y sellados",
  cuentas: process.env.SORTEO_CUENTAS || "@iphoneusados.nqn y @dr.iphoneneuquen",
  cuando: "el sábado 2/1 en vivo por Instagram",
  bases: process.env.SORTEO_BASES || "www.iphoneneuquen.com/sorteo",
};
function mensajeSorteo() {
  return `¡Listo, ya estás participando del sorteo de ${SORTEO.premio}! 🎁\n\nPara que tu participación valga:\n1️⃣ Seguí en Instagram a ${SORTEO.cuentas}.\n2️⃣ Compartí el posteo del sorteo en tu historia etiquetando a @iphoneusados.nqn (tu cuenta tiene que ser pública, así nos llega la mención).\n\n🔥 Cada 1.000 seguidores nuevos de @iphoneusados.nqn sumamos otros AirPods 4 al sorteo. ¡Compartilo!\n\n📅 Participás hasta el 31/12 y sorteamos ${SORTEO.cuando}. Si ganás, te escribimos a este número.\n\nBases y condiciones: ${SORTEO.bases}\n\n¡Suerte! 🍀`;
}
const SORTEO_TERMINADO = "El sorteo de fin de año ya terminó 🙌 ¡Gracias por participar! Atentos a Instagram para el próximo.";

const MOTIVOS = {
  sorteo: "Sorteo",
  sorteo_fin: "Sorteo (cerrado)",
  saludo: "Saludo",
  producto: "Consulta de producto",
  sin_resultado: "Consulta de producto",
  pago: "Formas de pago",
  dolar: "Cotización del dólar",
  ubicacion: "Ubicación",
  horario: "Horario",
  garantia: "Garantía",
  canje: "Canje",
  canje_recibido: "Datos de canje",
  canje_reintento: "Canje",
  canje_no: "Canje (modelo que no tomamos)",
  canje_media: "Audio o foto",
  media: "Audio o foto",
  fotos: "Pide fotos",
  accesorios: "Accesorios / qué incluye",
  factura: "Factura",
  mayorista: "Por mayor",
  pase_informacion: "Pase de información",
  comprar: "Compra",
  humano: "Pide persona",
  cierre: "Agradecimiento",
  error: "Error del servicio",
  llegada: "Llegada al local",
  pide_modelo: "Consulta de producto",
  reparacion: "Reparación",
  web_turno: "Viene de la web",
  ig_usados: "Viene de IG usados",
  inmediata: "Consulta de producto",
};

// Si pidió un producto que no está (o no en esa variante), etiqueta "Avisar" y guarda qué buscó.
async function etiquetarAvisar(contacto, respuesta, registro) {
  if (!contacto || !hayManychat() || !registro || registro.canje || registro.stock === "Sí") return;
  try {
    await Promise.race([
      Promise.all([
        ponerEtiqueta(contacto, "Avisar"),
        guardarCampo(contacto, "bot_avisar", registro.modelo),
      ]),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  } catch (e) {
    console.error("bot-consulta avisar error:", e);
  }
}

// Entró un canje para cotizar: pone la etiqueta "Canje por cotizar". La regla de ManyChat
// "Aviso canje para cotizar (no tocar)" avisa al equipo (push en la app y mail) cada vez
// que se aplica; por eso primero se saca, para que vuelva a avisar si manda otro equipo.
async function avisarCanje(contacto, respuesta, registro) {
  if (!contacto || !hayManychat() || respuesta.tipo !== "canje_recibido" || !registro?.canje) return;
  try {
    await Promise.race([
      (async () => {
        await quitarEtiqueta(contacto, "Canje por cotizar").catch(() => {});
        await ponerEtiqueta(contacto, "Canje por cotizar");
      })(),
      new Promise((resolve) => setTimeout(resolve, 3500)),
    ]);
  } catch (e) {
    console.error("bot-consulta aviso canje error:", e);
  }
}

// Guarda una fila por consulta en la planilla, mediante el Apps Script publicado en
// BOT_LOG_URL. No guarda el número del cliente. Si falla o tarda más de 3 segundos,
// el cliente igual recibe su respuesta.
async function registrarConsulta(respuesta, registro, mensaje, contacto = "", nombre = "") {
  if (!process.env.BOT_LOG_URL) return;
  try {
    await Promise.race([
      escribirRegistro(respuesta, registro, mensaje, contacto, nombre),
      new Promise((resolve) => setTimeout(resolve, 3000)),
    ]);
  } catch (e) {
    console.error("bot-consulta registro error:", e);
  }
}

async function escribirRegistro(respuesta, registro, mensaje, contacto = "", nombre = "") {
  const noEntendido = respuesta.tipo === "sin_resultado" && !registro && respuesta.enviar !== "no";
  const motivo = respuesta.enviar === "no"
    ? (respuesta.tipo === "cierre" ? "Agradecimiento (sin respuesta)" : "Sin texto o repetido")
    : noEntendido ? "No entendido" : MOTIVOS[respuesta.tipo] || "Otro";
  const fila = [
    ...fechaHoraArgentina(new Date()),
    motivo,
    registro?.modelo || "",
    registro?.stock || "",
    respuesta.deriva === "si" ? "Sí" : "No",
    respuesta.abierto === "si" ? "Abierto" : "Cerrado",
    respuesta.tipo === "sorteo" ? (respuesta.tel || "") : noEntendido ? textoSeguro(mensaje.slice(0, 120)) : registro?.canje ? textoSeguro(mensaje.slice(0, 300)) : "",
    // I: id del contacto en ManyChat (no el teléfono), para avisos y seguimiento.
    registro?.canje ? registro.contacto : contacto,
    // J: lo que buscó, en el formato del contexto (i=16;cap=128gb), para cruzarlo con el stock.
    registro && !registro.canje && respuesta.modelo && respuesta.modelo !== "-" ? respuesta.modelo : "",
    // K: nombre del contacto, para la lista de seguimiento del panel.
    textoSeguro(String(nombre || "").slice(0, 40)),
    // L: marca (vacío = Dr.iPhone; "usados" = cuenta @iphoneusados.nqn).
    marcaActual() === "usados" ? "usados" : "",
  ];
  await enviarFila(fila);
}

// Agrega una fila a Estadisticas_Bot (lo usan también los turnos de Calendly y los avisos).
export async function enviarFila(fila) {
  const r = await fetch(process.env.BOT_LOG_URL, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ fila }),
  });
  if (!r.ok) throw new Error(`El registro respondió ${r.status}`);
}

// Evita que un mensaje del cliente se interprete como fórmula en la planilla.
function textoSeguro(texto) {
  return /^[=+\-@]/.test(texto) ? `'${texto}` : texto;
}

// Devuelve fecha y hora como números de planilla, en horario de Argentina (UTC-3).
export function fechaHoraArgentina(fecha) {
  const local = fecha.getTime() - 3 * 60 * 60 * 1000;
  const dias = local / 86400000 + 25569;
  const fechaPlanilla = Math.floor(dias);
  return [fechaPlanilla, Number((dias - fechaPlanilla).toFixed(6))];
}

// Para los avisos de ingreso: vuelve a correr una búsqueda guardada (la clave de la
// columna J, ej. "i=15;cap=256gb") contra el stock actual. Devuelve el mismo "stock"
// que se registra en Estadisticas_Bot (Sí / Parcial / Solo usado / No) y el nombre.
export function estadoDeBusqueda(clave, nuevos, usados) {
  const ctx = leerContexto(clave);
  if (!ctx) return null;
  const consulta = {
    ...interpretarProducto(""),
    iphone: ctx.i || null,
    categoria: ctx.c || null,
    pideIphone: ctx.p === "1",
    pideUsados: ctx.u === "1" || Boolean(ctx.bat),
    pideNuevos: ctx.n === "1" && !ctx.bat,
    capacidad: ctx.cap || null,
    color: ctx.col || null,
    bateria: ctx.bat ? Number(ctx.bat) : null,
    hayPedido: true,
  };
  const resultado = salida(...respuestaProducto(consulta, nuevos, usados));
  const { modelo, stock } = datosProducto(consulta, resultado);
  return { modelo, stock };
}

export { leerStock };
