import React, { useCallback, useEffect, useState } from "react";
import { Dialog } from "../../components/Dialog";
import { ExcalidrawImperativeAPI } from "../../types";
import { t } from "../../i18n";
import {
  getContainerListFromStorage,
  getContainerNameFromStorage,
  getElementsFromStorage,
  setContainerNameToStorage,
  setElementsToStorage,
} from "../data/localStorage";
import "./ScenePresentation.scss";

export const ScenePresentation = ({
  isOpen,
  onClose,
  excalidrawAPI,
  isCollaborating,
}: {
  isOpen: boolean;
  onClose: () => void;
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  isCollaborating: boolean;
}) => {
  const [availableScenes, setAvailableScenes] = useState<string[]>([]);
  const [selectedScenes, setSelectedScenes] = useState<string[]>([]);
  const [presentationScenes, setPresentationScenes] = useState<string[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [returnScene, setReturnScene] = useState("");
  const [isPresenting, setIsPresenting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (isOpen) {
      const scenes = getContainerListFromStorage();
      setAvailableScenes(scenes);
      setSelectedScenes(scenes);
      setError("");
    }
  }, [isOpen]);

  const loadSceneAt = useCallback(
    (index: number, sceneNames?: string[]) => {
      const scenes = sceneNames || presentationScenes;
      if (!excalidrawAPI || !scenes.length) {
        return;
      }
      const safeIndex = Math.max(0, Math.min(index, scenes.length - 1));
      const sceneName = scenes[safeIndex];
      setElementsToStorage([
        ...excalidrawAPI.getSceneElementsIncludingDeleted(),
      ]);
      setContainerNameToStorage(sceneName);
      const elements = getElementsFromStorage(sceneName);
      excalidrawAPI.updateScene({
        elements,
        appState: {
          viewModeEnabled: true,
          selectedElementIds: {},
          openDialog: null,
        },
        commitToHistory: false,
      });
      excalidrawAPI.scrollToContent(elements);
      setCurrentIndex(safeIndex);
    },
    [excalidrawAPI, presentationScenes],
  );

  const stopPresentation = useCallback(() => {
    if (excalidrawAPI) {
      setElementsToStorage([
        ...excalidrawAPI.getSceneElementsIncludingDeleted(),
      ]);
      setContainerNameToStorage(returnScene);
      const elements = getElementsFromStorage(returnScene);
      excalidrawAPI.updateScene({
        elements,
        appState: {
          viewModeEnabled: false,
          selectedElementIds: {},
          openDialog: null,
        },
        commitToHistory: false,
      });
      excalidrawAPI.scrollToContent(elements);
    }
    setIsPresenting(false);
    setPresentationScenes([]);
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => undefined);
    }
  }, [excalidrawAPI, returnScene]);

  useEffect(() => {
    if (!isPresenting) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        stopPresentation();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        loadSceneAt(currentIndex + 1);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        loadSceneAt(currentIndex - 1);
      }
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [isPresenting, currentIndex, loadSceneAt, stopPresentation]);

  const startPresentation = () => {
    if (isCollaborating) {
      setError(t("presentation.collabWarning"));
      return;
    }
    if (!excalidrawAPI || !selectedScenes.length) {
      setError(t("presentation.selectScene"));
      return;
    }
    const originalScene = getContainerNameFromStorage();
    const scenes = availableScenes.filter((scene) =>
      selectedScenes.includes(scene),
    );
    const startingIndex = Math.max(
      0,
      scenes.indexOf(originalScene) >= 0 ? scenes.indexOf(originalScene) : 0,
    );
    setReturnScene(originalScene);
    setPresentationScenes(scenes);
    setIsPresenting(true);
    onClose();
    if (document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => undefined);
    }
    loadSceneAt(startingIndex, scenes);
  };

  if (isPresenting) {
    return (
      <div
        className="ScenePresentation"
        role="region"
        aria-label={t("presentation.title")}
      >
        <button
          className="excalidraw-button ScenePresentation__exit"
          type="button"
          onClick={stopPresentation}
        >
          {t("presentation.exit")}
        </button>
        <div className="ScenePresentation__controls">
          <button
            className="excalidraw-button"
            type="button"
            disabled={currentIndex === 0}
            onClick={() => loadSceneAt(currentIndex - 1)}
            aria-label={t("presentation.previous")}
          >
            ←
          </button>
          <span aria-live="polite">
            {currentIndex + 1} / {presentationScenes.length} ·{" "}
            {presentationScenes[currentIndex]}
          </span>
          <button
            className="excalidraw-button"
            type="button"
            disabled={currentIndex === presentationScenes.length - 1}
            onClick={() => loadSceneAt(currentIndex + 1)}
            aria-label={t("presentation.next")}
          >
            →
          </button>
        </div>
      </div>
    );
  }

  if (!isOpen) {
    return null;
  }

  return (
    <Dialog
      onCloseRequest={onClose}
      title={t("presentation.title")}
      closeOnClickOutside
    >
      <div className="ScenePresentationDialog">
        <p>{t("presentation.description")}</p>
        <div className="ScenePresentationDialog__list">
          {availableScenes.map((scene) => (
            <label key={scene}>
              <input
                type="checkbox"
                checked={selectedScenes.includes(scene)}
                onChange={(event) =>
                  setSelectedScenes((current) =>
                    event.target.checked
                      ? [...current, scene]
                      : current.filter((item) => item !== scene),
                  )
                }
              />
              {scene}
            </label>
          ))}
        </div>
        {error && <p className="ScenePresentationDialog__error">{error}</p>}
        <button
          className="excalidraw-button ScenePresentationDialog__start"
          type="button"
          disabled={!selectedScenes.length || !excalidrawAPI || isCollaborating}
          onClick={startPresentation}
        >
          {t("presentation.start")}
        </button>
      </div>
    </Dialog>
  );
};
