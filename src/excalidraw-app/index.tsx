import polyfill from "../polyfill";
import LanguageDetector from "i18next-browser-languagedetector";
import { useEffect, useRef, useState } from "react";
import { trackEvent } from "../analytics";
import { getDefaultAppState } from "../appState";
import { ErrorDialog } from "../components/ErrorDialog";
import { Dialog } from "../components/Dialog";
import { TopErrorBoundary } from "../components/TopErrorBoundary";
import {
  APP_NAME,
  EVENT,
  THEME,
  TITLE_TIMEOUT,
  VERSION_TIMEOUT,
} from "../constants";
import { loadFromBlob } from "../data/blob";
import {
  ExcalidrawElement,
  FileId,
  NonDeletedExcalidrawElement,
  Theme,
} from "../element/types";
import { useCallbackRefState } from "../hooks/useCallbackRefState";
import { t } from "../i18n";
import { AIDiagramDialog } from "./components/AIDiagramDialog";
import { EditorCommandDialog } from "./components/EditorCommandDialog";
import { CloudWorkspaceDialog } from "./components/CloudWorkspaceDialog";
import { ScenePresentation } from "./components/ScenePresentation";
import { CollaborationMedia } from "./components/CollaborationMedia";
import {
  Excalidraw,
  defaultLang,
  // LiveCollaborationTrigger,
} from "../packages/excalidraw/index";
import {
  AppState,
  LibraryItems,
  ExcalidrawImperativeAPI,
  BinaryFiles,
  ExcalidrawInitialDataState,
} from "../types";
import {
  debounce,
  getVersion,
  getFrame,
  isTestEnv,
  isWritableElement,
  preventUnload,
  ResolvablePromise,
  resolvablePromise,
} from "../utils";
import {
  FIREBASE_STORAGE_PREFIXES,
  STORAGE_KEYS,
  SYNC_BROWSER_TABS_TIMEOUT,
} from "./app_constants";
import Collab, {
  CollabAPI,
  collabAPIAtom,
  collabDialogShownAtom,
  isCollaboratingAtom,
} from "./collab/Collab";
import {
  exportToBackend,
  getCollaborationLinkData,
  isCollaborationLink,
  loadScene,
} from "./data";
import {
  getContainerNameFromStorage,
  getLibraryItemsFromStorage,
  importFromLocalStorage,
  importUsernameFromLocalStorage,
  getAllContainerListElementsFromStorage,
} from "./data/localStorage";
import CustomStats from "./CustomStats";
import { restore, restoreAppState, RestoredDataState } from "../data/restore";

import "./index.scss";
import { ExportToExcalidrawPlus } from "./components/ExportToExcalidrawPlus";

import { updateStaleImageStatuses } from "./data/FileManager";
import { newElementWith } from "../element/mutateElement";
import { isInitializedImageElement } from "../element/typeChecks";
import { loadFilesFromFirebase } from "./data/firebase";
import {
  autoSaveCloudScene,
  getCloudShareExpiresAt,
  getCloudSceneRole,
  getCloudUserId,
  loadCloudScene,
  storeCloudSceneKey,
  unlockCloudSceneKey,
  type CloudShareExpiration,
} from "./data/cloudScenes";
import { LocalData } from "./data/LocalData";
import { saveLibraryItemsToStorage } from "./data/libraryStorage";
import { isBrowserStorageStateNewer } from "./data/tabSync";
import clsx from "clsx";
import { atom, Provider, useAtom } from "jotai";
import { jotaiStore, useAtomWithInitialValue } from "../jotai";
import { reconcileElements } from "./collab/reconciliation";
import { parseLibraryTokensFromUrl, useHandleLibrary } from "../data/library";
import { AppMainMenu } from "./components/AppMainMenu";
import { AppWelcomeScreen } from "./components/AppWelcomeScreen";
import { AppFooter } from "./components/AppFooter";

polyfill();

window.EXCALIDRAW_THROTTLE_RENDER = true;

const languageDetector = new LanguageDetector();
languageDetector.init({
  languageUtils: {},
});

