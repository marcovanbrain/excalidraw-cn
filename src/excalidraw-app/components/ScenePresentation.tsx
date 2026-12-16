import React, { useCallback, useEffect, useState } from "react";
import { Dialog } from "../../components/Dialog";
import { ExcalidrawImperativeAPI } from "../../types";
import { t } from "../../i18n";
import { isInitializedImageElement } from "../../element/typeChecks";
import { serializeAsJSON } from "../../data/json";
import { exportToCanvas, exportToSvg } from "../../scene/export";
import {
  getContainerListFromStorage,
  getContainerNameFromStorage,
  getElementsFromStorage,
  setContainerNameToStorage,
  setElementsToStorage,
} from "../data/localStorage";
import { LocalData } from "../data/LocalData";
import {
  buildPresentationPdf,
  buildPresentationSceneZip,
  buildPresentationPptx,
  buildPresentationSvgZip,
  downloadPresentationFile,
  PresentationImage,
} from "../data/presentationExport";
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
  const [isExporting, setIsExporting] = useState(false);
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

  const exportSelectedScenes = async (
    format: "pdf" | "pptx" | "svg" | "excalidraw",
  ) => {
    if (!excalidrawAPI || !selectedScenes.length || isExporting) {
      return;
    }
    setError("");
    setIsExporting(true);
    try {
      const appState = excalidrawAPI.getAppState();
      const pages: PresentationImage[] = [];
      const svgScenes: string[] = [];
      const nativeScenes: string[] = [];
      const scenes = availableScenes.filter((scene) =>
        selectedScenes.includes(scene),
      );
      for (const scene of scenes) {
        const elements = getElementsFromStorage(scene).filter(
          (element) => !element.isDeleted,
        );
        const imageIds = elements
          .filter(isInitializedImageElement)
          .map((element) => element.fileId);
        const { loadedFiles } = await LocalData.fileStorage.getFiles(imageIds);
        const files = Object.fromEntries(
          loadedFiles.map((file) => [file.id, file]),
        );
        if (format === "excalidraw") {
          nativeScenes.push(
            serializeAsJSON(
              elements,
              { ...appState, name: scene },
              files,
              "local",
            ),
          );
          continue;
        }
        if (format === "svg") {
          const svg = await exportToSvg(
            elements,
            {
              ...appState,
              exportBackground: true,
              exportEmbedScene: false,
              viewBackgroundColor: "#ffffff",
            },
            files,
          );
          svgScenes.push(svg.outerHTML);
          continue;
        }
        const canvas = await exportToCanvas(
          elements,
          appState,
          files,
          {
            exportBackground: true,
            viewBackgroundColor: "#ffffff",
            exportPadding: 32,
          },
          (width, height) => {
            const scale = Math.min(1, 1600 / width, 900 / height);
            const output = document.createElement("canvas");
            output.width = Math.max(1, Math.floor(width * scale));
            output.height = Math.max(1, Math.floor(height * scale));
            return { canvas: output, scale };
          },
        );
        const pageCanvas = document.createElement("canvas");
        pageCanvas.width = 1600;
        pageCanvas.height = 900;
        const context = pageCanvas.getContext("2d");
        if (!context) {
          throw new Error("Unable to create presentation page.");
        }
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        const fit = Math.min(
          pageCanvas.width / canvas.width,
          pageCanvas.height / canvas.height,
        );
        const drawWidth = canvas.width * fit;
        const drawHeight = canvas.height * fit;
        context.drawImage(
          canvas,
          (pageCanvas.width - drawWidth) / 2,
          (pageCanvas.height - drawHeight) / 2,
          drawWidth,
          drawHeight,
        );
        const jpeg = await new Promise<Uint8Array>((resolve, reject) => {
          pageCanvas.toBlob(
            (blob) => {
              if (!blob) {
                reject(new Error("Unable to encode presentation page."));
                return;
              }
              void blob
                .arrayBuffer()
                .then((buffer) => resolve(new Uint8Array(buffer)));
            },
            "image/jpeg",
            0.92,
          );
        });
        pages.push({ name: scene, width: 1600, height: 900, jpeg });
      }
      const blob =
        format === "excalidraw"
          ? buildPresentationSceneZip(nativeScenes)
          : format === "svg"
          ? buildPresentationSvgZip(svgScenes)
          : format === "pdf"
          ? buildPresentationPdf(pages)
          : buildPresentationPptx(pages);
      downloadPresentationFile(
        blob,
        format === "excalidraw"
          ? "excalidraw-scenes.zip"
          : format === "svg"
          ? "excalidraw-scenes-svg.zip"
          : `excalidraw-presentation.${format}`,
      );
    } catch (cause) {
      console.error("Failed to export presentation", cause);
      setError(t("presentation.exportError"));
    } finally {
      setIsExporting(false);
    }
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
        <div className="ScenePresentationDialog__exports">
          <button
            className="excalidraw-button"
            type="button"
            disabled={!selectedScenes.length || !excalidrawAPI || isExporting}
            onClick={() => void exportSelectedScenes("excalidraw")}
          >
            {isExporting
              ? t("presentation.exporting")
              : t("presentation.exportNative")}
          </button>
          <button
            className="excalidraw-button"
            type="button"
            disabled={!selectedScenes.length || !excalidrawAPI || isExporting}
            onClick={() => void exportSelectedScenes("svg")}
          >
            {isExporting
              ? t("presentation.exporting")
              : t("presentation.exportSvg")}
          </button>
          <button
            className="excalidraw-button"
            type="button"
            disabled={!selectedScenes.length || !excalidrawAPI || isExporting}
            onClick={() => void exportSelectedScenes("pdf")}
          >
            {isExporting
              ? t("presentation.exporting")
              : t("presentation.exportPdf")}
          </button>
          <button
            className="excalidraw-button"
            type="button"
            disabled={!selectedScenes.length || !excalidrawAPI || isExporting}
            onClick={() => void exportSelectedScenes("pptx")}
          >
            {isExporting
              ? t("presentation.exporting")
              : t("presentation.exportPptx")}
          </button>
        </div>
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
