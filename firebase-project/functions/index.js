const crypto = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");
const { getStorage } = require("firebase-admin/storage");
const { onRequest } = require("firebase-functions/v2/https");

initializeApp();

const db = getFirestore();
const allowedScopes = ["scenes:read", "scenes:write"];
const tokenPrefix = "excn_";
const maxPayloadBytes = 10 * 1024 * 1024;

const send = (res, status, body) => res.status(status).json(body);
const tokenHash = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");

function configureCors(req, res) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
  res.set("Access-Control-Max-Age", "3600");
}

function bearer(req) {
  const value = req.get("authorization") || "";
  return value.startsWith("Bearer ") ? value.slice(7).trim() : "";
}

async function requireFirebaseUser(req) {
  const token = bearer(req);
  if (!token || token.startsWith(tokenPrefix)) {
    return null;
  }
  try {
    return await getAuth().verifyIdToken(token);
  } catch (_error) {
    return null;
  }
}

async function requireApiToken(req, scope) {
  const token = bearer(req);
  if (!token.startsWith(tokenPrefix)) {
    return null;
  }
  const hash = tokenHash(token);
  const ref = db.collection("apiTokens").doc(hash);
  const snapshot = await ref.get();
  if (!snapshot.exists || !snapshot.data().scopes.includes(scope)) {
    return null;
  }
  await ref.update({ lastUsedAt: Date.now() });
  return { ...snapshot.data(), hash };
}

async function sceneAccess(sceneId, uid) {
  const ref = db.collection("cloudScenes").doc(sceneId);
  const snapshot = await ref.get();
  if (!snapshot.exists) {
    return null;
  }
  const scene = snapshot.data();
  if (scene.ownerUid === uid) {
    return { scene, role: "owner" };
  }
  if (["view", "edit"].includes(scene.members?.[uid])) {
    return { scene, role: scene.members[uid] };
  }
  if (scene.teamId) {
    const team = await db.collection("teams").doc(scene.teamId).get();
    const role =
      team.exists && team.data().ownerUid === uid
        ? "edit"
        : team.exists && team.data().members?.[uid];
    if (["view", "edit"].includes(role)) {
      return { scene, role };
    }
  }
  return null;
}

