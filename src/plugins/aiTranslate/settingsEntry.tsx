import Section from '@components/section';
import Row from '@components/rowTsx';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {AiTranslateSettingsTab} from '@/plugins/aiTranslate/settingsTab';

/** The row the plugin adds to the main Settings screen (slot `settings.sections`). */
export default function AiTranslateSettingsEntry() {
  const [tab] = useSuperTab();
  return (
    <Section>
      <Row clickable={() => tab.slider.createTab(AiTranslateSettingsTab).open()}>
        <Row.Icon icon="premium_translate" />
        <Row.Title>Translate Settings</Row.Title>
      </Row>
    </Section>
  );
}
