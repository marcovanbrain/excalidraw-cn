import { webcrypto } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/server";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import * as z from "zod/v4";

const API_URL = process.env.EXCALIDRAW_API_URL;
const API_TOKEN = process.env.EXCALIDRAW_API_TOKEN;
const SCENE_KEYS = JSON.parse(process.env.EXCALIDRAW_SCENE_KEYS || "{}");

if (!API_URL || !API_TOKEN) {
  throw new Error(
    "Set EXCALIDRAW_API_URL and EXCALIDRAW_API_TOKEN before starting the Excalidraw MCP server.",
  );
}

const apiRequest = async (path, init = {}) => {
  const response = await fetch(`${API_URL.replace(/\/$/, "")}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${API_TOKEN}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  const body =
    response.status === 204 ? null : await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(
      body?.error || `Excalidraw API returned ${response.status}.`,
    );
  }
  return body;
};

const unlockShareKey = async (wrappedKey, password) => {
  const match = wrappedKey.match(
    /^pw1\.([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)$/,
  );
  if (!match) {
    throw new Error("The supplied scene key has an invalid format.");
  }
  if (!password) {
    throw new Error("This share link requires scenePassword.");
  }
  const salt = Buffer.from(match[1], "base64url");
  const iv = Buffer.from(match[2], "base64url");
  const encryptedKey = Buffer.from(match[3], "base64url");
  if (salt.length !== 16 || iv.length !== 12) {
    throw new Error("The protected scene key is invalid.");
  }
  const material = await webcrypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const wrappingKey = await webcrypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 250000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const key = await webcrypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    wrappingKey,
    encryptedKey,
  );
  return new TextDecoder().decode(key);
};

const keyFor = async (sceneId, suppliedKey, password) => {
  const key = suppliedKey || SCENE_KEYS[sceneId];
  if (!key) {
    throw new Error(
      `No decryption key configured for scene ${sceneId}. Add it to EXCALIDRAW_SCENE_KEYS or supply sceneKey.`,
    );
  }
  return key.startsWith("pw1.") ? unlockShareKey(key, password) : key;
};

const decryptPayload = async (encoded, keyValue) => {
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length <= 12) {
    throw new Error("Encrypted scene payload is incomplete.");
  }
  const key = await webcrypto.subtle.importKey(
    "jwk",
    {
      alg: "A128GCM",
      ext: true,
      k: keyValue,
      key_ops: ["encrypt", "decrypt"],
      kty: "oct",
    },
    { name: "AES-GCM", length: 128 },
    false,
    ["decrypt"],
  );
  const plaintext = await webcrypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.subarray(0, 12) },
    key,
    bytes.subarray(12),
  );
  return JSON.parse(new TextDecoder().decode(plaintext));
};

const encryptPayload = async (payload, keyValue) => {
  const key = await webcrypto.subtle.importKey(
    "jwk",
    {
      alg: "A128GCM",
      ext: true,
      k: keyValue,
      key_ops: ["encrypt", "decrypt"],
      kty: "oct",
    },
    { name: "AES-GCM", length: 128 },
    false,
    ["encrypt"],
  );
  const iv = webcrypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await webcrypto.subtle.encrypt(
      { name: "AES-GCM", iv },
      key,
      new TextEncoder().encode(JSON.stringify(payload)),
    ),
  );
  return Buffer.concat([Buffer.from(iv), Buffer.from(ciphertext)]).toString(
    "base64",
  );
};

const server = new McpServer({ name: "excalidraw-cn", version: "1.0.0" });

server.registerTool(
  "list_scenes",
  {
    description: "List cloud scenes available to this Excalidraw API token.",
  },
  async () => {
    const { scenes } = await apiRequest("/v1/scenes");
    return {
      content: [{ type: "text", text: JSON.stringify(scenes, null, 2) }],
    };
  },
);

server.registerTool(
  "read_scene",
  {
    description:
      "Read and decrypt an Excalidraw scene as editable scene JSON. A scene key can be supplied from its cloud share link fragment.",
    inputSchema: z.object({
      sceneId: z.string().describe("Cloud scene identifier"),
      sceneKey: z
        .string()
        .optional()
        .describe("Optional AES key from the share link fragment"),
      scenePassword: z
        .string()
        .optional()
        .describe("Password for a password-protected share link"),
    }),
  },
  async ({ sceneId, sceneKey, scenePassword }) => {
    const response = await apiRequest(
      `/v1/scenes/${encodeURIComponent(sceneId)}`,
    );
    const payload = await decryptPayload(
      response.encryptedPayload,
      await keyFor(sceneId, sceneKey, scenePassword),
    );
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify({ scene: response.scene, payload }, null, 2),
        },
      ],
    };
  },
);

server.registerTool(
  "update_scene",
  {
    description:
      "Replace the encrypted contents of a cloud scene. Supply a complete Excalidraw cloud payload with elements, files, and appState.",
    inputSchema: z.object({
      sceneId: z.string().describe("Cloud scene identifier"),
      sceneKey: z
        .string()
        .optional()
        .describe("Optional AES key from the share link fragment"),
      scenePassword: z
        .string()
        .optional()
        .describe("Password for a password-protected share link"),
      payload: z
        .record(z.string(), z.unknown())
        .describe(
          "Complete cloud scene payload: elements, files, and appState",
        ),
    }),
  },
  async ({ sceneId, sceneKey, scenePassword, payload }) => {
    const encryptedPayload = await encryptPayload(
      payload,
      await keyFor(sceneId, sceneKey, scenePassword),
    );
    const result = await apiRequest(
      `/v1/scenes/${encodeURIComponent(sceneId)}`,
      {
        method: "PUT",
        body: JSON.stringify({ encryptedPayload }),
      },
    );
    return { content: [{ type: "text", text: JSON.stringify(result.scene) }] };
  },
);

await server.connect(new StdioServerTransport());
