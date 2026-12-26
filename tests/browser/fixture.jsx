/**
 * Browser fixture entry (dispatch 82-A): registers the REAL plugin through
 * contribute() with a recording client, then mounts the registered sidebar
 * view Component inside a faithful bounded SidebarViewFrame. The test seeds
 * host/project/workspace/agent fixtures through window.fixture BEFORE calling
 * window.fixture.mount().
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import contribute from '../../index.client';
import { AnchorMenu } from '../../client/anchor-menu';
import { controls, SidebarViewFrame, theme } from 'browser-test-host';
import { registerRenameRpcExecutor } from '../../client/rename-rpc-pool.ts';
import { renameSessionRpc } from '../../shared/contracts.ts';
import { HOST_RESOURCES_POOL_KEY } from '../../client/host-resource-monitor.ts';

const record = (api) => (def) => { controls.registrations.push({ api, def }); return () => {}; };
const client = {
  rpc: (contract, input) => {
    controls.rpcCalls.push({ name: contract.name, input });
    const parsed = contract.input ? contract.input.parse(input) : input;
    if (contract.name === 'remote-workspaces-sidebar.remove-project') {
      controls.removeCalls.push(parsed);
      return Promise.resolve(controls.removeImpl(parsed)).then((result) => contract.output.parse(result));
    }
    if (contract.name === 'remote-workspaces-sidebar.rename-session') {
      controls.renameCalls.push(parsed);
      return Promise.resolve(controls.renameImpl(parsed)).then((result) => contract.output.parse(result));
    }
    return Promise.reject(new Error('unexpected rpc ' + contract.name));
  },
  paseo: { hosts: { list: async () => ({ self: { serverId: controls.selfServerId }, hosts: controls.hosts }) } },
  sidebarView: { toggle: async () => {}, isActive: async () => true, select: async () => {}, selectDefault: async () => {}, subscribe: () => () => {} },
  addSidebarView: record('addSidebarView'),
  addAction: record('addAction'),
  addKeybinding: record('addKeybinding'),
  addCommandCenterItem: record('addCommandCenterItem'),
  addSettingsScreen: record('addSettingsScreen'),
};

window.stopContributing = contribute(client);
const extraRenameRegistrations = [];
controls.registerRenameExecutor = (serverId) => {
  const registration = registerRenameRpcExecutor((input) => client.rpc(renameSessionRpc, input));
  registration.setServerId(serverId);
  extraRenameRegistrations.push(registration);
};

const props = {
  theme,
  layout: { compact: false, platform: 'web' },
  active: { workspace: null, agent: null },
  navigation: {
    openWorkspace: (ref) => { controls.openedWorkspaces.push(ref); },
    openAgent: (ref) => {
      controls.openedAgents.push(ref);
      if (controls.openAgentImpl) controls.openAgentImpl(ref);
    },
    openTerminal: () => {},
    openProject: (ref) => { controls.openedProjects.push(ref); },
  },
  dismiss: () => {},
};

let viewRoot = null;
window.fixture.mount = () => {
  const view = controls.registrations.find((r) => r.api === 'addSidebarView' && r.def.id === 'host-tree');
  if (!view) throw new Error('addSidebarView(host-tree) was not registered');
  const Component = view.def.Component;
  if (viewRoot) viewRoot.unmount();
  viewRoot = createRoot(document.getElementById('root'));
  viewRoot.render(
    <SidebarViewFrame><Component {...props} active={{ workspace: controls.activeWorkspace ?? null, agent: null }} theme={controls.theme ?? theme} /></SidebarViewFrame>,
  );
};
window.fixture.unmount = () => { if (viewRoot) { viewRoot.unmount(); viewRoot = null; } };
window.fixture.registrationSummary = () => controls.registrations.map((r) => ({ api: r.api, id: r.def.id, title: r.def.title }));

/**
 * Mount the REAL registered settings screen next to the sidebar (RWS-R46-01,
 * dispatch 137-D). In production this screen writes the SAME device settings
 * document through `useSettings().save(values, revision)` without the sidebar's
 * serialization, so it is the genuine concurrent writer whose save can advance
 * the revision while a sidebar save is in flight.
 */
window.fixture.mountSettingsScreen = () => {
  const screen = controls.registrations.find((r) => r.api === 'addSettingsScreen');
  if (!screen) throw new Error('addSettingsScreen was not registered');
  const Component = screen.def.Component;
  const container = document.getElementById('settings-root');
  if (!container) throw new Error('#settings-root container missing');
  createRoot(container).render(<Component {...props} />);
};

