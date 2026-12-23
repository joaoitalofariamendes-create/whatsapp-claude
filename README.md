# WhatsApp no Claude

Liga o seu WhatsApp ao Claude no seu PC com Windows. Você pede em português e ele lê, procura, responde, manda áudio e até faz ligações por você.

- "Quais conversas estão esperando resposta minha?"
- "O que o grupo da obra combinou ontem?"
- "Transcreve o áudio da Ana e me diz o que ela quer."
- "Responde pro Carlos que eu chego às três."
- "Manda um áudio pra minha mãe avisando que vou almoçar aí."
- "Liga pro Hotel Serra Azul e pergunta se tem quarto para sábado, até 350 reais."

## Antes de instalar

**A conexão não é oficial.** O programa entra como mais um "aparelho conectado", pela biblioteca aberta [Baileys](https://github.com/WhiskeySockets/Baileys). O WhatsApp pode bloquear números que usam esse tipo de conexão. Use por sua conta e não faça envio em massa.

Você precisa de:

- Windows 10 ou 11;
- [Claude Desktop](https://claude.ai/download) ou Claude Code instalado e com a sua conta;
- o celular com o WhatsApp na mão, para ler o QR.

Duas chaves gratuitas liberam o resto. Dá para pular e colocar depois:

| Chave | Libera | Onde criar |
|---|---|---|
| Gemini | áudio de voz e ligações | https://aistudio.google.com/apikey |
| Groq | transcrição dos áudios recebidos | https://console.groq.com/keys |

## Instalar

1. Abra o menu Iniciar, digite **PowerShell** e abra.
2. Cole esta linha e aperte Enter:

   ```powershell
   irm https://raw.githubusercontent.com/joaoitalofariamendes-create/whatsapp-claude/main/instalar.ps1 | iex
   ```

3. Responda às perguntas (seu nome, nome do assistente, chaves). Se o Windows pedir permissão para instalar o Node.js, aceite.
4. Uma página abre com o QR. No celular: **WhatsApp > Aparelhos conectados > Conectar aparelho**.
5. Feche o Claude por completo (ícone perto do relógio > Sair) e abra de novo.

Se preferir, baixe o ZIP pelo botão **Code** desta página, extraia e dê dois cliques em `INSTALAR.bat`.

As conversas aparecem a partir do momento em que você conecta, mais o histórico que o celular enviar. Espere alguns minutos na primeira vez.

## O que o Claude passa a fazer

| Ferramenta | Para quê |
|---|---|
| `conversas` | lista as conversas recentes e quais esperam resposta |
| `mensagens` | lê uma conversa |
| `buscar` | procura um texto em todas as conversas |
| `ver_imagem` | abre uma imagem recebida (guardada por 30 dias) |
| `transcrever` | transcreve um áudio |
| `enviar` | manda mensagem |
| `enviar_audio` | manda áudio de voz |
| `ligar` | liga pelo WhatsApp e conversa até cumprir o objetivo |
| `ligacao` | acompanha a ligação e mostra transcrição e resultado |
| `desligar` | encerra a ligação |
| `atendimento` | liga ou desliga o atendimento automático e define o recado |

O Claude é instruído a só enviar ou ligar com a sua aprovação. Deixe também a confirmação de ferramentas do Claude ativada para `enviar`, `enviar_audio` e `ligar`: assim nada sai sem o seu clique.

### Ligações

- Só chegam em número que tem WhatsApp. Telefone fixo comum não funciona.
- O assistente se apresenta como assistente virtual e não finge ser você.
- Uma ligação por vez, 5 minutos por padrão (15 no máximo) e 20 por dia.
- O áudio não é gravado, só a transcrição. O resumo chega no seu "Mensagem para mim". Avise a outra pessoa se a lei do seu lugar exigir.
- O atendimento automático vem desligado. Ligado, o celular toca normalmente e o assistente só atende se você não pegar em 20 segundos.

## Seus dados

- Mensagens, sessão e chaves ficam em `C:\Users\<você>\.whatsapp-claude`, numa pasta que só o seu usuário abre. Não copie a pasta `sessao` para ninguém: ela dá acesso ao seu WhatsApp.
- O que o Claude lê vai para a Anthropic, como qualquer conversa com ele.
- Áudio transcrito vai para o Groq. Texto dos áudios de voz e o som das ligações vão para o Google. No nível gratuito do Gemini, o Google pode usar esse conteúdo para melhorar os produtos dele.
- Não há servidor no meio nem coleta de uso.

## Dia a dia

A ponte liga junto com o Windows, sem janela. Com o PC desligado, nada é lido nem enviado; ao ligar, ela busca o que chegou.

Os arquivos abaixo ficam em `C:\Users\<você>\.whatsapp-claude`:

| Quero | Faço |
|---|---|
| Conectar de novo (saiu dos aparelhos conectados) | `CONECTAR.bat` |
| Atualizar, trocar nome ou chaves | `INSTALAR.bat` |
| Remover | `DESINSTALAR.bat` |
| Ver o que houve | `dados\ponte.log` |

**O Claude não mostra o WhatsApp:** feche pelo ícone perto do relógio, não só a janela, e abra de novo.
**"Ponte DESCONECTADA":** rode o `CONECTAR.bat` e espere um minuto.

## Ajustes (`config.json`)

Depois de mudar, rode o `INSTALAR.bat` para reiniciar a ponte.

- `transcrever_automatico`: transcreve todo áudio novo sozinho.
- `baixar_todas_imagens`: `false` guarda só as imagens das conversas de trabalho.
- `contatos_trabalho`: `"Ana Lima"` (exato), `"Ana*"` (começa com), `"*Empresa*"` (contém).
- `grupos_trabalho`: `{"1203...@g.us": "Nome do grupo"}`. O código do grupo aparece em `conversas`.
- `alerta`: avisa no "Mensagem para mim" quando chega algo das conversas de trabalho. `contatos` e `grupos` aceitam nomes ou `"*"`; `palavras` são termos como `"urgente"`.
- `alerta_horario`: `{"dias": [1,2,3,4,5], "inicio": 7, "fim": 19}` (0 = domingo) ou `null` para sempre.
- `ligacoes`: tempo para atender, duração, limite por dia e voz.

## Avançado: claude.ai e celular

O instalador deixa o conector só neste PC. Para usar no claude.ai e no celular, coloque `MCP_TOKEN=` com 32 ou mais caracteres aleatórios no `.env`, rode `node mcp.mjs --http` na pasta `app` e publique a porta 8096 por um túnel HTTPS seu. A URL do conector é `https://<seu-endereço>/<MCP_TOKEN>`. Ela vale como senha: quem tiver lê e envia pelo seu WhatsApp.

## Desenvolvimento

`cd app && npm ci --ignore-scripts && npm test`
