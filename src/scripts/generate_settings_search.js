/**
 * Generates `src/lib/settingsSearch/generated.ts`. The output holds IDENTIFIERS ONLY (lang keys, section ids),
 * never user-visible text: every string is resolved at runtime from the current language pack.
 * Run `node src/scripts/generate_settings_search.js` or let the Vite watcher do it.
 */
const fs = require('fs');
const path = require('path');
const babel = require('@babel/core');
// the app's own, its types stripped by Node
const escapeRegExp = require('../helpers/string/escapeRegExp.ts').default;

const ROOT = path.join(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src');
const TABS_FILE = path.join(SRC, 'components/solidJsTabs/tabs.ts');
const OPENERS_FILE = path.join(SRC, 'lib/settingsSearch/openers.ts');
const LINKS_FILE = path.join(SRC, 'scripts/in/settings-links.csv');
const OUT_FILE = path.join(SRC, 'lib/settingsSearch/generated.ts');
const ROOT_TAB = 'AppSettingsTab';

const INPUTS = new Set([__filename, LINKS_FILE]);

const HELPER_ROOTS = [
  path.join(SRC, 'components/sidebarLeft'),
  path.join(SRC, 'components/sidebarRight')
];
const HELPER_DEPTH = 3;

const DENY_CALLEES = /toast|Toast|confirmation|Alert|alert|Popup|popup|placeholder|Placeholder/;
const DENY_PROPS = new Set([
  'caption', 'captionArgs', 'subtitle', 'description', 'placeholder', 'nameArgs',
  'inputLabel', 'buttonText', 'placeholderText', 'errorText', 'confirmText', 'descriptionText'
]);
const DENY_KEY_SHAPE = /(Info\d*$|Caption|Desc$|Description|Help$|Notice|Hint$|Subtitle$|Warning|AreYouSure|Alert|Empty$|Loading|Error\.|Confirm|Cleared$|Copied)/;
// Actions a screen shows only some of the time (what they act on may not exist), so a result would open a screen with
// nothing to point at.
const TRANSIENT_KEYS = new Set([
  'SpeechToText.DeleteAllModels',
  'SpeechToText.Accuracy',
  'SpeechToText.LangDownloaded',
  'SpeechToText.LangDownloading'
]);
const STOP_KEYS = new Set([
  'On', 'Off', 'Delete', 'Clear', 'Save', 'Done', 'Cancel', 'OK', 'Ok', 'Edit', 'Add', 'Close',
  'Loading', 'Terminate', 'Continue', 'Next', 'Back', 'Yes', 'No', 'Search', 'Create', 'Copy', 'Share',
  'Rename'
]);

// Edit Profile has no row that opens it (the pencil in the Settings header does), so it borrows an icon.
const SECTION_ICONS = {
  AppEditProfileTab: 'newchat_filled'
};

/**
 * Paths owned by `internalLinkProcessor`, not a screen: the text matcher would hang them on whatever section
 * reads alike (`edit/bio` on the privacy screen called "Bio"), and the search offers the address to copy.
 */
const PROCESSOR_PATHS = new Set([
  '', 'edit/birthday', 'edit/add-account', 'emoji-status', 'saved-messages', 'ton',
  'my-profile/posts/all-stories', 'my-profile/archived-posts', 'qr-code', 'qr-code/share',
  'privacy/passkey', 'privacy/passkey/create'
]);

const LINK_OVERRIDES = {
  'edit': 'AppEditProfileTab',
  'edit/log-out': 'AppSettingsTab',
  'profile-photo': 'AppEditProfileTab',
  'privacy/forwards': 'AppPrivacyForwardMessagesTab',
  'privacy/voice': 'AppPrivacyVoicesTab',
  'privacy/messages': 'AppPrivacyMessagesTab',
  'privacy/gifts': 'AppPrivacyGiftsTab',
  'privacy/saved-music': 'AppPrivacySavedMusicTab'
};

const LINK_HIGHLIGHTS = {
  'edit/first-name': 'EditProfile.FirstNameLabel',
  'edit/last-name': 'Login.Register.LastName.Placeholder',
  'edit/bio': 'EditProfile.BioLabel',
  'edit/username': 'EditProfile.Username.Label',
  'notifications/private-chats/show': 'NotificationsForPrivateChats',
  'notifications/groups': 'NotificationsGroups',
  'notifications/groups/show': 'NotificationsForGroups',
  'notifications/channels/show': 'NotificationsForChannels',
  'notifications/new-contacts': 'ContactJoined',
  'privacy/calls/p2p': 'PrivacyP2PHeader',
  'privacy/2sv/change-email': 'TwoStepAuth.ChangeEmail',
  'privacy/passcode/change': 'PasscodeLock.ChangePasscode',
  'privacy/passcode/auto-lock': 'PasscodeLock.AutoLock',
  'privacy/messages/set-price': 'PaidMessages.SetPrice',
  'privacy/auto-delete/set-custom': 'AutoDeleteMessages.SetOtherTime',
  'appearance/themes': 'ColorTheme',
  'appearance/stickers-and-emoji/emoji/suggest': 'GeneralSettings.EmojiPrediction'
};

const LINK_EXCEPTION_SUFFIXES = {
  '/never': /Never(Allow|Share)$/,
  '/always': /Always(Allow|Share)$/
};

const TITLE_PROPS = ['name', 'title', 'text', 'langKey', 'titleLangKey', 'label'];
const TITLE_PROP_SUFFIX = /(Text|Title)$/;
const I18N_CALLEES = new Set(['i18n', '_i18n', 'i18n_']);

const parseFile = (file) => {
  INPUTS.add(file);
  return babel.parseSync(fs.readFileSync(file, 'utf8'), {
    filename: file,
    parserOpts: {plugins: ['jsx', ['typescript', {isTSX: true}], 'decorators-legacy'], sourceType: 'module'},
    configFile: false,
    babelrc: false
  });
};

const walkNode = (node, visit) => {
  if(!node || typeof node !== 'object') return;
  if(typeof node.type === 'string' && visit(node) === false) return;
  for(const key in node) {
    if(key === 'loc' || key === 'leadingComments' || key === 'trailingComments') continue;
    const value = node[key];
    if(Array.isArray(value)) value.forEach((v) => walkNode(v, visit));
    else if(value && typeof value.type === 'string') walkNode(value, visit);
  }
};

const tabNameOf = (node, knownTabs) => {
  if(node?.type === 'Identifier') return knownTabs.has(node.name) ? node.name : undefined;
  if(node?.type === 'MemberExpression' && !node.computed && node.property.type === 'Identifier' &&
    node.object.type === 'MemberExpression' && node.object.property.name === 'tabs' && knownTabs.has(node.property.name)) {
    return node.property.name;
  }
};

const jsxName = (node) => {
  if(!node) return '';
  const n = node.type === 'JSXOpeningElement' ? node.name : node;
  if(n.type === 'JSXIdentifier') return n.name;
  if(n.type === 'JSXMemberExpression') return jsxName(n.object) + '.' + n.property.name;
  return '';
};

const stringAttr = (element, name) => {
  for(const a of element.openingElement.attributes) {
    if(a.type !== 'JSXAttribute' || a.name.type !== 'JSXIdentifier' || a.name.name !== name) continue;
    if(a.value?.type === 'StringLiteral') return a.value.value;
    if(a.value?.type === 'JSXExpressionContainer' && a.value.expression.type === 'StringLiteral') {
      return a.value.expression.value;
    }
  }
  return null;
};

const findDescendantElement = (element, name) => {
  let found = null;
  for(const child of element.children || []) {
    walkNode(child, (n) => {
      if(found) return false;
      if(n.type === 'JSXElement' && jsxName(n.openingElement) === name) {
        found = n;
        return false;
      }
    });
    if(found) break;
  }
  return found;
};

const findI18nKey = (node) => {
  if(Array.isArray(node)) {
    for(const item of node) {
      const found = findI18nKey(item);
      if(found) return found;
    }
    return null;
  }

  let found = null;
  walkNode(node, (n) => {
    if(found) return false;
    if(n.type === 'CallExpression' && n.callee.type === 'Identifier' && I18N_CALLEES.has(n.callee.name)) {
      const arg = n.arguments.find((a) => a.type === 'StringLiteral');
      if(arg) {
        found = arg.value;
        return false;
      }
    }
  });
  return found;
};

const collectLangKeys = () => {
  const keys = new Map();
  for(const file of ['lang.ts', 'langSign.ts']) {
    babel.traverse(parseFile(path.join(SRC, file)), {
      VariableDeclarator(p) {
        if(p.node.id.type !== 'Identifier' || p.node.init?.type !== 'ObjectExpression') return;
        for(const prop of p.node.init.properties) {
          if(prop.type !== 'ObjectProperty' || prop.value.type !== 'StringLiteral') continue;
          const key = prop.key.type === 'StringLiteral' ? prop.key.value :
            prop.key.type === 'Identifier' ? prop.key.name : null;
          if(key) keys.set(key, prop.value.value);
        }
        p.skip();
      }
    });
  }
  return keys;
};

const LANG_KEYS = collectLangKeys();

const ICON_NAMES = (() => {
  const names = new Set();
  babel.traverse(parseFile(path.join(SRC, 'icons.ts')), {
    ObjectProperty(p) {
      const key = p.node.key;
      names.add(key.type === 'StringLiteral' ? key.value : key.name);
    }
  });
  return names;
})();

const MAX_TITLE_LENGTH = 60;

const isLangKey = (value) => {
  if(typeof value !== 'string' || STOP_KEYS.has(value) || TRANSIENT_KEYS.has(value) || !LANG_KEYS.has(value)) return false;
  return LANG_KEYS.get(value).length <= MAX_TITLE_LENGTH;
};

const MAX_TEMPLATE_KEYS = 40;
const MIN_TEMPLATE_LENGTH = 8;

const langKeysFromExpression = (node, fileLiterals) => {
  if(!node) return [];

  switch(node.type) {
    case 'StringLiteral':
      return isLangKey(node.value) ? [node.value] : [];

    case 'ConditionalExpression':
      return [
        ...langKeysFromExpression(node.consequent, fileLiterals),
        ...langKeysFromExpression(node.alternate, fileLiterals)
      ];

    case 'LogicalExpression':
      return [
        ...langKeysFromExpression(node.left, fileLiterals),
        ...langKeysFromExpression(node.right, fileLiterals)
      ];

    case 'TemplateLiteral': {
      const statics = node.quasis.map((quasi) => quasi.value.cooked);
      if(statics.join('').length < MIN_TEMPLATE_LENGTH) return [];

      // an interpolated part must be a value the file actually has: a commented-out row must not bring its strings in
      const pattern = new RegExp('^' + statics.map(escapeRegExp).join('([^.]*)') + '$');
      const matched = [...LANG_KEYS.keys()].filter((key) => {
        const match = pattern.exec(key);
        return match && match.slice(1).every((part) => fileLiterals.has(part)) && isLangKey(key);
      });

      return matched.length <= MAX_TEMPLATE_KEYS ? matched : [];
    }

    default:
      return [];
  }
};

const resolveModule = (fromFile, spec) => {
  const base = spec.startsWith('.') ?
    path.resolve(path.dirname(fromFile), spec) :
    path.join(SRC, spec.replace(/^@\//, '').replace(/^@components\//, 'components/'));
  for(const candidate of [base + '.tsx', base + '.ts', path.join(base, 'index.tsx'), path.join(base, 'index.ts')]) {
    if(fs.existsSync(candidate)) return candidate;
  }
  return null;
};

const collectTabs = () => {
  const tabs = new Map();
  babel.traverse(parseFile(TABS_FILE), {
    VariableDeclarator(p) {
      const {id, init} = p.node;
      if(id.type !== 'Identifier' || !init) return;

      let scaffoldCall = null;
      walkNode(init, (n) => {
        if(scaffoldCall) return false;
        if(n.type !== 'CallExpression') return;
        const callee = n.callee.type === 'CallExpression' ? n.callee.callee : n.callee;
        if(callee.type === 'Identifier' && callee.name.startsWith('scaffoldSolidJSTab')) {
          scaffoldCall = n;
          return false;
        }
      });
      if(!scaffoldCall) return;

      const options = scaffoldCall.arguments[0];
      if(options?.type !== 'ObjectExpression') return;

      let titleLangKey = null;
      let modulePath = null;
      for(const prop of options.properties) {
        if(prop.type !== 'ObjectProperty') continue;
        const key = prop.key.type === 'Identifier' ? prop.key.name : prop.key.value;
        if(key === 'title' && prop.value.type === 'StringLiteral') titleLangKey = prop.value.value;
        else if(key === 'getComponentModule') {
          walkNode(prop.value, (n) => {
            if(modulePath) return false;
            if(n.type === 'ImportExpression' && n.source?.type === 'StringLiteral') modulePath = n.source.value;
            else if(n.type === 'CallExpression' && n.callee?.type === 'Import' && n.arguments[0]?.type === 'StringLiteral') {
              modulePath = n.arguments[0].value;
            }
          });
        }
      }

      const file = modulePath && resolveModule(TABS_FILE, modulePath);
      if(file) tabs.set(id.name, {titleLangKey, file});
    }
  });
  return tabs;
};

const relativeImports = (ast, file) => {
  const files = [];
  babel.traverse(ast, {
    ImportDeclaration(p) {
      const spec = p.node.source.value;
      if(!spec.startsWith('.')) return;
      const resolved = resolveModule(file, spec);
      if(resolved && HELPER_ROOTS.some((root) => resolved.startsWith(root))) files.push(resolved);
    }
  });
  return files;
};

const analyzeFile = (file, knownTabs) => {
  const ast = parseFile(file);

  // `clickable={onDevicesClick}` hides the tab behind a handler: follow the file's own declarations
  const locals = new Map();
  babel.traverse(ast, {
    VariableDeclarator(p) {
      if(p.node.id.type === 'Identifier' && p.node.init) locals.set(p.node.id.name, p.node.init);
    }
  });

  const tabsOpenedBy = (node, seen = new Set()) => {
    const found = new Set();
    const visit = (n) => {
      if(n.type !== 'Identifier') return;
      if(knownTabs.has(n.name)) found.add(n.name);
      else if(locals.has(n.name) && !seen.has(n.name)) {
        seen.add(n.name);
        for(const name of tabsOpenedBy(locals.get(n.name), seen)) found.add(name);
      }
    };

    const visitor = (n) => {
      if(n.type === 'Identifier') visit(n);
    };

    if(Array.isArray(node)) node.forEach((item) => walkNode(item, visitor));
    else walkNode(node, visitor);
    return found;
  };
  const entries = [];
  const referenced = new Set();
  const backRefs = new Set();
  const aliases = new Map();
  const icons = new Map();
  const rowLinks = [];
  const captured = new Set();

  const fileLiterals = new Set();
  babel.traverse(ast, {
    StringLiteral(p) {
      fileLiterals.add(p.node.value);
    }
  });

  // only the header menu (`ButtonMenuToggle`) can be opened by the search; a row's context menu cannot
  const menuKindOf = (p) => {
    for(let cur = p; cur; cur = cur.parentPath) {
      const node = cur.node;
      if(node.type !== 'CallExpression') continue;

      const callee = node.callee;
      const name = callee.type === 'Identifier' ? callee.name :
        callee.type === 'MemberExpression' && callee.property.type === 'Identifier' ? callee.property.name : '';
      if(name.startsWith('ButtonMenu')) {
        return name.startsWith('ButtonMenuToggle') ? 'menu' : 'context';
      }
    }
  };

  const push = (kind, langKey, extra) => {
    if(!isLangKey(langKey) || captured.has(langKey)) return;
    captured.add(langKey);
    entries.push({kind, langKey, ...extra});
  };

  babel.traverse(ast, {
    // Use the order tabs appear in the file body. Import order says nothing about where the tab opens.
    ImportDeclaration(p) {
      p.skip();
    },

    Identifier(p) {
      if(knownTabs.has(p.node.name)) referenced.add(p.node.name);
    },

    CallExpression(p) {
      const callee = p.node.callee;
      const calleeName = callee.type === 'Identifier' ? callee.name :
        callee.type === 'MemberExpression' && callee.property.type === 'Identifier' ? callee.property.name : '';

      // `sliceTabsUntilTab` and `getTab` do not open the tab they name
      if(calleeName === 'sliceTabsUntilTab' || calleeName === 'closeTabsUntilTab' || calleeName === 'getTab') {
        for(const a of p.node.arguments) {
          const name = tabNameOf(a, knownTabs);
          if(name) backRefs.add(name);
        }
        return;
      }

      const opened = tabsOpenedBy(p.node.arguments);
      if(opened.size) {
        const literals = p.node.arguments.filter((a) => a.type === 'StringLiteral').map((a) => a.value);
        rowLinks.push({
          icon: literals.find((v) => ICON_NAMES.has(v)),
          langKey: literals.find(isLangKey) || findI18nKey(p.node.arguments),
          opened
        });
      }

      if(!I18N_CALLEES.has(calleeName) || callee.type !== 'Identifier') return;

      const arg = p.node.arguments.find((a) => a.type === 'StringLiteral');
      if(!arg || !isLangKey(arg.value) || captured.has(arg.value)) return;
      if(DENY_KEY_SHAPE.test(arg.value)) return;

      for(let cur = p.parentPath; cur; cur = cur.parentPath) {
        const n = cur.node;
        if(n.type === 'CallExpression') {
          const c = n.callee;
          const name = c.type === 'Identifier' ? c.name :
            c.type === 'MemberExpression' && c.property.type === 'Identifier' ? c.property.name : '';
          if(DENY_CALLEES.test(name)) return;
        } else if(
          (n.type === 'VariableDeclarator' || n.type === 'FunctionDeclaration') &&
          n.id?.type === 'Identifier' && DENY_CALLEES.test(n.id.name)
        ) {
          return;
        } else if(n.type === 'JSXAttribute' && n.name.type === 'JSXIdentifier' && DENY_PROPS.has(n.name.name)) {
          return;
        } else if(n.type === 'ObjectProperty' && n.key.type === 'Identifier' && DENY_PROPS.has(n.key.name)) {
          return;
        }
      }

      push('row', arg.value);
    },

    ObjectProperty(p) {
      const key = p.node.key.type === 'Identifier' ? p.node.key.name : p.node.key.value;

      const menuKind = menuKindOf(p);
      if(menuKind === 'context') return;

      if(key === 'exceptionTexts' && p.node.value.type === 'ArrayExpression') {
        for(const element of p.node.value.elements || []) {
          if(element?.type === 'StringLiteral') push('row', element.value);
        }
        return;
      }

      if(DENY_PROPS.has(key) || (!TITLE_PROPS.includes(key) && !TITLE_PROP_SUFFIX.test(key))) return;

      for(const langKey of langKeysFromExpression(p.node.value, fileLiterals)) {
        if(!DENY_KEY_SHAPE.test(langKey)) push(menuKind || 'row', langKey);
      }
    },

    ArrayExpression(p) {
      const menuKind = menuKindOf(p);
      if(menuKind === 'context') return;

      const kind = menuKind || 'option';

      for(const element of p.node.elements || []) {
        if(!element) continue;
        if(element.type === 'ArrayExpression') {
          for(const item of element.elements || []) {
            if(item?.type === 'StringLiteral' && !DENY_KEY_SHAPE.test(item.value)) push(kind, item.value);
          }
        } else if(element.type === 'ObjectExpression') {
          for(const prop of element.properties) {
            if(prop.type !== 'ObjectProperty') continue;
            const key = prop.key.type === 'Identifier' ? prop.key.name : prop.key.value;
            if(!TITLE_PROPS.includes(key)) continue;

            for(const langKey of langKeysFromExpression(prop.value, fileLiterals)) {
              if(!DENY_KEY_SHAPE.test(langKey)) push(kind, langKey);
            }
          }
        }
      }
    },

    JSXElement(p) {
      const element = p.node;
      const name = jsxName(element.openingElement);

      if(name === 'Section') {
        push('subsection', stringAttr(element, 'name'));
        return;
      }

      if(name === 'Row') {
        const iconElement = findDescendantElement(element, 'Row.Icon');
        const icon = iconElement && stringAttr(iconElement, 'icon');
        const titleElement = findDescendantElement(element, 'Row.Title');
        // children first: `titleRight={i18n('LanguageName')}` is the value on the
        // right ("English"), not what the row is called
        const langKey = titleElement && (findI18nKey(titleElement.children) || findI18nKey(titleElement));

        // A row that opens exactly one tab is how that section is pictured and
        // named in the list it is reached from — resolved once the whole file is
        // walked, so a back-navigation reference doesn't count as opening it.
        rowLinks.push({icon, langKey, opened: tabsOpenedBy(element)});

        if(!langKey) return;
        const hasCheckbox = !!findDescendantElement(element, 'Row.CheckboxField') ||
          !!findDescendantElement(element, 'Row.CheckboxFieldToggle');
        push(hasCheckbox ? 'toggle' : 'row', langKey);
        return;
      }

      if(/^[A-Z]/.test(name)) {
        for(const attribute of element.openingElement.attributes) {
          if(attribute.type !== 'JSXAttribute' || attribute.name.type !== 'JSXIdentifier') continue;

          const prop = attribute.name.name;
          if(!TITLE_PROPS.includes(prop) && !TITLE_PROP_SUFFIX.test(prop)) continue;
          if(DENY_PROPS.has(prop)) continue;

          const value = stringAttr(element, prop);
          if(value && !DENY_KEY_SHAPE.test(value)) push('row', value);
        }
      }
    }
  });

  for(const {icon, langKey, opened} of rowLinks) {
    const forward = [...opened].filter((name) => !backRefs.has(name));
    if(forward.length !== 1) continue;

    const [opensTab] = forward;
    if(icon && !icons.has(opensTab)) icons.set(opensTab, icon);
    if(langKey) {
      if(!aliases.has(opensTab)) aliases.set(opensTab, new Set());
      aliases.get(opensTab).add(langKey);
    }
  }

  return {ast, entries, aliases, icons, edges: new Set([...referenced].filter((n) => !backRefs.has(n)))};
};

const build = () => {
  const tabs = collectTabs();
  const analyzed = new Map();
  const analyze = (file) => {
    if(!analyzed.has(file)) analyzed.set(file, analyzeFile(file, tabs));
    return analyzed.get(file);
  };

  for(const tab of tabs.values()) analyze(tab.file);

  const parentOf = new Map();
  const sectionOrder = [];
  const seen = new Set([ROOT_TAB]);
  const queue = [ROOT_TAB];
  while(queue.length) {
    const current = queue.shift();
    sectionOrder.push(current);
    for(const child of analyze(tabs.get(current).file).edges) {
      if(!tabs.has(child) || seen.has(child)) continue;
      seen.add(child);
      parentOf.set(child, current);
      queue.push(child);
    }
  }

  // Helper modules reached from exactly one section give it their rows; shared ones (privacy/privacyTab.tsx)
  // would stamp the same generic labels onto every section.
  const helperOwners = new Map();
  for(const section of sectionOrder) {
    const visited = new Set([tabs.get(section).file]);
    let frontier = [tabs.get(section).file];
    for(let depth = 0; depth < HELPER_DEPTH; ++depth) {
      const next = [];
      for(const file of frontier) {
        for(const imported of relativeImports(analyze(file).ast, file)) {
          if(visited.has(imported) || tabs.has(imported)) continue;
          if([...tabs.values()].some((t) => t.file === imported)) continue;
          visited.add(imported);
          next.push(imported);
          if(!helperOwners.has(imported)) helperOwners.set(imported, new Set());
          helperOwners.get(imported).add(section);
        }
      }
      frontier = next;
    }
  }

  const sections = [];
  const entries = [];
  const entryIds = new Set();

  const addEntries = (sectionId, list) => {
    for(const entry of list) {
      const id = `${sectionId}:${entry.langKey}`;
      if(entryIds.has(id)) continue;
      entryIds.add(id);
      entries.push({id, sectionId, kind: entry.kind, titleLangKey: entry.langKey});
    }
  };

  for(const sectionId of sectionOrder) {
    const tab = tabs.get(sectionId);
    const analysis = analyze(tab.file);

    const aliasKeys = new Set();
    let icon;
    for(const other of sectionOrder) {
      const analysis = analyze(tabs.get(other).file);
      const found = analysis.aliases.get(sectionId);
      if(found) for(const key of found) if(key !== tab.titleLangKey) aliasKeys.add(key);
      icon ||= analysis.icons.get(sectionId);
    }

    sections.push({
      id: sectionId,
      parentId: parentOf.get(sectionId),
      titleLangKey: tab.titleLangKey,
      icon: icon || SECTION_ICONS[sectionId],
      aliasLangKeys: aliasKeys.size ? [...aliasKeys].sort() : undefined
    });

    addEntries(sectionId, analysis.entries);
  }

  for(const [file, owners] of helperOwners) {
    if(owners.size !== 1) continue;
    addEntries([...owners][0], analyze(file).entries);
  }

  entries.sort((a, b) => a.sectionId.localeCompare(b.sectionId) || a.titleLangKey.localeCompare(b.titleLangKey));
  return {sections, entries, links: collectLinks({sections, entries})};
};

const parseCsv = (text) => {
  const rows = [];
  let row = [], field = '', quoted = false;
  for(let i = 0; i < text.length; ++i) {
    const c = text[i];
    if(quoted) {
      if(c === '\"' && text[i + 1] === '\"') { field += '\"'; ++i; }
      else if(c === '\"') quoted = false;
      else field += c;
    } else if(c === '\"') quoted = true;
    else if(c === ',') { row.push(field); field = ''; }
    else if(c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if(c !== '\r') field += c;
  }
  if(field || row.length) { row.push(field); rows.push(row); }
  return rows;
};

const LINK_PATH_SKIP = new Set(['chat list', 'chat lis', 'hamburger', 'settings', 'three dots', 'pencil']);
const normalizeText = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * `NON_NAVIGABLE_SECTIONS` of openers.ts — the wizard steps the search drops at runtime, everything
 * under them with them. A link resolved into one would be dropped too, so it stays on the screen
 * that opens the step (`privacy/passcode/change` on the passcode's screen, not its entry step).
 */
const collectNonNavigable = () => {
  const ids = new Set();
  babel.traverse(parseFile(OPENERS_FILE), {
    VariableDeclarator(p) {
      if(p.node.id.name !== 'NON_NAVIGABLE_SECTIONS') return;
      walkNode(p.node.init, (n) => {
        if(n.type === 'StringLiteral') ids.add(n.value);
      });
    }
  });
  return ids;
};

const collectLinks = ({sections, entries}) => {
  if(!fs.existsSync(LINKS_FILE)) return [];

  const nonNavigable = collectNonNavigable();
  const parentOf = new Map(sections.map((section) => [section.id, section.parentId]));
  const isReachable = (sectionId) => {
    for(let current = sectionId; current; current = parentOf.get(current)) {
      if(nonNavigable.has(current)) return false;
    }
    return true;
  };
  sections = sections.filter((section) => isReachable(section.id));
  entries = entries.filter((entry) => isReachable(entry.sectionId));

  const byText = new Map();
  const addText = (key) => {
    const value = LANG_KEYS.get(key);
    if(!value) return;
    const text = normalizeText(value.replace(/\{.*?\}|%\d?\$?[sd@]|\*\*/g, ''));
    if(!byText.has(text)) byText.set(text, []);
    byText.get(text).push(key);
  };

  const sectionByKey = new Map();
  for(const section of sections) {
    for(const key of [section.titleLangKey, ...(section.aliasLangKeys || [])].filter(Boolean)) {
      addText(key);
      if(!sectionByKey.has(key)) sectionByKey.set(key, section.id);
    }
  }

  const entriesByKey = new Map();
  for(const entry of entries) {
    addText(entry.titleLangKey);
    if(!entriesByKey.has(entry.titleLangKey)) entriesByKey.set(entry.titleLangKey, []);
    entriesByKey.get(entry.titleLangKey).push(entry);
  }

  const childrenOf = new Map();
  for(const section of sections) {
    if(!section.parentId) continue;
    if(!childrenOf.has(section.parentId)) childrenOf.set(section.parentId, []);
    childrenOf.get(section.parentId).push(section.id);
  }
  const subtreeOf = (id, acc = new Set()) => {
    acc.add(id);
    for(const child of childrenOf.get(id) || []) subtreeOf(child, acc);
    return acc;
  };

  const links = [];
  for(const [link, destination] of parseCsv(fs.readFileSync(LINKS_FILE, 'utf8')).slice(1)) {
    if(!link) continue;

    const path = link.replace(/^tg:\/\/settings\/?/, '').replace(/\/$/, '');
    if(PROCESSOR_PATHS.has(path)) continue;

    const steps = destination.split('>')
    .map((step) => step.trim())
    .filter((step) => step && !LINK_PATH_SKIP.has(normalizeText(step)));

    // the longest prefix wins, so `edit/log-out` is not swallowed by `edit`
    const override = Object.keys(LINK_OVERRIDES)
    .filter((prefix) => path === prefix || path.startsWith(prefix + '/'))
    .sort((a, b) => b.length - a.length)[0];
    let sectionId = override ? LINK_OVERRIDES[override] : null;
    let highlight;

    for(const step of steps) {
      const keys = byText.get(normalizeText(step)) || [];

      const asSection = keys.map((key) => sectionByKey.get(key)).find(Boolean);
      if(asSection && (!sectionId || subtreeOf(sectionId).has(asSection))) {
        sectionId = asSection;
        highlight = undefined;
        continue;
      }

      const scope = sectionId ? subtreeOf(sectionId) : null;
      for(const key of keys) {
        const entry = (entriesByKey.get(key) || []).find((e) => !scope || scope.has(e.sectionId));
        if(entry) {
          sectionId = entry.sectionId;
          highlight = key;
          break;
        }
      }
    }

    const explicit = LINK_HIGHLIGHTS[path];
    if(explicit && LANG_KEYS.has(explicit)) {
      const entry = (entriesByKey.get(explicit) || [])
      .find((e) => !sectionId || subtreeOf(sectionId).has(e.sectionId));

      if(entry) sectionId = entry.sectionId;
      highlight = explicit;
    }

    const suffix = Object.keys(LINK_EXCEPTION_SUFFIXES).find((end) => path.endsWith(end));
    if(suffix && sectionId) {
      const pattern = LINK_EXCEPTION_SUFFIXES[suffix];
      const exception = entries.find((entry) => entry.sectionId === sectionId && pattern.test(entry.titleLangKey));
      if(exception) highlight = exception.titleLangKey;
    }

    if(sectionId) links.push({path, sectionId, highlight});
  }

  links.sort((a, b) => a.path.localeCompare(b.path));
  return links;
};

const serialize = (object, keys) => '{' + keys
  .filter((key) => object[key] !== undefined && object[key] !== null)
  .map((key) => {
    const value = object[key];
    return `${key}: ${Array.isArray(value) ? '[' + value.map((v) => `'${v}'`).join(', ') + ']' : `'${value}'`}`;
  })
  .join(', ') + '}';

const emit = ({sections, entries, links}) => {
  const lines = [
    '/* eslint-disable */',
    '// AUTO-GENERATED by src/scripts/generate_settings_search.js — do not edit.',
    '// Identifiers only: every visible string is resolved from the language pack at runtime.',
    '',
    'import type {GeneratedSettingsSearchData} from \'@lib/settingsSearch/types\';',
    '',
    'const generated: GeneratedSettingsSearchData = {',
    '  sections: [',
    ...sections.map((s) => '    ' + serialize(s, ['id', 'parentId', 'titleLangKey', 'icon', 'aliasLangKeys']) + ','),
    '  ],',
    '  entries: [',
    ...entries.map((e) => '    ' + serialize(e, ['id', 'sectionId', 'kind', 'titleLangKey']) + ','),
    '  ],',
    '  links: [',
    ...links.map((l) => '    ' + serialize(l, ['path', 'sectionId', 'highlight']) + ','),
    '  ]',
    '};',
    '',
    'export default generated;',
    ''
  ];
  return lines.join('\n');
};

const generate = () => {
  const data = build();
  const content = emit(data);
  const previous = fs.existsSync(OUT_FILE) ? fs.readFileSync(OUT_FILE, 'utf8') : null;
  if(previous !== content) {
    fs.mkdirSync(path.dirname(OUT_FILE), {recursive: true});
    fs.writeFileSync(OUT_FILE, content, 'utf8');
  }
  return {...data, changed: previous !== content, inputs: [...INPUTS]};
};

module.exports = {generate, build, emit, OUT_FILE, PROCESSOR_PATHS};

if(require.main === module) {
  const {sections, entries, links, changed} = generate();
  console.log(
    `settings search index: ${sections.length} sections, ${entries.length} entries, ` +
    `${links.length} links${changed ? '' : ' (unchanged)'}`
  );
}
