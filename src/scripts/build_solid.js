const {execSync} = require('child_process');
const path = require('path');
const fs = require('fs');

const solidPath = path.join(__dirname, '../solid');
console.log(solidPath);

const solidPackagePath = path.join(solidPath, 'packages/solid');

const json = require(path.join(solidPackagePath, 'package.json'));

execSync(`pnpm run build`, {
  cwd: solidPath
});

const copy = ['package.json'].concat(json.files).map((file) => {
  return path.join(solidPackagePath, file);
});

copy.push(path.join(solidPath, 'LICENSE'));

function deleteFolderRecursive(directoryPath) {
  if(fs.existsSync(directoryPath)) {
    fs.readdirSync(directoryPath).forEach((file) => {
      const currentPath = path.join(directoryPath, file);

      if(fs.lstatSync(currentPath).isDirectory()) {
        deleteFolderRecursive(currentPath);
      } else {
        fs.unlinkSync(currentPath);
      }
    });

    fs.rmdirSync(directoryPath);
  } else {
    console.error("Directory path " + directoryPath + " not found.");
  }
}

function copyFile(source, target) {
  const targetDir = path.dirname(target);
  if(!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, {recursive: true});
  }

  fs.copyFileSync(source, target);
}

function copyFolder(source, target) {
  if(!fs.existsSync(target)) {
    fs.mkdirSync(target, {recursive: true});
  }

  const items = fs.readdirSync(source);

  for(const item of items) {
    const sourcePath = path.join(source, item);
    const targetPath = path.join(target, item);

    const stats = fs.statSync(sourcePath);

    if(stats.isDirectory()) {
      copyFolder(sourcePath, targetPath);
    } else if(stats.isFile()) {
      copyFile(sourcePath, targetPath);
    }
  }
}

const buildedSolidPath = path.join(__dirname, '../vendor/solid');
deleteFolderRecursive(buildedSolidPath);
copy.forEach((source) => {
  const lastParts = source.split(path.sep).slice(-5);
  for(let i = 0; i < lastParts.length; ++i) {
    if(lastParts[i] === 'packages') {
      lastParts.splice(0, i + 2);
      break;
    }
  }

  const solidIndex = lastParts.indexOf('solid');
  if(solidIndex !== -1) {
    lastParts.splice(0, solidIndex + 1);
  }

  console.log(lastParts);

  const target = path.join(buildedSolidPath, lastParts.join(path.sep));
  if(fs.statSync(source).isDirectory()) {
    copyFolder(source, target);
  } else {
    copyFile(source, target);
  }
});

// Solid's upstream Portal creates its wrapper through the module-global
// document. That breaks cross-realm mounts such as Document Picture-in-Picture:
// the wrapper belongs to the tab even though the mount lives in the PiP
// document. `template` comes from the dom-expressions package, so the submodule
// has no source of it to change. Keep these local fork patches reproducible
// whenever vendor/solid is regenerated from the submodule.
[
  'web/dist/dev.cjs',
  'web/dist/dev.js',
  'web/dist/web.cjs',
  'web/dist/web.js'
].forEach((relativePath) => {
  const filePath = path.join(buildedSolidPath, relativePath);
  let source = fs.readFileSync(filePath, 'utf8');
  const replacements = [[
    '    const el = mount();\n    if (el instanceof HTMLHeadElement) {',
    '    const el = mount();\n    const portalDocument = el.ownerDocument || document;\n    if (el.nodeName === "HEAD") {'
  ], [
    '      const container = createElement(props.isSVG ? "g" : "div", props.isSVG),',
    '      const container = props.isSVG ? portalDocument.createElementNS(SVG_NAMESPACE, "g") : portalDocument.createElement("div"),'
  ], [
    '() => el.removeChild(container)',
    '() => container.remove()'
  ], [
    '  const fn = isImportNode ?',
    '  // Template content belongs to an inert document: a loaded image moved into a clone of it loads its src again, and a revoked blob URL leaves it broken.\n  const fn = isImportNode ?'
  ], [
    '(node || (node = create())).cloneNode(true)',
    '(node || (node = document.adoptNode(create()))).cloneNode(true)'
  ]];

  replacements.forEach(([before, after]) => {
    if(!source.includes(before)) {
      throw new Error(`Unable to apply a local patch to ${relativePath}: no ${before}`);
    }

    source = source.replace(before, after);
  });

  fs.writeFileSync(filePath, source);
});
