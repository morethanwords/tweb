const fs = require('fs');
const path = require('path');
const {readLangStrings} = require('./lib/readLangStrings.js');

const f = (key, value, plural) => {
  value = value
  .replace(/\n/g, '\\n')
  .replace(/"/g, '\\"');
  return `"${key}${plural ? '_' + plural : ''}" = "${value}";\n`;
};

if(require.main === module) {
  const out = readLangStrings().map(({key, value, plural}) => f(key, value, plural)).join('');
  fs.writeFileSync(path.join(__dirname, './out/langPack.strings'), out);
}

module.exports = {formatLine: f};
