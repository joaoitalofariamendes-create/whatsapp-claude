# WhatsApp no Claude: instala ou atualiza neste PC. Pode rodar de novo: mantem mensagens, pareamento e configuracao.
# Sem acentos de proposito: assim funciona igual pelo INSTALAR.bat e por "irm ... | iex" no PowerShell 5.1.
#   -Teste <pasta>  instala tudo nessa pasta, sem mexer no Claude, na inicializacao do Windows nem abrir a ponte
param([string]$Teste = '')
$ErrorActionPreference = 'Continue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Repo = 'joaoitalofariamendes-create/whatsapp-claude'

function Instalar-WhatsAppClaude {
    function Passo($m) { Write-Host "`n== $m" -ForegroundColor Cyan }
    function Falha($m) { Write-Host "`n!! $m" -ForegroundColor Red }
    function Recarregar-Path { $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User') + ';' + $env:Path }
    function Programa($id, $comando) {
        if (Get-Command $comando -ErrorAction SilentlyContinue) { return }
        if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { return }
        Write-Host "Instalando $id (se o Windows pedir permissao, aceite)..."
        winget install -e --id $id --source winget --silent --accept-package-agreements --accept-source-agreements | Out-Host
        Recarregar-Path
    }

    $Raiz = if ($Teste) { [IO.Path]::GetFullPath($Teste) } else { Join-Path $HOME '.whatsapp-claude' }
    $env:WHATSAPP_CLAUDE_DIR = $Raiz
    $App = Join-Path $Raiz 'app'

    Passo 'Programas (Node.js e FFmpeg)'
    Programa 'OpenJS.NodeJS.LTS' 'node'
    Programa 'Gyan.FFmpeg' 'ffmpeg'
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) { Falha 'Node.js nao encontrado. Instale em https://nodejs.org, feche esta janela e rode de novo.'; return }
    $versao = [int]((& $node -p 'process.versions.node.split(String.fromCharCode(46))[0]') -as [int])
    if ($versao -lt 22) { Falha "Seu Node.js e o $versao; precisa do 22 ou mais novo. Atualize em https://nodejs.org e rode de novo."; return }
    if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) { Write-Host '!! FFmpeg nao encontrado: so o envio de audio de voz fica sem funcionar.' -ForegroundColor Yellow }
    Write-Host "Node $versao OK"

    Passo 'Arquivos'
    $Kit = $PSScriptRoot
    $baixado = $null
    # sem os arquivos ao lado, ou rodando de dentro da propria instalacao (= atualizar): baixa do GitHub
    if (-not $Kit -or $Kit -eq $Raiz -or -not (Test-Path (Join-Path $Kit 'app\ponte.mjs'))) {
        $baixado = Join-Path ([IO.Path]::GetTempPath()) ('whatsapp-claude-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Force $baixado | Out-Null
        try {
            Invoke-WebRequest "https://github.com/$Repo/archive/refs/heads/main.zip" -OutFile "$baixado\kit.zip" -UseBasicParsing -ErrorAction Stop
            Expand-Archive "$baixado\kit.zip" $baixado -ErrorAction Stop
        } catch { Falha "Nao consegui baixar do GitHub: $($_.Exception.Message)"; return }
        $Kit = Join-Path $baixado 'whatsapp-claude-main'
    }
    if (-not $Teste) { Parar-Ponte $App }
    New-Item -ItemType Directory -Force $App | Out-Null
    robocopy (Join-Path $Kit 'app') $App /MIR /XD node_modules /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { Falha 'Nao consegui copiar os arquivos. Feche o Claude e rode de novo.'; return }
    Copy-Item (Join-Path $Kit '*.bat'), (Join-Path $Kit '*.ps1'), (Join-Path $Kit 'README.md') $Raiz -Force
    # mensagens, sessao e chaves: so este usuario (e o sistema) abre a pasta
    icacls $Raiz /inheritance:r /grant:r "$([Security.Principal.WindowsIdentity]::GetCurrent().User.Value | ForEach-Object { "*$_" }):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
    if ($baixado) { Remove-Item $baixado -Recurse -Force }

    Passo 'Bibliotecas (1 a 2 minutos)'
    Push-Location $App
    & (Join-Path (Split-Path $node) 'npm.cmd') ci --omit=dev --ignore-scripts --no-audit --no-fund | Out-Host
    $npm = $LASTEXITCODE
    Pop-Location
    if ($npm -ne 0) { Falha 'As bibliotecas nao baixaram. Confira a internet, feche o Claude e rode de novo.'; return }

    Passo 'Configuracao'
    & $node (Join-Path $App 'configurar.mjs') perguntas
    if ($LASTEXITCODE -ne 0) { Falha 'A configuracao nao terminou. Rode de novo.'; return }
    if ($Teste) { Write-Host "`nTeste instalado em $Raiz"; return }

    Passo 'Claude'
    $mcp = Join-Path $App 'mcp.mjs'
    & $node (Join-Path $App 'configurar.mjs') desktop $mcp
    if (Get-Command claude -ErrorAction SilentlyContinue) {
        claude mcp remove --scope user whatsapp 2>&1 | Out-Null
        claude mcp add --scope user whatsapp '--' $node $mcp 2>&1 | Out-Host
    }

    Passo 'Ponte do WhatsApp'
    # conhost --headless: roda sem janela. O atalho na Inicializacao liga a ponte junto com o Windows.
    $atalho = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'WhatsApp Claude.lnk'))
    $atalho.TargetPath = "$env:SystemRoot\System32\conhost.exe"
    $atalho.Arguments = "--headless `"$node`" `"$(Join-Path $App 'vigia.mjs')`""
    $atalho.WorkingDirectory = $App
    $atalho.Save()
    Start-Process $atalho.TargetPath $atalho.Arguments -WorkingDirectory $App -WindowStyle Hidden
    if (Test-Path (Join-Path $Raiz 'sessao\creds.json')) { Write-Host 'WhatsApp ja pareado: a ponte esta reconectando.' }
    else { Write-Host 'Em alguns segundos abre uma pagina com o QR. No celular: WhatsApp > Aparelhos conectados > Conectar aparelho.' }
    Write-Host "`nPronto. Depois de conectar, feche o Claude por completo (icone perto do relogio > Sair), abra de novo e pergunte:" -ForegroundColor Green
    Write-Host '  "quais conversas do WhatsApp estao esperando resposta?"' -ForegroundColor Green
}

function Parar-Ponte($App) {
    # so os processos node desta instalacao
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($App + '\') } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 1
}

Instalar-WhatsAppClaude
