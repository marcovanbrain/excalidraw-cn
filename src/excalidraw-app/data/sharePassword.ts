const bytesToBase64 = (bytes: Uint8Array) => {
  let binary = "";
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
  return window.btoa(binary);
};

const base64ToBytes = (value: string) =>
  Uint8Array.from(window.atob(value), (character) => character.charCodeAt(0));

const encodeBase64Url = (bytes: Uint8Array) =>
  bytesToBase64(bytes)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const decodeBase64Url = (value: string) => {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  return base64ToBytes(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
};

const deriveSharePasswordKey = async (password: string, salt: Uint8Array) => {
  const material = await window.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return window.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 250000, hash: "SHA-256" },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
};

export const protectShareKey = async (
  key: string,
  password: string,
  expiresAt: number | null = null,
) => {
  if (!password && !expiresAt) {
    return key;
  }
  if (!password) {
    return `exp1.${Math.floor(expiresAt!)}.${key}`;
  }
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const wrappingKey = await deriveSharePasswordKey(password, salt);
  const encryptedKey = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    wrappingKey,
    new TextEncoder().encode(key),
  );
  const prefix = expiresAt ? `pw2.${Math.floor(expiresAt)}.` : "pw1.";
  return `${prefix}${encodeBase64Url(salt)}.${encodeBase64Url(
    iv,
  )}.${encodeBase64Url(new Uint8Array(encryptedKey))}`;
};

const assertNotExpired = (expiresAt: string) => {
  if (!/^\d+$/.test(expiresAt) || Number(expiresAt) <= Date.now()) {
    throw new Error("SHARE_LINK_EXPIRED");
  }
};

export const unlockShareKey = async (
  protectedKey: string,
  password: string,
) => {
  const expiringKey = protectedKey.match(/^exp1\.(\d+)\.([a-zA-Z0-9_-]+)$/);
  if (expiringKey) {
    assertNotExpired(expiringKey[1]);
    return expiringKey[2];
  }
  const expiringProtectedKey = protectedKey.match(
    /^pw2\.(\d+)\.([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)$/,
  );
  const match = protectedKey.match(
    /^pw1\.([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)$/,
  );
  if (!match && !expiringProtectedKey) {
    throw new Error("This password-protected link is invalid.");
  }
  if (expiringProtectedKey) {
    assertNotExpired(expiringProtectedKey[1]);
  }
  const parts = expiringProtectedKey || match!;
  const offset = expiringProtectedKey ? 1 : 0;
  const salt = decodeBase64Url(parts[1 + offset]);
  const iv = decodeBase64Url(parts[2 + offset]);
  const encryptedKey = decodeBase64Url(parts[3 + offset]);
  if (salt.length !== 16 || iv.length !== 12) {
    throw new Error("This password-protected link is invalid.");
  }
  const wrappingKey = await deriveSharePasswordKey(password, salt);
  const key = await window.crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    wrappingKey,
    encryptedKey,
  );
  return new TextDecoder().decode(key);
};

export const isPasswordProtectedShareKey = (key: string) =>
  key.startsWith("pw1.") || key.startsWith("pw2.");
