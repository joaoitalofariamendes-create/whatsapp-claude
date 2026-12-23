// Ligações pelo WhatsApp: liga a pedido do conector e atende quando ninguém pega em atender_apos_s.
// Pedido: dados/ligacoes/pendentes/<id>.json. Andamento e transcrição: dados/ligacoes/<id>.json. Áudio nunca é gravado.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { criarConversa, criarFila, promptAtender, promptLigar, resumir } from "./voz.mjs";

export const PADRAO = { ligar: true, atender: true, atender_apos_s: 20, tocar_s: 45, max_min: 5, max_por_dia: 20 };
const MOTIVOS = { peer: "a pessoa desligou", media: "falha no áudio da ligação", connection: "o WhatsApp caiu", local: "encerrada" };

export function telefone(t) {
  const s = String(t).trim(), d = s.replace(/\D/g, "").replace(/^0+/, "");
  if (!/^[\d\s()+.-]+$/.test(s)) return null;
  if (s.startsWith("+")) return d.length >= 8 && d.length <= 15 ? d : null;
  if (d.length === 10 || d.length === 11) return "55" + d;
  return /^55\d{10,11}$/.test(d) ? d : null;
}

export function criarChamadas({ dir, cfg = {}, dono, assistente = "Duet", chave, voip, registrar = () => {}, avisarDono = async () => {}, resolver, nomeDe = () => null,
  conversa = criarConversa, resumo = resumir }) {
  const C = { ...PADRAO, ...cfg }, PEND = path.join(dir, "pendentes"), LIGA = path.join(dir, "atendimento.json");
  fs.mkdirSync(PEND, { recursive: true });
  let manager = null, ocupado = false;
  const tocando = new Map();
  const gravar = (r) => {
    const f = path.join(dir, `${r.id}.json`);
    fs.writeFileSync(f + ".tmp", JSON.stringify(r, null, 1)); fs.renameSync(f + ".tmp", f);
  };
  const atendimento = () => { try { return JSON.parse(fs.readFileSync(LIGA, "utf8")); } catch { return { ativo: C.atender }; } };
  for (const n of fs.readdirSync(dir).filter((x) => x.startsWith("lig_") && x.endsWith(".json"))) {
    try { const r = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")); if (!r.fim) gravar({ ...r, status: "erro", erro: "a ponte reiniciou durante a ligação", fim: new Date().toISOString() }); } catch {}
  }
  const ligadasHoje = () => {
    const dia = new Date().toDateString();
    return fs.readdirSync(dir).filter((n) => /^lig_.*\.json$/.test(n)).filter((n) => { try { const r = JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")); return r.sentido === "ligou" && r.discou && new Date(r.inicio).toDateString() === dia; } catch { return false; } }).length;
  };

  async function conduzir(reg, prompt, obterCall, euComeco) {
    const fila = criarFila();
    const conv = conversa({ chave, prompt, voz: C.voz, fila, maxMs: Math.min(reg.max_min || C.max_min, 15) * 60000,
      aoFalar: (falas) => { reg.falas = falas; } });
    let call, vigia, player;
    const salvar = setInterval(() => gravar(reg), 1500);
    try {
      await conv.abrir();
      call = await obterCall();
      reg.discou = true;
      call.on("error", (e) => registrar(`!! ligação ${reg.id}: ${e.message}`));
      call.on("ended", () => { reg.porQue = MOTIVOS[call.state.endReason?.by] || "encerrada"; reg.quemDesligou = call.state.endReason?.by; conv.encerrar(call.state.endReason?.by === "peer" ? "pessoa_desligou" : "linha_caiu"); });
      vigia = setInterval(() => { const f = path.join(dir, `${reg.id}.desligar`); if (fs.existsSync(f)) { fs.rmSync(f, { force: true }); conv.encerrar("cancelada"); } }, 700);
      reg.status = "chamando"; gravar(reg);
      const atendeu = await Promise.race([voip.entersState(call, voip.CallStatus.Active, C.tocar_s * 1000).then(() => true, () => false), conv.fim.then(() => false)]);
      if (!atendeu) {
        conv.encerrar("nao_atendeu"); reg.motivo = (await conv.fim).motivo;
        reg.status = reg.motivo === "cancelada" ? "concluida" : reg.quemDesligou === "peer" ? "recusada" : reg.quemDesligou === "media" ? "erro" : "nao_atendeu";
        if (reg.status === "erro") reg.erro = reg.porQue;
        return;
      }
      reg.status = "em_andamento"; reg.atendida = new Date().toISOString(); gravar(reg);
      player = voip.createAudioPlayer({ behaviors: { noSubscriber: "play" } });
      player.on("error", (e) => registrar(`!! voz da ligação ${reg.id}: ${e.message}`));
      call.subscribe(player); player.play(fila);
      call.receiver.subscribe().on("data", (b) => conv.ouvir(b));
      conv.comecar(euComeco);
      const f = await conv.fim;
      reg.status = f.motivo === "erro" ? "erro" : "concluida"; reg.motivo = f.motivo; reg.falas = f.falas;
      if (f.motivo === "erro") reg.erro = "a voz do Gemini caiu no meio da ligação";
      reg.resultado = f.resultado || { resumo: (await resumo(f.falas, chave)) || "" };
    } catch (e) {
      reg.status = "erro"; reg.erro = e.message;
    } finally {
      clearInterval(salvar); clearInterval(vigia);
      conv.encerrar("fim");
      try { player?.stop(); } catch {}
      try { await call?.hangup(); } catch {}
      reg.fim = new Date().toISOString();
      gravar(reg);
      registrar(`ligação ${reg.id}: ${reg.sentido} ${reg.nome} → ${reg.status}${reg.erro ? " (" + reg.erro + ")" : ""}`);
      try { await avisarDono(relato(reg)); } catch (e) { registrar(`!! aviso da ligação: ${e.message}`); }
    }
  }

  async function comTrava(fn) { ocupado = true; try { await fn(); } finally { ocupado = false; } }

  async function atender(offer, nome) {
    const a = atendimento();
    if (ocupado || !a.ativo || !manager?.ringing.has(offer.id)) return;
    await comTrava(async () => {
      const reg = { id: `lig_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`, sentido: "atendeu", chat: offer.caller, nome, inicio: new Date().toISOString(), status: "atendendo", falas: [] };
      gravar(reg);
      await conduzir(reg, promptAtender({ nome, recado: a.recado }, dono, assistente), () => offer.accept(), true);
    });
  }

  return {
    async conectar(sock) {
      for (const t of tocando.values()) clearTimeout(t);
      tocando.clear();
      const velho = manager; manager = null;
      if (velho) await velho.destroy().catch(() => {});
      const m = manager = voip.createCallManager(sock);
      const largar = (id) => { clearTimeout(tocando.get(id)); tocando.delete(id); };
      m.on("error", (e) => registrar(`!! chamadas: ${e.message}`));
      m.on("missed", largar); m.on("endedElsewhere", largar);
      m.on("incoming", (offer) => {
        if (offer.isGroup || !atendimento().ativo) return;
        const nome = nomeDe([offer.callerPn, offer.caller]) || offer.name || "número desconhecido";
        registrar(`chamada recebida de ${nome}; atendo em ${C.atender_apos_s} s se ninguém pegar.`);
        tocando.set(offer.id, setTimeout(() => { tocando.delete(offer.id); atender(offer, nome).catch((e) => registrar(`!! atender: ${e.message}`)); }, C.atender_apos_s * 1000));
      });
    },
    async tick() {
      if (ocupado || !manager) return;
      const nome = fs.readdirSync(PEND).filter((n) => /^lig_[\w-]+\.json$/.test(n)).sort()[0];
      if (!nome) return;
      await comTrava(async () => {
        const f = path.join(PEND, nome);
        let p; try { p = JSON.parse(fs.readFileSync(f, "utf8")); } catch { p = {}; }
        fs.rmSync(f, { force: true });
        const reg = { id: nome.slice(0, -5), sentido: "ligou", nome: p.nome || p.destino, objetivo: p.objetivo, max_min: p.max_min, inicio: new Date().toISOString(), status: "preparando", falas: [] };
        const recusar = (erro) => gravar({ ...reg, status: "erro", erro, fim: new Date().toISOString() });
        if (C.ligar !== true) return recusar("ligações desligadas no config.json");
        if (typeof p.destino !== "string" || typeof p.objetivo !== "string" || !p.objetivo.trim()) return recusar("pedido sem destino ou objetivo");
        if (Date.now() - (p.pedido_em || 0) > 5 * 60000) return recusar("pedido velho (mais de 5 min na fila): peça de novo");
        if (ligadasHoje() >= C.max_por_dia) return recusar(`limite de ${C.max_por_dia} ligações por dia atingido (proteção contra bloqueio do número)`);
        let d; try { d = await resolver(p.destino); } catch (e) { d = { erro: e.message }; }
        if (d.erro) return recusar(d.erro);
        reg.chat = d.jid; reg.nome = p.nome || d.nome || p.destino; gravar(reg);
        await conduzir(reg, promptLigar({ ...p, nome: reg.nome }, dono, assistente), () => manager.place(d.jid), false);
      });
    },
  };
}

export function relato(r) {
  const quem = r.sentido === "ligou" ? `${r.discou ? "Liguei" : "Não cheguei a ligar"} para ${r.nome}` : `Atendi ${r.nome}`;
  const como = { nao_atendeu: "não atendeu", recusada: "recusou a chamada", erro: `não deu certo: ${r.erro}`, concluida: r.motivo === "cancelada" ? "cancelada" : "" }[r.status] ?? r.status;
  const x = r.resultado || {};
  return [`📞 ${quem}${como ? `: ${como}` : ""}`, x.resumo, x.pendencias ? `Pendente: ${x.pendencias}` : ""].filter(Boolean).join("\n");
}
