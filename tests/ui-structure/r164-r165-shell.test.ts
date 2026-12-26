import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement as h } from "react";
import { act } from "react-test-renderer";
import { renderStructure, unmountStructure } from "../../scripts/ui-structure/structure-check.ts";
import { SidebarTopSlotOutlet } from "../../client/host-tree-view.tsx";
import { getSidebarTopSlotRegistry, type SidebarTopSlotContribution, type SidebarTopSlotProps } from "../../shared/sidebar-top-slot.ts";

/**
 * R164 thin sidebar top-slot outlet: subscribes to the global Symbol.for registry
 * with useSyncExternalStore and renders every contribution in registry order.
 * No contribution -> null (no wrapper, no blank row). Each contribution gets its
 * own error boundary so one crashing plugin never takes down the sidebar or its
 * siblings.
 */

const theme = {
  colors: {
    surface0: "#ffffff",
    surface1: "#f4f4f5",
    surface2: "#e4e4e7",
    border: "#d4d4d8",
    foreground: "#09090b",
    foregroundMuted: "#71717a",
    accent: "#16a34a",
    accentForeground: "#ffffff",
    statusSuccess: "#22c55e",
    statusWarning: "#d97706",
    statusDanger: "#dc2626",
  },
};
const hosts = [
  { serverId: "h1", label: "家-pc", status: "online" },
  { serverId: "h2", label: "公司-pc", status: "offline" },
];
const layout = { compact: true, platform: "ios" };

function renderedSlotIds(renderer: Awaited<ReturnType<typeof renderStructure>>): string[] {
  return renderer.root
    .findAll((node) => typeof node.type === "string" && node.type === "span" && typeof node.props["data-slot"] === "string")
    .map((node) => String(node.props["data-slot"]));
}

test("R164 outlet: zero contributions renders null with no placeholder or blank row", async () => {
  const renderer = await renderStructure(h(SidebarTopSlotOutlet, { hosts, theme, layout }));
  try {
    assert.equal(renderer.toJSON(), null);
    assert.equal(renderer.root.findAllByType("span" as any).length, 0);
  } finally {
    await unmountStructure(renderer);
  }
});

test("R164 outlet: one and many contributions render in registry order with hosts/theme/layout", async () => {
  const registry = getSidebarTopSlotRegistry();
  const seen = new Map<string, { props: SidebarTopSlotProps; renders: number }>();
  const makeComponent = (id: string) => (props: SidebarTopSlotProps) => {
    const previous = seen.get(id);
    seen.set(id, { props, renders: (previous?.renders ?? 0) + 1 });
    return h("span", { "data-slot": id }, `${id}:${props.hosts.map((host) => host.serverId).join(",")}`);
  };
  const cleanups: Array<() => void> = [];
  try {
    const offA = registry.register({ id: "r164:a", order: 20, Component: makeComponent("a") });
    cleanups.push(offA);
    const rendererOne = await renderStructure(h(SidebarTopSlotOutlet, { hosts, theme, layout }));
    try {
      assert.deepEqual(renderedSlotIds(rendererOne), ["a"]);
      assert.equal(seen.get("a")?.props.theme, theme, "theme object is forwarded by identity");
      assert.deepEqual(seen.get("a")?.props.layout, layout);
      assert.deepEqual(seen.get("a")?.props.hosts, hosts);
    } finally {
      await unmountStructure(rendererOne);
    }

    const offB = registry.register({ id: "r164:b", Component: makeComponent("b") });
    const offC = registry.register({ id: "r164:c", order: 10, Component: makeComponent("c") });
    cleanups.push(offB, offC);
    const rendererMany = await renderStructure(h(SidebarTopSlotOutlet, { hosts, theme, layout }));
    try {
      assert.deepEqual(renderedSlotIds(rendererMany), ["b", "c", "a"], "order ascending with missing order as 0; ties by registration sequence");
      assert.equal(seen.get("b")?.props.hosts, hosts);
      assert.equal(seen.get("c")?.props.layout, layout);
    } finally {
      await unmountStructure(rendererMany);
    }
    // A real registry mutation re-renders the subscribed outlet.
    const rendererLive = await renderStructure(h(SidebarTopSlotOutlet, { hosts, theme, layout }));
    try {
      assert.deepEqual(renderedSlotIds(rendererLive), ["b", "c", "a"]);
      const offD = registry.register({ id: "r164:d", order: -1, Component: makeComponent("d") });
      cleanups.push(offD);
      await act(async () => { await Promise.resolve(); });
      assert.deepEqual(renderedSlotIds(rendererLive), ["d", "b", "c", "a"]);
      await act(async () => { offD(); });
      assert.deepEqual(renderedSlotIds(rendererLive), ["b", "c", "a"]);
    } finally {
      await unmountStructure(rendererLive);
    }
  } finally {
    for (const cleanup of cleanups) cleanup();
    assert.deepEqual(registry.getSnapshot().map((item: SidebarTopSlotContribution) => item.id).filter((id: string) => id.startsWith("r164:")), []);
  }
});

test("R164 outlet: each contribution has an independent error boundary; a throwing plugin renders nothing and siblings survive", async () => {
  const registry = getSidebarTopSlotRegistry();
  const cleanups: Array<() => void> = [];
  const originalError = console.error;
  // React reports caught boundary errors through console.error; keep the test output focused.
  console.error = (..._args: unknown[]) => {};
  try {
    cleanups.push(registry.register({ id: "r164:bad-first", order: 1, Component: () => { throw new Error("r164 hostile contribution"); } }));
    cleanups.push(registry.register({ id: "r164:good-a", order: 2, Component: () => h("span", { "data-slot": "good-a" }, "A") }));
    cleanups.push(registry.register({ id: "r164:bad-middle", order: 3, Component: () => { throw new Error("r164 second hostile contribution"); } }));
    cleanups.push(registry.register({ id: "r164:good-b", order: 4, Component: () => h("span", { "data-slot": "good-b" }, "B") }));
    let renderer!: Awaited<ReturnType<typeof renderStructure>>;
    await act(async () => {
      renderer = await renderStructure(h(SidebarTopSlotOutlet, { hosts, theme, layout }));
    });
    try {
      assert.deepEqual(renderedSlotIds(renderer), ["good-a", "good-b"], "throwing contributions render null while every healthy sibling still renders in order");
    } finally {
      await unmountStructure(renderer);
    }
  } finally {
    console.error = originalError;
    for (const cleanup of cleanups) cleanup();
  }
});
