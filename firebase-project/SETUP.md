# Configurar o Firebase do Excalidraw CN

O `.firebaserc` aponta para `excalidraw-cn-3d7cf`, o projeto próprio informado para este sistema. O script também bloqueia publicação acidental no projeto Firebase do Excalidraw oficial.

## 1. Criar ou selecionar um projeto próprio

No [Firebase Console](https://console.firebase.google.com/), crie um projeto ou adicione Firebase a um projeto Google Cloud que você controla. Ative o Cloud Firestore e o Cloud Storage. Em **Configurações do projeto > Geral**, adicione um app Web e copie a configuração exibida.

## 2. Publicar as regras e a API

Instale e autentique o Firebase CLI (`npm install -g firebase-tools` e `firebase login`). Abra o PowerShell na pasta `firebase-project` e execute:

```powershell
.\deploy.ps1
```

O script publica as regras do Firestore/Storage e a função `api` no ID configurado. Também é possível passar outro ID diretamente:

```powershell
.\deploy.ps1 -ProjectId "SEU_ID_DO_PROJETO"
```

A publicação de Cloud Functions exige que o projeto tenha o plano Blaze/billing habilitado e permissões adequadas. O uso pode gerar cobranças; confira os preços e limites do Firebase antes de habilitar.

## 3. Publicar a colaboração ao vivo

O servidor oficial de colaboração não aceita conexões vindas do domínio personalizado. Este projeto inclui um servidor Socket.IO próprio para salas criptografadas, preparado para o Cloud Run. Instale o Google Cloud CLI, autentique com `gcloud auth login` e confirme que o billing e as APIs do Cloud Run e Cloud Build estão habilitados no projeto. Depois, execute no PowerShell:

```powershell
.\deploy-collab.ps1
```

Por padrão, o serviço é publicado em `southamerica-east1` e permite acesso público para que convidados entrem sem conta; os dados das cenas continuam criptografados no navegador. O serviço usa uma instância máxima para manter o estado das salas Socket.IO e afinidade de sessão para conexões longas. O Cloud Run/Cloud Build pode gerar cobranças. Após a publicação, copie a URL exibida para `REACT_APP_WS_SERVER_URL` no `.env.production` e nas variáveis de produção da Vercel e publique novamente o frontend.

## 4. Conectar o site ao projeto

Configure `REACT_APP_FIREBASE_CONFIG` com o JSON do app Web antes de compilar o site. Para produção, atualize essa variável no provedor de hospedagem (por exemplo, Vercel) e faça um novo deploy. A API usa por padrão `https://us-central1-SEU_ID_DO_PROJETO.cloudfunctions.net/api`; se usar outra região, configure `REACT_APP_CLOUD_API_URL`.

Não compartilhe chaves de conta de serviço. A configuração do app Web não substitui credenciais administrativas e deve corresponder ao projeto em que as regras e a API foram publicados.
