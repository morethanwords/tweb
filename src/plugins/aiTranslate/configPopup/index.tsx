import {createSignal, createMemo, For, JSX} from 'solid-js';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {IconTsx} from '@components/iconTsx';
import {openSettingsTab} from '@/plugins/sdk/ui';
import {AiTranslateSettingsTab} from '@/plugins/aiTranslate/settingsTab';
import {aiTranslateSettings} from '@/plugins/aiTranslate/settings';
import {PICKER_LANGUAGES as LANGUAGES} from '@/plugins/aiTranslate/languageNames';
import styles from '@/plugins/aiTranslate/configPopup/configPopup.module.scss';

const ADD_MORE_KEY = '__add_more__';

function TranslateConfigPopup() {
  const [search, setSearch] = createSignal('');
  const [selected, setSelected] = createSignal<string>(aiTranslateSettings.get('targetLanguage'));

  const filtered = createMemo(() => {
    const q = search().toLowerCase();
    if(!q) return LANGUAGES;
    return LANGUAGES.filter((l) => l.label.toLowerCase().includes(q));
  });

  const handleSelect = (key: string) => {
    if(key === ADD_MORE_KEY) {
      // TODO: open full language picker
      return;
    }
    setSelected(key);
    setSearch('');
  };

  const handleInput: JSX.EventHandler<HTMLInputElement, InputEvent> = (e) => {
    setSearch(e.currentTarget.value);
  };

  const selectedLabel = () => {
    const lang = LANGUAGES.find((l) => l.key === selected());
    return lang ? lang.label : '';
  };

  return (
    <PopupElement class={styles.popup} containerClass={styles.container} closable>
      <PopupElement.Header>
        <PopupElement.CloseButton />
        <PopupElement.Title>
          <span style={{display: 'flex', 'align-items': 'center', gap: '8px'}}>
            <IconTsx icon="premium_translate" />
            Translate Settings
          </span>
        </PopupElement.Title>
      </PopupElement.Header>
      <PopupElement.Body>
        <div class={styles.bodyContent}>
          <input
            class={styles.searchInput}
            type="text"
            placeholder="Search language..."
            value={selected() && !search() ? selectedLabel() : search()}
            onInput={handleInput}
          />
          <div class={styles.list}>
            <For each={filtered()}>
              {(lang) => (
                <div
                  class={`${styles.listItem} ${selected() === lang.key ? styles.selected : ''}`}
                  onClick={() => handleSelect(lang.key)}
                >
                  <span>{lang.label}</span>
                  {selected() === lang.key && <span class={styles.checkmark}>✓</span>}
                </div>
              )}
            </For>
            <div
              class={`${styles.listItem} ${styles.addMore}`}
              onClick={() => handleSelect(ADD_MORE_KEY)}
            >
              <span>Add more...</span>
              <span>→</span>
            </div>
          </div>
          <div class={styles.buttons}>
            <button class={styles.saveBtn} onClick={() => {
              if(selected()) {
                aiTranslateSettings.set('targetLanguage', selected());
              }
              const popups = PopupElement.POPUPS;
              if(popups.length) {
                popups[popups.length - 1].hide();
              }
            }}>
              Save
            </button>
            <button class={styles.settingsBtn} onClick={() => {
              // Close the popup by finding the last active popup and hiding it
              const popups = PopupElement.POPUPS;
              if(popups.length) {
                popups[popups.length - 1].hide();
              }
              openSettingsTab(AiTranslateSettingsTab);
            }}>
              Settings
            </button>
          </div>
        </div>
      </PopupElement.Body>
    </PopupElement>
  );
}

export function openTranslateConfigPopup() {
  createPopup(() => <TranslateConfigPopup />);
}
