import React, { useState } from "react";
import { t } from "../i18n";
import { AppState } from "../types";
import { Dialog } from "./Dialog";
import "./ExportDialog.scss";
import { ActionManager } from "../actions/manager";
import { Button } from "./Button";
import { message } from "antd";
import {
  getContainerListFromStorage,
  getContainerNameFromStorage,
  setContainerNameToStorage,
  setContainerListToStorage,
} from "../excalidraw-app/data/localStorage";
import { RESVERED_LOCALSTORAGE_KEYS } from "../excalidraw-app/app_constants";
import { LocalData } from "../excalidraw-app/data/LocalData";

export const NewSceneDialog = ({
  // elements,
  appState,
  setAppState,
}: // files,
// exportPadding = DEFAULT_EXPORT_PADDING,
// actionManager,
{
  appState: AppState;
  setAppState: React.Component<any, AppState>["setState"];
  // elements: readonly NonDeletedExcalidrawElement[];
  // files: BinaryFiles;
  // exportPadding?: number;
  actionManager: ActionManager;
}) => {
  const handleClose = React.useCallback(() => {
    setAppState({ openDialog: null });
  }, [setAppState]);

  const [newContainerName, setNewContainerName] = useState(appState.name);

  return (
    <>
      {appState.openDialog === "newScene" && (
        <Dialog onCloseRequest={handleClose} title={t("buttons.newScene")}>
          <input
            type="text"
            placeholder={t("labels.inputNewContainerName")}
            style={{ minWidth: 500 }}
            value={newContainerName}
            onChange={(e) => {
              setNewContainerName(e.target.value);
            }}
          />
          <Button
            style={{
              whiteSpace: "nowrap",
              padding: "0 20px",
              marginTop: 10,
              width: 70,
              backgroundColor: "#6965db",
              color: "#fff",
            }}
            onSelect={async () => {
              const containerList: string[] = getContainerListFromStorage();
              const sceneName = newContainerName.trim();

              if (!sceneName) {
                message.error("Enter a name for the new scene.");
                return;
              }

              if (
                containerList.includes(sceneName) ||
                localStorage.getItem(sceneName) !== null
              ) {
                message.error(`A scene named “${sceneName}” already exists.`);
                return;
              }

              if (
                RESVERED_LOCALSTORAGE_KEYS.some(
                  (key) => key.toLowerCase() === sceneName.toLowerCase(),
                ) ||
                sceneName.toLowerCase().startsWith("excalidraw_")
              ) {
                message.error("Scene names cannot start with “excalidraw_”.");
                return;
              }

              const previousSceneName = getContainerNameFromStorage();

              try {
                // Flush any pending autosave while the current scene is still
                // active so it cannot write over the new scene after switching.
                await LocalData.flushSave();
                // Write the new scene before switching the active scene. If
                // storage is full, this leaves the current scene untouched.
                localStorage.setItem(sceneName, "[]");
                setContainerListToStorage([...containerList, sceneName]);
                setContainerNameToStorage(sceneName);
              } catch {
                localStorage.removeItem(sceneName);
                try {
                  setContainerListToStorage(containerList);
                  setContainerNameToStorage(previousSceneName);
                } catch {
                  // Keep the original storage error visible to the user.
                }
                message.error(
                  "Could not create the scene. Check available browser storage and try again.",
                );
                return;
              }

              window.location.reload();
            }}
          >
            {t("buttons.confirm")}
          </Button>
        </Dialog>
      )}
    </>
  );
};
