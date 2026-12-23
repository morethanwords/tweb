let json = require(__dirname + '/in/schema');

let top = {};

function uintToInt(val) {
  if(val > 2147483647) {
    val = val - 4294967296;
  }

  return val;
}

['MTProto', 'API'].forEach(key => {
  let schema = json[key];

  ['constructors', 'methods'].forEach(key => {
    schema[key].forEach(smth => {
      smth.id = uintToInt(+smth.id);
    });
  });
});
top = json;

require('fs').writeFileSync(__dirname + '/out/schema.json', JSON.stringify(top/* , null, '\t' */));