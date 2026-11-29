/// <reference lib="dom" />

export interface WorkspaceHostRoot {
  serverId: string;
  label: string;
}

export interface WorkspaceHostTreeOptions {
  roots: WorkspaceHostRoot[];
  colors: {
    foreground: string;
    foregroundMuted: string;
    border: string;
  };
}

interface WorkspaceHostTreeTarget {
  root: WorkspaceHostRoot;
  scroller: HTMLElement;
  container: HTMLElement;
  rows: HTMLElement[];
  anchors: HTMLElement[];
}

interface MountedWorkspaceHostTreeTarget extends WorkspaceHostTreeTarget {
  row: HTMLElement;
  dispose: () => void;
}

const WORKSPACE_HOST_TREE_COLLAPSED_KEY = "paseo.workspace-host-tree.collapsed";

export interface SidebarIntegrationState {
  supported: boolean;
  hiddenCount: number;
  visible?: boolean;
  ready?: boolean;
  labelFontSize?: number;
  nativeWorkspaceRows?: number;
}

export function mountNativeListSizing(): () => void {
  if (typeof document === "undefined") return () => {};
  const size = () => {
    for (const wrapper of Array.from(
      document.querySelectorAll<HTMLElement>("[data-nativehostlist]"),
    )) {
      const content = wrapper.querySelector<HTMLElement>('[data-testid="sidebar-project-list"]');
      if (!content) continue;
      const height = Math.max(1, Math.ceil(content.getBoundingClientRect().height));
      if (height > 1 && Math.abs(parseFloat(wrapper.style.height) - height) > 1)
        wrapper.style.height = `${height}px`;
    }
  };
  const timer = setInterval(size, 500);
  size();
  return () => clearInterval(timer);
}

export interface NativeWorkspaceMenuTarget {
  serverId: string;
  workspaceId: string;
}

export interface MenuPoint {
  x: number;
  y: number;
}

