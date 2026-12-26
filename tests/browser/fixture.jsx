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
import { registerSidebarTopSlot } from '../../shared/sidebar-top-slot.ts';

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
 * R164: emulate independent plugins publishing through the shared Symbol.for sidebar-top-slot
 * registry (the exact contract cross-host-orchestrator v0.12.0 uses). RWS owns none of these
 * components and only consumes whatever the registry currently exposes.
 *   spec = { id, order?, text?, throws? }
 */
const topSlotCleanups = [];
window.fixture.installTopSlot = (specs = []) => {
  window.fixture.clearTopSlot();
  for (const spec of Array.isArray(specs) ? specs : []) {
    const Component = spec.throws
      ? () => { throw new Error(spec.throws === true ? `r164 hostile contribution ${spec.id}` : String(spec.throws)); }
      : ({ hosts, theme, layout }) => (
          <div
            data-top-slot={spec.id}
            data-slot-hosts={hosts.map((host) => `${host.serverId}:${host.label}:${host.status}`).join('|')}
            data-slot-compact={layout?.compact ? '1' : '0'}
            data-slot-platform={layout?.platform ?? ''}
            data-slot-surface0={theme?.colors?.surface0 ?? ''}
            style={{ height: 28, display: 'flex', alignItems: 'center', paddingLeft: 10 }}
          >
            {spec.text ?? spec.id}
          </div>
        );
    topSlotCleanups.push(registerSidebarTopSlot({
      id: spec.id,
      ...(typeof spec.order === 'number' ? { order: spec.order } : {}),
      Component,
    }));
  }
  return topSlotCleanups.length;
};
window.fixture.clearTopSlot = () => {
  while (topSlotCleanups.length > 0) topSlotCleanups.pop()();
};
