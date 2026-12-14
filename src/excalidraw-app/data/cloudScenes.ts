import {
  decryptData,
  encryptData,
  generateEncryptionKey,
  IV_LENGTH_BYTES,
} from "../../data/encryption";
import { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "../../types";
import { ExcalidrawElement } from "../../element/types";
import {
  getFirebaseProjectId,
  loadFirebaseAuth,
  loadFirebaseStorage,
  loadFirestore,
} from "./firebase";
import { randomId } from "../../random";
import { t } from "../../i18n";
import type { QuerySnapshot } from "@firebase/firestore-types";

const CLOUD_KEY_PREFIX = "excalidraw_cloud_scene_key_";

export type CloudSceneMetadata = {
  id: string;
  name: string;
  ownerUid: string;
  folderId: string | null;
  teamId: string | null;
  publicRead: boolean;
  shareExpiresAt?: number | null;
  members: Record<string, "view" | "edit">;
  updatedAt: number;
  payloadPath: string;
};

export type CloudShareExpiration = "never" | "10m" | "1h" | "1d" | "1w" | "1m";

export const getCloudShareExpiresAt = (
  expiration: CloudShareExpiration,
  now = Date.now(),
) => {
  const durationMs: Partial<Record<CloudShareExpiration, number>> = {
    "10m": 10 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "1d": 24 * 60 * 60 * 1000,
    "1w": 7 * 24 * 60 * 60 * 1000,
    "1m": 30 * 24 * 60 * 60 * 1000,
  };
  const duration = durationMs[expiration];
  return duration ? now + duration : null;
};

export type CloudTeamMetadata = {
  id: string;
  name: string;
  ownerUid: string;
  members: Record<string, "view" | "edit">;
  createdAt: number;
};

export type CloudScenePayload = {
  elements: readonly ExcalidrawElement[];
  files: BinaryFiles;
  appState: Pick<AppState, "name" | "theme" | "viewBackgroundColor">;
};

export type CloudSceneComment = {
  id: string;
  authorUid: string;
  authorName: string;
  text: string;
  createdAt: number;
};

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

export const protectCloudSceneKey = async (key: string, password: string) => {
  if (!password) {
    return key;
  }
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const wrappingKey = await deriveSharePasswordKey(password, salt);
  const encryptedKey = await window.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    wrappingKey,
    new TextEncoder().encode(key),
  );
  return `pw1.${encodeBase64Url(salt)}.${encodeBase64Url(iv)}.${encodeBase64Url(
    new Uint8Array(encryptedKey),
  )}`;
};

