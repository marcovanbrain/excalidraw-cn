# Excalidraw CN MCP server

This local MCP server lets compatible AI clients list, read, and update encrypted cloud scenes. The MCP process decrypts scene contents locally; Firebase stores only ciphertext. Use an API token with `scenes:read` and `scenes:write` scopes for editing, or create a read-only token if you only need `list_scenes` and `read_scene`.

## Setup

1. Deploy the Firebase API using the [project setup](../firebase-project/SETUP.md) and install this server's dependencies with `npm ci` in this directory.
2. Create an API token in **Cloud workspace → REST API and MCP access**.
3. For a protected scene, copy the key segment from its cloud link (`#cloud=<sceneId>,<key>`) and provide both `sceneKey` and `scenePassword` to the MCP read/update tools. Alternatively, configure an unlocked scene key in `EXCALIDRAW_SCENE_KEYS`. Keep keys and passwords private.
4. Configure the MCP process with `EXCALIDRAW_API_URL`, `EXCALIDRAW_API_TOKEN`, and `EXCALIDRAW_SCENE_KEYS` (a JSON object mapping scene IDs to keys), then launch `node index.js` from this directory.

Use the API base URL from the Firebase deployment for this checkout. For a deployment in `us-central1`, the default form is `https://us-central1-<firebase-project-id>.cloudfunctions.net/api`. Use the project ID in `firebase-project/.firebaserc` or the URL printed by your deployment. If the web app sets `REACT_APP_CLOUD_API_URL`, use that same base URL for `EXCALIDRAW_API_URL`.

## Tools

- `list_scenes`: lists scene names and IDs allowed by the API token.
- `read_scene`: decrypts a scene locally and returns its editable JSON payload. For a password-protected link, pass the wrapped fragment as `sceneKey` and its password as `scenePassword`.
- `update_scene`: encrypts a complete payload locally before uploading it. The API token must have write scope and the account must have edit access. It accepts the same wrapped key/password pair.

Scene keys never travel to the REST API. Do not paste them into untrusted AI services; MCP clients may send tool results to their configured model.
