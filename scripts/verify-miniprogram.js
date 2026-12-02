#!/usr/bin/env node

const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const miniRoot = path.join(root, 'miniprogram');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function assertFile(file) {
  if (!fs.existsSync(file)) {
    throw new Error(`missing file: ${path.relative(root, file)}`);
  }
}

function walk(dir, predicate, output = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, predicate, output);
    } else if (!predicate || predicate(fullPath)) {
      output.push(fullPath);
    }
  }
  return output;
}

function checkProjectFiles() {
  const project = readJson(path.join(root, 'project.config.json'));
  const app = readJson(path.join(miniRoot, 'app.json'));
  readJson(path.join(miniRoot, 'sitemap.json'));

  if (project.miniprogramRoot !== 'miniprogram/') {
    throw new Error('project.config.json miniprogramRoot must be miniprogram/');
  }
  if (!Array.isArray(app.pages) || app.pages.length === 0) {
    throw new Error('miniprogram/app.json must declare pages');
  }

  for (const page of app.pages) {
    for (const ext of ['js', 'json', 'wxml', 'wxss']) {
      assertFile(path.join(miniRoot, `${page}.${ext}`));
    }
  }
  assertFile(path.join(miniRoot, 'assets', 'arm-icon.png'));
  return app.pages.length;
}

function checkStaticAssetReferences() {
  const textFiles = walk(miniRoot, (file) => /\.(wxml|wxss|js|json)$/.test(file));
  const assetRefs = [];
  const assetPattern = /["'](\/assets\/[^"']+)["']/g;

  for (const file of textFiles) {
    const source = fs.readFileSync(file, 'utf8');
    let match = assetPattern.exec(source);
    while (match) {
      assetRefs.push({ file, ref: match[1] });
      match = assetPattern.exec(source);
    }
  }

  for (const item of assetRefs) {
    assertFile(path.join(miniRoot, item.ref.slice(1)));
  }
  return assetRefs.length;
}

function checkCommonJsReferences() {
  const jsFiles = walk(miniRoot, (file) => file.endsWith('.js'));
  const requirePattern = /require\(['"]([^'"]+)['"]\)/g;
  let requireCount = 0;

  for (const file of jsFiles) {
    const source = fs.readFileSync(file, 'utf8');
    let match = requirePattern.exec(source);
    while (match) {
      const specifier = match[1];
      if (specifier.startsWith('.')) {
        const target = path.resolve(path.dirname(file), specifier);
        if (!fs.existsSync(target) && !fs.existsSync(`${target}.js`) && !fs.existsSync(path.join(target, 'index.js'))) {
          throw new Error(`unresolved require ${specifier} in ${path.relative(root, file)}`);
        }
      }
      requireCount += 1;
      match = requirePattern.exec(source);
    }
  }

  return requireCount;
}

function checkPageNavigationTargets() {
  const jsFiles = walk(path.join(miniRoot, 'pages'), (file) => file.endsWith('.js'));
  const app = readJson(path.join(miniRoot, 'app.json'));
  const pages = new Set(app.pages.map((item) => `/${item}`));
  const urlPattern = /url:\s*['"]([^'"]+)['"]/g;
  let navCount = 0;

  for (const file of jsFiles) {
    const source = fs.readFileSync(file, 'utf8');
    let match = urlPattern.exec(source);
    while (match) {
      const target = match[1].split('?')[0];
      if (target.startsWith('/pages/') && !pages.has(target)) {
        throw new Error(`navigation target ${match[1]} is not declared in app.json`);
      }
      navCount += 1;
      match = urlPattern.exec(source);
    }
  }

  return navCount;
}

function main() {
  const pageCount = checkProjectFiles();
  const assetCount = checkStaticAssetReferences();
  const requireCount = checkCommonJsReferences();
  const navCount = checkPageNavigationTargets();

  console.log(`validated ${pageCount} pages`);
  console.log(`validated ${assetCount} asset references`);
  console.log(`validated ${requireCount} CommonJS references`);
  console.log(`validated ${navCount} navigation targets`);
}

main();
