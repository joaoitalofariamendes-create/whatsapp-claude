// A ponte: fica conectada ao WhatsApp como "aparelho conectado", grava o que chega em ~/.whatsapp-claude/dados e envia o que
// o conector (mcp.mjs) põe na caixa de saída. Conexão não oficial (Baileys): há risco de bloqueio do número.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { exec } from "node:child_process";
import QRCode from "qrcode";
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, fetchLatestWaWebVersion, downloadMediaMessage, proto, jidNormalizedUser } from "baileys";
import { criarAgenda, permitirEnvio, semAparelho } from "./regras.mjs";
import { criarAlerta, emHorario } from "./alerta.mjs";
import { criarEntrada, nomeMidia, criarLog, releituraAgenda } from "./entrada.mjs";
import * as voip from "baileys-voip";
import { sintetizar } from "./voz.mjs";
import { criarChamadas, telefone } from "./chamadas.mjs";
import { buscarRegistro, processarCaixa, criarFilaPedidos } from "./saida.mjs";
import { transcrever } from "./transcrever.mjs";
import { DADOS, SESSAO, lerConfig } from "./comum.mjs";

const CFG = lerConfig();
const EU = CFG.meu_nome || "Eu";
const ENTRADA = path.join(DADOS, "entrada");
const PESSOAL = path.join(ENTRADA, "pessoal");
const CAIXA = path.join(DADOS, "saida");
const AGENDA = path.join(DADOS, "agenda.json");
const PEDIDOS = path.join(DADOS, "pedidos");
const MIDIA = path.join(DADOS, "midia");
const QR = path.join(DADOS, "qr.png");
const PAGINA_QR = path.join(DADOS, "conectar.html");
const PARADA = 3;                                 // saída de propósito: o vigia.mjs não religa
let falhasAgenda = 0;
const chavesFaltando = new Set();
const log = criarLog(process.env.LOG || "silent", { aoFalharAgenda: (ids = []) => { falhasAgenda++; for (const k of ids) chavesFaltando.add(k); } });
for (const d of [PESSOAL, CAIXA, SESSAO, path.join(MIDIA, "pessoal"), path.join(PEDIDOS, "feitos")]) fs.mkdirSync(d, { recursive: true });

function registrar(texto) {
  const l = `${new Date().toLocaleString("pt-BR")}  ${texto}`;
  console.log(l);
  fs.appendFileSync(path.join(DADOS, "ponte.log"), l + "\n");
}