const initializeScene = async (opts: {
  collabAPI: CollabAPI;
  excalidrawAPI: ExcalidrawImperativeAPI;
  requestCloudSharePassword: (
    mode?: "open" | "create",
  ) => Promise<string | null>;
}): Promise<
  { scene: ExcalidrawInitialDataState | null } & (
    | { isExternalScene: true; id: string; key: string }
    | { isExternalScene: false; id?: null; key?: null }
  )
> => {
  const searchParams = new URLSearchParams(window.location.search);
  const id = searchParams.get("id");
  const jsonBackendMatch = window.location.hash.match(
    /^#json=([a-zA-Z0-9_-]+),((?:[a-zA-Z0-9_-]+)|(?:pw1\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)|(?:pw2\.\d+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+)|(?:exp1\.\d+\.[a-zA-Z0-9_-]+))$/,
  );
  const cloudSceneMatch = window.location.hash.match(
    /^#cloud=([a-zA-Z0-9_-]+),((?:[a-zA-Z0-9_-]+)|(?:pw1\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+))$/,
  );
  const externalUrlMatch = window.location.hash.match(/^#url=(.*)$/);

  const localDataState = importFromLocalStorage();

  let scene: RestoredDataState & {
    scrollToContent?: boolean;
  } = await loadScene(null, null, localDataState);

  let roomLinkData = getCollaborationLinkData(window.location.href);
  const isExternalScene = !!(
    id ||
    jsonBackendMatch ||
    roomLinkData ||
    cloudSceneMatch
  );

  if (cloudSceneMatch) {
    if (
      !scene.elements.length ||
      window.confirm(t("alerts.loadSceneOverridePrompt"))
    ) {
      let sceneKey = cloudSceneMatch[2];
      if (sceneKey.startsWith("pw1.")) {
        const password = await opts.requestCloudSharePassword("open");
        if (password === null) {
          return { scene, isExternalScene: false };
        }
        try {
          sceneKey = await unlockCloudSceneKey(sceneKey, password);
        } catch (_error) {
          throw new Error(t("cloudWorkspace.sharePasswordIncorrect"));
        }
      }
      const { metadata, payload } = await loadCloudScene(
        cloudSceneMatch[1],
        sceneKey,
        true,
      );
      const currentCloudUserId = await getCloudUserId();
      const currentRole = await getCloudSceneRole(currentCloudUserId, metadata);
      if (currentCloudUserId && currentRole) {
        storeCloudSceneKey(currentCloudUserId, metadata.id, sceneKey);
        localStorage.setItem("excalidraw_cloud_active_scene", metadata.id);
        localStorage.setItem(
          "excalidraw_cloud_active_scene_owner",
          currentCloudUserId,
        );
        localStorage.setItem(
          "excalidraw_cloud_active_scene_container_name",
          getContainerNameFromStorage(),
        );
      }
      opts.excalidrawAPI.resetScene();
      opts.excalidrawAPI.addFiles(Object.values(payload.files));
      return {
        scene: {
          elements: payload.elements,
          appState: {
            ...payload.appState,
            viewModeEnabled:
              currentRole === "edit"
                ? false
                : metadata.publicRead ||
                  currentRole === "view" ||
                  searchParams.get("view") === "1" ||
                  searchParams.get("embed") === "1",
            selectedElementIds: {},
            isLoading: false,
          },
          scrollToContent: true,
        },
        isExternalScene: false,
      };
    }
    window.history.replaceState(
      {},
      APP_NAME,
      `${window.location.pathname}${window.location.search}`,
    );
    return { scene, isExternalScene: false };
  }
  if (isExternalScene) {
    if (
      // don't prompt if scene is empty
      !scene.elements.length ||
      // don't prompt for collab scenes because we don't override local storage
      roomLinkData ||
      // otherwise, prompt whether user wants to override current scene
      window.confirm(t("alerts.loadSceneOverridePrompt"))
    ) {
      if (jsonBackendMatch) {
        let shareKey = jsonBackendMatch[2];
        if (shareKey.startsWith("pw1.") || shareKey.startsWith("pw2.")) {
          const password = await opts.requestCloudSharePassword("open");
          if (password === null) {
            return { scene, isExternalScene: false };
          }
          try {
            shareKey = await unlockCloudSceneKey(shareKey, password);
          } catch (_error) {
            throw new Error(
              _error instanceof Error && _error.message === "SHARE_LINK_EXPIRED"
                ? t("cloudWorkspace.shareExpired")
                : t("cloudWorkspace.sharePasswordIncorrect"),
            );
          }
        } else if (shareKey.startsWith("exp1.")) {
          try {
            shareKey = await unlockCloudSceneKey(shareKey, "");
          } catch (_error) {
            throw new Error(t("cloudWorkspace.shareExpired"));
          }
        }
        scene = await loadScene(jsonBackendMatch[1], shareKey, localDataState);
        jsonBackendMatch[2] = shareKey;
      }
      scene.scrollToContent = true;
      if (!roomLinkData) {
        window.history.replaceState({}, APP_NAME, window.location.origin);
      }
    } else {
      // https://github.com/excalidraw/excalidraw/issues/1919
      if (document.hidden) {
        return new Promise((resolve, reject) => {
          window.addEventListener(
            "focus",
            () => initializeScene(opts).then(resolve).catch(reject),
            {
              once: true,
            },
          );
        });
      }

      roomLinkData = null;
      window.history.replaceState({}, APP_NAME, window.location.origin);
    }
  } else if (externalUrlMatch) {
    window.history.replaceState({}, APP_NAME, window.location.origin);

    const url = externalUrlMatch[1];
    try {
      const request = await fetch(window.decodeURIComponent(url));
      const data = await loadFromBlob(await request.blob(), null, null);
      if (
        !scene.elements.length ||
        window.confirm(t("alerts.loadSceneOverridePrompt"))
      ) {
        return { scene: data, isExternalScene };
      }
    } catch (error: any) {
      return {
        scene: {
          appState: {
            errorMessage: t("alerts.invalidSceneUrl"),
          },
        },
        isExternalScene,
      };
    }
  }

  if (roomLinkData) {
    const { excalidrawAPI } = opts;

    const scene = await opts.collabAPI.startCollaboration(roomLinkData);

    return {
      // when collaborating, the state may have already been updated at this
      // point (we may have received updates from other clients), so reconcile
      // elements and appState with existing state
      scene: {
        ...scene,
        appState: {
          ...restoreAppState(
            {
              ...scene?.appState,
              theme: localDataState?.appState?.theme || scene?.appState?.theme,
            },
            excalidrawAPI.getAppState(),
          ),
          // necessary if we're invoking from a hashchange handler which doesn't
          // go through App.initializeScene() that resets this flag
          isLoading: false,
        },
        elements: reconcileElements(
          scene?.elements || [],
          excalidrawAPI.getSceneElementsIncludingDeleted(),
          excalidrawAPI.getAppState(),
        ),
      },
      isExternalScene: true,
      id: roomLinkData.roomId,
      key: roomLinkData.roomKey,
    };
  } else if (scene) {
    return isExternalScene && jsonBackendMatch
      ? {
          scene,
          isExternalScene,
          id: jsonBackendMatch[1],
          key: jsonBackendMatch[2],
        }
      : { scene, isExternalScene: false };
  }
  return { scene: null, isExternalScene: false };
};

const currentLangCode = languageDetector.detect() || defaultLang.code;

type ShareLinkOptions = {
  password: string;
  expiresAt: number | null;
};

export const langCodeAtom = atom(
  Array.isArray(currentLangCode) ? currentLangCode[0] : currentLangCode,
);

const ExcalidrawWrapper = () => {
  const [errorMessage, setErrorMessage] = useState("");
  const [cloudSharePasswordOpen, setCloudSharePasswordOpen] = useState(false);
  const [cloudSharePasswordMode, setCloudSharePasswordMode] = useState<
    "open" | "create"
  >("open");
  const [cloudSharePassword, setCloudSharePassword] = useState("");
  const [shareLinkExpiration, setShareLinkExpiration] =
    useState<CloudShareExpiration>("never");
  const cloudSharePasswordResolver = useRef<
    ((result: string | ShareLinkOptions | null) => void) | null
  >(null);
  const [langCode, setLangCode] = useAtom(langCodeAtom);
  // initial state
  // ---------------------------------------------------------------------------

  const initialStatePromiseRef = useRef<{
    promise: ResolvablePromise<ExcalidrawInitialDataState | null>;
  }>({ promise: null! });
  const cloudSaveTimerRef = useRef<number | null>(null);
  const cloudSaveFailureRef = useRef(false);
  if (!initialStatePromiseRef.current.promise) {
    initialStatePromiseRef.current.promise =
      resolvablePromise<ExcalidrawInitialDataState | null>();
  }

  useEffect(() => {
    trackEvent("load", "frame", getFrame());
    // Delayed so that the app has a time to load the latest SW
    setTimeout(() => {
      trackEvent("load", "version", getVersion());
    }, VERSION_TIMEOUT);
  }, []);

  useEffect(
    () => () => {
      if (cloudSaveTimerRef.current !== null) {
        window.clearTimeout(cloudSaveTimerRef.current);
      }
    },
    [],
  );

  const [excalidrawAPI, excalidrawRefCallback] =
    useCallbackRefState<ExcalidrawImperativeAPI>();

  const [collabAPI] = useAtom(collabAPIAtom);
  const [, setCollabDialogShown] = useAtom(collabDialogShownAtom);
  const [aiDiagramDialogShown, setAIDiagramDialogShown] = useState(false);
  const [editorDialogMode, setEditorDialogMode] = useState<
    "commands" | "search" | null
  >(null);
  const [cloudWorkspaceOpen, setCloudWorkspaceOpen] = useState(false);
  const [presentationOpen, setPresentationOpen] = useState(false);
  const requestCloudSharePassword = () =>
    new Promise<string | null>((resolve) => {
      cloudSharePasswordResolver.current = (result) =>
        resolve(typeof result === "string" ? result : null);
      setCloudSharePasswordMode("open");
      setCloudSharePassword("");
      setCloudSharePasswordOpen(true);
    });
  const requestShareLinkOptions = () =>
    new Promise<ShareLinkOptions | null>((resolve) => {
      cloudSharePasswordResolver.current = (result) =>
        resolve(typeof result === "object" ? result : null);
      setCloudSharePasswordMode("create");
      setCloudSharePassword("");
      setShareLinkExpiration("never");
      setCloudSharePasswordOpen(true);
    });
  const resolveCloudSharePassword = (
    result: string | ShareLinkOptions | null,
  ) => {
    setCloudSharePasswordOpen(false);
    cloudSharePasswordResolver.current?.(result);
    cloudSharePasswordResolver.current = null;
  };
  const [isCollaborating] = useAtomWithInitialValue(isCollaboratingAtom, () => {
    return isCollaborationLink(window.location.href);
  });

  useEffect(() => {
    const handleEditorShortcuts = (event: KeyboardEvent) => {
      if (
        isWritableElement(event.target) ||
        !(event.ctrlKey || event.metaKey) ||
        event.altKey
      ) {
        return;
      }
      if (event.key === "/") {
        event.preventDefault();
        setEditorDialogMode("commands");
      } else if (event.key.toLowerCase() === "f") {
        event.preventDefault();
        setEditorDialogMode("search");
      }
    };
    window.addEventListener("keydown", handleEditorShortcuts);
    return () => window.removeEventListener("keydown", handleEditorShortcuts);
  }, []);

  useHandleLibrary({
    excalidrawAPI,
    getInitialLibraryItems: getLibraryItemsFromStorage,
  });

  useEffect(() => {
    if (!collabAPI || !excalidrawAPI) {
      return;
    }

    const loadImages = (
      data: ResolutionType<typeof initializeScene>,
      isInitialLoad = false,
    ) => {
      if (!data.scene) {
        return;
      }
      if (collabAPI.isCollaborating()) {
        if (data.scene.elements) {
          collabAPI
            .fetchImageFilesFromFirebase({
              elements: data.scene.elements,
              forceFetchFiles: true,
            })
            .then(({ loadedFiles, erroredFiles }) => {
              excalidrawAPI.addFiles(loadedFiles);
              updateStaleImageStatuses({
                excalidrawAPI,
                erroredFiles,
                elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
              });
            });
        }
      } else {
        const allContainerListElements =
          getAllContainerListElementsFromStorage();

        const fileIds =
          // data.scene.elements?.reduce((acc, element) => {
          allContainerListElements?.reduce((acc, element) => {
            if (isInitializedImageElement(element)) {
              return acc.concat(element.fileId);
            }
            return acc;
          }, [] as FileId[]) || [];

        if (data.isExternalScene) {
          loadFilesFromFirebase(
            `${FIREBASE_STORAGE_PREFIXES.shareLinkFiles}/${data.id}`,
            data.key,
            fileIds,
            "official",
          ).then(({ loadedFiles, erroredFiles }) => {
            excalidrawAPI.addFiles(loadedFiles);
            updateStaleImageStatuses({
              excalidrawAPI,
              erroredFiles,
              elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
            });
          });
        } else if (isInitialLoad) {
          if (fileIds.length) {
            LocalData.fileStorage
              .getFiles(fileIds)
              .then(({ loadedFiles, erroredFiles }) => {
                if (loadedFiles.length) {
                  excalidrawAPI.addFiles(loadedFiles);
                }
                updateStaleImageStatuses({
                  excalidrawAPI,
                  erroredFiles,
                  elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
                });
              });
          }
          // on fresh load, clear unused files from IDB (from previous
          // session)
          LocalData.fileStorage.clearObsoleteFiles({ currentFileIds: fileIds });
        }
      }
    };

    initializeScene({
      collabAPI,
      excalidrawAPI,
      requestCloudSharePassword,
    })
      .then(async (data) => {
        loadImages(data, /* isInitialLoad */ true);
        initialStatePromiseRef.current.promise.resolve(data.scene);
      })
      .catch((error) => {
        setErrorMessage(error instanceof Error ? error.message : String(error));
        initialStatePromiseRef.current.promise.resolve(null);
      });

    const onHashChange = async (event: HashChangeEvent) => {
      event.preventDefault();
      const libraryUrlTokens = parseLibraryTokensFromUrl();
      if (!libraryUrlTokens) {
        if (
          collabAPI.isCollaborating() &&
          !isCollaborationLink(window.location.href)
        ) {
          collabAPI.stopCollaboration(false);
        }
        excalidrawAPI.updateScene({ appState: { isLoading: true } });

        initializeScene({
          collabAPI,
          excalidrawAPI,
          requestCloudSharePassword,
        })
          .then((data) => {
            loadImages(data);
            if (data.scene) {
              excalidrawAPI.updateScene({
                ...data.scene,
                ...restore(data.scene, null, null),
                commitToHistory: true,
              });
            }
          })
          .catch((error) => {
            setErrorMessage(
              error instanceof Error ? error.message : String(error),
            );
            excalidrawAPI.updateScene({ appState: { isLoading: false } });
          });
      }
    };

    const titleTimeout = setTimeout(
      () => (document.title = APP_NAME),
      TITLE_TIMEOUT,
    );

    const syncData = debounce(() => {
      if (isTestEnv()) {
        return;
      }
      if (!document.hidden && !collabAPI.isCollaborating()) {
        // don't sync if local state is newer or identical to browser state
        if (isBrowserStorageStateNewer(STORAGE_KEYS.VERSION_DATA_STATE)) {
          const localDataState = importFromLocalStorage();
          const username = importUsernameFromLocalStorage();
          let langCode = languageDetector.detect() || defaultLang.code;
          if (Array.isArray(langCode)) {
            langCode = langCode[0];
          }
          setLangCode(langCode);
          excalidrawAPI.updateScene({
            ...localDataState,
          });
          excalidrawAPI.updateLibrary({
            libraryItems: getLibraryItemsFromStorage(),
          });
          collabAPI.setUsername(username || "");
        }

        if (isBrowserStorageStateNewer(STORAGE_KEYS.VERSION_FILES)) {
          const elements = excalidrawAPI.getSceneElementsIncludingDeleted();
          const currFiles = excalidrawAPI.getFiles();
          const fileIds =
            elements?.reduce((acc, element) => {
              if (
                isInitializedImageElement(element) &&
                // only load and update images that aren't already loaded
                !currFiles[element.fileId]
              ) {
                return acc.concat(element.fileId);
              }
              return acc;
            }, [] as FileId[]) || [];
          if (fileIds.length) {
            LocalData.fileStorage
              .getFiles(fileIds)
              .then(({ loadedFiles, erroredFiles }) => {
                if (loadedFiles.length) {
                  excalidrawAPI.addFiles(loadedFiles);
                }
                updateStaleImageStatuses({
                  excalidrawAPI,
                  erroredFiles,
                  elements: excalidrawAPI.getSceneElementsIncludingDeleted(),
                });
              });
          }
        }
      }
    }, SYNC_BROWSER_TABS_TIMEOUT);

    const onUnload = () => {
      LocalData.flushSave();
    };

    const visibilityChange = (event: FocusEvent | Event) => {
      if (event.type === EVENT.BLUR || document.hidden) {
        LocalData.flushSave();
      }
      if (
        event.type === EVENT.VISIBILITY_CHANGE ||
        event.type === EVENT.FOCUS
      ) {
        syncData();
      }
    };

    window.addEventListener(EVENT.HASHCHANGE, onHashChange, false);
    window.addEventListener(EVENT.UNLOAD, onUnload, false);
    window.addEventListener(EVENT.BLUR, visibilityChange, false);
    document.addEventListener(EVENT.VISIBILITY_CHANGE, visibilityChange, false);
    window.addEventListener(EVENT.FOCUS, visibilityChange, false);
    return () => {
      window.removeEventListener(EVENT.HASHCHANGE, onHashChange, false);
      window.removeEventListener(EVENT.UNLOAD, onUnload, false);
      window.removeEventListener(EVENT.BLUR, visibilityChange, false);
      window.removeEventListener(EVENT.FOCUS, visibilityChange, false);
      document.removeEventListener(
        EVENT.VISIBILITY_CHANGE,
        visibilityChange,
        false,
      );
      clearTimeout(titleTimeout);
    };
  }, [collabAPI, excalidrawAPI, setLangCode]);

  useEffect(() => {
    const unloadHandler = (event: BeforeUnloadEvent) => {
      LocalData.flushSave();

      if (
        excalidrawAPI &&
        LocalData.fileStorage.shouldPreventUnload(
          excalidrawAPI.getSceneElements(),
        )
      ) {
        preventUnload(event);
      }
    };
    window.addEventListener(EVENT.BEFORE_UNLOAD, unloadHandler);
    return () => {
      window.removeEventListener(EVENT.BEFORE_UNLOAD, unloadHandler);
    };
  }, [excalidrawAPI]);

  useEffect(() => {
    languageDetector.cacheUserLanguage(langCode);
  }, [langCode]);

  const [theme, setTheme] = useState<Theme>(
    () =>
      localStorage.getItem(STORAGE_KEYS.LOCAL_STORAGE_THEME) ||
      // FIXME migration from old LS scheme. Can be removed later. #5660
      importFromLocalStorage().appState?.theme ||
      THEME.LIGHT,
  );

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.LOCAL_STORAGE_THEME, theme);
    // currently only used for body styling during init (see public/index.html),
    // but may change in the future
    document.documentElement.classList.toggle("dark", theme === THEME.DARK);
  }, [theme]);

  const onChange = (
    elements: readonly ExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
  ) => {
    if (collabAPI?.isCollaborating()) {
      collabAPI.syncElements(elements);
    }

    setTheme(appState.theme);

    const activeCloudSceneId = localStorage.getItem(
      "excalidraw_cloud_active_scene",
    );
    const activeCloudOwnerUid = localStorage.getItem(
      "excalidraw_cloud_active_scene_owner",
    );
    const activeCloudContainerId = localStorage.getItem(
      "excalidraw_cloud_active_scene_container_name",
    );
    if (
      activeCloudSceneId &&
      activeCloudOwnerUid &&
      activeCloudContainerId === getContainerNameFromStorage() &&
      !appState.viewModeEnabled &&
      !collabAPI?.isCollaborating()
    ) {
      if (cloudSaveTimerRef.current !== null) {
        window.clearTimeout(cloudSaveTimerRef.current);
      }
      cloudSaveTimerRef.current = window.setTimeout(() => {
        autoSaveCloudScene(activeCloudOwnerUid, activeCloudSceneId, {
          elements,
          files,
          appState: {
            name: appState.name,
            theme: appState.theme,
            viewBackgroundColor: appState.viewBackgroundColor,
          },
        })
          .then(() => {
            cloudSaveFailureRef.current = false;
          })
          .catch((error) => {
            if (!cloudSaveFailureRef.current) {
              cloudSaveFailureRef.current = true;
              setErrorMessage(
                error instanceof Error
                  ? error.message
                  : t("cloudWorkspace.autoSaveFailed"),
              );
            }
          });
      }, 1200);
    }

    // this check is redundant, but since this is a hot path, it's best
    // not to evaludate the nested expression every time
    if (!LocalData.isSavePaused()) {
      LocalData.save(elements, appState, files, () => {
        if (excalidrawAPI) {
          let didChange = false;

          const elements = excalidrawAPI
            .getSceneElementsIncludingDeleted()
            .map((element) => {
              if (
                LocalData.fileStorage.shouldUpdateImageElementStatus(element)
              ) {
                const newElement = newElementWith(element, { status: "saved" });
                if (newElement !== element) {
                  didChange = true;
                }
                return newElement;
              }
              return element;
            });

          if (didChange) {
            excalidrawAPI.updateScene({
              elements,
            });
          }
        }
      });
    }
  };

  const onExportToBackend = async (
    exportedElements: readonly NonDeletedExcalidrawElement[],
    appState: AppState,
    files: BinaryFiles,
    canvas: HTMLCanvasElement | null,
  ) => {
    if (exportedElements.length === 0) {
      return window.alert(t("alerts.cannotExportEmptyCanvas"));
    }
    const shareOptions = await requestShareLinkOptions();
    if (shareOptions === null) {
      return;
    }
    if (canvas) {
      try {
        await exportToBackend(
          exportedElements,
          {
            ...appState,
            viewBackgroundColor: appState.exportBackground
              ? appState.viewBackgroundColor
              : getDefaultAppState().viewBackgroundColor,
          },
          files,
          shareOptions.password,
          shareOptions.expiresAt,
        );
      } catch (error: any) {
        if (error.name !== "AbortError") {
          const { width, height } = canvas;
          console.error(error, { width, height });
          setErrorMessage(error.message);
        }
      }
    }
  };

  const renderCustomStats = (
    elements: readonly NonDeletedExcalidrawElement[],
    appState: AppState,
  ) => {
    return (
      <CustomStats
        setToast={(message) => excalidrawAPI!.setToast({ message })}
        appState={appState}
        elements={elements}
      />
    );
  };

  const onLibraryChange = async (items: LibraryItems) => {
    try {
      await saveLibraryItemsToStorage(items);
    } catch (error: any) {
      setErrorMessage(error?.message || t("alerts.errorAddingToLibrary"));
      throw error;
    }
  };

  return (
    <div
      style={{ height: "100%" }}
      className={clsx("excalidraw-app", {
        "is-collaborating": isCollaborating,
      })}
    >
      <Excalidraw
        ref={excalidrawRefCallback}
        name={getContainerNameFromStorage()}
        onChange={onChange}
        initialData={initialStatePromiseRef.current.promise}
        isCollaborating={isCollaborating}
        onPointerUpdate={collabAPI?.onPointerUpdate}
        UIOptions={{
          canvasActions: {
            toggleTheme: true,
            export: {
              onExportToBackend,
              renderCustomUI: (elements, appState, files) => {
                return (
                  <ExportToExcalidrawPlus
                    elements={elements}
                    appState={appState}
                    files={files}
                    onError={(error) => {
                      excalidrawAPI?.updateScene({
                        appState: {
                          errorMessage: error.message,
                        },
                      });
                    }}
                  />
                );
              },
            },
          },
        }}
        langCode={langCode}
        renderCustomStats={renderCustomStats}
        detectScroll={false}
        handleKeyboardGlobally={true}
        onLibraryChange={onLibraryChange}
        autoFocus={true}
        theme={theme}
        // renderTopRightUI={(isMobile) => {
        //   if (isMobile) {
        //     return null;
        //   }
        //   return (
        //     <LiveCollaborationTrigger
        //       isCollaborating={isCollaborating}
        //       onSelect={() => setCollabDialogShown(true)}
        //     />
        //   );
        // }}
      >
        <AppMainMenu
          setCollabDialogShown={setCollabDialogShown}
          isCollaborating={isCollaborating}
          onAIDiagramClick={() => setAIDiagramDialogShown(true)}
          onSearchClick={() => setEditorDialogMode("search")}
          onCommandPaletteClick={() => setEditorDialogMode("commands")}
          onCloudWorkspaceClick={() => setCloudWorkspaceOpen(true)}
          onPresentationClick={() => setPresentationOpen(true)}
        />
        <AppWelcomeScreen setCollabDialogShown={setCollabDialogShown} />
        <AppFooter />
      </Excalidraw>
      {excalidrawAPI && <Collab excalidrawAPI={excalidrawAPI} />}
      <CollaborationMedia
        collabAPI={collabAPI}
        isCollaborating={isCollaborating}
      />
      <AIDiagramDialog
        isOpen={aiDiagramDialogShown}
        onClose={() => setAIDiagramDialogShown(false)}
        excalidrawAPI={excalidrawAPI || null}
      />
      <EditorCommandDialog
        mode={editorDialogMode}
        onClose={() => setEditorDialogMode(null)}
        onModeChange={setEditorDialogMode}
        onOpenAI={() => setAIDiagramDialogShown(true)}
        onOpenCollaboration={() => setCollabDialogShown(true)}
        excalidrawAPI={excalidrawAPI || null}
      />
      <CloudWorkspaceDialog
        isOpen={cloudWorkspaceOpen}
        onClose={() => setCloudWorkspaceOpen(false)}
        excalidrawAPI={excalidrawAPI || null}
      />
      {cloudSharePasswordOpen && (
        <Dialog
          title={
            cloudSharePasswordMode === "create"
              ? t("cloudWorkspace.createShareLinkPasswordTitle")
              : t("cloudWorkspace.sharePasswordTitle")
          }
          onCloseRequest={() => resolveCloudSharePassword(null)}
          closeOnClickOutside={false}
        >
          <form
            className="CloudSharePasswordDialog"
            onSubmit={(event) => {
              event.preventDefault();
              resolveCloudSharePassword(
                cloudSharePasswordMode === "create"
                  ? {
                      password: cloudSharePassword,
                      expiresAt: getCloudShareExpiresAt(shareLinkExpiration),
                    }
                  : cloudSharePassword,
              );
            }}
          >
            <p>
              {t(
                cloudSharePasswordMode === "create"
                  ? "cloudWorkspace.createShareLinkPasswordPrompt"
                  : "cloudWorkspace.sharePasswordPrompt",
              )}
            </p>
            <input
              autoFocus
              className="CloudWorkspaceDialog__input"
              type="password"
              autoComplete="current-password"
              required={cloudSharePasswordMode === "open"}
              placeholder={
                cloudSharePasswordMode === "create"
                  ? t("cloudWorkspace.sharePasswordOptional")
                  : undefined
              }
              value={cloudSharePassword}
              onChange={(event) => setCloudSharePassword(event.target.value)}
              aria-label={t("cloudWorkspace.sharePassword")}
            />
            {cloudSharePasswordMode === "create" && (
              <>
                <label htmlFor="share-link-expiration">
                  {t("cloudWorkspace.shareExpiration")}
                </label>
                <select
                  id="share-link-expiration"
                  className="CloudWorkspaceDialog__input"
                  value={shareLinkExpiration}
                  onChange={(event) =>
                    setShareLinkExpiration(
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
              </>
            )}
            <button
              className="excalidraw-button CloudWorkspaceDialog__primary"
              type="submit"
            >
              {t(
                cloudSharePasswordMode === "create"
                  ? "cloudWorkspace.continue"
                  : "cloudWorkspace.openSharedScene",
              )}
            </button>
          </form>
        </Dialog>
      )}
      <ScenePresentation
        isOpen={presentationOpen}
        onClose={() => setPresentationOpen(false)}
        excalidrawAPI={excalidrawAPI || null}
        isCollaborating={isCollaborating}
      />
      {errorMessage && (
        <ErrorDialog
          message={errorMessage}
          onClose={() => setErrorMessage("")}
        />
      )}
    </div>
  );
};

const ExcalidrawApp = () => {
  return (
    <TopErrorBoundary>
      <Provider unstable_createStore={() => jotaiStore}>
        <ExcalidrawWrapper />
      </Provider>
    </TopErrorBoundary>
  );
};

export default ExcalidrawApp;