export const unlockCloudSceneKey = async (
  protectedKey: string,
  password: string,
) => {
  const match = protectedKey.match(
    /^pw1\.([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)$/,
  );
  if (!match) {
    throw new Error("This password-protected link is invalid.");
  }
  const salt = decodeBase64Url(match[1]);
  const iv = decodeBase64Url(match[2]);
  const encryptedKey = decodeBase64Url(match[3]);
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

const getAuth = async () => {
  const firebase = await loadFirebaseAuth();
  return firebase.auth();
};

const getCloudApiUrl = () => {
  const projectId = getFirebaseProjectId();
  if (!process.env.REACT_APP_CLOUD_API_URL && !projectId) {
    throw new Error(
      "Configure REACT_APP_FIREBASE_CONFIG or REACT_APP_CLOUD_API_URL to use the cloud workspace.",
    );
  }
  return (
    process.env.REACT_APP_CLOUD_API_URL ||
    `https://us-central1-${projectId}.cloudfunctions.net/api`
  ).replace(/\/$/, "");
};

const callCloudApi = async <T>(
  path: string,
  token: string,
  init: RequestInit = {},
): Promise<T> => {
  const response = await fetch(`${getCloudApiUrl()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || `Cloud API returned ${response.status}.`);
  }
  return response.status === 204
    ? (undefined as T)
    : ((await response.json()) as T);
};

export type CloudApiToken = {
  id: string;
  name: string;
  scopes: string[];
  createdAt: number;
  lastUsedAt: number | null;
};

export const listCloudApiTokens = async (): Promise<CloudApiToken[]> => {
  const user = (await getAuth()).currentUser;
  if (!user) {
    throw new Error("Sign in to manage API tokens.");
  }
  const { tokens } = await callCloudApi<{ tokens: CloudApiToken[] }>(
    "/v1/tokens",
    await user.getIdToken(),
  );
  return tokens;
};

export const createCloudApiToken = async (name: string, scopes: string[]) => {
  const user = (await getAuth()).currentUser;
  if (!user) {
    throw new Error("Sign in to create an API token.");
  }
  return callCloudApi<CloudApiToken & { token: string }>(
    "/v1/tokens",
    await user.getIdToken(),
    { method: "POST", body: JSON.stringify({ name, scopes }) },
  );
};

export const revokeCloudApiToken = async (id: string) => {
  const user = (await getAuth()).currentUser;
  if (!user) {
    throw new Error("Sign in to revoke an API token.");
  }
  await callCloudApi<void>(`/v1/tokens/${id}`, await user.getIdToken(), {
    method: "DELETE",
  });
};

export const getCloudUserId = async () =>
  (await getAuth()).currentUser?.uid || null;

const getDatabase = async () => {
  const firebase = await loadFirestore();
  return firebase.firestore();
};

export const subscribeToCloudAuth = async (
  onUser: (user: firebase.default.User | null) => void,
) => {
  const auth = await getAuth();
  return auth.onAuthStateChanged(onUser);
};

export const signInToCloud = async (email: string, password: string) => {
  const auth = await getAuth();
  return auth.signInWithEmailAndPassword(email.trim(), password);
};

export const createCloudAccount = async (email: string, password: string) => {
  const auth = await getAuth();
  return auth.createUserWithEmailAndPassword(email.trim(), password);
};

export const sendCloudPasswordReset = async (email: string) => {
  const auth = await getAuth();
  return auth.sendPasswordResetEmail(email.trim());
};

export const signOutFromCloud = async () => {
  const auth = await getAuth();
  return auth.signOut();
};

export const listCloudTeams = async (uid: string) => {
  const database = await getDatabase();
  const firebase = await loadFirestore();
  const owned = await database
    .collection("teams")
    .where("ownerUid", "==", uid)
    .get();
  const shared = await database
    .collection("teams")
    .where(new firebase.firestore.FieldPath("members", uid), "in", [
      "view",
      "edit",
    ])
    .get();
  const unique = Array.from(
    new Map(
      [...owned.docs, ...shared.docs].map((doc) => [doc.id, doc]),
    ).values(),
  );
  return unique
    .map((doc) => ({ id: doc.id, ...doc.data() } as CloudTeamMetadata))
    .sort((a, b) => a.name.localeCompare(b.name));
};

export const createCloudTeam = async (uid: string, name: string) => {
  const database = await getDatabase();
  const trimmedName = name.trim();
  if (!trimmedName || trimmedName.length > 80) {
    throw new Error("Team names must contain between 1 and 80 characters.");
  }
  const team = await database.collection("teams").add({
    name: trimmedName,
    ownerUid: uid,
    members: {},
    createdAt: Date.now(),
  });
  return { id: team.id, name: trimmedName };
};

export const setCloudTeamMember = async (
  ownerUid: string,
  teamId: string,
  memberUid: string,
  role: "view" | "edit" | null,
) => {
  const database = await getDatabase();
  const teamRef = database.collection("teams").doc(teamId);
  const doc = await teamRef.get();
  if (!doc.exists || doc.data()?.ownerUid !== ownerUid) {
    throw new Error("Only the team owner can manage its members.");
  }
  const members = {
    ...((doc.data()?.members || {}) as CloudTeamMetadata["members"]),
  };
  if (role) {
    members[memberUid] = role;
  } else {
    delete members[memberUid];
  }
  await teamRef.update({ members });
};

export const setCloudSceneTeam = async (
  ownerUid: string,
  sceneId: string,
  teamId: string | null,
) => {
  const database = await getDatabase();
  const sceneRef = database.collection("cloudScenes").doc(sceneId);
  const sceneDoc = await sceneRef.get();
  if (!sceneDoc.exists || sceneDoc.data()?.ownerUid !== ownerUid) {
    throw new Error("Only the scene owner can change its team.");
  }
  if (teamId) {
    const teamDoc = await database.collection("teams").doc(teamId).get();
    if (!teamDoc.exists || teamDoc.data()?.ownerUid !== ownerUid) {
      throw new Error("Choose a team that you own.");
    }
  }
  await sceneRef.update({ teamId, updatedAt: Date.now() });
};

export const getCloudSceneRole = async (
  uid: string | null,
  scene: CloudSceneMetadata,
) => {
  if (!uid) {
    return null;
  }
  if (scene.ownerUid === uid) {
    return "owner" as const;
  }
  const directRole = scene.members?.[uid];
  if (directRole) {
    return directRole;
  }
  if (!scene.teamId) {
    return null;
  }
  const database = await getDatabase();
  const teamDoc = await database.collection("teams").doc(scene.teamId).get();
  if (!teamDoc.exists) {
    return null;
  }
  const team = teamDoc.data() as CloudTeamMetadata;
  return team.ownerUid === uid ? "edit" : team.members?.[uid] || null;
};

export const makeCloudTeamLink = async (ownerUid: string, sceneId: string) => {
  const user = (await getAuth()).currentUser;
  if (!user || user.uid !== ownerUid) {
    throw new Error("Sign in as the scene owner to create a team link.");
  }
  const database = await getDatabase();
  const doc = await database.collection("cloudScenes").doc(sceneId).get();
  if (!doc.exists || !doc.data()?.teamId) {
    throw new Error("Assign this scene to a team before creating a team link.");
  }
  const key = getStoredCloudSceneKey(ownerUid, sceneId);
  if (!key) {
    throw new Error(
      "The decryption key for this scene is missing in this browser.",
    );
  }
  return `${window.location.origin}${window.location.pathname}?view=1#cloud=${sceneId},${key}`;
};

export const listCloudScenes = async (uid: string) => {
  const database = await getDatabase();
  const firebase = await loadFirestore();
  const owned = await database
    .collection("cloudScenes")
    .where("ownerUid", "==", uid)
    .orderBy("updatedAt", "desc")
    .get();
  const shared = await database
    .collection("cloudScenes")
    .where(new firebase.firestore.FieldPath("members", uid), "in", [
      "view",
      "edit",
    ])
    .get();
  const teams = await listCloudTeams(uid);
  const teamSceneSnapshots = await Promise.all(
    teams.map((team) =>
      database.collection("cloudScenes").where("teamId", "==", team.id).get(),
    ),
  );
  const scenes = [
    ...owned.docs,
    ...shared.docs,
    ...teamSceneSnapshots.flatMap((snapshot) => snapshot.docs),
  ];
  const unique = Array.from(
    new Map(scenes.map((doc) => [doc.id, doc])).values(),
  );
  return unique
    .map((doc) => ({ id: doc.id, ...doc.data() } as CloudSceneMetadata))
    .sort((a, b) => b.updatedAt - a.updatedAt);
};

export const subscribeToCloudSceneComments = async (
  uid: string,
  sceneId: string,
  key: string,
  onComments: (comments: CloudSceneComment[]) => void,
  onError: (error: Error) => void,
) => {
  const user = (await getAuth()).currentUser;
  if (!user || user.uid !== uid) {
    throw new Error("Sign in with an authorized account to read comments.");
  }
  const database = await getDatabase();
  return database
    .collection("cloudScenes")
    .doc(sceneId)
    .collection("comments")
    .orderBy("createdAt", "asc")
    .onSnapshot(
      async (snapshot: QuerySnapshot) => {
        try {
          const comments = await Promise.all(
            snapshot.docs.map(async (doc) => {
              const data = doc.data() as {
                iv: string;
                body: string;
                authorUid: string;
                createdAt: number;
              };
              const decrypted = await decryptData(
                base64ToBytes(data.iv),
                base64ToBytes(data.body),
                key,
              );
              const plaintext = new TextDecoder().decode(decrypted);
              let text = plaintext;
              let authorName = "";
              try {
                const encryptedComment = JSON.parse(plaintext);
                if (
                  typeof encryptedComment.text === "string" &&
                  typeof encryptedComment.authorName === "string"
                ) {
                  text = encryptedComment.text;
                  authorName = encryptedComment.authorName;
                }
              } catch {
                // Older comment records encrypted only the comment text.
              }
              return {
                id: doc.id,
                authorUid: data.authorUid,
                authorName: authorName || data.authorUid,
                text,
                createdAt: data.createdAt,
              };
            }),
          );
          onComments(comments);
        } catch (error) {
          onError(error instanceof Error ? error : new Error(String(error)));
        }
      },
      (error: Error) => onError(error),
    );
};

export const createCloudSceneComment = async (
  uid: string,
  authorName: string,
  sceneId: string,
  key: string,
  text: string,
) => {
  const user = (await getAuth()).currentUser;
  if (!user || user.uid !== uid) {
    throw new Error("Sign in with an authorized account to add comments.");
  }
  const trimmedText = text.trim();
  if (!trimmedText || trimmedText.length > 2000) {
    throw new Error("Comments must contain between 1 and 2,000 characters.");
  }
  const { encryptedBuffer, iv } = await encryptData(
    key,
    JSON.stringify({
      text: trimmedText,
      authorName: authorName.slice(0, 120),
    }),
  );
  const database = await getDatabase();
  await database
    .collection("cloudScenes")
    .doc(sceneId)
    .collection("comments")
    .add({
      authorUid: uid,
      body: bytesToBase64(new Uint8Array(encryptedBuffer)),
      iv: bytesToBase64(iv),
      createdAt: Date.now(),
    });
};

export const listCloudFolders = async (uid: string) => {
  const database = await getDatabase();
  const snapshot = await database
    .collection("users")
    .doc(uid)
    .collection("folders")
    .orderBy("name")
    .get();
  return snapshot.docs.map((doc) => ({
    id: doc.id,
    name: doc.data().name as string,
  }));
};

export const createCloudFolder = async (uid: string, name: string) => {
  const database = await getDatabase();
  const trimmedName = name.trim();
  if (!trimmedName) {
    throw new Error("Enter a name for the folder.");
  }
  const folders = database.collection("users").doc(uid).collection("folders");
  const duplicate = await folders
    .where("name", "==", trimmedName)
    .limit(1)
    .get();
  if (!duplicate.empty) {
    throw new Error("A folder with that name already exists.");
  }
  const folder = await folders.add({
    name: trimmedName,
    createdAt: Date.now(),
  });
  return { id: folder.id, name: trimmedName };
};

export const deleteCloudScene = async (uid: string, sceneId: string) => {
  const database = await getDatabase();
  const firebase = await loadFirebaseStorage();
  const sceneRef = database.collection("cloudScenes").doc(sceneId);
  const doc = await sceneRef.get();
  if (!doc.exists || doc.data()?.ownerUid !== uid) {
    throw new Error("You do not have permission to delete this scene.");
  }
  const scene = doc.data() as CloudSceneMetadata;
  await firebase.storage().ref(scene.payloadPath).delete();
  await sceneRef.delete();
  localStorage.removeItem(`${CLOUD_KEY_PREFIX}${uid}_${sceneId}`);
};

export const setCloudSceneMember = async (
  ownerUid: string,
  sceneId: string,
  memberUid: string,
  role: "view" | "edit" | null,
) => {
  const database = await getDatabase();
  const sceneRef = database.collection("cloudScenes").doc(sceneId);
  const doc = await sceneRef.get();
  if (!doc.exists || doc.data()?.ownerUid !== ownerUid) {
    throw new Error("Only the scene owner can change access.");
  }
  const members = {
    ...((doc.data()?.members || {}) as CloudSceneMetadata["members"]),
  };
  if (role) {
    members[memberUid] = role;
  } else {
    delete members[memberUid];
  }
  await sceneRef.update({ members, updatedAt: Date.now() });
};

export const createCloudScene = async (
  user: { uid: string },
  name: string,
  folderId: string | null,
  teamId: string | null,
  api: ExcalidrawImperativeAPI,
) => {
  const database = await getDatabase();
  const firebase = await loadFirebaseStorage();
  const id = randomId();
  const key = await generateEncryptionKey();
  const appState = api.getAppState();
  const payload: CloudScenePayload = {
    elements: api.getSceneElementsIncludingDeleted(),
    files: api.getFiles(),
    appState: {
      name: appState.name,
      theme: appState.theme,
      viewBackgroundColor: appState.viewBackgroundColor,
    },
  };
  const { encryptedBuffer, iv } = await encryptData(
    key,
    JSON.stringify(payload),
  );
  const bytes = new Uint8Array(IV_LENGTH_BYTES + encryptedBuffer.byteLength);
  bytes.set(iv, 0);
  bytes.set(new Uint8Array(encryptedBuffer), IV_LENGTH_BYTES);
  const payloadPath = `users/${user.uid}/cloud-scenes/${id}`;
  const sceneRef = database.collection("cloudScenes").doc(id);

  await sceneRef.set({
    name: name.trim(),
    ownerUid: user.uid,
    folderId,
    teamId,
    publicRead: false,
    members: {},
    updatedAt: Date.now(),
    payloadPath,
  });
  try {
    await firebase
      .storage()
      .ref(payloadPath)
      .put(bytes, { contentType: "application/octet-stream" });
    localStorage.setItem(`${CLOUD_KEY_PREFIX}${user.uid}_${id}`, key);
  } catch (error) {
    await sceneRef.delete();
    throw error;
  }
  return { id, key, ownerUid: user.uid, name: name.trim(), folderId };
};

export const loadCloudScene = async (
  id: string,
  key: string,
  fromShareLink = false,
) => {
  const database = await getDatabase();
  const firebase = await loadFirebaseStorage();
  let doc;
  try {
    doc = await database.collection("cloudScenes").doc(id).get();
  } catch (error) {
    if (
      fromShareLink &&
      (error as { code?: string })?.code?.includes("permission-denied")
    ) {
      throw new Error(t("cloudWorkspace.shareExpired"));
    }
    throw error;
  }
  if (!doc.exists) {
    throw new Error("This cloud scene does not exist or is no longer shared.");
  }
  const metadata = { id: doc.id, ...doc.data() } as CloudSceneMetadata;
  if (
    fromShareLink &&
    metadata.publicRead &&
    metadata.shareExpiresAt != null &&
    metadata.shareExpiresAt <= Date.now()
  ) {
    throw new Error(t("cloudWorkspace.shareExpired"));
  }
  const url = await firebase
    .storage()
    .ref(metadata.payloadPath)
    .getDownloadURL();
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Could not download the encrypted cloud scene.");
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length <= IV_LENGTH_BYTES) {
    throw new Error("The cloud scene data is incomplete.");
  }
  const iv = bytes.slice(0, IV_LENGTH_BYTES);
  const ciphertext = bytes.slice(IV_LENGTH_BYTES);
  const decrypted = await decryptData(iv, ciphertext, key);
  const payload = JSON.parse(
    new TextDecoder().decode(decrypted),
  ) as CloudScenePayload;
  return { metadata, payload };
};

export const getStoredCloudSceneKey = (uid: string, sceneId: string) =>
  localStorage.getItem(`${CLOUD_KEY_PREFIX}${uid}_${sceneId}`);

export const storeCloudSceneKey = (uid: string, sceneId: string, key: string) =>
  localStorage.setItem(`${CLOUD_KEY_PREFIX}${uid}_${sceneId}`, key);

export const makeCloudReadOnlyLink = async (
  sceneId: string,
  password = "",
  shareExpiresAt?: number | null,
) => {
  const database = await getDatabase();
  const user = (await getAuth()).currentUser;
  if (!user) {
    throw new Error("Sign in to create a cloud share link.");
  }
  const sceneRef = database.collection("cloudScenes").doc(sceneId);
  const key = getStoredCloudSceneKey(user.uid, sceneId);
  if (!key) {
    throw new Error(
      "The decryption key for this scene is missing in this browser.",
    );
  }
  const linkKey = await protectCloudSceneKey(key, password);
  const updates: {
    publicRead: boolean;
    updatedAt: number;
    shareExpiresAt?: number | null;
  } = {
    publicRead: true,
    updatedAt: Date.now(),
  };
  if (shareExpiresAt !== undefined) {
    updates.shareExpiresAt = shareExpiresAt;
  }
  await sceneRef.update(updates);
  return `${window.location.origin}${window.location.pathname}?view=1#cloud=${sceneId},${linkKey}`;
};

export const makeCloudMemberLink = async (
  sceneId: string,
  memberUid: string,
) => {
  const user = (await getAuth()).currentUser;
  if (!user) {
    throw new Error("Sign in to create a member link.");
  }
  const database = await getDatabase();
  const doc = await database.collection("cloudScenes").doc(sceneId).get();
  if (!doc.exists || doc.data()?.ownerUid !== user.uid) {
    throw new Error("Only the scene owner can create member links.");
  }
  const metadata = doc.data() as CloudSceneMetadata;
  if (!metadata.members?.[memberUid]) {
    throw new Error("Grant this user access before creating a member link.");
  }
  const key = getStoredCloudSceneKey(user.uid, sceneId);
  if (!key) {
    throw new Error(
      "The decryption key for this scene is missing in this browser.",
    );
  }
  const viewQuery = metadata.members[memberUid] === "view" ? "?view=1" : "";
  return `${window.location.origin}${window.location.pathname}${viewQuery}#cloud=${sceneId},${key}`;
};

export const makeCloudScenePrivate = async (
  sceneId: string,
  ownerUid: string,
) => {
  const database = await getDatabase();
  const sceneRef = database.collection("cloudScenes").doc(sceneId);
  const doc = await sceneRef.get();
  if (!doc.exists || doc.data()?.ownerUid !== ownerUid) {
    throw new Error("Only the scene owner can disable public access.");
  }
  await sceneRef.update({
    publicRead: false,
    shareExpiresAt: null,
    updatedAt: Date.now(),
  });
};

export const saveCloudSceneChanges = async (
  sceneId: string,
  key: string,
  payload: CloudScenePayload,
) => {
  const database = await getDatabase();
  const firebase = await loadFirebaseStorage();
  const { encryptedBuffer, iv } = await encryptData(
    key,
    JSON.stringify(payload),
  );
  const bytes = new Uint8Array(IV_LENGTH_BYTES + encryptedBuffer.byteLength);
  bytes.set(iv, 0);
  bytes.set(new Uint8Array(encryptedBuffer), IV_LENGTH_BYTES);
  const sceneRef = database.collection("cloudScenes").doc(sceneId);
  const doc = await sceneRef.get();
  if (!doc.exists) {
    throw new Error("This cloud scene is no longer available.");
  }
  const scene = doc.data() as CloudSceneMetadata;
  await firebase
    .storage()
    .ref(scene.payloadPath)
    .put(bytes, { contentType: "application/octet-stream" });
  await sceneRef.update({ updatedAt: Date.now() });
};

export const autoSaveCloudScene = async (
  uid: string,
  sceneId: string,
  payload: CloudScenePayload,
) => {
  const user = (await getAuth()).currentUser;
  if (!user || user.uid !== uid) {
    return false;
  }
  const key = getStoredCloudSceneKey(uid, sceneId);
  if (!key) {
    return false;
  }
  const database = await getDatabase();
  const doc = await database.collection("cloudScenes").doc(sceneId).get();
  if (!doc.exists) {
    return false;
  }
  const metadata = doc.data() as CloudSceneMetadata;
  const role = await getCloudSceneRole(uid, metadata);
  if (role !== "owner" && role !== "edit") {
    return false;
  }
  await saveCloudSceneChanges(sceneId, key, payload);
  return true;
};

export const updateCloudSceneFromCanvas = async (
  uid: string,
  sceneId: string,
  api: ExcalidrawImperativeAPI,
) => {
  const key = getStoredCloudSceneKey(uid, sceneId);
  if (!key) {
    throw new Error(
      "The decryption key for this scene is missing in this browser.",
    );
  }
  const appState = api.getAppState();
  await saveCloudSceneChanges(sceneId, key, {
    elements: api.getSceneElementsIncludingDeleted(),
    files: api.getFiles(),
    appState: {
      name: appState.name,
      theme: appState.theme,
      viewBackgroundColor: appState.viewBackgroundColor,
    },
  });
};

export const loadCloudSceneIntoCanvas = async (
  api: ExcalidrawImperativeAPI,
  id: string,
  key: string,
  readOnly = false,
) => {
  const { metadata, payload } = await loadCloudScene(id, key);
  api.resetScene();
  if (payload.files.length) {
    api.addFiles(Object.values(payload.files));
  }
  api.updateScene({
    elements: payload.elements,
    appState: {
      ...payload.appState,
      viewModeEnabled: readOnly,
      selectedElementIds: {},
    },
  });
  api.scrollToContent(payload.elements);
  return metadata;
};
