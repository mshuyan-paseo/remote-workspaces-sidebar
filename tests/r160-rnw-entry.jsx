/**
 * R160 browser mount entry: the REAL HostTreeSidebarView / HostTreeSettingsScreen
 * rendered through the repo-self-contained React DOM native shim
 * (tests/r160-rnw-native.jsx). Since r3 Y1 this harness imports ZERO external
 * react-native-web: a clean `npm ci` has only declared dependencies. Data hooks
 * come from the pre-existing tests/browser/host.jsx browser host double
 * (aliased to @getpaseo/plugin/client and /client/ui by the esbuild harness),
 * so no component under test is stubbed.
 */
import React from "react";
import { createRoot } from "react-dom/client";
import { HostTreeSidebarView } from "../client/host-tree-view";
import { HostTreeSettingsScreen } from "../client/settings-screen";
import { controls, defineRpc, defineSettings, useHosts, useWorkspaces, useProjects, useAgents, useWorkspace, useAgent, useProject, useSettings, usePaseo, getPaseoClient, useRpc, Icon, ProjectIcon, TextInput, copyText, useToast, Loading, SettingsSection, SettingsSelect, SettingsSwitch, theme } from "./browser/host.jsx";

// Referenced so bundlers keep the host module authoritative for the SDK aliases.
void [defineRpc, defineSettings, useHosts, useWorkspaces, useProjects, useAgents, useWorkspace, useAgent, useProject, useSettings, usePaseo, getPaseoClient, useRpc, Icon, ProjectIcon, TextInput, copyText, useToast, Loading, SettingsSection, SettingsSelect, SettingsSwitch];

let root = null;
let settingsRoot = null;
const state = { theme: null, layout: { compact: true, platform: "web" } };
window.__r160 = {
  controls,
  theme,
  setTheme(next) {
    state.theme = next;
  },
  mount({ theme: nextTheme, compact = true } = {}) {
    state.theme = nextTheme ?? theme;
    state.layout = { compact, platform: "web" };
    if (root) root.unmount();
    const container = document.getElementById("root");
    root = createRoot(container);
    const props = {
      theme: state.theme,
      layout: state.layout,
      active: { workspace: controls.activeWorkspace ?? null, agent: null },
      navigation: {
        openWorkspace: (ref) => { controls.openedWorkspaces.push(ref); },
        openAgent: (ref) => { controls.openedAgents.push(ref); },
        openTerminal: () => {},
        openProject: (ref) => { controls.openedProjects.push(ref); },
      },
      dismiss: () => {},
    };
    root.render(React.createElement(HostTreeSidebarView, props));
  },
  unmount() {
    if (root) {
      root.unmount();
      root = null;
    }
  },
  mountSettings({ theme: nextTheme } = {}) {
    state.theme = nextTheme ?? state.theme ?? theme;
    let container = document.getElementById("settings-root");
    if (!container) {
      container = document.createElement("div");
      container.id = "settings-root";
      document.body.appendChild(container);
    }
    container.style.cssText = `position:fixed;inset:0;z-index:30;overflow-y:auto;background:${state.theme.colors.surface0};`;
    if (settingsRoot) settingsRoot.unmount();
    settingsRoot = createRoot(container);
    settingsRoot.render(React.createElement(HostTreeSettingsScreen, { theme: state.theme }));
  },
  unmountSettings() {
    if (settingsRoot) {
      settingsRoot.unmount();
      settingsRoot = null;
    }
    const container = document.getElementById("settings-root");
    if (container) container.remove();
  },
};
