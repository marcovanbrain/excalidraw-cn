param(
  [Parameter(Mandatory = $false)]
  [string]$ProjectId = "excalidraw-cn-3d7cf"
)

$ErrorActionPreference = "Stop"

if ($ProjectId -eq "excalidraw-room-persistence") {
  throw "Esse ID pertence ao projeto upstream do Excalidraw. Informe um projeto Firebase que você controla."
}

if ($ProjectId -notmatch '^[a-z][a-z0-9-]{4,28}[a-z0-9]$') {
  throw "ID inválido. Confira o ID do projeto no Firebase Console e tente novamente."
}

if (-not (Get-Command firebase -ErrorAction SilentlyContinue)) {
  throw "Firebase CLI não encontrado. Instale com: npm install -g firebase-tools"
}

Push-Location $PSScriptRoot
try {
  firebase deploy --only firestore:rules,storage --project $ProjectId
  if ($LASTEXITCODE -ne 0) {
    throw "A publicação das regras do Firestore/Storage falhou."
  }

  $env:FUNCTIONS_DISCOVERY_TIMEOUT = "60"
  firebase deploy --only functions:api --project $ProjectId --non-interactive
  $functionExitCode = $LASTEXITCODE

  if ($functionExitCode -ne 0) {
    firebase functions:artifacts:setpolicy --days 1 --location us-central1 --project $ProjectId --non-interactive --force
    if ($LASTEXITCODE -eq 0) {
      firebase deploy --only functions:api --project $ProjectId --non-interactive
      $functionExitCode = $LASTEXITCODE
    }
  }

  if ($functionExitCode -ne 0) {
    throw "A publicação da API Firebase falhou."
  }
}
finally {
  Pop-Location
}