function readCollapsedWorkspaceHosts(): Set<string> {
  try {
    const stored = window.localStorage.getItem(WORKSPACE_HOST_TREE_COLLAPSED_KEY);
    const parsed = stored ? (JSON.parse(stored) as unknown) : [];
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

function writeCollapsedWorkspaceHosts(hostIds: Set<string>) {
  try {
    window.localStorage.setItem(
      WORKSPACE_HOST_TREE_COLLAPSED_KEY,
      JSON.stringify([...hostIds].sort()),
    );
  } catch {
    // Collapse still works for this session when storage is unavailable.
  }
}

function workspaceProjectHostId(row: HTMLElement): string | null {
  const prefix = "sidebar-project-row-";
  const testId = row.getAttribute("data-testid");
  if (!testId?.startsWith(prefix)) return null;
  const key = testId.slice(prefix.length);
  if (key.startsWith("host:")) {
    const separator = key.indexOf(":", 5);
    return separator > 5 ? key.slice(5, separator) : null;
  }
  // Native placement keys in 0.13 can be JSON tuples rather than legacy host keys.
  try {
    const identity: unknown = JSON.parse(key);
    if (!Array.isArray(identity)) return null;
    if (identity.length === 2 && identity.every((part) => typeof part === "string"))
      return identity[0] || null;
    if (
      identity.length === 4 && identity[0] === "placement" &&
      typeof identity[1] === "string" && typeof identity[2] === "string" &&
      typeof identity[3] === "number"
    ) return identity[1] || null;
  } catch {
    // Opaque shared-project keys must not be assigned to an arbitrary host.
  }
  return null;
}

function discoverWorkspaceHostRoots(
  scroller: HTMLElement,
  configuredRoots: WorkspaceHostRoot[],
): WorkspaceHostRoot[] {
  const roots = configuredRoots.map((root) => ({ ...root }));
  const knownServerIds = new Set(roots.map((root) => root.serverId));
  for (const row of Array.from(
    scroller.querySelectorAll<HTMLElement>('[data-testid^="sidebar-project-row-"]'),
  )) {
    const serverId = workspaceProjectHostId(row);
    if (!serverId) continue;
    if (knownServerIds.has(serverId)) continue;
    const badge = Array.from(
      scroller.querySelectorAll<HTMLElement>('[data-testid^="host-badge-"]'),
    ).find((candidate) => candidate.getAttribute("data-testid") === `host-badge-${serverId}`);
    const label =
      badge?.getAttribute("aria-label")?.trim() || badge?.textContent?.trim() || serverId;
    knownServerIds.add(serverId);
    roots.push({ serverId, label });
  }
  return roots;
}

function findWorkspaceHostTreeTarget(
  scroller: HTMLElement,
  root: WorkspaceHostRoot,
): WorkspaceHostTreeTarget | null {
  const rows = Array.from(
    scroller.querySelectorAll<HTMLElement>('[data-testid^="sidebar-project-row-"]'),
  ).filter((row) => workspaceProjectHostId(row) === root.serverId);
  if (!rows.length) return null;

  const anchors = rows.map((row) => {
    const group = row.closest<HTMLElement>('[role="group"][aria-label]');
    return group?.parentElement ?? row.parentElement ?? row;
  });
  const container = anchors[0]?.parentElement;
  if (!container) return null;
  return { root, scroller, container, rows, anchors };
}

function createWorkspaceHostRow(
  root: WorkspaceHostRoot,
  options: WorkspaceHostTreeOptions,
  owner: string,
) {
  const row = document.createElement("div");
  row.setAttribute("role", "button");
  row.setAttribute("tabindex", "0");
  row.setAttribute("aria-expanded", "true");
  row.setAttribute("aria-label", root.label);
  row.setAttribute("data-paseo-workspace-host-server-id", root.serverId);
  row.style.display = "flex";
  row.style.alignItems = "center";
  row.style.minHeight = "28px";
  row.style.padding = "3px 8px 4px";
  row.style.gap = "8px";
  row.style.userSelect = "none";
  row.style.cursor = "pointer";
  row.style.borderRadius = "6px";

  const chevron = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  chevron.classList.add(`paseo-workspace-host-tree-chevron-${owner}`);
  chevron.setAttribute("viewBox", "0 0 24 24");
  chevron.setAttribute("width", "12");
  chevron.setAttribute("height", "12");
  chevron.setAttribute("fill", "none");
  chevron.setAttribute("stroke", options.colors.foregroundMuted);
  chevron.setAttribute("stroke-width", "1.8");
  chevron.setAttribute("stroke-linecap", "round");
  chevron.setAttribute("stroke-linejoin", "round");
  chevron.setAttribute("aria-hidden", "true");
  chevron.style.flex = "0 0 auto";
  chevron.style.transition = "transform 120ms ease";
  const chevronPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  chevronPath.setAttribute("d", "m6 9 6 6 6-6");
  chevron.append(chevronPath);

  const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("width", "14");
  icon.setAttribute("height", "14");
  icon.setAttribute("fill", "none");
  icon.setAttribute("stroke", options.colors.foregroundMuted);
  icon.setAttribute("stroke-width", "1.8");
  icon.setAttribute("stroke-linecap", "round");
  icon.setAttribute("stroke-linejoin", "round");
  icon.setAttribute("aria-hidden", "true");
  icon.style.flex = "0 0 auto";
  for (const [tag, attributes] of [
    ["rect", { x: "3", y: "4", width: "18", height: "7", rx: "2" }],
    ["rect", { x: "3", y: "13", width: "18", height: "7", rx: "2" }],
    ["path", { d: "M7 7.5h.01" }],
    ["path", { d: "M7 16.5h.01" }],
  ] as const) {
    const shape = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) shape.setAttribute(name, value);
    icon.append(shape);
  }

  const label = document.createElement("div");
  label.textContent = root.label;
  label.title = root.label;
  label.style.minWidth = "0";
  label.style.overflow = "hidden";
  label.style.textOverflow = "ellipsis";
  label.style.whiteSpace = "nowrap";
  label.style.color = options.colors.foreground;
  label.style.fontSize = "12px";
  label.style.fontWeight = "600";
  label.style.lineHeight = "18px";

  row.append(chevron, icon, label);
  return row;
}

/**
 * Keeps Paseo's native project list intact and marks it as one host's child list.
 * React still owns every native project and workspace row; this only adds a
 * sibling host label and shifts the existing list as a group.
 */
export function mountWorkspaceHostTree(options: WorkspaceHostTreeOptions): () => void {
  if (typeof document === "undefined") return () => {};
  const owner = `workspace-host-tree-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const rootAttribute = `data-paseo-workspace-host-tree-${owner}`;
  const scopeAttribute = `data-paseo-workspace-host-scope-${owner}`;
  const hiddenAttribute = `data-paseo-workspace-host-hidden-${owner}`;
  const orderAttribute = `data-paseo-workspace-host-order-${owner}`;
  const chevronClass = `paseo-workspace-host-tree-chevron-${owner}`;
  const collapsedHosts = readCollapsedWorkspaceHosts();
  const style = document.createElement("style");
  style.setAttribute("data-paseo-workspace-host-tree-style", owner);
  const baseCss =
    `[${scopeAttribute}] { margin-left: 18px !important; width: calc(100% - 18px) !important; ` +
    `box-sizing: border-box !important; border-left: 1px solid ${options.colors.border} !important; }` +
    `[${hiddenAttribute}] { display: none !important; }` +
    `[${rootAttribute}][aria-expanded="false"] .${chevronClass} { transform: rotate(-90deg) !important; }`;
  style.textContent = baseCss;
  document.head.append(style);

  let mounted: MountedWorkspaceHostTreeTarget[] = [];
  let scheduled = false;
  let disposed = false;

  const removeMounted = () => {
    for (const target of mounted) {
      target.dispose();
      if (target.row.getAttribute(rootAttribute) === "true") target.row.remove();
      for (const anchor of target.anchors) {
        if (anchor.getAttribute(scopeAttribute) === "true") anchor.removeAttribute(scopeAttribute);
        if (anchor.getAttribute(hiddenAttribute) === "true") anchor.removeAttribute(hiddenAttribute);
        anchor.removeAttribute(orderAttribute);
      }
    }
    mounted = [];
  };

  const applyCollapsed = () => {
    for (const target of mounted) {
      const collapsed = collapsedHosts.has(target.root.serverId);
      target.row.setAttribute("aria-expanded", String(!collapsed));
      for (const anchor of target.anchors) {
        if (collapsed) anchor.setAttribute(hiddenAttribute, "true");
        else anchor.removeAttribute(hiddenAttribute);
      }
    }
  };

  const schedule = () => {
    if (disposed || scheduled) return;
    scheduled = true;
    queueMicrotask(sync);
  };

  const sync = () => {
    scheduled = false;
    if (disposed) return;
    const scroller = document.querySelector<HTMLElement>(
      '[data-testid="sidebar-project-workspace-list-scroll"]',
    );
    if (!scroller) {
      removeMounted();
      return;
    }

    const roots = discoverWorkspaceHostRoots(scroller, options.roots);
    const targets = roots
      .map((root) => findWorkspaceHostTreeTarget(scroller, root))
      .filter((target): target is WorkspaceHostTreeTarget => target !== null);
    const unchanged =
      mounted.length === targets.length &&
      targets.every((target, index) => {
        const current = mounted[index];
        return (
          current.root.serverId === target.root.serverId &&
          current.container === target.container &&
          current.row.isConnected &&
          current.rows.length === target.rows.length &&
          target.rows.every((row, rowIndex) => current.rows[rowIndex] === row) &&
          current.anchors.length === target.anchors.length &&
          target.anchors.every(
            (anchor, anchorIndex) =>
              current.anchors[anchorIndex] === anchor &&
              anchor.getAttribute(scopeAttribute) === "true",
          )
        );
      });
    if (unchanged) {
      applyCollapsed();
      return;
    }

    removeMounted();
    // New native projects may be appended after another host's projects. Flex
    // ordering groups them without moving or reparenting React-owned DOM nodes.
    style.textContent = baseCss + targets.map((_, index) =>
      `[${orderAttribute}="${index}"] { order: ${index * 2 + 1} !important; }`,
    ).join("");
    for (const [index, target] of targets.entries()) {
      const row = createWorkspaceHostRow(target.root, options, owner);
      row.setAttribute(rootAttribute, "true");
      row.style.marginLeft = "8px";
      row.style.width = "calc(100% - 8px)";
      row.style.order = String(index * 2);
      for (const anchor of target.anchors) {
        anchor.setAttribute(scopeAttribute, "true");
        anchor.setAttribute(orderAttribute, String(index));
      }
      const insertionPoint = target.anchors[0] ?? target.rows[0];
      if (insertionPoint) target.container.insertBefore(row, insertionPoint);
      const toggle = () => {
        if (collapsedHosts.has(target.root.serverId)) collapsedHosts.delete(target.root.serverId);
        else collapsedHosts.add(target.root.serverId);
        writeCollapsedWorkspaceHosts(collapsedHosts);
        applyCollapsed();
      };
      const handleClick = (event: MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        toggle();
      };
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        event.stopPropagation();
        toggle();
      };
      row.addEventListener("click", handleClick);
      row.addEventListener("keydown", handleKeyDown);
      mounted.push({
        ...target,
        row,
        dispose: () => {
          row.removeEventListener("click", handleClick);
          row.removeEventListener("keydown", handleKeyDown);
        },
      });
      applyCollapsed();
    }
  };

  sync();
  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {
    childList: true, subtree: true, attributes: true, attributeFilter: ["data-testid"],
  });
  const timer = window.setInterval(sync, 1000);

  return () => {
    disposed = true;
    observer.disconnect();
    window.clearInterval(timer);
    removeMounted();
    style.remove();
  };
}

export function mountContextMenuKeyboard(close: () => void): () => void {
  if (typeof document === "undefined") return () => {};
  const previous = document.activeElement;
  const items = () =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="workspace-context-menu"] [role="menuitem"]:not([aria-disabled="true"])',
      ),
    );
  const timer = setTimeout(() => items()[0]?.focus(), 0);
  const handle = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const choices = items();
    if (!choices.length) return;
    event.preventDefault();
    event.stopPropagation();
    const current = choices.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? choices.length - 1
          : (current + (event.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length;
    choices[next]?.focus();
  };
  document.addEventListener("keydown", handle, true);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("keydown", handle, true);
    if (
      previous instanceof HTMLElement &&
      previous.isConnected &&
      document.activeElement?.closest('[data-testid="workspace-context-menu"]')
    )
      previous.focus();
  };
}

export interface NativeProjectMenuTarget {
  serverId: string;
  projectId: string;
  projectKey?: string | null;
}

export function openNativeProjectMenu(target: NativeProjectMenuTarget, point: MenuPoint): boolean {
  if (typeof document === "undefined") return false;
  const keys = [JSON.stringify([target.serverId, target.projectId])];
  if (target.projectKey) keys.unshift(target.projectKey);
  const row = Array.from(document.querySelectorAll('[data-testid^="sidebar-project-row-"]')).find(
    (element) =>
      keys.some((key) => element.getAttribute("data-testid") === `sidebar-project-row-${key}`),
  );
  if (!row) return false;
  return !row.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 2,
      buttons: 2,
      clientX: Math.max(4, Math.min(point.x, window.innerWidth - 4)),
      clientY: Math.max(4, Math.min(point.y, window.innerHeight - 4)),
    }),
  );
}

export function bindProjectContextMenus(
  onUnavailable: (target: NativeProjectMenuTarget, point: MenuPoint) => void,
): () => void {
  if (typeof document === "undefined") return () => {};
  const resolve = (target: EventTarget | null) => {
    const row =
      target instanceof Element ? target.closest("[data-sidebarproject][data-sidebarhost]") : null;
    if (!row?.closest('[data-testid="sidebar-navigator-root"]')) return null;
    return {
      row,
      target: {
        serverId: row.getAttribute("data-sidebarhost")!,
        projectId: row.getAttribute("data-sidebarproject")!,
        projectKey: row.getAttribute("data-nativeprojectkey"),
      },
    };
  };
  const contextMenu = (event: MouseEvent) => {
    const match = resolve(event.target);
    if (!match) return;
    event.preventDefault();
    event.stopPropagation();
    const point = { x: event.clientX, y: event.clientY };
    if (!openNativeProjectMenu(match.target, point)) onUnavailable(match.target, point);
  };
  const keyboardMenu = (event: KeyboardEvent) => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    const match = resolve(event.target);
    if (!match) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = match.row.getBoundingClientRect();
    const point = { x: rect.left + 16, y: rect.top + 20 };
    if (!openNativeProjectMenu(match.target, point)) onUnavailable(match.target, point);
  };
  document.addEventListener("contextmenu", contextMenu, true);
  document.addEventListener("keydown", keyboardMenu, true);
  return () => {
    document.removeEventListener("contextmenu", contextMenu, true);
    document.removeEventListener("keydown", keyboardMenu, true);
  };
}

/** Relay to the app-owned trigger, preserving native pin/label/read/file actions. */
export function openNativeWorkspaceMenu(
  target: NativeWorkspaceMenuTarget,
  point: { x: number; y: number },
): boolean {
  if (typeof document === "undefined") return false;
  const key = `sidebar-workspace-row-${target.serverId}:${target.workspaceId}`;
  const row = Array.from(document.querySelectorAll('[data-testid^="sidebar-workspace-row-"]')).find(
    (element) => element.getAttribute("data-testid") === key,
  );
  if (!row) return false;
  return !row.dispatchEvent(
    new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      view: window,
      button: 2,
      buttons: 2,
      clientX: Math.max(4, Math.min(point.x, window.innerWidth - 4)),
      clientY: Math.max(4, Math.min(point.y, window.innerHeight - 4)),
    }),
  );
}

export function bindWorkspaceContextMenus(
  onUnavailable: (target: NativeWorkspaceMenuTarget, point: MenuPoint) => void,
): () => void {
  const resolve = (target: EventTarget | null) => {
    const row =
      target instanceof Element
        ? target.closest("[data-sidebarworkspace][data-sidebarhost]")
        : null;
    if (!row?.closest('[data-testid="sidebar-navigator-root"]')) return null;
    return {
      row,
      target: {
        serverId: row.getAttribute("data-sidebarhost")!,
        workspaceId: row.getAttribute("data-sidebarworkspace")!,
      },
    };
  };
  const contextMenu = (event: MouseEvent) => {
    const match = resolve(event.target);
    if (!match) return;
    event.preventDefault();
    event.stopPropagation();
    if (!openNativeWorkspaceMenu(match.target, { x: event.clientX, y: event.clientY }))
      onUnavailable(match.target, { x: event.clientX, y: event.clientY });
  };
  const keyboardMenu = (event: KeyboardEvent) => {
    if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10")) return;
    const match = resolve(event.target);
    if (!match) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = match.row.getBoundingClientRect();
    if (!openNativeWorkspaceMenu(match.target, { x: rect.left + 16, y: rect.top + 20 }))
      onUnavailable(match.target, { x: rect.left + 16, y: rect.top + 20 });
  };
  document.addEventListener("contextmenu", contextMenu, true);
  document.addEventListener("keydown", keyboardMenu, true);
  return () => {
    document.removeEventListener("contextmenu", contextMenu, true);
    document.removeEventListener("keydown", keyboardMenu, true);
  };
}

/** Version-scoped, fail-open adapter. Native clients never call this function. */
export function mountSidebarReplacement(
  enabled: boolean,
  onState: (state: SidebarIntegrationState) => void,
  borderColor: string = "currentColor",
): () => void {
  if (typeof document === "undefined") return () => {};
  const attribute = "data-workspace-navigator-hidden";
  const spacerAttribute = "data-workspace-navigator-spacer";
  const borderlessAttribute = "data-workspace-navigator-borderless";
  const owner = `sidebar-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const style = document.createElement("style");
  // Preserve native layout offscreen for original menus and virtualized rows.
  const hidingCss = (width: number) =>
    `[${attribute}="${owner}"] { position: absolute !important; left: -10000px !important; top: 0 !important; width: ${width}px !important; height: ${Math.max(300, window.innerHeight - 240)}px !important; visibility: hidden !important; pointer-events: none !important; }`;
  const spacerCss =
    `[${spacerAttribute}="${owner}"] { position: relative !important; flex: 1 1 auto !important; min-height: 0 !important; visibility: visible !important; pointer-events: none !important; background: transparent !important; border: 0 !important; box-shadow: none !important; }` +
    `[${spacerAttribute}="${owner}"] > * { visibility: hidden !important; }` +
    `[${spacerAttribute}="${owner}"]::after { content: ""; position: absolute; left: 0; right: 0; bottom: -10px; border-bottom: 1px solid ${borderColor}; z-index: 0; }`;
  const footerCss =
    `[data-testid="sidebar-footer"] { border-top-width: 0 !important; }` +
    `[data-testid="sidebar-footer-separator"] { display: none !important; }`;
  const borderlessCss = `[${borderlessAttribute}="${owner}"] { border-top-width: 0 !important; border-bottom-width: 0 !important; }`;
  style.textContent = hidingCss(320) + spacerCss + footerCss + borderlessCss;
  document.head.append(style);
  const hidden = new Set<Element>();
  const spacers = new Set<Element>();
  const borderless = new Set<Element>();
  const restore = () => {
    for (const element of hidden) {
      if (element.getAttribute(attribute) === owner) element.removeAttribute(attribute);
    }
    for (const element of spacers) {
      if (element.getAttribute(spacerAttribute) === owner) element.removeAttribute(spacerAttribute);
    }
    for (const element of borderless) {
      if (element.getAttribute(borderlessAttribute) === owner)
        element.removeAttribute(borderlessAttribute);
    }
    hidden.clear();
    spacers.clear();
    borderless.clear();
  };
  let last = "";
  const update = () => {
    // Require a mounted, visible and healthy tree. Sidebar hiding or render failure
    // restores the app's own list, even if React has not called cleanup yet.
    const root = document.querySelector('[data-testid="sidebar-navigator-root"]');
    const visible = !!root?.getClientRects().length && !!root.getBoundingClientRect().height;
    const css = hidingCss(Math.max(1, root?.getBoundingClientRect().width ?? 320));
    if (style.textContent !== css + spacerCss + footerCss + borderlessCss)
      style.textContent = css + spacerCss + footerCss + borderlessCss;
    let scroller = root?.closest(
      '[data-testid="sidebar-project-workspace-list-scroll"], [data-testid="sidebar-status-list-scroll"]',
    );
    // In Desktop 0.12.0 the plugin header is a sibling of the native scroller.
    // Locate it only inside a narrow shared sidebar ancestor, never the app root.
    if (root && !scroller) {
      const rect = root.getBoundingClientRect();
      for (
        let ancestor = root.parentElement;
        ancestor && ancestor !== document.body;
        ancestor = ancestor.parentElement
      ) {
        if (ancestor.getBoundingClientRect().width > rect.width + 80) break;
        const candidates = Array.from(
          ancestor.querySelectorAll(
            '[data-testid="sidebar-project-workspace-list-scroll"], [data-testid="sidebar-status-list-scroll"]',
          ),
        ).filter((element) => !root.contains(element));
        if (candidates.length === 1) {
          scroller = candidates[0];
          break;
        }
      }
    }
    restore();
    if (enabled && visible && scroller && root?.getAttribute("data-ready") === "true") {
      if (!scroller.contains(root)) {
        scroller.setAttribute(attribute, owner);
        hidden.add(scroller);
      }
      const nativeBranch =
        scroller.closest("[data-nativehostlist]") ?? scroller.parentElement;
      if (nativeBranch && !nativeBranch.contains(root)) {
        nativeBranch.setAttribute(spacerAttribute, owner);
        spacers.add(nativeBranch);
      }
      for (
        let ancestor = root?.parentElement;
        ancestor && ancestor !== document.body;
        ancestor = ancestor.parentElement
      ) {
        const style = getComputedStyle(ancestor);
        if (
          parseFloat(style.borderTopWidth) > 0 ||
          parseFloat(style.borderBottomWidth) > 0
        ) {
          ancestor.setAttribute(borderlessAttribute, owner);
          borderless.add(ancestor);
        }
      }
      for (const element of Array.from(
        scroller.querySelectorAll(
          '[data-testid="sidebar-project-list"], [data-testid="sidebar-pinned-section"], ' +
            '[data-testid="sidebar-project-empty-state"], [data-testid="sidebar-filter-empty-state"]',
        ),
      )) {
        if (element.contains(root)) continue;
        element.setAttribute(attribute, owner);
        hidden.add(element);
      }
      // Status grouping uses the same header but no project-list test ID. Hide
      // only sibling branches after the header containing this tree.
      if (
        scroller.contains(root) &&
        scroller.getAttribute("data-testid") === "sidebar-status-list-scroll"
      ) {
        let header: Element | null = root;
        while (
          header?.parentElement &&
          header.parentElement !== scroller &&
          !header.parentElement.contains(scroller)
        ) {
          if (header.parentElement.parentElement === scroller) break;
          header = header.parentElement;
        }
        if (header?.parentElement?.parentElement === scroller) {
          for (const sibling of Array.from(header.parentElement.children)) {
            if (sibling === header || sibling.contains(root)) continue;
            sibling.setAttribute(attribute, owner);
            hidden.add(sibling);
          }
        }
      }
    }
    const label = root?.querySelector('[dir="auto"]');
    const labelFontSize = label ? parseFloat(getComputedStyle(label).fontSize) : undefined;
    const state: SidebarIntegrationState = {
      supported: !!scroller,
      hiddenCount: Array.from(hidden).filter(
        (element) => getComputedStyle(element).visibility === "hidden",
      ).length + Array.from(spacers).filter(
        (element) => getComputedStyle(element).visibility === "hidden",
      ).length,
      visible,
      ready: root?.getAttribute("data-ready") === "true",
      ...(labelFontSize && Number.isFinite(labelFontSize) ? { labelFontSize } : {}),
      nativeWorkspaceRows: document.querySelectorAll('[data-testid^="sidebar-workspace-row-"]')
        .length,
    };
    const signature = JSON.stringify(state);
    if (signature !== last) {
      last = signature;
      onState(state);
    }
  };
  update();
  const observer = new MutationObserver(update);
  observer.observe(document.body, { childList: true, subtree: true });
  const timer = setInterval(update, 750);
  return () => {
    observer.disconnect();
    clearInterval(timer);
    restore();
    style.remove();
  };
}