let anchorRoot = null;
window.fixture.mountAnchorMenu = ({ anchor, width = 184, height = 140, label = '测试菜单项' }) => {
  if (!anchorRoot) {
    anchorRoot = createRoot(document.getElementById('root'));
  }
  anchorRoot.render(
    <AnchorMenu
      anchor={anchor}
      width={width}
      estimatedHeight={height}
      theme={theme}
      onClose={() => {}}
    >
      <div data-testid="anchor-menu-body" style={{ height, width: '100%' }}>{label}</div>
    </AnchorMenu>,
  );
};
window.fixture.updateAnchorMenu = window.fixture.mountAnchorMenu;

/**
 * R149: emulate the cross-host-orchestrator client contribution pool. CHO registers one
 * read-only get-host-resources executor per connected host under the shared Symbol.for key;
 * the real RWS mobile bar discovers those executors and degrades silently when a host has none.
 * Passing no entry (or calling clearHostResources) simulates CHO not being installed.
 */
window.fixture.hostResourceSpecs = {};
window.fixture.hostResourceCalls = [];
window.fixture.hostResourceViewCalls = [];
window.fixture.hostResourceControlCalls = [];
window.fixture.installHostResources = (specs) => {
  window.fixture.hostResourceSpecs = specs ?? {};
  window.fixture.hostResourceCalls = [];
  window.fixture.hostResourceViewCalls = [];
  window.fixture.hostResourceControlCalls = [];
  const pool = new Map();
  for (const serverId of Object.keys(window.fixture.hostResourceSpecs)) {
    const spec = window.fixture.hostResourceSpecs[serverId];
    const entry = {
      serverId,
      invoke: async () => {
        window.fixture.hostResourceCalls.push({ serverId });
        const live = window.fixture.hostResourceSpecs[serverId];
        if (!live) throw new Error('cross-host-orchestrator unavailable');
        if (live.delayMs) await new Promise((resolve) => setTimeout(resolve, live.delayMs));
        if (live.reject) throw new Error(live.reject);
        const value = live.snapshot !== undefined ? live.snapshot : live;
        return JSON.parse(JSON.stringify(value));
      },
    };
    // R151: upgraded CHO entries also expose the read-only view and controller-only
    // control RPCs on the SAME pool entry. Old CHO entries simply omit both.
    if (spec && ('view' in spec || 'viewReject' in spec || 'supportsView' in spec)) {
      entry.invokeView = async () => {
        window.fixture.hostResourceViewCalls.push({ serverId });
        const live = window.fixture.hostResourceSpecs[serverId];
        if (!live) throw new Error('cross-host-orchestrator unavailable');
        if (live.viewDelayMs) await new Promise((resolve) => setTimeout(resolve, live.viewDelayMs));
        if (live.viewReject) throw new Error(live.viewReject);
        if (live.view === undefined) throw new Error('plugin RPC cross-host-orchestrator.get-orchestrator-view not found');
        const value = typeof live.view === 'function' ? await live.view() : live.view;
        return JSON.parse(JSON.stringify(value));
      };
    }
    if (spec && ('control' in spec || 'controlReject' in spec || 'supportsControl' in spec)) {
      entry.invokeControl = async (input) => {
        window.fixture.hostResourceControlCalls.push({ serverId, input: JSON.parse(JSON.stringify(input)) });
        const live = window.fixture.hostResourceSpecs[serverId];
        if (!live) throw new Error('cross-host-orchestrator unavailable');
        if (live.controlDelayMs) await new Promise((resolve) => setTimeout(resolve, live.controlDelayMs));
        if (live.controlReject) throw new Error(live.controlReject);
        if (typeof live.control !== 'function') throw new Error('plugin RPC cross-host-orchestrator.set-scheduler-control not found');
        const value = await live.control(input);
        return JSON.parse(JSON.stringify(value));
      };
    }
    pool.set(Symbol(serverId), entry);
  }
  globalThis[HOST_RESOURCES_POOL_KEY] = pool;
};
window.fixture.clearHostResources = () => {
  delete globalThis[HOST_RESOURCES_POOL_KEY];
  window.fixture.hostResourceSpecs = {};
  window.fixture.hostResourceCalls = [];
  window.fixture.hostResourceViewCalls = [];
  window.fixture.hostResourceControlCalls = [];
};
