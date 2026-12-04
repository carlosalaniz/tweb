import Section from '@components/section';
import Row from '@components/rowTsx';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {PluginsSettingsTab} from '@/plugins/sdk/tabs';

/** The "Plugins" row on the main Settings screen (slot `settings.sections`). */
export default function PluginsSettingsEntry() {
  const [tab] = useSuperTab();
  return (
    <Section>
      <Row clickable={() => tab.slider.createTab(PluginsSettingsTab).open()}>
        <Row.Icon icon="apps" />
        <Row.Title>Plugins</Row.Title>
      </Row>
    </Section>
  );
}
