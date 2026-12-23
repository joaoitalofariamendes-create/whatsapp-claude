// Aviso na hora, sem IA, no "Mensagem para mim": contato/grupo da lista, menção a você ou palavra-chave (config "alerta").
// Só conversa de trabalho (contatos_trabalho/grupos_trabalho) gera aviso.
import { casaNome } from "./regras.mjs";

const norm = (s) => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function motivoAlerta(rec, cfg = {}) {
  if (!rec || rec.deMim || rec.atualiza || rec.tipo === "pessoal") return null;
  if (rec.tipo === "contato" && casaNome(rec.nome, cfg.contatos)) return "contato";
  if (rec.tipo === "grupo" && casaNome(rec.nome, cfg.grupos)) return "grupo";
  if (rec.mencao) return "menção";
  const t = norm(rec.texto);
  const p = (cfg.palavras || []).find((w) => new RegExp(`\\b${norm(w)}\\b`).test(t));
  return p ? `"${p}"` : null;
}

export function textoAlerta(rec, motivo) {
  const quem = rec.tipo === "grupo" ? `${rec.nome} (${rec.de || "?"})` : rec.nome;
  const corpo = rec.texto ? rec.texto.slice(0, 300) : rec.midia === "audioMessage" ? "[áudio]" : `[${rec.midia || "mensagem"}]`;
  return `🔔 ${quem} ${String(rec.hora || "").slice(0, 5)} · ${motivo}\n${corpo}`;
}

export function criarAlerta({ cfg = {}, enviar, agora = () => Date.now(), registrar = () => {} }) {
  const ultimo = new Map(), segurados = new Map();
  const janela = (cfg.intervalo_min ?? 10) * 60000;
  return async (rec) => {
    const motivo = motivoAlerta(rec, cfg);
    if (!motivo) return false;
    const t = agora(), antes = ultimo.get(rec.chat);
    if (antes != null && t - antes < janela) { segurados.set(rec.chat, (segurados.get(rec.chat) || 0) + 1); return false; }
    const extra = segurados.get(rec.chat) || 0;
    ultimo.set(rec.chat, t); segurados.delete(rec.chat);
    try { await enviar(textoAlerta(rec, motivo) + (extra ? `\n(+${extra} mensagem(ns) antes desta)` : "")); return true; }
    catch (e) { registrar(`alerta falhou: ${e.message}`); return false; }
  };
}

export const emHorario = (d, h) => !h || ((h.dias || [1, 2, 3, 4, 5, 6]).includes(d.getDay()) && d.getHours() >= h.inicio && d.getHours() < h.fim);
