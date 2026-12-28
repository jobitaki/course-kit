import { useMemo } from "react";
import { DOT, LABEL_SIZE, layoutForAll, layoutGraph, type Edge } from "../graphLayout";

/**
 * A small graph: a dot with its name for each node, an arrow for each edge.
 * `label` says in words what it shows. With `fixed` the dots stay where they
 * are when edges come and go. A highlighted dot has a ring round it and its
 * name in bold, so it does not depend on colour.
 */
export function GraphPicture({ nodes, edges, highlight = [], label, fixed = false }: { nodes: readonly string[]; edges: readonly Edge[]; highlight?: readonly string[]; label: string; fixed?: boolean }) {
  const all = useMemo(() => (fixed ? layoutForAll(nodes) : layoutGraph(nodes, edges)), [nodes, edges, fixed]);
  const shown = fixed ? all.edges.filter((e) => edges.some(([a, b]) => a === e.from && b === e.to)) : all.edges;
  return (
    <svg className="graph-picture" role="img" aria-label={label} viewBox={`0 0 ${all.width} ${all.height}`} width={all.width} height={all.height}>
      {shown.map((e) => (
        <g key={`${e.from}|${e.to}`} className="graph-edge" data-edge={`${e.from}|${e.to}`}>
          <path d={e.path} />
          <polygon points={e.head.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ")} />
        </g>
      ))}
      {all.nodes.map((n) => {
        const strong = highlight.includes(n.name);
        return (
          <g key={n.name} className="graph-node" data-node={n.name} data-strong={strong || undefined}>
            {strong && <circle className="graph-ring" cx={n.x} cy={n.y} r={DOT + 3.5} />}
            <circle cx={n.x} cy={n.y} r={strong ? DOT - 1 : DOT} />
            <text x={n.label.x} y={n.label.y} fontSize={LABEL_SIZE} textAnchor="middle" dominantBaseline="central">
              {n.name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
