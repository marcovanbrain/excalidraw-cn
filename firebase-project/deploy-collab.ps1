param(
  [string]$ProjectId = "excalidraw-cn-3d7cf",
  [string]$Region = "southamerica-east1",
  [string]$AllowedOrigin = "https://excalidraw.maosdigital.com.br"
)

$ErrorActionPreference = "Stop"

if (-not (Get-Command gcloud -ErrorAction SilentlyContinue)) {
  throw "Google Cloud CLI não encontrado. Instale o Google Cloud CLI e autentique com gcloud auth login antes de publicar."
}

Push-Location (Join-Path $PSScriptRoot "collab-server")
try {
  gcloud run deploy excalidraw-cn-collab `
    --source . `
    --project $ProjectId `
    --region $Region `
    --allow-unauthenticated `
    --port 8080 `
    --memory 512Mi `
    --cpu 1 `
    --concurrency 1000 `
    --max 1 `
    --timeout 3600 `
    --session-affinity `
    --set-env-vars "CORS_ORIGIN=$AllowedOrigin,NODE_ENV=production"

  if ($LASTEXITCODE -ne 0) {
    throw "A publicação do servidor de colaboração no Cloud Run falhou."
  }

  $serviceUrl = gcloud run services describe excalidraw-cn-collab `
    --project $ProjectId `
    --region $Region `
    --format "value(status.url)"

  if ($LASTEXITCODE -ne 0 -or -not $serviceUrl) {
    throw "O serviço foi publicado, mas não foi possível descobrir a URL."
  }

  Write-Host "Servidor de colaboração publicado: $serviceUrl"
  Write-Host "Configure REACT_APP_WS_SERVER_URL com essa URL no .env.production e na Vercel, depois gere um novo deploy do site."
}
finally {
  Pop-Location
}
