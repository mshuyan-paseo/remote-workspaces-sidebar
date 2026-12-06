import { useSettings, type PluginSurfaceProps } from "@getpaseo/plugin/client";
import { Loading, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import {
  applyPreferenceChange,
  hostTreePreferences,
  TEXT_SIZE_OPTIONS,
  type TextSize,
} from "../shared/preferences.ts";

const OPTIONS = TEXT_SIZE_OPTIONS.map(({ value, label }) => ({ value, label }));

export function HostTreeSettingsScreen(_props: PluginSurfaceProps) {
  const settings = useSettings(hostTreePreferences);
  if (settings.status === "loading") return <Loading />;
  const ready = settings.status === "ready";
  return (
    <SettingsSection title="显示">
      <SettingsSelect<TextSize>
        label="文字大小"
        hint="「主机与项目」侧边栏的文字与图标大小，仅保存在本设备。Paseo 目前未向插件开放外观中的字体大小设置，需在此单独调整。"
        error={settings.status === "error" || settings.status === "invalid" ? settings.error : settings.saveError}
        value={ready ? settings.values.textSize : "standard"}
        options={OPTIONS}
        disabled={!ready || settings.saving}
        onValueChange={(value) => {
          if (settings.status !== "ready") return;
          void settings.save(applyPreferenceChange(settings.values, { type: "textSize", value }), settings.revision);
        }}
      />
    </SettingsSection>
  );
}
