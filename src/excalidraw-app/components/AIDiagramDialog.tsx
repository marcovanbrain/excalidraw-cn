import React, { useEffect, useState } from "react";
import { Dialog } from "../../components/Dialog";
import { ExcalidrawImperativeAPI } from "../../types";
import { t } from "../../i18n";
import { mermaidToElements } from "../ai/mermaid";
import "./AIDiagramDialog.scss";

const SETTINGS_KEY = "excalidraw_ai_settings_v1";
const OPENROUTER_MODELS = [
  {
    id: "google/gemma-4-31b-it:free",
    name: "Gemma 4 31B · free",
  },
  {
    id: "qwen/qwen3.6-plus:free",
    name: "Qwen 3.6 Plus · free",
  },
  {
    id: "openrouter/free",
    name: "OpenRouter free model · automatic",
  },
];

type AISettings = { apiKey: string; model: string };

const getSettings = (): AISettings => {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return {
      apiKey: typeof saved.apiKey === "string" ? saved.apiKey : "",
      model: OPENROUTER_MODELS.some((model) => model.id === saved.model)
        ? saved.model
        : OPENROUTER_MODELS[0].id,
    };
  } catch {
    return { apiKey: "", model: OPENROUTER_MODELS[0].id };
  }
};

const cleanMermaidResponse = (content: string) => {
  const trimmed = content.trim();
  const fenced = trimmed.match(/^```(?:mermaid)?\s*([\s\S]*?)\s*```$/i);
  return (fenced ? fenced[1] : trimmed).trim();
};

export const AIDiagramDialog = ({
  isOpen,
  onClose,
  excalidrawAPI,
}: {
  isOpen: boolean;
  onClose: () => void;
  excalidrawAPI: ExcalidrawImperativeAPI | null;
}) => {
  const [settings, setSettings] = useState<AISettings>(getSettings);
  const [prompt, setPrompt] = useState("");
  const [mermaid, setMermaid] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // The dialog remains usable when browser storage is unavailable.
    }
  }, [settings]);

  if (!isOpen) {
    return null;
  }

  const generateDiagram = async () => {
    if (!settings.apiKey.trim()) {
      setError(t("aiDiagram.missingKey"));
      return;
    }
    if (!prompt.trim()) {
      setError(t("aiDiagram.missingPrompt"));
      return;
    }

    setError("");
    setIsGenerating(true);
    try {
      const response = await fetch(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${settings.apiKey.trim()}`,
            "Content-Type": "application/json",
            "HTTP-Referer": window.location.origin,
            "X-Title": "Excalidraw CN",
          },
          body: JSON.stringify({
            model: settings.model,
            temperature: 0.2,
            messages: [
              {
                role: "system",
                content:
                  "Convert the user's request into a Mermaid flowchart. Return only valid Mermaid source, no Markdown fences or explanation. Start with `flowchart TD` or `flowchart LR`. Put one directed edge on each line. Use only node forms A[Label], A(Label), A{Label}, and arrows -->, --- or -.->. Keep labels concise and preserve the user's language.",
              },
              { role: "user", content: prompt.trim() },
            ],
          }),
        },
      );

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(
          payload?.error?.message ||
            t("aiDiagram.providerError", { status: response.status }),
        );
      }

      const content = payload?.choices?.[0]?.message?.content;
      if (typeof content !== "string" || !content.trim()) {
        throw new Error(t("aiDiagram.emptyResponse"));
      }
      setMermaid(cleanMermaidResponse(content));
    } catch (requestError) {
      setError(
        requestError instanceof Error
          ? requestError.message
          : t("aiDiagram.requestError"),
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const addDiagramToCanvas = () => {
    if (!excalidrawAPI) {
      setError(t("aiDiagram.canvasLoading"));
      return;
    }

    try {
      const appState = excalidrawAPI.getAppState();
      const zoom = appState.zoom.value;
      const elements = mermaidToElements(mermaid, {
        x: appState.width / (2 * zoom) - appState.scrollX,
        y: appState.height / (2 * zoom) - appState.scrollY,
      });
      excalidrawAPI.updateScene({
        elements: [...excalidrawAPI.getSceneElements(), ...elements],
        commitToHistory: true,
      });
      excalidrawAPI.scrollToContent(elements);
      excalidrawAPI.setToast({ message: t("aiDiagram.added") });
      onClose();
    } catch (conversionError) {
      setError(
        conversionError instanceof Error
          ? conversionError.message
          : t("aiDiagram.convertError"),
      );
    }
  };

  return (
    <Dialog
      onCloseRequest={onClose}
      title={t("aiDiagram.title")}
      closeOnClickOutside={!isGenerating}
    >
      <div className="AIDiagramDialog">
        <p className="AIDiagramDialog__description">
          {t("aiDiagram.description")}
        </p>

        <label className="AIDiagramDialog__label" htmlFor="ai-diagram-model">
          {t("aiDiagram.freeModel")}
        </label>
        <select
          id="ai-diagram-model"
          className="AIDiagramDialog__input"
          value={settings.model}
          onChange={(event) =>
            setSettings({ ...settings, model: event.target.value })
          }
        >
          {OPENROUTER_MODELS.map((model) => (
            <option key={model.id} value={model.id}>
              {model.name}
            </option>
          ))}
        </select>

        <label className="AIDiagramDialog__label" htmlFor="ai-diagram-key">
          {t("aiDiagram.apiKey")}
        </label>
        <input
          id="ai-diagram-key"
          className="AIDiagramDialog__input"
          type="password"
          autoComplete="off"
          value={settings.apiKey}
          onChange={(event) =>
            setSettings({ ...settings, apiKey: event.target.value })
          }
          placeholder={t("aiDiagram.keyPlaceholder")}
        />
        <p className="AIDiagramDialog__hint">
          {t("aiDiagram.keyHelp")}{" "}
          <a href="https://openrouter.ai/keys" target="_blank" rel="noreferrer">
            {t("aiDiagram.keyHelpLink")}
          </a>
          .
        </p>

        <label className="AIDiagramDialog__label" htmlFor="ai-diagram-prompt">
          {t("aiDiagram.promptLabel")}
        </label>
        <textarea
          id="ai-diagram-prompt"
          className="AIDiagramDialog__input AIDiagramDialog__textarea"
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder={t("aiDiagram.promptPlaceholder")}
          rows={3}
        />
        <button
          className="excalidraw-button AIDiagramDialog__primary"
          type="button"
          disabled={isGenerating}
          onClick={generateDiagram}
        >
          {isGenerating ? t("aiDiagram.generating") : t("aiDiagram.generate")}
        </button>

        <label className="AIDiagramDialog__label" htmlFor="ai-diagram-code">
          {t("aiDiagram.source")}
        </label>
        <textarea
          id="ai-diagram-code"
          className="AIDiagramDialog__input AIDiagramDialog__textarea AIDiagramDialog__code"
          value={mermaid}
          onChange={(event) => setMermaid(event.target.value)}
          placeholder={t("aiDiagram.sourcePlaceholder")}
          rows={7}
          spellCheck={false}
        />
        {error && (
          <p className="AIDiagramDialog__error" role="alert">
            {error}
          </p>
        )}
        <div className="AIDiagramDialog__actions">
          <button className="excalidraw-button" type="button" onClick={onClose}>
            {t("aiDiagram.close")}
          </button>
          <button
            className="excalidraw-button AIDiagramDialog__primary"
            type="button"
            disabled={!mermaid.trim()}
            onClick={addDiagramToCanvas}
          >
            {t("aiDiagram.add")}
          </button>
        </div>
      </div>
    </Dialog>
  );
};
