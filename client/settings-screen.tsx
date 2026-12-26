import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, SettingsSection, SettingsSelect, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import {
  applyPreferenceChange,
  hostTreePreferences,
  TEXT_SIZE_OPTIONS,
  type TextSize,
} from "../shared/preferences.ts";
import { formatUiError } from "../shared/ui-error.ts";

export function HostTreeSettingsScreen({ theme }: PluginSurfaceProps) {
  const settings = useSettings(hostTreePreferences);
  if (settings.status === "loading") return <Loading />;
  const ready = settings.status === "ready";
  const settingsError = settings.status === "error" || settings.status === "invalid" ? settings.error : settings.saveError;
  const hostBaseFontSize = theme.fontSize?.base ?? 14;
  const options = TEXT_SIZE_OPTIONS.map(({ value, label }) => ({
    value,
    label: value === "auto" ? `${label}（当前 ${hostBaseFontSize}）` : label,
  }));
  return (
    <SettingsSection title="显示">
      <SettingsSwitch
        label="显示后台工作区"
        hint="默认隐藏 background 工作区；开启后始终列出。即使关闭，只要工作区下存在未归档活跃会话，仍会强制显示。"
        value={ready ? settings.values.showBackgroundWorkspaces : false}
        disabled={!ready || settings.saving}
        onValueChange={(value: boolean) => {
          if (settings.status !== "ready") return;
          void settings.save(
            applyPreferenceChange(settings.values, { type: "showBackgroundWorkspaces", value }),
            settings.revision,
          );
        }}
      />
      <SettingsSwitch
        label="显示后台会话"
        hint="默认隐藏后台会话（background 助手）。开启后在工作区下一并列出；它们不会改变后台工作区的可见性规则。"
        value={ready ? settings.values.showBackgroundSessions : false}
        disabled={!ready || settings.saving}
        onValueChange={(value: boolean) => {
          if (settings.status !== "ready") return;
          void settings.save(
            applyPreferenceChange(settings.values, { type: "showBackgroundSessions", value }),
            settings.revision,
          );
        }}
      />
      <SettingsSwitch
        label="显示顶部搜索框"
        hint="默认隐藏侧边栏顶部搜索框以节省空间；开启后恢复显示"
        value={ready ? settings.values.showSearchBar : false}
        disabled={!ready || settings.saving}
        onValueChange={(value: boolean) => {
          if (settings.status !== "ready") return;
          void settings.save(
            applyPreferenceChange(settings.values, { type: "showSearchBar", value }),
            settings.revision,
          );
        }}
      />
      <SettingsSelect<TextSize>
        label="文字大小"
        hint="「主机与项目」侧边栏的文字与图标大小，仅保存在本设备。「跟随 Paseo 外观」会随 Paseo「设置 → 外观」中的基础字号缩放，其余档位为固定大小。"
        error={settingsError ? formatUiError(settingsError) : undefined}
        value={ready ? settings.values.textSize : "auto"}
        options={options}
        disabled={!ready || settings.saving}
        onValueChange={(value) => {
          if (settings.status !== "ready") return;
          void settings.save(applyPreferenceChange(settings.values, { type: "textSize", value }), settings.revision);
        }}
      />
    </SettingsSection>
  );
}
