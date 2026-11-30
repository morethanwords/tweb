import {createSignal, createMemo, For, createResource} from 'solid-js';
import Section from '@components/section';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {DEFAULT_TRANSLATE_PROMPT} from '@/plugins/aiTranslate/prompt';
import {fetchModels} from '@/plugins/aiTranslate/models';
import {aiTranslateSettings as settings} from '@/plugins/aiTranslate/settings';

const TranslateSettings = () => {
  const values = settings.values;

  const [modelSearch, setModelSearch] = createSignal('');
  const [modelOpen, setModelOpen] = createSignal(false);

  // Fetch available models from OpenRouter when API key is set
  const [modelsData] = createResource(
    () => values.apiKey || null,
    (apiKey) => fetchModels(apiKey),
    {initialValue: []}
  );

  const allModels = createMemo(() => {
    const apiModels = modelsData() || [];
    // Merge API models + saved custom model
    const set = new Set(apiModels.map((m: any) => m.id));
    const saved = values.model;
    if(saved && !set.has(saved)) set.add(saved);
    return [...set].sort();
  });

  const filteredModels = createMemo(() => {
    const q = modelSearch().toLowerCase();
    if(!q) return allModels();
    return allModels().filter((m) => m.toLowerCase().includes(q));
  });

  const inputStyle = 'width:100%;padding:0.625rem 0.75rem;border:1px solid var(--border-color);border-radius:0.5rem;background:transparent;color:var(--primary-text-color);font-size:var(--font-size-14);outline:none;box-sizing:border-box';
  const wrapperStyle = 'padding:0 1rem 1rem';

  return (
    <>
      <Section name="AI Provider">
        <div style={wrapperStyle}>
          <select
            style={inputStyle}
            value={values.provider}
            onChange={(e) => settings.set('provider', e.currentTarget.value as 'openrouter')}
          >
            <option value="openrouter">Open Router</option>
          </select>
        </div>
      </Section>

      <Section name="API Key">
        <div style={wrapperStyle}>
          <input
            style={inputStyle}
            type="password"
            placeholder="Enter API key..."
            value={values.apiKey}
            onInput={(e: InputEvent) => settings.set('apiKey', (e.currentTarget as HTMLInputElement).value)}
          />
        </div>
      </Section>

      <Section name="Model">
        <div style={`position:relative;${wrapperStyle}`}>
          <input
            style={inputStyle}
            type="text"
            placeholder='Type any model, e.g. "google/gemini-2.0-flash-lite-001"'
            value={modelSearch() || (values.model && !modelSearch() ? values.model : modelSearch())}
            onInput={(e: InputEvent) => {
              setModelSearch((e.currentTarget as HTMLInputElement).value);
              setModelOpen(true);
            }}
            onFocus={() => setModelOpen(true)}
            onBlur={() => setTimeout(() => setModelOpen(false), 150)}
            onKeyDown={(e) => {
              if(e.key === 'Enter' && modelSearch().trim()) {
                settings.set('model', modelSearch().trim());
                setModelSearch('');
                setModelOpen(false);
              }
            }}
          />
          {modelOpen() && (
            <div style="position:absolute;top:100%;left:0;right:0;margin-top:0.25rem;background:var(--surface-color);border:1px solid var(--border-color);border-radius:0.5rem;max-height:12.5rem;overflow-y:auto;z-index:10;box-shadow:0 0.25rem 0.75rem rgba(0,0,0,0.15)">
              <For each={filteredModels()}>
                {(m) => (
                  <div
                    style="padding:0.625rem 0.75rem;cursor:pointer;display:flex;align-items:center;justify-content:space-between;color:var(--primary-text-color)"
                    onMouseDown={() => {
                      settings.set('model', m);
                      setModelSearch('');
                      setModelOpen(false);
                    }}
                  >
                    <span>{m}</span>
                    {values.model === m && <span style="margin-left:auto;color:var(--primary-color)">✓</span>}
                  </div>
                )}
              </For>
            </div>
          )}
        </div>
      </Section>

      <Section name="Translate Prompt">
        <div style={wrapperStyle}>
          <textarea
            style={`${inputStyle};min-height:280px;resize:vertical;font-family:var(--font-monospace)`}
            value={values.prompt || DEFAULT_TRANSLATE_PROMPT}
            onInput={(e: InputEvent) => settings.set('prompt', (e.currentTarget as HTMLTextAreaElement).value)}
          />
        </div>
      </Section>

      <Section name="Context Messages">
        <div style={wrapperStyle}>
          <div style="display:flex;align-items:center;gap:1rem">
            <input
              type="range"
              min="0"
              max="30"
              step="1"
              value={values.contextCount}
              onInput={(e: InputEvent) => settings.set('contextCount', +(e.currentTarget as HTMLInputElement).value)}
              style="flex:1"
            />
            <span style="font-size:var(--font-size-14);color:var(--primary-text-color);min-width:2rem;text-align:center">
              {values.contextCount}
            </span>
          </div>
        </div>
      </Section>

      <Section name="Enter Translates">
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              toggle
              checked={values.enterTranslates}
              onChange={(value) => settings.set('enterTranslates', value)}
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>Enter Translates</Row.Title>
          <Row.Subtitle>When enabled, pressing Enter translates the message instead of sending it directly.</Row.Subtitle>
        </Row>
      </Section>

      <Section name="Auto Send">
        <Row>
          <Row.CheckboxFieldToggle>
            <CheckboxFieldTsx
              toggle
              checked={values.autoSend}
              onChange={(value) => settings.set('autoSend', value)}
            />
          </Row.CheckboxFieldToggle>
          <Row.Title>Auto Send</Row.Title>
          <Row.Subtitle>When enabled, translated text is sent automatically. When disabled, the input text is replaced with the translation for review.</Row.Subtitle>
        </Row>
      </Section>
    </>
  );
};

export default TranslateSettings;
