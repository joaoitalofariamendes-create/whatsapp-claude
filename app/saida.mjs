// Caixa de saída (dados/saida: pendentes -> enviando -> enviadas ou erros) e pedidos de histórico (dados/pedidos).
// O que ficou em "enviando" numa queda vai para erros: pode ter saído, então não é reenviado sozinho.
import fs from "node:fs";
import path from "node:path";

export const PASTAS = ["pendentes", "enviando", "enviadas", "erros"];
const agoraTexto = () => new Date().toLocaleString("pt-BR");

export function buscarRegistro(dir, id) {
  if (!fs.existsSync(dir)) return null;
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".jsonl")).sort().reverse()) {
    for (const l of fs.readFileSync(path.join(dir, f), "utf8").split("\n")) {
      if (!l.includes(id)) continue;
      try { const r = JSON.parse(l); if (r.id === id) return r; } catch {}
    }
  }
  return null;
}

function gravar(raiz, pasta, nome, dados) {
  const destino = path.join(raiz, pasta, `${Date.now()}_${nome}`);
  fs.writeFileSync(destino + ".tmp", JSON.stringify(dados, null, 1));
  fs.renameSync(destino + ".tmp", destino);
}

let recuperou = false, ocupado = false;
export function _reiniciar() { recuperou = false; ocupado = false; }

export async function processarCaixa(raiz, { permitir, enviar }) {
  if (ocupado) return [];
  ocupado = true;
  const feitos = [];
  try {
    for (const p of PASTAS) fs.mkdirSync(path.join(raiz, p), { recursive: true });
    if (!recuperou) {
      for (const nome of fs.readdirSync(path.join(raiz, "enviando"))) {
        const f = path.join(raiz, "enviando", nome);
        gravar(raiz, "erros", nome, { conteudo: fs.readFileSync(f, "utf8"),
          erro: "processo parou no meio do envio: pode ter sido enviada, conferir no WhatsApp antes de repetir", hora: agoraTexto() });
        fs.unlinkSync(f);
        feitos.push({ arquivo: nome, ok: false, erro: "interrompido no envio" });
      }
      recuperou = true;
    }
    for (const nome of fs.readdirSync(path.join(raiz, "pendentes")).filter((n) => n.toLowerCase().endsWith(".json")).sort()) {
      const f = path.join(raiz, "enviando", nome);
      try { fs.renameSync(path.join(raiz, "pendentes", nome), f); } catch { continue; }
      const bruto = fs.readFileSync(f, "utf8");
      let item, r;
      try { item = JSON.parse(bruto.trim()); } catch (e) { item = null; r = { erro: `JSON inválido: ${e.message}` }; }
      if (!r) r = permitir(item);
      if (!r.erro) {
        try {
          const id = await enviar({ jid: r.jid, texto: item.texto, responde_a: r.responde_a, ...(item.audio === true ? { audio: true, estilo: item.estilo } : {}) });
          gravar(raiz, "enviadas", nome, { ...item, enviado: { id_whatsapp: id, jid: r.jid, hora: agoraTexto() } });
          feitos.push({ arquivo: nome, ok: true, id });
        } catch (e) { r = { erro: e.message }; }
      }
      if (r.erro) {
        gravar(raiz, "erros", nome, { ...(item && typeof item === "object" && !Array.isArray(item) ? item : { conteudo: bruto }), erro: r.erro, hora: agoraTexto() });
        feitos.push({ arquivo: nome, ok: false, erro: r.erro });
      }
      fs.unlinkSync(f);
    }
  } finally { ocupado = false; }
  return feitos;
}

export function criarFilaPedidos({ dir, resolver, buscar, registrar = () => {} }) {
  let ocupado = false;
  return async function tick() {
    if (ocupado) return;
    ocupado = true;
    try {
      fs.mkdirSync(path.join(dir, "feitos"), { recursive: true });
      for (const nome of fs.readdirSync(dir).filter((n) => n.endsWith(".json"))) {
        const f = path.join(dir, nome), emCurso = f + ".processando";
        try { fs.renameSync(f, emCurso); } catch { continue; }
        let p = {}, resultado;
        try { p = JSON.parse(fs.readFileSync(emCurso, "utf8").trim()); } catch (e) { resultado = `JSON inválido: ${e.message}`; }
        if (!resultado) {
          const r = resolver(p);
          if (r.erro) resultado = r.erro;
          else {
            try { await buscar(p, r.ancora); resultado = `pedido enviado (âncora ${r.ancora.id}); as mensagens chegam pelo histórico`; }
            catch (e) { resultado = `erro: ${e.message}`; }
          }
        }
        fs.writeFileSync(path.join(dir, "feitos", `${Date.now()}_${nome}`), JSON.stringify({ ...p, resultado, hora: agoraTexto() }, null, 1));
        fs.rmSync(emCurso, { force: true });
        registrar(`pedido de histórico ${nome}: ${resultado}`);
      }
    } finally { ocupado = false; }
  };
}
