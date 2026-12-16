# Excalidraw CN REST API

Deploy with the Firebase CLI from this directory, replacing `YOUR_FIREBASE_PROJECT_ID` with a project you own:

```powershell
firebase deploy --only functions:api --project YOUR_FIREBASE_PROJECT_ID
```

The default URL is `https://us-central1-YOUR_FIREBASE_PROJECT_ID.cloudfunctions.net/api`. Set `REACT_APP_CLOUD_API_URL` when building the web app if the function is hosted under a different project or region. Do not deploy these functions to the upstream `excalidraw-room-persistence` project.

## Authentication

The authenticated Cloud workspace creates API tokens at `POST /v1/tokens` using a Firebase ID token. Tokens are shown once, stored by SHA-256 hash, and may be listed or revoked by their owner. Use `scenes:read` and `scenes:write` scopes; grant write access only to clients that need to modify scenes.

## Endpoints

- `POST /v1/tokens` — JSON `{ "name": "My MCP", "scopes": ["scenes:read"] }`.
- `GET /v1/tokens` — list the signed-in user's token metadata.
- `DELETE /v1/tokens/{tokenHash}` — revoke an owned token.
- `GET /v1/scenes` — list owned and directly shared scene metadata.
- `GET /v1/scenes/{sceneId}` — return scene metadata and `encryptedPayload` (base64).
- `PUT /v1/scenes/{sceneId}` — replace the encrypted payload with JSON `{ "encryptedPayload": "..." }`.

All API-token requests use `Authorization: Bearer excn_…`. Scene payloads retain the app's format: 12-byte AES-GCM IV followed by ciphertext, encoded as base64 by REST. The server only receives ciphertext. Scene keys remain in link fragments or local MCP configuration. Payload upload limit is 10 MB. Writes require a write-scoped token and owner/editor access to the scene.
