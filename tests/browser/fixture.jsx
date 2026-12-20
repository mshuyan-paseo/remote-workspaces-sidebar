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
import { controls, SidebarViewFrame, theme } from 'browser-test-host';

const record = (api) => (def) => { controls.registrations.push({ api, def }); return () => {}; };
const client = {
  rpc: (contract, input) => {
    controls.rpcCalls.push({ name: contract.name, input });
    const parsed = contract.input ? contract.input.parse(input) : input;
    if (contract.name === 'remote-workspaces-sidebar.remove-project') {
      controls.removeCalls.push(parsed);
      return Promise.resolve(controls.removeImpl(parsed)).then((result) => contract.output.parse(result));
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

const props = {
  theme,
  layout: { compact: false, platform: 'web' },
  active: { workspace: null, agent: null },
  navigation: {
    openWorkspace: (ref) => { controls.openedWorkspaces.push(ref); },
    openAgent: () => {},
    openTerminal: () => {},
    openProject: (ref) => { controls.openedProjects.push(ref); },
  },
  dismiss: () => {},
};

window.fixture.mount = () => {
  const view = controls.registrations.find((r) => r.api === 'addSidebarView' && r.def.id === 'host-tree');
  if (!view) throw new Error('addSidebarView(host-tree) was not registered');
  const Component = view.def.Component;
  createRoot(document.getElementById('root')).render(
    <SidebarViewFrame><Component {...props} /></SidebarViewFrame>,
  );
};
window.fixture.registrationSummary = () => controls.registrations.map((r) => ({ api: r.api, id: r.def.id, title: r.def.title }));