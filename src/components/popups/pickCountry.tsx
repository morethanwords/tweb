import {filterCountries, foldCountryName} from '@components/countryInputField';
import RowTsx from '@components/rowTsx';
import {toastNew} from '@components/toast';
import getPollCountryName from '@helpers/getPollCountryName';
import isObject from '@helpers/object/isObject';
import {HelpCountry} from '@layer';
import I18n, {LangPackKey} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import {getCountryEmoji} from '@vendor/emoji';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import showPickUserPopup from './pickUser';

type ShowPickCountryPopupOptions = {
  excludeVirtual?: boolean;
  initial?: string[];
  limit?: number;
  limitReachedLangKey?: LangPackKey;
  naming?: 'default' | 'poll';
  onSelect: (iso2s: string[]) => void;
  titleLangKey: LangPackKey;
};

export default function showPickCountryPopup(options: ShowPickCountryPopupOptions) {
  let lastFiltered: Map<string, HelpCountry> = new Map();
  const getCountryName = (iso2: string) => {
    if(options.naming === 'poll') return getPollCountryName(iso2);

    const country = I18n.countriesList.find((item) => item.iso2.toLowerCase() === iso2.toLowerCase());
    return country ? I18n.format(country.default_name as any, true) : iso2;
  };
  const popup = showPickUserPopup({
    peerType: ['custom'],
    renderResultsFunc: (iso2s) => {
      const selector = popup.selector;
      if(!selector) return;
      const middleware = selector.getRowsMiddleware();
      iso2s.forEach((iso2) => {
        const country = lastFiltered.get(iso2 as any as string);
        if(!country) return;
        const emoji = getCountryEmoji(country.iso2);
        const checkbox = selector.checkbox(selector.selected.has(iso2), undefined, getCountryName(country.iso2));
        const row = wrapSolidComponent(() => (
          <RowTsx
            ref={(element) => {
              element.dataset.peerId = String(iso2);
            }}
            clickable
            havePadding
          >
            {checkbox}
            <RowTsx.Title>
              <span class="selector-countries-emoji">{wrapEmojiText(emoji)}</span>
              {' '}
              {getCountryName(country.iso2)}
            </RowTsx.Title>
          </RowTsx>
        ), middleware);

        selector.list.append(row);
      });
    },
    placeholder: 'Search',
    onSelect: (selected) => {
      options.onSelect(selected.map(({key}) => key));
    },
    multiSelect: true,
    footerButtonProps: {langKey: 'Save'},
    getMoreCustom: async(q) => {
      let filtered = filterCountries(q, options.excludeVirtual);
      if(options.naming === 'poll') {
        const normalizedQuery = foldCountryName(q.trim());
        const matchesPollName = filterCountries('', options.excludeVirtual)
        .filter((country) => foldCountryName(getCountryName(country.iso2)).includes(normalizedQuery));
        filtered = [...new Map([...filtered, ...matchesPollName].map((country) => [country.iso2, country])).values()]
        .sort((a, b) => getCountryName(a.iso2).localeCompare(getCountryName(b.iso2)));
      }
      lastFiltered = new Map();
      return {
        result: filtered.map((country) => {
          lastFiltered.set(country.iso2, country);
          return country.iso2;
        }) as any,
        isEnd: true
      };
    },
    titleLangKey: options.titleLangKey,
    checkboxSide: 'left',
    noPlaceholder: true
  });

  const selector = popup.selector;
  if(selector) {
    const add = selector.add.bind(selector);
    selector.add = ({key, scroll}) => {
      const iso2 = String(key);
      const ret = add({
        key,
        title: getCountryName(iso2),
        scroll
      });
      if(isObject(ret)) {
        ret.avatar.render({peerTitle: getCountryEmoji(iso2)});
      }
      return ret;
    };

    selector.searchSection.container.classList.add('is-countries');
    selector.container.classList.add('is-countries');
    selector.addInitial((options.initial || []) as any);

    const limit = options.limit;
    if(limit) {
      selector.setLimit(limit, () => {
        if(options.limitReachedLangKey) {
          toastNew({
            langPackKey: options.limitReachedLangKey,
            langPackArguments: [limit]
          });
        }
      });
    }
  }

  return popup;
}
