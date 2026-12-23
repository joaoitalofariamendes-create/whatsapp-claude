// Transcreve um .ogg pelo Groq (whisper-large-v3) e grava <nome>.txt ao lado. O áudio vai com nome genérico.
import fs from "node:fs";

export async function transcrever(arquivo, chave, { buscar = fetch } = {}) {
  const f = new FormData();
  f.set("model", "whisper-large-v3"); f.set("language", "pt"); f.set("response_format", "text"); f.set("temperature", "0");
  f.set("file", new Blob([fs.readFileSync(arquivo)], { type: "audio/ogg" }), "audio.ogg");
  const r = await buscar("https://api.groq.com/openai/v1/audio/transcriptions", { method: "POST", body: f,
    headers: { Authorization: `Bearer ${chave}` }, signal: AbortSignal.timeout(120000) });
  if (!r.ok) throw new Error(r.status === 429 ? "limite gratuito do Groq atingido por agora" : r.status === 401 ? "chave do Groq inválida" : `Groq respondeu ${r.status}`);
  const texto = (await r.text()).trim(), txt = arquivo.replace(/\.ogg$/, ".txt");
  fs.writeFileSync(txt + ".tmp", texto + "\n"); fs.renameSync(txt + ".tmp", txt);
  return texto;
}
