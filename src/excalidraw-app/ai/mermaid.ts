import { DEFAULT_FONT_FAMILY } from "../../constants";
import {
  newLinearElement,
  newElement,
  newTextElement,
} from "../../element/newElement";
import { newElementWith } from "../../element/mutateElement";
import { ExcalidrawElement } from "../../element/types";

type NodeShape = "rectangle" | "ellipse" | "diamond";
type DiagramNode = {
  id: string;
  label: string;
  shape: NodeShape;
  rank: number;
};
type DiagramEdge = { from: string; to: string; label?: string };

const NODE_ID = "([\\w.-]+)";
const NODE_SHAPE = "(?:\\[([^\\]]*)\\]|\\(([^)]*)\\)|\\{([^}]*)\\})?";
const EDGE_PATTERN = new RegExp(
  `^\\s*${NODE_ID}\\s*${NODE_SHAPE}\\s*(-->|---|-.->|==>)\\s*(?:\\|([^|]*)\\|\\s*)?${NODE_ID}\\s*${NODE_SHAPE}`,
);
const NODE_PATTERN = new RegExp(`^\\s*${NODE_ID}\\s*${NODE_SHAPE}`);

const shapeFromMatch = (
  square: string | undefined,
  round: string | undefined,
  diamond: string | undefined,
): NodeShape =>
  diamond !== undefined
    ? "diamond"
    : round !== undefined
    ? "ellipse"
    : "rectangle";

const nodeFromMatch = (
  id: string,
  square: string | undefined,
  round: string | undefined,
  diamond: string | undefined,
): DiagramNode => ({
  id,
  label: square ?? round ?? diamond ?? id,
  shape: shapeFromMatch(square, round, diamond),
  rank: 0,
});

export const parseMermaidFlowchart = (source: string) => {
  const nodes = new Map<string, DiagramNode>();
  const edges: DiagramEdge[] = [];

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (
      !line ||
      line.startsWith("%%") ||
      /^(flowchart|graph)\s+(TB|TD|BT|LR|RL)\b/i.test(line) ||
      /^(subgraph|end|classDef|class|style|linkStyle|click|direction)\b/i.test(
        line,
      )
    ) {
      continue;
    }

    const edgeMatch = EDGE_PATTERN.exec(line);
    if (edgeMatch) {
      const from = nodeFromMatch(
        edgeMatch[1],
        edgeMatch[2],
        edgeMatch[3],
        edgeMatch[4],
      );
      const to = nodeFromMatch(
        edgeMatch[7],
        edgeMatch[8],
        edgeMatch[9],
        edgeMatch[10],
      );
      nodes.set(from.id, from);
      nodes.set(to.id, to);
      edges.push({
        from: from.id,
        to: to.id,
        label: edgeMatch[6] || undefined,
      });
      continue;
    }

    const nodeMatch = NODE_PATTERN.exec(line);
    if (nodeMatch) {
      const node = nodeFromMatch(
        nodeMatch[1],
        nodeMatch[2],
        nodeMatch[3],
        nodeMatch[4],
      );
      nodes.set(node.id, node);
    }
  }

  if (!nodes.size) {
    throw new Error(
      "No flowchart nodes found. Use Mermaid flowchart syntax such as A[Start] --> B[Finish].",
    );
  }

  // Assign simple flow levels. The bounded pass count also makes cyclic graphs safe.
  for (let pass = 0; pass < nodes.size; pass++) {
    let changed = false;
    for (const edge of edges) {
      const from = nodes.get(edge.from)!;
      const to = nodes.get(edge.to)!;
      if (to.rank < from.rank + 1) {
        to.rank = from.rank + 1;
        changed = true;
      }
    }
    if (!changed) {
      break;
    }
  }

  return {
    nodes: [...nodes.values()],
    edges,
    direction: /^(?:flowchart|graph)\s+(LR|RL)\b/im.test(source) ? "LR" : "TB",
  };
};

