import React, { useEffect, useMemo, useState } from "react";
import { Dialog } from "../../components/Dialog";
import { ExcalidrawElement, ExcalidrawTextElement } from "../../element/types";
import { ExcalidrawImperativeAPI } from "../../types";
import { t } from "../../i18n";
import "./EditorCommandDialog.scss";

type Mode = "commands" | "search";

export const EditorCommandDialog = ({
  mode,
  onClose,
  onModeChange,
  onOpenAI,
  onOpenCollaboration,
  excalidrawAPI,
}: {
  mode: Mode | null;
  onClose: () => void;
  onModeChange: (mode: Mode) => void;
  onOpenAI: () => void;
  onOpenCollaboration: () => void;
  excalidrawAPI: ExcalidrawImperativeAPI | null;
}) => {
  const [query, setQuery] = useState("");
  useEffect(() => setQuery(""), [mode]);

  const commands = useMemo(
    () => [
      {
        id: "search",
        label: t("editor.searchCanvas"),
        action: () => onModeChange("search"),
      },
      { id: "ai", label: t("aiDiagram.open"), action: onOpenAI },
      {
        id: "collaboration",
        label: t("labels.liveCollaboration"),
        action: onOpenCollaboration,
      },
      {
        id: "newScene",
        label: t("buttons.newScene"),
        action: () =>
          excalidrawAPI?.updateScene({ appState: { openDialog: "newScene" } }),
      },
      {
        id: "switchScene",
        label: t("buttons.switchScene"),
        action: () =>
          excalidrawAPI?.updateScene({
            appState: { openDialog: "switchScene" },
          }),
      },
      {
        id: "export",
        label: t("buttons.exportImage"),
        action: () =>
          excalidrawAPI?.updateScene({
            appState: { openDialog: "imageExport" },
          }),
      },
      {
        id: "help",
        label: t("helpDialog.title"),
        action: () =>
          excalidrawAPI?.updateScene({ appState: { openDialog: "help" } }),
      },
    ],
    [excalidrawAPI, onModeChange, onOpenAI, onOpenCollaboration],
  );

  const results = useMemo(() => {
    if (mode !== "search" || !excalidrawAPI || !query.trim()) {
      return [];
    }
    return excalidrawAPI
      .getSceneElements()
      .filter(
        (element): element is ExcalidrawTextElement =>
          element.type === "text" &&
          element.text
            .toLocaleLowerCase()
            .includes(query.trim().toLocaleLowerCase()),
      )
      .slice(0, 50);
  }, [mode, query, excalidrawAPI]);

  if (!mode) {
    return null;
  }

  const runCommand = (action: () => void) => {
    action();
    if (mode === "commands") {
      onClose();
    }
  };

  const focusElement = (element: ExcalidrawElement) => {
    if (!excalidrawAPI) {
      return;
    }
    excalidrawAPI.updateScene({
      appState: { selectedElementIds: { [element.id]: true } },
    });
    excalidrawAPI.scrollToContent(element);
    onClose();
  };

  const visibleCommands = commands.filter((command) =>
    command.label
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase()),
  );

  return (
    <Dialog
      onCloseRequest={onClose}
      title={
        mode === "search"
          ? t("editor.searchCanvas")
          : t("editor.commandPalette")
      }
      small
    >
      <div className="EditorCommandDialog">
        <input
          className="EditorCommandDialog__search"
          type="search"
          autoComplete="off"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={
            mode === "search"
              ? t("editor.searchPlaceholder")
              : t("editor.commandPlaceholder")
          }
          aria-label={
            mode === "search"
              ? t("editor.searchCanvas")
              : t("editor.commandPalette")
          }
        />
        {mode === "commands" ? (
          <div className="EditorCommandDialog__list" role="listbox">
            {visibleCommands.map((command) => (
              <button
                type="button"
                className="EditorCommandDialog__result"
                key={command.id}
                onClick={() => runCommand(command.action)}
              >
                {command.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="EditorCommandDialog__list" role="listbox">
            {!query.trim() && (
              <p className="EditorCommandDialog__empty">
                {t("editor.searchPrompt")}
              </p>
            )}
            {query.trim() && !results.length && (
              <p className="EditorCommandDialog__empty">
                {t("editor.noSearchResults")}
              </p>
            )}
            {results.map((element) => (
              <button
                type="button"
                className="EditorCommandDialog__result"
                key={element.id}
                onClick={() => focusElement(element)}
              >
                {element.text.replace(/\n/g, " ")}
              </button>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
};
