import React, { useEffect, useState } from "react";
import { copyTextToSystemClipboard } from "../../clipboard";
import { Dialog } from "../../components/Dialog";
import { ExcalidrawImperativeAPI } from "../../types";
import { t } from "../../i18n";
import { getContainerNameFromStorage } from "../data/localStorage";
import { CloudCommentsPanel } from "./CloudCommentsPanel";
import {
  CloudSceneMetadata,
  CloudShareExpiration,
  CloudTeamMetadata,
  CloudApiToken,
  createCloudApiToken,
  createCloudAccount,
  createCloudFolder,
  createCloudScene,
  createCloudTeam,
  deleteCloudScene,
  getStoredCloudSceneKey,
  getCloudShareExpiresAt,
  makeCloudMemberLink,
  listCloudFolders,
  listCloudScenes,
  listCloudTeams,
  listCloudApiTokens,
  loadCloudSceneIntoCanvas,
  makeCloudReadOnlyLink,
  makeCloudScenePrivate,
  makeCloudTeamLink,
  revokeCloudApiToken,
  sendCloudPasswordReset,
  setCloudSceneMember,
  setCloudSceneTeam,
  setCloudTeamMember,
  signInToCloud,
  signOutFromCloud,
  subscribeToCloudAuth,
  updateCloudSceneFromCanvas,
} from "../data/cloudScenes";
import "./CloudWorkspaceDialog.scss";

const ACTIVE_SCENE_KEY = "excalidraw_cloud_active_scene";
const ACTIVE_SCENE_OWNER_KEY = "excalidraw_cloud_active_scene_owner";
const ACTIVE_SCENE_CONTAINER_KEY =
  "excalidraw_cloud_active_scene_container_name";

type CloudUser = { uid: string; email: string | null };
type CloudFolder = { id: string; name: string };

