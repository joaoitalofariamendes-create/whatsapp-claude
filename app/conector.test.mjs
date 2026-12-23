// Conector de ponta a ponta por stdio, com dados fictícios numa pasta temporária; e a mescla da config do Claude Desktop.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mesclar, PADRAO } from "./configurar.mjs";
import { transcrever } from "./transcrever.mjs";
import { doDia } from "./entrada.mjs";

const MCP = fileURLToPath(new URL("./mcp.mjs", import.meta.url));
async function abrir(env) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "wac-")), pessoal = path.join(raiz, "dados", "entrada", "pessoal"), midia = path.join(raiz, "dados", "midia", "pessoal");
  fs.mkdirSync(pessoal, { recursive: true }); fs.mkdirSync(midia, { recursive: true });
  fs.writeFileSync(path.join(raiz, "config.json"), JSON.stringify({ ...PADRAO, meu_nome: "Ana", nome_assistente: "Zeca" }));
  fs.writeFileSync(path.join(raiz, ".env"), env);
  const dia = doDia(new Date()), img = "a".repeat(64) + ".jpg", base = { chat: "5511900000000@s.whatsapp.net", tipo: "pessoal", nome: "Bia", de: "Bia", data: dia, hora: "10:00:00", deMim: false };
  fs.writeFileSync(path.join(midia, img), Buffer.from([0xff, 0xd8, ...Array(20).fill(1)]));
  fs.writeFileSync(path.join(pessoal, `${dia}.jsonl`), [{ ...base, id: "MSG1", ts: 1, texto: "vamos almoçar?" }, { ...base, id: "IMG1", ts: 2, texto: "", midia: "imageMessage", arquivo: `pessoal/${img}` }].map((r) => JSON.stringify(r) + "\n").join(""));
  const c = new Client({ name: "teste", version: "1" });
  const { GEMINI_API_KEY, GROQ_API_KEY, ...limpo } = process.env;
  await c.connect(new StdioClientTransport({ command: process.execPath, args: [MCP], env: { ...limpo, WHATSAPP_CLAUDE_DIR: raiz } }));
  return { c, raiz, usar: async (name, args = {}) => (await c.callTool({ name, arguments: args })).content };
}

test("conector: 11 ferramentas com voz; lê, busca, mostra imagem pessoal e enfileira ligação", async () => {
  const { c, raiz, usar } = await abrir("GEMINI_API_KEY=chave-falsa\n");
  try {
    assert.deepEqual((await c.listTools()).tools.map((t) => t.name).sort(),
      ["atendimento", "buscar", "conversas", "desligar", "enviar", "enviar_audio", "ligacao", "ligar", "mensagens", "transcrever", "ver_imagem"]);
    assert.match((await usar("mensagens", { chat: "bia" }))[0].text, /vamos almoçar\?/);
    assert.match((await usar("buscar", { texto: "almocar" }))[0].text, /MSG1/);
    assert.equal((await usar("ver_imagem", { id: "IMG1" }))[1].mimeType, "image/jpeg");
    const id = (await usar("ligar", { destino: "11 90000-0000", objetivo: "perguntar o horário" }))[0].text.match(/lig_[\w-]+/)[0];
    assert.ok(fs.existsSync(path.join(raiz, "dados", "ligacoes", "pendentes", `${id}.json`)));
    assert.match((await usar("desligar", { id }))[0].text, /Cancelada/);
    assert.match((await usar("atendimento", { ativo: true, recado: "volto às 15h" }))[0].text, /LIGADO.*volto/);
  } finally { await c.close(); fs.rmSync(raiz, { recursive: true, force: true }); }
});

test("conector sem chave do Gemini: ferramentas de voz não aparecem", async () => {
  const { c, raiz } = await abrir("");
  try { assert.equal((await c.listTools()).tools.length, 6); } finally { await c.close(); fs.rmSync(raiz, { recursive: true, force: true }); }
});

test("config do Claude Desktop: preserva o resto, põe e tira só o whatsapp; JSON quebrado não é tocado", () => {
  const antes = '\uFEFF{"preferences":{"a":1},"mcpServers":{"outro":{"command":"x"}}}';
  const com = JSON.parse(mesclar(antes, { command: "node", args: ["mcp.mjs"] }));
  assert.deepEqual([com.preferences.a, Object.keys(com.mcpServers)], [1, ["outro", "whatsapp"]]);
  assert.deepEqual(Object.keys(JSON.parse(mesclar(JSON.stringify(com), null)).mcpServers), ["outro"]);
  assert.throws(() => mesclar("{quebrado", null));
});

test("transcrever: grava o .txt ao lado; erro do Groq não deixa arquivo", async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "wac-")), ogg = path.join(d, "a.ogg");
  try {
    fs.writeFileSync(ogg, "x");
    await assert.rejects(transcrever(ogg, "k", { buscar: async () => new Response("", { status: 429 }) }), /limite/);
    assert.deepEqual(fs.readdirSync(d), ["a.ogg"]);
    assert.equal(await transcrever(ogg, "k", { buscar: async () => new Response(" olá \n") }), "olá");
    assert.equal(fs.readFileSync(path.join(d, "a.txt"), "utf8"), "olá\n");
  } finally { fs.rmSync(d, { recursive: true, force: true }); }
});
