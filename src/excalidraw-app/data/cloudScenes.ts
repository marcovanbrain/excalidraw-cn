import {
  decryptData,
  encryptData,
  generateEncryptionKey,
  IV_LENGTH_BYTES,
} from "../../data/encryption";
import { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "../../types";
import { ExcalidrawElement } from "../../element/types";
import {
  loadFirebaseAuth,
  loadFirebaseStorage,
  loadFirestore,
} from "./firebase";
import { randomId } from "../../random";

const CLOUD_KEY_PREFIX = "excalidraw_cloud_scene_key_";

export type CloudSceneMetadata = {
  id: string;
  name: string;
  ownerUid: string;
  folderId: string | null;
  publicRead: boolean;
  members: Record<string, "view" | "edit">;
  updatedAt: number;
  payloadPath: string;
};

export type CloudScenePayload = {
  elements: readonly ExcalidrawElement[];
  files: BinaryFiles;
  appState: Pick<AppState, "name" | "theme" | "viewBackgroundColor">;
};

const getAuth = async () => {
  const firebase = await loadFirebaseAuth();
  return firebase.auth();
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

export const listCloudScenes = async (uid: string) => {
  const database = await getDatabase();
  const snapshot = await database
    .collection("cloudScenes")
    .where("ownerUid", "==", uid)
    .orderBy("updatedAt", "desc")
    .get();
  return snapshot.docs.map(
    (doc) => ({ id: doc.id, ...doc.data() } as CloudSceneMetadata),
  );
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

export const loadCloudScene = async (id: string, key: string) => {
  const database = await getDatabase();
  const firebase = await loadFirebaseStorage();
  const doc = await database.collection("cloudScenes").doc(id).get();
  if (!doc.exists) {
    throw new Error("This cloud scene does not exist or is no longer shared.");
  }
  const metadata = { id: doc.id, ...doc.data() } as CloudSceneMetadata;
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

export const makeCloudReadOnlyLink = async (sceneId: string) => {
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
  await sceneRef.update({ publicRead: true, updatedAt: Date.now() });
  return `${window.location.origin}${window.location.pathname}?view=1#cloud=${sceneId},${key}`;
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
  await sceneRef.update({ publicRead: false, updatedAt: Date.now() });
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
  if (metadata.ownerUid !== uid && metadata.members?.[uid] !== "edit") {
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