export const mermaidToElements = (
  source: string,
  center: { x: number; y: number },
): ExcalidrawElement[] => {
  const graph = parseMermaidFlowchart(source);
  const nodeWidth = 220;
  const nodeHeight = 90;
  const levelGap = 150;
  const nodeGap = 80;
  const levels = new Map<number, DiagramNode[]>();

  graph.nodes.forEach((node) => {
    const level = levels.get(node.rank) || [];
    level.push(node);
    levels.set(node.rank, level);
  });

  const positions = new Map<string, { x: number; y: number }>();
  const maxCount = Math.max(
    ...[...levels.values()].map((level) => level.length),
  );
  const depthCount = levels.size;
  const graphWidth =
    (graph.direction === "LR" ? depthCount : maxCount) * nodeWidth +
    Math.max(0, (graph.direction === "LR" ? depthCount : maxCount) - 1) *
      nodeGap;
  const graphHeight =
    (graph.direction === "LR" ? maxCount : depthCount) * nodeHeight +
    Math.max(0, (graph.direction === "LR" ? maxCount : depthCount) - 1) *
      levelGap;
  const left = center.x - graphWidth / 2;
  const top = center.y - graphHeight / 2;

  [...levels.entries()].forEach(([rank, level]) => {
    level.forEach((node, index) => {
      positions.set(node.id, {
        x:
          left +
          (graph.direction === "LR"
            ? rank * (nodeWidth + nodeGap)
            : index * (nodeWidth + nodeGap)),
        y:
          top +
          (graph.direction === "LR"
            ? index * (nodeHeight + levelGap)
            : rank * (nodeHeight + levelGap)),
      });
    });
  });

  const style = {
    strokeColor: "#1e1e1e",
    backgroundColor: "#e9e5ff",
    fillStyle: "solid" as const,
    strokeWidth: 2,
    strokeStyle: "solid" as const,
    roughness: 1,
    opacity: 100,
    roundness: null,
    locked: false,
  };
  const nodeElements: ExcalidrawElement[] = [];

  graph.nodes.forEach((node) => {
    const position = positions.get(node.id)!;
    const rawShape = newElement({
      type: node.shape,
      ...style,
      x: position.x,
      y: position.y,
      width: nodeWidth,
      height: nodeHeight,
      roundness: node.shape === "rectangle" ? { type: 3 } : null,
      boundElements: [],
    });
    const label = newTextElement({
      ...style,
      x: position.x + nodeWidth / 2,
      y: position.y + nodeHeight / 2,
      text: node.label,
      fontSize: 20,
      fontFamily: DEFAULT_FONT_FAMILY,
      textAlign: "center" as const,
      verticalAlign: "middle" as const,
      containerId: rawShape.id,
    });
    const shape = newElementWith(rawShape, {
      boundElements: [{ id: label.id, type: "text" }],
    });
    nodeElements.push(shape, label);
  });

  const arrows: ExcalidrawElement[] = [];
  graph.edges.forEach((edge) => {
    const from = positions.get(edge.from)!;
    const to = positions.get(edge.to)!;
    const startX = from.x + nodeWidth / 2;
    const startY = from.y + nodeHeight / 2;
    const endX = to.x + nodeWidth / 2;
    const endY = to.y + nodeHeight / 2;
    const x = Math.min(startX, endX);
    const y = Math.min(startY, endY);
    const dx = endX - startX;
    const dy = endY - startY;
    arrows.push(
      newLinearElement({
        type: "arrow",
        ...style,
        x,
        y,
        width: Math.abs(dx),
        height: Math.abs(dy),
        points: [
          [startX - x, startY - y],
          [endX - x, endY - y],
        ],
        startArrowhead: null,
        endArrowhead: "arrow",
      }),
    );
    if (edge.label) {
      const text = newTextElement({
        ...style,
        x: (startX + endX) / 2,
        y: (startY + endY) / 2 - 18,
        text: edge.label,
        fontSize: 16,
        fontFamily: DEFAULT_FONT_FAMILY,
        textAlign: "center" as const,
        verticalAlign: "middle" as const,
      });
      arrows.push(text);
    }
  });

  return [...arrows, ...nodeElements];
};