const gravarEstado = (ligado) => { try { fs.writeFileSync(path.join(DADOS, "estado.json"), JSON.stringify({ pid: process.pid, conectado: ligado, vivo: new Date().toLocaleString("pt-BR") })); } catch {} };
const HTML_QR = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Conectar WhatsApp</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;padding:24px}img{width:380px;image-rendering:pixelated}</style>
<h2 id="t">WhatsApp → Aparelhos conectados → Conectar aparelho</h2><p id="p">Aponte o celular para o QR. Ele se renova sozinho.</p><img id="q" alt="QR">
<script>const [q,t,p]=["q","t","p"].map((i)=>document.getElementById(i)),T=t.textContent,P=p.textContent;
q.onload=()=>{q.style.display="";t.textContent=T;p.textContent=P};
q.onerror=()=>{q.style.display="none";t.textContent="Sem QR no momento";p.textContent="Se o celular confirmou, está conectado e você pode fechar esta página. Se não, espere: o QR volta sozinho."};
const ler=()=>{q.src="qr.png?"+Date.now()};ler();setInterval(ler,3000)</script></html>`;
const lerJson = (f, padrao) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return padrao; } };
const agenda = criarAgenda(lerJson(AGENDA, {}), { extras: CFG.contatos_trabalho || [] });
const salvarAgenda = () => fs.writeFileSync(AGENDA, JSON.stringify(agenda.dados(), null, 1));
const comPrazo = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error("prazo esgotado")), ms))]);

const ja = new Set();
const semArquivo = new Set();
const rotulos = new Map();
const registros = [];
for (const f of [ENTRADA, PESSOAL].flatMap((d) => fs.readdirSync(d).filter((n) => n.endsWith(".jsonl")).sort().map((n) => path.join(d, n)))) {
  for (const l of fs.readFileSync(f, "utf8").split("\n")) {
    try {
      const r = JSON.parse(l);
      ja.add(r.id);
      if (r.atualiza) { semArquivo.delete(r.id); continue; }
      if (r.midia === "audioMessage" && !r.arquivo) semArquivo.add(r.id);
      if (r.tipo !== "grupo" && !r.deMim && r.nome && !r.nome.startsWith(String(r.chat).split("@")[0])) rotulos.set(r.chat, r.nome.replace(/ \(grupo de trabalho\)$/, ""));
      registros.push({ id: r.id, chat: r.chat, deMim: r.deMim, autor: r.autor, ts: r.ts || Date.parse(`${r.data}T${r.hora}`) / 1000 });
    } catch {}
  }
}
const GRUPOS_TRABALHO = new Set(Object.keys(CFG.grupos_trabalho || {}));
const colegas = new Set();
const alertar = criarAlerta({ cfg: CFG.alerta || {}, registrar, enviar: (texto) => enviar({ jid: semAparelho(sockAtual?.user?.id), texto }) });
const grupos = new Map();
const CHAVE_VOZ = process.env.GEMINI_API_KEY || "";
const chamadas = CHAVE_VOZ && CFG.ligacoes ? criarChamadas({ dir: path.join(DADOS, "ligacoes"), cfg: CFG.ligacoes, dono: EU, assistente: CFG.nome_assistente || "Duet", chave: CHAVE_VOZ, voip, registrar,
  nomeDe: (jids) => agenda.nomeAgenda(jids.filter(Boolean)),
  avisarDono: (texto) => enviar({ jid: semAparelho(sockAtual?.user?.id), texto }),
  resolver: async (destino) => {
    if (!conectado || !sockAtual) return { erro: "WhatsApp desconectado" };
    if (/@(s\.whatsapp\.net|lid)$/.test(destino)) return { jid: semAparelho(destino), nome: agenda.nomeAgenda([destino]) };
    const n = telefone(destino);
    if (!n) return { erro: `telefone inválido: ${destino}` };
    const [r] = (await comPrazo(sockAtual.onWhatsApp(n), 20000)) || [];
    return r?.exists ? { jid: r.jid, nome: agenda.nomeAgenda([r.jid]) } : { erro: `${destino} não tem WhatsApp (a ligação sai pelo WhatsApp, não pela rede telefônica)` };
  } }) : null;
let abriuQr = false;
let sockAtual = null, conectado = false, geracao = 0, ultimaConexao = Date.now(), versaoWA = null;

const nomeGrupo = async (jid) => {
  if (!grupos.has(jid)) {
    try { grupos.set(jid, (await sockAtual.groupMetadata(jid)).subject || jid); } catch { grupos.set(jid, jid); }
  }
  return grupos.get(jid);
};
const baixarMidia = async (msg, rec) => {
  const buf = await comPrazo(downloadMediaMessage(msg, "buffer", {}, { logger: log, reuploadRequest: sockAtual?.updateMediaMessage }), 60000);
  const nome = (rec.tipo === "pessoal" ? "pessoal/" : "") + nomeMidia(rec.id, rec.midia === "imageMessage" ? "jpg" : "ogg");
  fs.writeFileSync(path.join(MIDIA, nome), buf);
  return nome;
};
const entrada = criarEntrada({ agenda, ja, semArquivo, rotulos, grupos: GRUPOS_TRABALHO, colegas, todosGrupos: CFG.todos_os_grupos === true, todasImagens: CFG.baixar_todas_imagens === true, meuNome: EU, nomeGrupo, baixarMidia, eu: () => sockAtual?.user,
  gravar: (rec) => {
    fs.appendFileSync(path.join(rec.tipo === "pessoal" ? PESSOAL : ENTRADA, `${rec.data}.jsonl`), JSON.stringify(rec) + "\n");
    if (!rec.atualiza) registros.push({ id: rec.id, chat: rec.chat, deMim: rec.deMim, autor: rec.autor, ts: rec.ts });
  },
  depois: (rec, aoVivo) => {
    if (rec.tipo !== "pessoal" || aoVivo) registrar(`entrada: ${rec.tipo} ${rec.nome} ${rec.data} ${rec.hora}${rec.deMim ? " (minha)" : ""}`);
    if (!aoVivo) return;
    if (!rec.deMim && rec.tipo !== "pessoal" && emHorario(new Date(), CFG.alerta_horario)) alertar(rec);
    if (CFG.transcrever_automatico && process.env.GROQ_API_KEY && rec.midia === "audioMessage" && rec.arquivo)
      transcrever(path.join(MIDIA, rec.arquivo), process.env.GROQ_API_KEY).catch((e) => registrar(`!! transcrição: ${e.message}`));
  } });
const agendaMudou = async () => { salvarAgenda(); await entrada.reavaliar(); };
const idsDe = (p) => (typeof p === "string" ? [p] : [p?.id, p?.lid, p?.phoneNumber]).map(semAparelho).filter((j) => /@(s\.whatsapp\.net|lid)$/.test(j));
let colegasOk = false, carregandoColegas = false, agendaOk = false, relendoAgenda = false;
async function carregarColegas(sock) {
  if (carregandoColegas) return;
  carregandoColegas = true;
  try {
    const meus = [sock.user?.id, sock.user?.lid].map(semAparelho);
    const antes = colegas.size;
    let falhou = false;
    for (const g of GRUPOS_TRABALHO) {
      try { for (const p of (await comPrazo(sock.groupMetadata(g), 20000)).participants || []) for (const j of idsDe(p)) if (!meus.includes(j)) colegas.add(j); }
      catch (e) { falhou = true; registrar(`!! participantes de ${CFG.grupos_trabalho[g]}: ${e.message}`); }
    }
    registrar(`Colegas dos grupos de trabalho: ${colegas.size}${falhou ? " (incompleto: pessoal segue na espera)" : ""}.`);
    if (colegas.size !== antes) await entrada.reavaliar();
    if (!falhou) { colegasOk = true; await entrada.pronto("colegas"); }
  } finally { carregandoColegas = false; }
}
function relerAgenda(sock) {
  if (agendaOk || relendoAgenda) return;
  relendoAgenda = true;
  const deNovo = (motivo) => {
    registrar(`!! releitura da agenda: ${motivo}; pessoal gravado com a agenda salva, nova tentativa dos nomes em 60 min.`);
    setTimeout(() => { relendoAgenda = false; }, 60 * 60000);
    if (chavesFaltando.size) pedirChaves(sock, [...chavesFaltando]);
  };
  releituraAgenda({ resync: () => comPrazo(sock.resyncAppState(["critical_unblock_low"], true), 120000),
    flush: () => sock.ev.flush(), falhas: () => falhasAgenda, entrada })
    .then((ok) => { if (ok) { agendaOk = true; registrar("Agenda sincronizada: pessoal liberado."); } else deNovo("falha interna do WhatsApp"); })
    .catch((e) => deNovo(e.message));
}

function pedirChaves(sock, ids) {
  const msg = { protocolMessage: { type: proto.Message.ProtocolMessage.Type.APP_STATE_SYNC_KEY_REQUEST,
    appStateSyncKeyRequest: { keyIds: ids.map((k) => ({ keyId: Buffer.from(k, "base64") })) } } };
  sock.relayMessage(jidNormalizedUser(sock.user.id), msg, { additionalAttributes: { category: "peer", push_priority: "high_force" },
    additionalNodes: [{ tag: "meta", attrs: { appdata: "default" } }] })
    .then(() => registrar(`Agenda: pedi ${ids.length} chave(s) ao celular; os nomes entram quando ele responder.`))
    .catch((e) => registrar(`!! pedido de chave ao celular: ${e.message}`));
}

function reconectar(motivo, ms = 10000) {
  const minha = ++geracao;
  try { sockAtual?.end?.(undefined); } catch {}
  sockAtual = null; conectado = false;
  registrar(`${motivo} Reconectando em ${ms / 1000} s...`);
  setTimeout(() => { if (minha === geracao) iniciar().catch((e) => reconectar(`!! falha ao reconectar: ${e.message}.`, 30000)); }, ms);
}

async function iniciar() {
  const minha = ++geracao;
  const { state, saveCreds } = await useMultiFileAuthState(SESSAO);
  try { versaoWA = (await comPrazo(fetchLatestWaWebVersion({}), 15000)).version; } catch { try { versaoWA = (await comPrazo(fetchLatestBaileysVersion(), 15000)).version; } catch {} }
  if (minha !== geracao) return;
  const sock = makeWASocket({ version: versaoWA || undefined, auth: state, logger: log, browser: ["Claude WhatsApp", "Desktop", "1.0"],
    syncFullHistory: true, markOnlineOnConnect: false });
  sockAtual = sock;
  chamadas?.conectar(sock).catch((e) => registrar(`!! chamadas: ${e.message}`));
  sock.ev.on("creds.update", saveCreds);
  let filaEmDia = false, lotes = 0;
  const pedirLote = setInterval(() => {
    if (minha !== geracao || filaEmDia || ++lotes > 500) return clearInterval(pedirLote);
    if (conectado) sock.sendNode({ tag: "ib", attrs: {}, content: [{ tag: "offline_batch", attrs: { count: "100" } }] }).catch(() => {});
  }, 5000);
  sock.ev.on("connection.update", async ({ connection, lastDisconnect, qr, receivedPendingNotifications }) => {
    if (minha !== geracao) return;
    if (receivedPendingNotifications && !filaEmDia) { filaEmDia = true; registrar(`Fila offline em dia (${lotes} lote(s) extra).`); }
    if (qr) {
      await QRCode.toFile(QR, qr, { width: 420 });
      if (!abriuQr) {
        abriuQr = true;
        registrar(`QR gerado. No celular: WhatsApp > Aparelhos conectados > Conectar aparelho. Página: ${PAGINA_QR}`);
        fs.writeFileSync(PAGINA_QR, HTML_QR);
        if (process.platform === "win32") exec(`start "" "${PAGINA_QR}"`, { windowsHide: true });
      }
    }
    if (connection === "open") {
      conectado = true; ultimaConexao = Date.now(); gravarEstado(true);
      try { fs.rmSync(QR, { force: true }); } catch {}
      registrar(`Conectado. Contatos na agenda: ${agenda.dados().contatos.length}.`);
      carregarColegas(sock).catch((e) => registrar(`!! colegas: ${e.message}`));
      relerAgenda(sock);
    }
    if (connection === "close") {
      const codigo = lastDisconnect?.error?.output?.statusCode;
      if (codigo === DisconnectReason.loggedOut) {        // sessão morta: apaga para o próximo início já mostrar QR novo
        const pareado = !!state.creds.me;
        fs.rmSync(SESSAO, { recursive: true, force: true }); fs.mkdirSync(SESSAO, { recursive: true });
        if (!pareado) return reconectar("Pareamento não concluído: novo QR.", 3000);
        registrar("!! Desconectado pelo celular. Rode o CONECTAR.bat para parear de novo.");
        gravarEstado(false); process.exit(PARADA);
      }
      ultimaConexao = Date.now();
      reconectar(`Conexão caiu (${codigo}).`);
    }
  });
  sock.ev.on("contacts.upsert", async (cs) => { if (agenda.atualizar(cs)) await agendaMudou(); });
  sock.ev.on("contacts.update", async (cs) => { if (agenda.atualizar(cs)) await agendaMudou(); });
  sock.ev.on("lid-mapping.update", async (m) => {
    let mudou = false;
    for (const { lid, pn } of [].concat(m || [])) if (agenda.vincular(lid, pn)) mudou = true;
    if (mudou) await agendaMudou();
  });
  sock.ev.on("group-participants.update", async ({ id, participants, action }) => {
    if (!GRUPOS_TRABALHO.has(id) || action !== "add") return;
    for (const p of participants || []) for (const j of idsDe(p)) colegas.add(j);
  });
  sock.ev.on("messaging-history.set", async ({ messages }) => {
    for (const m of messages) { try { await entrada.salvar(m, false); } catch (e) { registrar(`!! erro no histórico: ${e.message}`); } }
  });
  sock.ev.on("messages.upsert", async ({ messages, type }) => {
    for (const m of messages) { try { await entrada.salvar(m, type === "notify"); } catch (e) { registrar(`!! erro ao gravar: ${e.message}`); } }
  });
}

async function enviar({ jid, texto, responde_a, audio, estilo }) {
  if (!conectado || !sockAtual) throw new Error("WhatsApp desconectado");
  const quoted = responde_a ? { key: { remoteJid: responde_a.chat, id: responde_a.id, fromMe: !!responde_a.deMim,
    ...(responde_a.autor ? { participant: responde_a.autor } : {}) }, message: { conversation: responde_a.texto || "" } } : undefined;
  let conteudo = { text: texto };
  if (audio) {
    if (!CHAVE_VOZ) throw new Error("sem chave do Gemini: rode o INSTALAR.bat e informe a chave");
    const a = await sintetizar(texto, { chave: CHAVE_VOZ, voz: CFG.ligacoes?.voz, estilo });
    conteudo = { audio: a.ogg, mimetype: "audio/ogg; codecs=opus", ptt: true, seconds: a.segundos, waveform: a.onda };
  }
  if (!conectado || !sockAtual) throw new Error("WhatsApp desconectado");
  const r = await comPrazo(sockAtual.sendMessage(jid, conteudo, quoted ? { quoted } : {}), 60000);
  return r?.key?.id || null;
}

const filaPedidos = criarFilaPedidos({ dir: PEDIDOS, registrar,
  resolver: (p) => {
    if (String(p.chat).endsWith("@g.us") && !GRUPOS_TRABALHO.has(p.chat) && CFG.todos_os_grupos !== true) return { erro: "grupo fora da lista de grupos de trabalho" };
    const doChat = registros.filter((r) => r.chat === p.chat);
    const ancora = p.antes_de ? doChat.find((r) => r.id === p.antes_de) : doChat.sort((a, b) => b.ts - a.ts)[0];
    return ancora ? { ancora } : { erro: "nenhuma mensagem gravada dessa conversa para servir de âncora" };
  },
  buscar: (p, a) => comPrazo(sockAtual.fetchMessageHistory(Math.min(Number(p.quantidade) || 50, 50),
    { remoteJid: a.chat, id: a.id, fromMe: !!a.deMim, ...(a.autor ? { participant: a.autor } : {}) }, Math.round(a.ts * 1000)), 30000),
});
setInterval(() => { if (conectado && sockAtual) filaPedidos(); }, 15000);

function limparImagens() {                        // imagens ficam 30 dias
  for (const d of [MIDIA, path.join(MIDIA, "pessoal")]) for (const n of fs.readdirSync(d).filter((x) => x.endsWith(".jpg"))) {
    const f = path.join(d, n);
    try { if (Date.now() - fs.statSync(f).mtimeMs > 30 * 86400000) fs.rmSync(f); } catch {}
  }
}
limparImagens(); setInterval(limparImagens, 86400000);

setInterval(async () => {
  if (!conectado || CFG.envio_liberado !== true) return;
  const feitos = await processarCaixa(CAIXA, { enviar,
    permitir: (item) => permitirEnvio(item, { agenda, grupos: GRUPOS_TRABALHO, colegas, todosGrupos: CFG.todos_os_grupos === true, buscarRegistro: (id) => buscarRegistro(ENTRADA, id) || buscarRegistro(PESSOAL, id) }) });
  for (const f of feitos) registrar(`saída: ${f.arquivo} ${f.ok ? "enviada" : "ERRO " + f.erro}`);
}, 3000);
setInterval(() => { if (conectado) chamadas?.tick().catch((e) => registrar(`!! ligação: ${e.message}`)); }, 1500);
setInterval(() => {
  if (conectado) {
    ultimaConexao = Date.now();
    if (!colegasOk) carregarColegas(sockAtual).catch((e) => registrar(`!! colegas: ${e.message}`));
    relerAgenda(sockAtual);
  } else if (Date.now() - ultimaConexao > 5 * 60000) { ultimaConexao = Date.now(); reconectar("!! 5 min sem conexão.", 1000); }
  gravarEstado(conectado);
}, 60000);
process.on("unhandledRejection", (e) => registrar(`!! erro não tratado: ${e?.message || e}`));
process.on("uncaughtException", (e) => {
  if (e?.message === "terminated" || /^UND_ERR_/.test(e?.cause?.code || e?.code || "")) { registrar(`!! download cortado: ${e?.cause?.message || e.message}`); return; }
  registrar(`!! erro fatal: ${e?.stack || e}`);
  process.exit(2);
});

net.createServer().once("error", () => { console.log("A ponte já está rodando."); process.exit(0); })
  .listen(CFG.porta_trava || 3177, "127.0.0.1", () => {
    registrar(`Iniciado (pid ${process.pid}).`);
    iniciar().catch((e) => reconectar(`!! falha ao iniciar: ${e.message}.`, 30000));
  });
