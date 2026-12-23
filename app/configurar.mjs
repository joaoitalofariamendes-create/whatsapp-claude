// Usado pelo instalar.ps1. `perguntas`: cria config.json e .env (Enter mantém o que já existe). `desktop <conector>`: põe o
// conector no Claude Desktop, com cópia de segurança. `desktop-remover`: tira.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { pathToFileURL } from "node:url";
import { RAIZ, ARQ_CONFIG, ARQ_ENV } from "./comum.mjs";

export const PADRAO = { meu_nome: "", nome_assistente: "Duet", porta_trava: 3177, envio_liberado: true, todos_os_grupos: true,
  baixar_todas_imagens: true, transcrever_automatico: false, grupos_trabalho: {}, contatos_trabalho: [],
  alerta: { contatos: [], grupos: [], palavras: [], intervalo_min: 10 }, alerta_horario: null,
  ligacoes: { ligar: true, atender: false, atender_apos_s: 20, max_min: 5, max_por_dia: 20, voz: "Charon" } };

const lerEnv = () => { try { return Object.fromEntries(fs.readFileSync(ARQ_ENV, "utf8").split(/\r?\n/).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])); } catch { return {}; } };

async function perguntas() {
  fs.mkdirSync(RAIZ, { recursive: true });
  const c = { ...PADRAO, ...(fs.existsSync(ARQ_CONFIG) ? JSON.parse(fs.readFileSync(ARQ_CONFIG, "utf8")) : {}) }, env = lerEnv();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const sim = (r, atual) => (r.trim() ? /^s/i.test(r.trim()) : atual);
  const chave = async (nome, texto) => {
    for (;;) {
      const r = (await rl.question(`${texto}${env[nome] ? " [Enter mantém a atual]" : " [Enter pula]"}: `)).trim();
      if (!r) return;
      if (/^[\w.-]{20,}$/.test(r)) { env[nome] = r; return; }
      console.log("  Isso não parece uma chave. Cole de novo.");
    }
  };
  while (!c.meu_nome || !c._ok) {
    c.meu_nome = (await rl.question(`Seu nome, como o assistente vai falar${c.meu_nome ? ` [${c.meu_nome}]` : ""}: `)).trim() || c.meu_nome;
    if (c.meu_nome) c._ok = true;
  }
  delete c._ok;
  c.nome_assistente = (await rl.question(`Nome do assistente nas ligações [${c.nome_assistente}]: `)).trim() || c.nome_assistente;
  console.log("\nVoz e ligações usam o Gemini. Chave grátis: https://aistudio.google.com/apikey");
  console.log("(no nível gratuito, o Google pode usar o conteúdo das ligações e dos áudios gerados para melhorar os produtos dele)");
  await chave("GEMINI_API_KEY", "Chave do Gemini");
  if (env.GEMINI_API_KEY) c.ligacoes = { ...c.ligacoes, atender: sim(await rl.question(`Atender sozinho as ligações que você não pegar em ${c.ligacoes.atender_apos_s} s? (s/n) [${c.ligacoes.atender ? "s" : "n"}]: `), c.ligacoes.atender) };
  console.log("\nTranscrição dos áudios recebidos usa o Groq. Chave grátis: https://console.groq.com/keys");
  await chave("GROQ_API_KEY", "Chave do Groq");
  if (env.GROQ_API_KEY) c.transcrever_automatico = sim(await rl.question(`Transcrever todo áudio novo sozinho? Não = só quando você pedir ao Claude (s/n) [${c.transcrever_automatico ? "s" : "n"}]: `), c.transcrever_automatico);
  rl.close();
  fs.writeFileSync(ARQ_CONFIG, JSON.stringify(c, null, 2) + "\n");
  fs.writeFileSync(ARQ_ENV, Object.entries(env).map(([k, v]) => `${k}=${v}\n`).join(""), { mode: 0o600 });
}

// pastas de configuração do Claude Desktop: instalador comum e versão da Microsoft Store
function pastasDesktop() {
  const roaming = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), pacotes = path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Packages");
  const loja = fs.existsSync(pacotes) ? fs.readdirSync(pacotes).filter((n) => /^Claude_/.test(n)).map((n) => path.join(pacotes, n, "LocalCache", "Roaming", "Claude")) : [];
  return [path.join(roaming, "Claude"), ...loja].filter((p) => fs.existsSync(p));
}

// texto do claude_desktop_config.json -> texto novo; conector null = remover
export function mesclar(texto, conector) {
  const c = texto.trim() ? JSON.parse(texto.replace(/^\uFEFF/, "")) : {};
  c.mcpServers = { ...c.mcpServers };
  if (conector) c.mcpServers.whatsapp = conector; else delete c.mcpServers.whatsapp;
  return JSON.stringify(c, null, 2) + "\n";
}

function desktop(conector) {
  const pastas = pastasDesktop();
  if (!pastas.length) { console.log("Claude Desktop não encontrado neste PC (tudo bem se você usa só o Claude Code)."); return; }
  for (const p of pastas) {
    const f = path.join(p, "claude_desktop_config.json"), antes = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "";
    let novo;
    try { novo = mesclar(antes, conector); } catch (e) { console.log(`!! ${f} está com erro (${e.message}); não mexi nele.`); process.exitCode = 1; continue; }
    if (antes) fs.copyFileSync(f, f + ".antes-whatsapp");
    fs.writeFileSync(f, novo);
    console.log(`Claude Desktop: conector ${conector ? "configurado" : "removido"} em ${f}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const [acao, alvo] = process.argv.slice(2);
  if (acao === "perguntas") await perguntas();
  else if (acao === "desktop") desktop({ command: process.execPath, args: [path.resolve(alvo)] });
  else if (acao === "desktop-remover") desktop(null);
}