export const CloudWorkspaceDialog = ({
  isOpen,
  onClose,
  excalidrawAPI,
}: {
  isOpen: boolean;
  onClose: () => void;
  excalidrawAPI: ExcalidrawImperativeAPI | null;
}) => {
  const [user, setUser] = useState<CloudUser | null>(null);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [createAccount, setCreateAccount] = useState(false);
  const [sceneName, setSceneName] = useState("");
  const [folderName, setFolderName] = useState("");
  const [folderId, setFolderId] = useState("");
  const [scenes, setScenes] = useState<CloudSceneMetadata[]>([]);
  const [folders, setFolders] = useState<CloudFolder[]>([]);
  const [teams, setTeams] = useState<CloudTeamMetadata[]>([]);
  const [teamName, setTeamName] = useState("");
  const [sceneTeamId, setSceneTeamId] = useState("");
  const [sceneTeamSelections, setSceneTeamSelections] = useState<
    Record<string, string>
  >({});
  const [teamMemberUid, setTeamMemberUid] = useState("");
  const [teamMemberRole, setTeamMemberRole] = useState<"view" | "edit">("view");
  const [managingTeamId, setManagingTeamId] = useState("");
  const [selectedScene, setSelectedScene] = useState<CloudSceneMetadata | null>(
    null,
  );
  const [commentsSceneId, setCommentsSceneId] = useState("");
  const [memberUid, setMemberUid] = useState("");
  const [memberRole, setMemberRole] = useState<"view" | "edit">("view");
  const [activeSceneId, setActiveSceneId] = useState(
    () => localStorage.getItem(ACTIVE_SCENE_KEY) || "",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [apiTokens, setApiTokens] = useState<CloudApiToken[]>([]);
  const [apiTokenName, setApiTokenName] = useState("");
  const [newApiToken, setNewApiToken] = useState("");
  const [apiTokenScopes, setApiTokenScopes] = useState<string[]>([
    "scenes:read",
  ]);
  const [sharingSceneId, setSharingSceneId] = useState("");
  const [sharePassword, setSharePassword] = useState("");
  const [shareExpiration, setShareExpiration] =
    useState<CloudShareExpiration>("never");

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    let cancelled = false;
    let unsubscribe: (() => void) | undefined;
    setIsCheckingAuth(true);
    subscribeToCloudAuth((authUser) => {
      if (!cancelled) {
        setUser(authUser ? { uid: authUser.uid, email: authUser.email } : null);
        setIsCheckingAuth(false);
      }
    })
      .then((stopWatching) => {
        if (cancelled) {
          stopWatching();
        } else {
          unsubscribe = stopWatching;
        }
      })
      .catch((authError) => {
        if (!cancelled) {
          setError(
            authError instanceof Error ? authError.message : String(authError),
          );
          setIsCheckingAuth(false);
        }
      });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !user) {
      setScenes([]);
      setFolders([]);
      setTeams([]);
      return;
    }
    let cancelled = false;
    setBusy(true);
    Promise.all([
      listCloudScenes(user.uid),
      listCloudFolders(user.uid),
      listCloudTeams(user.uid),
    ])
      .then(([cloudScenes, cloudFolders, cloudTeams]) => {
        if (!cancelled) {
          setScenes(cloudScenes);
          setFolders(cloudFolders);
          setTeams(cloudTeams);
          if (!sceneName && excalidrawAPI) {
            setSceneName(excalidrawAPI.getAppState().name);
          }
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error ? loadError.message : String(loadError),
          );
        }
      })
      .finally(() => !cancelled && setBusy(false));
    return () => {
      cancelled = true;
    };
  }, [isOpen, user, excalidrawAPI, sceneName]);

  useEffect(() => {
    if (!isOpen || !user) {
      setApiTokens([]);
      setNewApiToken("");
      return;
    }
    listCloudApiTokens()
      .then(setApiTokens)
      .catch((tokenError) =>
        console.warn("Could not load API tokens", tokenError),
      );
  }, [isOpen, user]);

  if (!isOpen) {
    return null;
  }

  const withBusyState = async (task: () => Promise<void>) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (taskError) {
      setError(
        taskError instanceof Error ? taskError.message : String(taskError),
      );
    } finally {
      setBusy(false);
    }
  };

  const refreshScenes = async () => {
    if (!user) {
      return;
    }
    setScenes(await listCloudScenes(user.uid));
    setFolders(await listCloudFolders(user.uid));
    setTeams(await listCloudTeams(user.uid));
  };

  const handleSaveScene = () =>
    withBusyState(async () => {
      if (!user || !excalidrawAPI) {
        throw new Error(t("cloudWorkspace.canvasUnavailable"));
      }
      const saved = await createCloudScene(
        user,
        sceneName || excalidrawAPI.getAppState().name,
        folderId || null,
        sceneTeamId || null,
        excalidrawAPI,
      );
      localStorage.setItem(ACTIVE_SCENE_KEY, saved.id);
      localStorage.setItem(ACTIVE_SCENE_OWNER_KEY, user.uid);
      localStorage.setItem(
        ACTIVE_SCENE_CONTAINER_KEY,
        getContainerNameFromStorage(),
      );
      setActiveSceneId(saved.id);
      await refreshScenes();
      setNotice(t("cloudWorkspace.saved"));
    });

  const handleLoadScene = (scene: CloudSceneMetadata) =>
    withBusyState(async () => {
      if (!user || !excalidrawAPI) {
        throw new Error(t("cloudWorkspace.canvasUnavailable"));
      }
      const key = getStoredCloudSceneKey(user.uid, scene.id);
      if (!key) {
        throw new Error(t("cloudWorkspace.keyMissing"));
      }
      await loadCloudSceneIntoCanvas(excalidrawAPI, scene.id, key);
      localStorage.setItem(ACTIVE_SCENE_KEY, scene.id);
      localStorage.setItem(ACTIVE_SCENE_OWNER_KEY, user.uid);
      localStorage.setItem(
        ACTIVE_SCENE_CONTAINER_KEY,
        getContainerNameFromStorage(),
      );
      setActiveSceneId(scene.id);
      setNotice(t("cloudWorkspace.loaded"));
      onClose();
    });

  const handleUpdateScene = (scene: CloudSceneMetadata) =>
    withBusyState(async () => {
      if (!user || !excalidrawAPI) {
        throw new Error(t("cloudWorkspace.canvasUnavailable"));
      }
      await updateCloudSceneFromCanvas(user.uid, scene.id, excalidrawAPI);
      await refreshScenes();
      setNotice(t("cloudWorkspace.updated"));
    });

  const handleShareScene = (
    scene: CloudSceneMetadata,
    password: string,
    expiration: CloudShareExpiration,
  ) =>
    withBusyState(async () => {
      const expiresAt = getCloudShareExpiresAt(expiration);
      const link = await makeCloudReadOnlyLink(scene.id, password, expiresAt);
      await copyTextToSystemClipboard(link);
      setNotice(t("cloudWorkspace.linkCopied"));
      setSharingSceneId("");
      setSharePassword("");
      await refreshScenes();
    });

  const handleEmbedScene = (scene: CloudSceneMetadata) =>
    withBusyState(async () => {
      const link = await makeCloudReadOnlyLink(scene.id);
      const embedLink = link.replace("?view=1", "?view=1&embed=1");
      await copyTextToSystemClipboard(
        `<iframe src="${embedLink}" width="100%" height="600" frameborder="0" allowfullscreen></iframe>`,
      );
      setNotice(t("cloudWorkspace.embedCopied"));
    });

  const handleRevokePublicLink = (scene: CloudSceneMetadata) =>
    withBusyState(async () => {
      if (!user) {
        return;
      }
      await makeCloudScenePrivate(scene.id, user.uid);
      await refreshScenes();
      setNotice(t("cloudWorkspace.publicLinkRevoked"));
    });

  const handleDeleteScene = (scene: CloudSceneMetadata) =>
    withBusyState(async () => {
      if (!user) {
        return;
      }
      await deleteCloudScene(user.uid, scene.id);
      if (activeSceneId === scene.id) {
        localStorage.removeItem(ACTIVE_SCENE_KEY);
        setActiveSceneId("");
      }
      await refreshScenes();
      setSelectedScene(null);
    });

  const handleCreateFolder = () =>
    withBusyState(async () => {
      if (!user) {
        return;
      }
      const folder = await createCloudFolder(user.uid, folderName);
      setFolderName("");
      setFolders((current) =>
        [...current, folder].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setFolderId(folder.id);
      setNotice(t("cloudWorkspace.folderCreated"));
    });

  const handleMemberChange = (
    scene: CloudSceneMetadata,
    role: "view" | "edit" | null,
    uid?: string,
  ) =>
    withBusyState(async () => {
      if (!user) {
        return;
      }
      const targetUid = (uid || memberUid).trim();
      if (!targetUid) {
        throw new Error(t("cloudWorkspace.memberUidRequired"));
      }
      await setCloudSceneMember(user.uid, scene.id, targetUid, role);
      setMemberUid("");
      if (role) {
        const link = await makeCloudMemberLink(scene.id, targetUid);
        await copyTextToSystemClipboard(link);
      }
      await refreshScenes();
      setSelectedScene((current) =>
        current?.id === scene.id
          ? {
              ...current,
              members: { ...current.members, [targetUid]: role || "view" },
            }
          : current,
      );
      setNotice(
        role
          ? t("cloudWorkspace.memberLinkCopied")
          : t("cloudWorkspace.accessUpdated"),
      );
    });

  const handleCreateTeam = () =>
    withBusyState(async () => {
      if (!user) {
        return;
      }
      const createdTeam = await createCloudTeam(user.uid, teamName);
      setTeamName("");
      setManagingTeamId(createdTeam.id);
      setSceneTeamId(createdTeam.id);
      setTeams(await listCloudTeams(user.uid));
      setNotice(t("cloudWorkspace.teamCreated"));
    });

  const handleTeamMemberChange = (team: CloudTeamMetadata, uid?: string) =>
    withBusyState(async () => {
      if (!user || team.ownerUid !== user.uid) {
        return;
      }
      const targetUid = (uid || teamMemberUid).trim();
      if (!targetUid) {
        throw new Error(t("cloudWorkspace.memberUidRequired"));
      }
      await setCloudTeamMember(
        user.uid,
        team.id,
        targetUid,
        uid ? null : teamMemberRole,
      );
      setTeamMemberUid("");
      setTeams(await listCloudTeams(user.uid));
      setNotice(t("cloudWorkspace.teamAccessUpdated"));
    });

  const handleAssignTeam = (scene: CloudSceneMetadata) =>
    withBusyState(async () => {
      if (!user || scene.ownerUid !== user.uid) {
        return;
      }
      const teamId = sceneTeamSelections[scene.id] ?? scene.teamId ?? "";
      await setCloudSceneTeam(user.uid, scene.id, teamId || null);
      await refreshScenes();
      setNotice(t("cloudWorkspace.teamAssigned"));
    });

  const handleShareTeamScene = (scene: CloudSceneMetadata) =>
    withBusyState(async () => {
      if (!user) {
        return;
      }
      const link = await makeCloudTeamLink(user.uid, scene.id);
      await copyTextToSystemClipboard(link);
      setNotice(t("cloudWorkspace.teamLinkCopied"));
    });

  const handleSignIn = () =>
    withBusyState(async () => {
      if (createAccount) {
        await createCloudAccount(email, password);
      } else {
        await signInToCloud(email, password);
      }
    });

  const handlePasswordReset = () =>
    withBusyState(async () => {
      if (!email.trim()) {
        throw new Error(t("cloudWorkspace.emailRequired"));
      }
      await sendCloudPasswordReset(email);
      setNotice(t("cloudWorkspace.resetSent"));
    });

  const handleCreateApiToken = () =>
    withBusyState(async () => {
      const created = await createCloudApiToken(apiTokenName, apiTokenScopes);
      setApiTokenName("");
      setNewApiToken(created.token);
      setApiTokens(await listCloudApiTokens());
      setNotice(t("cloudWorkspace.apiTokenCreated"));
    });

  const handleRevokeApiToken = (id: string) =>
    withBusyState(async () => {
      await revokeCloudApiToken(id);
      setApiTokens(await listCloudApiTokens());
      setNotice(t("cloudWorkspace.apiTokenRevoked"));
    });

  return (
    <Dialog
      onCloseRequest={onClose}
      title={t("cloudWorkspace.title")}
      closeOnClickOutside={!busy}
    >
      <div className="CloudWorkspaceDialog">
        {isCheckingAuth ? (
          <p>{t("cloudWorkspace.checkingAccount")}</p>
        ) : !user ? (
          <div className="CloudWorkspaceDialog__auth">
            <p>{t("cloudWorkspace.authDescription")}</p>
            <label htmlFor="cloud-email">{t("cloudWorkspace.email")}</label>
            <input
              id="cloud-email"
              className="CloudWorkspaceDialog__input"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <label htmlFor="cloud-password">
              {t("cloudWorkspace.password")}
            </label>
            <input
              id="cloud-password"
              className="CloudWorkspaceDialog__input"
              type="password"
              autoComplete={createAccount ? "new-password" : "current-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <div className="CloudWorkspaceDialog__actions">
              <button
                className="excalidraw-button"
                type="button"
                onClick={handlePasswordReset}
              >
                {t("cloudWorkspace.resetPassword")}
              </button>
              <button
                className="excalidraw-button CloudWorkspaceDialog__primary"
                type="button"
                disabled={busy}
                onClick={handleSignIn}
              >
                {createAccount
                  ? t("cloudWorkspace.createAccount")
                  : t("cloudWorkspace.signIn")}
              </button>
            </div>
            <button
              className="CloudWorkspaceDialog__textButton"
              type="button"
              onClick={() => setCreateAccount(!createAccount)}
            >
              {createAccount
                ? t("cloudWorkspace.haveAccount")
                : t("cloudWorkspace.needAccount")}
            </button>
          </div>
        ) : (
          <>
            <div className="CloudWorkspaceDialog__account">
              <span>{user.email || user.uid}</span>
              <button
                className="CloudWorkspaceDialog__textButton"
                type="button"
                onClick={() => withBusyState(signOutFromCloud)}
              >
                {t("cloudWorkspace.signOut")}
              </button>
            </div>
            <p className="CloudWorkspaceDialog__hint">
              {t("cloudWorkspace.encryptionNote")}
            </p>

            <section className="CloudWorkspaceDialog__section">
              <h3>{t("cloudWorkspace.apiTitle")}</h3>
              <p>{t("cloudWorkspace.apiDescription")}</p>
              <div className="CloudWorkspaceDialog__folderRow">
                <input
                  className="CloudWorkspaceDialog__input"
                  value={apiTokenName}
                  maxLength={80}
                  onChange={(event) => setApiTokenName(event.target.value)}
                  placeholder={t("cloudWorkspace.apiTokenName")}
                  aria-label={t("cloudWorkspace.apiTokenName")}
                />
                <button
                  className="excalidraw-button"
                  type="button"
                  disabled={
                    busy || !apiTokenName.trim() || !apiTokenScopes.length
                  }
                  onClick={handleCreateApiToken}
                >
                  {t("cloudWorkspace.createApiToken")}
                </button>
              </div>
              <div className="CloudWorkspaceDialog__apiScopes">
                {(["scenes:read", "scenes:write"] as const).map((scope) => (
                  <label key={scope}>
                    <input
                      type="checkbox"
                      checked={apiTokenScopes.includes(scope)}
                      onChange={(event) =>
                        setApiTokenScopes((current) =>
                          event.target.checked
                            ? [...current, scope]
                            : current.filter((item) => item !== scope),
                        )
                      }
                    />
                    {t(
                      scope === "scenes:read"
                        ? "cloudWorkspace.apiReadScope"
                        : "cloudWorkspace.apiWriteScope",
                    )}
                  </label>
                ))}
              </div>
              {newApiToken && (
                <div className="CloudWorkspaceDialog__apiToken" role="status">
                  <p>{t("cloudWorkspace.apiTokenOnce")}</p>
                  <code>{newApiToken}</code>
                  <button
                    className="excalidraw-button"
                    type="button"
                    onClick={async () => {
                      await copyTextToSystemClipboard(newApiToken);
                      setNotice(t("cloudWorkspace.apiTokenCopied"));
                    }}
                  >
                    {t("cloudWorkspace.copyApiToken")}
                  </button>
                </div>
              )}
              <div className="CloudWorkspaceDialog__apiTokens">
                {apiTokens.map((token) => (
                  <div
                    className="CloudWorkspaceDialog__apiTokenRow"
                    key={token.id}
                  >
                    <span>
                      <strong>{token.name}</strong>
                      <small>{token.scopes.join(", ")}</small>
                    </span>
                    <button
                      className="CloudWorkspaceDialog__textButton CloudWorkspaceDialog__danger"
                      type="button"
                      disabled={busy}
                      onClick={() => handleRevokeApiToken(token.id)}
                    >
                      {t("cloudWorkspace.revokeApiToken")}
                    </button>
                  </div>
                ))}
                {!apiTokens.length && <p>{t("cloudWorkspace.noApiTokens")}</p>}
              </div>
            </section>

            <section className="CloudWorkspaceDialog__section">
              <h3>{t("cloudWorkspace.saveTitle")}</h3>
              <label htmlFor="cloud-scene-name">
                {t("cloudWorkspace.sceneName")}
              </label>
              <input
                id="cloud-scene-name"
                className="CloudWorkspaceDialog__input"
                value={sceneName}
                onChange={(event) => setSceneName(event.target.value)}
                placeholder={t("cloudWorkspace.sceneNamePlaceholder")}
              />
              <label htmlFor="cloud-scene-folder">
                {t("cloudWorkspace.folder")}
              </label>
              <select
                id="cloud-scene-folder"
                className="CloudWorkspaceDialog__input"
                value={folderId}
                onChange={(event) => setFolderId(event.target.value)}
              >
                <option value="">{t("cloudWorkspace.noFolder")}</option>
                {folders.map((folder) => (
                  <option key={folder.id} value={folder.id}>
                    {folder.name}
                  </option>
                ))}
              </select>
              <label htmlFor="cloud-scene-team">
                {t("cloudWorkspace.team")}
              </label>
              <select
                id="cloud-scene-team"
                className="CloudWorkspaceDialog__input"
                value={sceneTeamId}
                onChange={(event) => setSceneTeamId(event.target.value)}
              >
                <option value="">{t("cloudWorkspace.noTeam")}</option>
                {teams
                  .filter((team) => team.ownerUid === user.uid)
                  .map((team) => (
                    <option key={team.id} value={team.id}>
                      {team.name}
                    </option>
                  ))}
              </select>
              <button
                className="excalidraw-button CloudWorkspaceDialog__primary"
                type="button"
                disabled={busy || !sceneName.trim()}
                onClick={handleSaveScene}
              >
                {t("cloudWorkspace.saveCurrent")}
              </button>
              <div className="CloudWorkspaceDialog__folderRow">
                <input
                  className="CloudWorkspaceDialog__input"
                  value={folderName}
                  onChange={(event) => setFolderName(event.target.value)}
                  placeholder={t("cloudWorkspace.newFolder")}
                  aria-label={t("cloudWorkspace.newFolder")}
                />
                <button
                  className="excalidraw-button"
                  type="button"
                  disabled={busy || !folderName.trim()}
                  onClick={handleCreateFolder}
                >
                  {t("cloudWorkspace.createFolder")}
                </button>
              </div>
            </section>

            <section className="CloudWorkspaceDialog__section">
              <h3>{t("cloudWorkspace.teamsTitle")}</h3>
              <div className="CloudWorkspaceDialog__folderRow">
                <input
                  className="CloudWorkspaceDialog__input"
                  value={teamName}
                  maxLength={80}
                  onChange={(event) => setTeamName(event.target.value)}
                  placeholder={t("cloudWorkspace.teamName")}
                  aria-label={t("cloudWorkspace.teamName")}
                />
                <button
                  className="excalidraw-button"
                  type="button"
                  disabled={busy || !teamName.trim()}
                  onClick={handleCreateTeam}
                >
                  {t("cloudWorkspace.createTeam")}
                </button>
              </div>
              {!teams.length && <p>{t("cloudWorkspace.noTeams")}</p>}
              {teams.map((team) => {
                const isTeamOwner = team.ownerUid === user.uid;
                return (
                  <div className="CloudWorkspaceDialog__team" key={team.id}>
                    <div className="CloudWorkspaceDialog__teamHeader">
                      <strong>{team.name}</strong>
                      <span>
                        {isTeamOwner
                          ? t("cloudWorkspace.teamOwner")
                          : t("cloudWorkspace.teamMember")}
                      </span>
                      {isTeamOwner && (
                        <button
                          className="CloudWorkspaceDialog__textButton"
                          type="button"
                          onClick={() =>
                            setManagingTeamId(
                              managingTeamId === team.id ? "" : team.id,
                            )
                          }
                        >
                          {t("cloudWorkspace.manageTeam")}
                        </button>
                      )}
                    </div>
                    {managingTeamId === team.id && isTeamOwner && (
                      <div className="CloudWorkspaceDialog__members">
                        {Object.entries(team.members || {}).map(
                          ([uid, role]) => (
                            <div
                              className="CloudWorkspaceDialog__member"
                              key={uid}
                            >
                              <span>
                                {uid} ·{" "}
                                {t(
                                  role === "edit"
                                    ? "cloudWorkspace.editor"
                                    : "cloudWorkspace.viewer",
                                )}
                              </span>
                              <button
                                className="CloudWorkspaceDialog__textButton"
                                type="button"
                                onClick={() =>
                                  handleTeamMemberChange(team, uid)
                                }
                              >
                                {t("cloudWorkspace.removeAccess")}
                              </button>
                            </div>
                          ),
                        )}
                        <input
                          className="CloudWorkspaceDialog__input"
                          value={teamMemberUid}
                          onChange={(event) =>
                            setTeamMemberUid(event.target.value)
                          }
                          placeholder={t("cloudWorkspace.memberUid")}
                          aria-label={t("cloudWorkspace.memberUid")}
                        />
                        <div className="CloudWorkspaceDialog__folderRow">
                          <select
                            className="CloudWorkspaceDialog__input"
                            value={teamMemberRole}
                            onChange={(event) =>
                              setTeamMemberRole(
                                event.target.value as "view" | "edit",
                              )
                            }
                            aria-label={t("cloudWorkspace.accessRole")}
                          >
                            <option value="view">
                              {t("cloudWorkspace.viewer")}
                            </option>
                            <option value="edit">
                              {t("cloudWorkspace.editor")}
                            </option>
                          </select>
                          <button
                            className="excalidraw-button"
                            type="button"
                            disabled={busy || !teamMemberUid.trim()}
                            onClick={() => handleTeamMemberChange(team)}
                          >
                            {t("cloudWorkspace.addTeamMember")}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </section>

            <section className="CloudWorkspaceDialog__section">
              <h3>{t("cloudWorkspace.scenesTitle")}</h3>
              {busy && <p>{t("cloudWorkspace.loading")}</p>}
              {!busy && !scenes.length && <p>{t("cloudWorkspace.noScenes")}</p>}
              <div className="CloudWorkspaceDialog__sceneList">
                {scenes.map((scene) => {
                  const isOwner = scene.ownerUid === user.uid;
                  const sceneKey = getStoredCloudSceneKey(user.uid, scene.id);
                  const sceneTeam = teams.find(
                    (team) => team.id === scene.teamId,
                  );
                  const canEdit =
                    isOwner ||
                    scene.members?.[user.uid] === "edit" ||
                    sceneTeam?.members?.[user.uid] === "edit";
                  return (
                    <article
                      className="CloudWorkspaceDialog__scene"
                      key={scene.id}
                    >
                      <div className="CloudWorkspaceDialog__sceneTitle">
                        <strong>{scene.name}</strong>
                        <span>
                          {folders.find(
                            (folder) => folder.id === scene.folderId,
                          )?.name || t("cloudWorkspace.noFolder")}
                        </span>
                        {sceneTeam && (
                          <span>
                            {t("cloudWorkspace.team")}: {sceneTeam.name}
                          </span>
                        )}
                      </div>
                      <div className="CloudWorkspaceDialog__actions">
                        <button
                          className="excalidraw-button"
                          type="button"
                          disabled={busy}
                          onClick={() => handleLoadScene(scene)}
                        >
                          {t("cloudWorkspace.open")}
                        </button>
                        {activeSceneId === scene.id && canEdit && (
                          <button
                            className="excalidraw-button"
                            type="button"
                            disabled={busy}
                            onClick={() => handleUpdateScene(scene)}
                          >
                            {t("cloudWorkspace.update")}
                          </button>
                        )}
                        {isOwner && (
                          <>
                            <button
                              className="excalidraw-button"
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setSharingSceneId(
                                  sharingSceneId === scene.id ? "" : scene.id,
                                );
                                setSharePassword("");
                                setShareExpiration("never");
                              }}
                            >
                              {t("cloudWorkspace.shareLink")}
                            </button>
                            <button
                              className="excalidraw-button"
                              type="button"
                              disabled={busy}
                              onClick={() => handleEmbedScene(scene)}
                            >
                              {t("cloudWorkspace.embed")}
                            </button>
                            {scene.teamId && (
                              <button
                                className="excalidraw-button"
                                type="button"
                                disabled={busy}
                                onClick={() => handleShareTeamScene(scene)}
                              >
                                {t("cloudWorkspace.teamLink")}
                              </button>
                            )}
                          </>
                        )}
                        {isOwner && scene.publicRead && (
                          <button
                            className="excalidraw-button"
                            type="button"
                            disabled={busy}
                            onClick={() => handleRevokePublicLink(scene)}
                          >
                            {t("cloudWorkspace.revokePublicLink")}
                          </button>
                        )}
                        {sceneKey && (
                          <button
                            className="excalidraw-button"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              setCommentsSceneId(
                                commentsSceneId === scene.id ? "" : scene.id,
                              )
                            }
                          >
                            {t("cloudWorkspace.commentsTitle")}
                          </button>
                        )}
                        {isOwner && (
                          <>
                            <button
                              className="excalidraw-button"
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                setSelectedScene(
                                  selectedScene?.id === scene.id ? null : scene,
                                )
                              }
                            >
                              {t("cloudWorkspace.access")}
                            </button>
                            <button
                              className="excalidraw-button CloudWorkspaceDialog__danger"
                              type="button"
                              disabled={busy}
                              onClick={() => handleDeleteScene(scene)}
                            >
                              {t("cloudWorkspace.delete")}
                            </button>
                          </>
                        )}
                      </div>
                      {isOwner && sharingSceneId === scene.id && (
                        <div className="CloudWorkspaceDialog__shareForm">
                          <label htmlFor={`cloud-share-expiration-${scene.id}`}>
                            {t("cloudWorkspace.shareExpiration")}
                          </label>
                          <select
                            id={`cloud-share-expiration-${scene.id}`}
                            className="CloudWorkspaceDialog__input"
                            value={shareExpiration}
                            onChange={(event) =>
                              setShareExpiration(
                                event.target.value as CloudShareExpiration,
                              )
                            }
                          >
                            <option value="never">
                              {t("cloudWorkspace.shareExpiresNever")}
                            </option>
                            <option value="10m">
                              {t("cloudWorkspace.shareExpires10Minutes")}
                            </option>
                            <option value="1h">
                              {t("cloudWorkspace.shareExpires1Hour")}
                            </option>
                            <option value="1d">
                              {t("cloudWorkspace.shareExpires1Day")}
                            </option>
                            <option value="1w">
                              {t("cloudWorkspace.shareExpires1Week")}
                            </option>
                            <option value="1m">
                              {t("cloudWorkspace.shareExpires1Month")}
                            </option>
                          </select>
                          <label htmlFor={`cloud-share-password-${scene.id}`}>
                            {t("cloudWorkspace.sharePassword")}
                          </label>
                          <input
                            id={`cloud-share-password-${scene.id}`}
                            className="CloudWorkspaceDialog__input"
                            type="password"
                            autoComplete="new-password"
                            value={sharePassword}
                            onChange={(event) =>
                              setSharePassword(event.target.value)
                            }
                            placeholder={t(
                              "cloudWorkspace.sharePasswordOptional",
                            )}
                          />
                          <p>{t("cloudWorkspace.sharePasswordHint")}</p>
                          <button
                            className="excalidraw-button CloudWorkspaceDialog__primary"
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              handleShareScene(
                                scene,
                                sharePassword,
                                shareExpiration,
                              )
                            }
                          >
                            {t("cloudWorkspace.createShareLink")}
                          </button>
                        </div>
                      )}
                      {isOwner && (
                        <div className="CloudWorkspaceDialog__folderRow">
                          <select
                            className="CloudWorkspaceDialog__input"
                            value={
                              sceneTeamSelections[scene.id] ??
                              scene.teamId ??
                              ""
                            }
                            onChange={(event) =>
                              setSceneTeamSelections((current) => ({
                                ...current,
                                [scene.id]: event.target.value,
                              }))
                            }
                            aria-label={t("cloudWorkspace.team")}
                          >
                            <option value="">
                              {t("cloudWorkspace.noTeam")}
                            </option>
                            {teams
                              .filter((team) => team.ownerUid === user.uid)
                              .map((team) => (
                                <option key={team.id} value={team.id}>
                                  {team.name}
                                </option>
                              ))}
                          </select>
                          <button
                            className="excalidraw-button"
                            type="button"
                            disabled={busy}
                            onClick={() => handleAssignTeam(scene)}
                          >
                            {t("cloudWorkspace.assignTeam")}
                          </button>
                        </div>
                      )}
                      {commentsSceneId === scene.id && sceneKey && (
                        <CloudCommentsPanel
                          uid={user.uid}
                          authorName={user.email || user.uid}
                          sceneId={scene.id}
                          keyValue={sceneKey}
                        />
                      )}
                      {selectedScene?.id === scene.id && (
                        <div className="CloudWorkspaceDialog__members">
                          <p>{t("cloudWorkspace.accessByUid")}</p>
                          {Object.entries(scene.members || {}).map(
                            ([uid, role]) => (
                              <div
                                className="CloudWorkspaceDialog__member"
                                key={uid}
                              >
                                <span>
                                  {uid} ·{" "}
                                  {role === "edit"
                                    ? t("cloudWorkspace.editor")
                                    : t("cloudWorkspace.viewer")}
                                </span>
                                <button
                                  className="CloudWorkspaceDialog__textButton"
                                  type="button"
                                  onClick={() =>
                                    handleMemberChange(scene, null, uid)
                                  }
                                >
                                  {t("cloudWorkspace.removeAccess")}
                                </button>
                              </div>
                            ),
                          )}
                          <input
                            className="CloudWorkspaceDialog__input"
                            value={memberUid}
                            onChange={(event) =>
                              setMemberUid(event.target.value)
                            }
                            placeholder={t("cloudWorkspace.memberUid")}
                            aria-label={t("cloudWorkspace.memberUid")}
                          />
                          <div className="CloudWorkspaceDialog__folderRow">
                            <select
                              className="CloudWorkspaceDialog__input"
                              value={memberRole}
                              onChange={(event) =>
                                setMemberRole(
                                  event.target.value as "view" | "edit",
                                )
                              }
                              aria-label={t("cloudWorkspace.accessRole")}
                            >
                              <option value="view">
                                {t("cloudWorkspace.viewer")}
                              </option>
                              <option value="edit">
                                {t("cloudWorkspace.editor")}
                              </option>
                            </select>
                            <button
                              className="excalidraw-button"
                              type="button"
                              onClick={() =>
                                handleMemberChange(scene, memberRole)
                              }
                            >
                              {t("cloudWorkspace.grantAccess")}
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          </>
        )}
        {error && (
          <p className="CloudWorkspaceDialog__error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="CloudWorkspaceDialog__notice" role="status">
            {notice}
          </p>
        )}
      </div>
    </Dialog>
  );
};

