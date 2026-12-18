// api/bot-usados.js — Bot de WhatsApp de la cuenta de usados (@iphoneusados.nqn,
// WhatsApp 299 332-1815). Es el mismo bot de Dr.iPhone (api/bot-consulta.js), pero:
//   • ofrece solo usados (los nuevos se derivan a Dr.iPhone),
//   • usa los links de la web de usados (WEB_USADOS) y se presenta como "usados.",
//   • usa la cuenta de ManyChat de usados (MANYCHAT_TOKEN_USADOS),
//   • anota las consultas en Estadisticas_Bot con la columna L = "usados".
import consulta from "./bot-consulta.js";
import { contexto } from "./_manychat.js";

export default function handler(req, res) {
  return contexto.run({ marca: "usados" }, () => consulta(req, res));
}
