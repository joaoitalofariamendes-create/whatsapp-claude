// Decide pela regra (regras.mjs), monta o registro e grava uma vez só. O id é reservado antes de qualquer espera, para
// histórico e ao vivo juntos não gravarem em dobro. Conversa pessoal espera a agenda e os grupos carregarem.
import { getContentType, normalizeMessageContent } from "baileys";
import { createHash } from "node:crypto";
import pino from "pino";
import { decidir } from "./regras.mjs";

export const nomeMidia = (id, ext = "ogg") => `${createHash("sha256").update(String(id)).digest("hex")}.${ext}`;

export const doDia = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const IGNORAR = ["protocolMessage", "senderKeyDistributionMessage", "reactionMessage"];
const AUDIO_PESSOAL_HISTORICO_S = 3 * 86400;

function textoDe(conteudo, tipo) {
  const c = conteudo[tipo] || {};
  return c.text || c.caption || (typeof conteudo.conversation === "string" ? conteudo.conversation : "") || "";
}

export function criarEntrada({ agenda, eu, nomeGrupo, gravar, depois = () => {}, baixarMidia = null, grupos = new Set(), colegas = new Set(), todosGrupos = false, todasImagens = false, meuNome = "Eu", ja = new Set(), semArquivo = new Set(), rotulos = new Map(), limiteEspera = 20000 }) {
  let espera = [];
  const prontos = new Set();
  const pessoalLiberado = () => prontos.has("agenda") && prontos.has("colegas");
  const antigo = (msg) => Date.now() / 1000 - Number(msg.messageTimestamp) > AUDIO_PESSOAL_HISTORICO_S;
  async function salvar(msg, aoVivo) {
    if (!msg?.message || !msg.key?.id) return false;
    const conteudo = normalizeMessageContent(msg.message);
    const tipo = getContentType(conteudo);
    if (ja.has(msg.key.id)) {
      if (tipo !== "audioMessage" || !baixarMidia || !semArquivo.has(msg.key.id)) return false;
      const d0 = decidir({ key: msg.key, conteudo, pushName: msg.pushName }, { agenda, eu: eu(), grupos, colegas, todosGrupos });
      if (!d0) return false;
      if (d0.tipo === "pessoal" && (!pessoalLiberado() || antigo(msg))) return false;
      semArquivo.delete(msg.key.id);
      const id = msg.key.id;
      try {
        const arquivo = await baixarMidia(msg, { id, tipo: d0.tipo });
        gravar({ id, atualiza: true, tipo: d0.tipo, chat: msg.key.remoteJid, data: doDia(new Date(Number(msg.messageTimestamp) * 1000)), arquivo });
        return true;
      } catch { semArquivo.add(id); return false; }
    }
    if (!tipo || IGNORAR.includes(tipo)) return false;
    const d = decidir({ key: msg.key, conteudo, pushName: msg.pushName }, { agenda, eu: eu(), grupos, colegas, todosGrupos });
    const ehGrupo = d?.tipo === "grupo" || !!d?.grupo;
    if (!d) return false;
    if (d.tipo === "pessoal" && !pessoalLiberado()) {
      if (espera.length < limiteEspera) espera.push(msg);
      return false;
    }
    const id = msg.key.id;
    ja.add(id);
    let rec;
    try {
      let nome = ehGrupo ? await nomeGrupo(d.chat) : d.nome;
      const numero = d.chat.split("@")[0];
      if (!ehGrupo && nome && !nome.startsWith(numero)) { if (!msg.key.fromMe) rotulos.set(d.chat, nome.replace(/ \(grupo de trabalho\)$/, "")); }
      else if (!ehGrupo && rotulos.has(d.chat)) nome = nome.replace(numero, rotulos.get(d.chat));
      const quando = new Date(Number(msg.messageTimestamp) * 1000);
      const ctx = Object.values(conteudo).find((v) => v && typeof v === "object" && v.contextInfo)?.contextInfo || {};
      const citado = ctx.quotedMessage ? normalizeMessageContent(ctx.quotedMessage) : null;
      rec = {
        id, chat: d.chat, tipo: d.tipo, nome, ts: Number(msg.messageTimestamp), data: doDia(quando), hora: quando.toTimeString().slice(0, 8),
        deMim: !!msg.key.fromMe, de: msg.key.fromMe ? meuNome : msg.pushName || "", autor: msg.key.participant || null,
        texto: textoDe(conteudo, tipo), midia: ["conversation", "extendedTextMessage"].includes(tipo) ? null : tipo,
        mencao: d.mencao || false, ...(d.grupo ? { grupo: true } : {}), responde_a: ctx.stanzaId || null, citado: citado ? textoDe(citado, getContentType(citado)) : null,
      };
      if (rec.midia === "audioMessage" && baixarMidia && !(d.tipo === "pessoal" && !aoVivo && antigo(msg))) {
        try { rec.arquivo = await baixarMidia(msg, rec); } catch (e) { rec.erro_midia = e.message; }
      }
      if (rec.midia === "imageMessage" && baixarMidia && (todasImagens || d.tipo !== "pessoal") && (aoVivo || !antigo(msg))) {
        try { rec.arquivo = await baixarMidia(msg, rec); } catch (e) { rec.erro_midia = e.message; }
      }
      gravar(rec);
      if (rec.midia === "audioMessage" && !rec.arquivo) semArquivo.add(id);
    } catch (e) {
      ja.delete(id);
      throw e;
    }
    try { depois(rec, aoVivo); } catch {}
    return true;
  }
  async function reavaliar() {
    const lista = espera; espera = [];
    for (const m of lista) { try { await salvar(m, false); } catch {} }
  }
  async function pronto(parte) { prontos.add(parte); if (pessoalLiberado()) await reavaliar(); }
  return { salvar, reavaliar, pronto, tamanhoEspera: () => espera.length };
}

export const falhaDeAgenda = (msg) => typeof msg === "string" && msg.includes("critical_unblock_low") && /giving up|parking/.test(msg);
export const chavesAusentes = (args) => [...new Set([...JSON.stringify(args).matchAll(/failed to find key \\?"([A-Za-z0-9+/=]+)\\?"/g)].map((m) => m[1]))];
export async function releituraAgenda({ resync, flush, falhas, entrada }) {
  const antes = falhas();
  let erro = null;
  try { await resync(); } catch (e) { erro = e; }
  flush();
  await entrada.pronto("agenda");
  if (erro) throw erro;
  return falhas() === antes;
}

const NIVEIS = pino.levels.values;
export function criarLog(nivelLog, { aoFalharAgenda, saida = process.stdout } = {}) {
  const imprime = NIVEIS[nivelLog] ?? Infinity;
  return pino({ level: imprime < NIVEIS.warn ? nivelLog : "warn",
    hooks: { logMethod(args, metodo) { if (args.some(falhaDeAgenda)) aoFalharAgenda?.(chavesAusentes(args)); return metodo.apply(this, args); } } },
    { write(linha) { try { if (JSON.parse(linha).level >= imprime) saida.write(linha); } catch {} } });
}
