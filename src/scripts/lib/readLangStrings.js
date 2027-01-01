const fs = require('fs');
const path = require('path');

/**
 * The strings of `lang.ts` and `langSign.ts` as `{key, value, plural}` (`plural` is the form without `_value`).
 * The sources are TypeScript object literals that happen to be JSON after the quotes are normalised.
 */
function readLangStrings() {
  const entries = [];

  ['lang', 'langSign'].forEach(part => {
    const filePath = path.join(__dirname, `../../${part}.ts`);

    let str = fs.readFileSync(filePath).toString()
    .replace(/\s+\/\/.+/g, '')
    .replace(/"/g, `\\"`)
    .replace(/([^\\])'/g, '$1"')
    .replace(/\\'/g, '\'')
    {
      const pattern = '= {';
      str = str.slice(str.indexOf(pattern) + pattern.length - 1);
    }

    {
      const pattern = '};';
      str = str.slice(0, str.indexOf(pattern) + pattern.length - 1);
    }

    const json = JSON.parse(str);

    for(const key in json) {
      const value = json[key];
      if(typeof(value) === 'string') {
        entries.push({key, value});
      } else {
        for(const plural in value) {
          entries.push({key, value: value[plural], plural: plural.replace('_value', '')});
        }
      }
    }
  });

  return entries;
}

module.exports = {readLangStrings};