exports.api = onRequest(
  { region: "us-central1", maxInstances: 10, cors: false },
  async (req, res) => {
    configureCors(req, res);
    if (req.method === "OPTIONS") {
      return res.status(204).send("");
    }

    const path = req.path.replace(/\/+$/, "") || "/";
    try {
      if (path === "/v1/tokens" && req.method === "POST") {
        const user = await requireFirebaseUser(req);
        if (!user) {
          return send(res, 401, { error: "Sign in to create an API token." });
        }
        const name = String(req.body?.name || "")
          .trim()
          .slice(0, 80);
        const scopes = Array.isArray(req.body?.scopes)
          ? [
              ...new Set(
                req.body.scopes.filter((scope) =>
                  allowedScopes.includes(scope),
                ),
              ),
            ]
          : [];
        if (!name || !scopes.length) {
          return send(res, 400, {
            error: "A name and at least one valid scope are required.",
          });
        }
        const token = `${tokenPrefix}${crypto
          .randomBytes(32)
          .toString("base64url")}`;
        const hash = tokenHash(token);
        const metadata = {
          ownerUid: user.uid,
          name,
          scopes,
          createdAt: Date.now(),
          lastUsedAt: null,
        };
        await db.collection("apiTokens").doc(hash).set(metadata);
        return send(res, 201, { id: hash, token, ...metadata });
      }

      if (path === "/v1/tokens" && req.method === "GET") {
        const user = await requireFirebaseUser(req);
        if (!user) {
          return send(res, 401, { error: "Sign in to list API tokens." });
        }
        const tokens = await db
          .collection("apiTokens")
          .where("ownerUid", "==", user.uid)
          .get();
        return send(res, 200, {
          tokens: tokens.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
        });
      }

      const tokenId = path.match(/^\/v1\/tokens\/([a-f0-9]{64})$/)?.[1];
      if (tokenId && req.method === "DELETE") {
        const user = await requireFirebaseUser(req);
        if (!user) {
          return send(res, 401, { error: "Sign in to revoke API tokens." });
        }
        const ref = db.collection("apiTokens").doc(tokenId);
        const token = await ref.get();
        if (!token.exists || token.data().ownerUid !== user.uid) {
          return send(res, 404, { error: "Token not found." });
        }
        await ref.delete();
        return res.status(204).send("");
      }

      if (path === "/v1/scenes" && req.method === "GET") {
        const token = await requireApiToken(req, "scenes:read");
        if (!token) {
          return send(res, 401, {
            error: "A valid scenes:read API token is required.",
          });
        }
        const [owned, shared] = await Promise.all([
          db
            .collection("cloudScenes")
            .where("ownerUid", "==", token.ownerUid)
            .get(),
          db
            .collection("cloudScenes")
            .where(`members.${token.ownerUid}`, "in", ["view", "edit"])
            .get(),
        ]);
        const scenes = new Map();
        [...owned.docs, ...shared.docs].forEach((doc) =>
          scenes.set(doc.id, {
            id: doc.id,
            name: doc.data().name,
            updatedAt: doc.data().updatedAt,
          }),
        );
        const [ownedTeams, sharedTeams] = await Promise.all([
          db.collection("teams").where("ownerUid", "==", token.ownerUid).get(),
          db
            .collection("teams")
            .where(`members.${token.ownerUid}`, "in", ["view", "edit"])
            .get(),
        ]);
        const teamIds = new Set(
          [...ownedTeams.docs, ...sharedTeams.docs].map((team) => team.id),
        );
        const teamScenes = await Promise.all(
          [...teamIds].map((teamId) =>
            db.collection("cloudScenes").where("teamId", "==", teamId).get(),
          ),
        );
        teamScenes
          .flatMap((snapshot) => snapshot.docs)
          .forEach((doc) =>
            scenes.set(doc.id, {
              id: doc.id,
              name: doc.data().name,
              updatedAt: doc.data().updatedAt,
            }),
          );
        return send(res, 200, { scenes: [...scenes.values()] });
      }

      const sceneId = path.match(/^\/v1\/scenes\/([a-zA-Z0-9_-]{1,128})$/)?.[1];
      if (sceneId && ["GET", "PUT"].includes(req.method)) {
        const requiredScope =
          req.method === "GET" ? "scenes:read" : "scenes:write";
        const token = await requireApiToken(req, requiredScope);
        if (!token) {
          return send(res, 401, {
            error: `A valid ${requiredScope} API token is required.`,
          });
        }
        const access = await sceneAccess(sceneId, token.ownerUid);
        if (
          !access ||
          (req.method === "PUT" && !["owner", "edit"].includes(access.role))
        ) {
          return send(res, 404, { error: "Scene not found or access denied." });
        }
        const file = getStorage().bucket().file(access.scene.payloadPath);
        if (req.method === "GET") {
          const [bytes] = await file.download();
          return send(res, 200, {
            scene: {
              id: sceneId,
              name: access.scene.name,
              updatedAt: access.scene.updatedAt,
            },
            encryptedPayload: bytes.toString("base64"),
            encoding: "base64",
          });
        }
        const encoded = req.body?.encryptedPayload;
        if (
          typeof encoded !== "string" ||
          encoded.length > Math.ceil((maxPayloadBytes * 4) / 3)
        ) {
          return send(res, 413, {
            error: "Encrypted payload is missing or exceeds 10 MB.",
          });
        }
        const bytes = Buffer.from(encoded, "base64");
        if (
          !bytes.length ||
          bytes.length > maxPayloadBytes ||
          bytes.toString("base64") !== encoded
        ) {
          return send(res, 400, { error: "Invalid base64 encrypted payload." });
        }
        const updatedAt = Date.now();
        await file.save(bytes, {
          resumable: false,
          contentType: "application/octet-stream",
        });
        await db.collection("cloudScenes").doc(sceneId).update({ updatedAt });
        return send(res, 200, { scene: { id: sceneId, updatedAt } });
      }

      return send(res, 404, { error: "Unknown API endpoint." });
    } catch (error) {
      console.error("Excalidraw API request failed", error);
      return send(res, 500, {
        error: "The API request could not be completed.",
      });
    }
  },
);
