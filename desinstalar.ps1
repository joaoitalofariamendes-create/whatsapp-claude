# Para a ponte e tira o conector do Claude. As mensagens guardadas so sao apagadas se voce confirmar.
$Raiz = Join-Path $HOME '.whatsapp-claude'
$App = Join-Path $Raiz 'app'
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($App + '\') } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Remove-Item (Join-Path ([Environment]::GetFolderPath('Startup')) 'WhatsApp Claude.lnk') -ErrorAction SilentlyContinue
if (Test-Path "$App\configurar.mjs") { node "$App\configurar.mjs" desktop-remover }
if (Get-Command claude -ErrorAction SilentlyContinue) { claude mcp remove --scope user whatsapp 2>&1 | Out-Host }
Write-Host "`nConector removido. No celular, tire tambem o aparelho em WhatsApp > Aparelhos conectados."
if ((Read-Host "Apagar de vez as mensagens, chaves e configuracao em $Raiz ? Digite APAGAR para confirmar") -ceq 'APAGAR') {
    Set-Location $HOME
    Remove-Item $Raiz -Recurse -Force
    Write-Host 'Apagado.'
} else { Write-Host "Mantido em $Raiz" }
