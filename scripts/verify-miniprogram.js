#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const miniRoot = path.join(root, 'miniprogram');

const FORBIDDEN_GLOBALS = [
  { name: 'window', pattern: /\bwindow\b/ },
  { name: 'document', pattern: /\bdocument\b/ },
  { name: 'Buffer', pattern: /\bBuffer\b/ },
  { name: 'process', pattern: /\bprocess\b/ },
  { name: 'global', pattern: /\bglobal\b/ },
  { name: 'localStorage', pattern: /\blocalStorage\b/ },
  { name: 'sessionStorage', pattern: /\bsessionStorage\b/ },
  { name: 'XMLHttpRequest', pattern: /\bXMLHttpRequest\b/ }
];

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

function stripJsCommentsAndStrings(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/[^\n]*/g, ' ')
    .replace(/'(?:\\.|[^'\\])*'/g, "''")
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/`(?:\\.|[^`\\])*`/g, '``');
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
    readJson(path.join(miniRoot, `${page}.json`));
  }
  assertFile(path.join(miniRoot, 'assets', 'arm-icon.png'));
  return app.pages;
}

function checkJsSyntaxAndRuntimePurity() {
  const jsFiles = walk(miniRoot, (file) => file.endsWith('.js'));
  for (const file of jsFiles) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
    const source = fs.readFileSync(file, 'utf8');
    const cleaned = stripJsCommentsAndStrings(source);
    for (const rule of FORBIDDEN_GLOBALS) {
      if (rule.pattern.test(cleaned)) {
        throw new Error(`forbidden runtime global "${rule.name}" found in ${path.relative(root, file)}`);
      }
    }
  }
  return jsFiles.length;
}

function scanWxmlTags(source, relFile) {
  const tags = [];
  let index = 0;
  const len = source.length;

  while (index < len) {
    const lt = source.indexOf('<', index);
    if (lt === -1) break;
    let cursor = lt + 1;
    let quote = null;

    while (cursor < len) {
      const ch = source[cursor];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      cursor += 1;
    }

    if (quote) {
      throw new Error(`unclosed attribute quote in ${relFile}`);
    }
    if (cursor >= len) {
      throw new Error(`unclosed "<" tag in ${relFile}`);
    }

    const raw = source.slice(lt + 1, cursor).trim();
    index = cursor + 1;
    if (!raw || raw.startsWith('!')) continue;

    const isClosing = raw.startsWith('/');
    const selfClosing = !isClosing && raw.endsWith('/');
    const body = raw.replace(/^\/|\/$/g, '').trim();
    const nameMatch = /^([a-zA-Z][\w-]*)/.exec(body);
    if (!nameMatch) {
      throw new Error(`invalid WXML tag <${raw}> in ${relFile}`);
    }
    const tagName = nameMatch[1];
    const attrs = body.slice(tagName.length);
    tags.push({ tagName, isClosing, selfClosing, attrs });
  }

  return tags;
}

function checkWxmlAndHandlers(pages) {
  let tagCount = 0;
  let handlerCount = 0;

  for (const page of pages) {
    const wxmlFile = path.join(miniRoot, `${page}.wxml`);
    const jsFile = path.join(miniRoot, `${page}.js`);
    const relWxml = path.relative(root, wxmlFile);
    const source = fs.readFileSync(wxmlFile, 'utf8').replace(/<!--[\s\S]*?-->/g, '');

    const tags = scanWxmlTags(source, relWxml);
    const stack = [];
    for (const tag of tags) {
      tagCount += 1;
      if (!tag.isClosing) {
        if (!tag.selfClosing) {
          stack.push(tag.tagName);
        }
      } else {
        const expected = stack.pop();
        if (expected !== tag.tagName) {
          throw new Error(`mismatched WXML closing tag </${tag.tagName}> (expected </${expected || 'EOF'}>) in ${relWxml}`);
        }
      }
    }

    if (stack.length > 0) {
      throw new Error(`unclosed WXML tags [${stack.join(', ')}] in ${relWxml}`);
    }

    // Load page definition safely to verify every bound WXML event handler exists on Page
    let capturedPage = null;
    const prevPage = global.Page;
    const prevWx = global.wx;
    global.Page = (cfg) => { capturedPage = cfg; };
    global.wx = {};
    try {
      delete require.cache[require.resolve(jsFile)];
      require(jsFile);
    } finally {
      global.Page = prevPage;
      global.wx = prevWx;
    }

    if (!capturedPage || typeof capturedPage !== 'object') {
      throw new Error(`Page() was not registered in ${path.relative(root, jsFile)}`);
    }

    for (const tag of tags) {
      if (tag.isClosing) continue;
      const eventPattern = /\b(?:bind|catch|mut-bind|capture-bind|capture-catch):?[a-zA-Z]+\s*=\s*"([^"]+)"/g;
      let eventMatch = eventPattern.exec(tag.attrs);
      while (eventMatch) {
        const handlerName = eventMatch[1].trim();
        if (!handlerName.startsWith('{{')) {
          if (typeof capturedPage[handlerName] !== 'function') {
            throw new Error(
              `WXML event handler "${handlerName}" in ${relWxml} is missing from ${path.relative(root, jsFile)}`
            );
          }
          handlerCount += 1;
        }
        eventMatch = eventPattern.exec(tag.attrs);
      }
    }
  }

  return { tagCount, handlerCount };
}

function checkWxssFiles() {
  const wxssFiles = walk(miniRoot, (file) => file.endsWith('.wxss'));
  for (const file of wxssFiles) {
    const raw = fs.readFileSync(file, 'utf8');
    // Check unclosed block comments
    const openComments = (raw.match(/\/\*/g) || []).length;
    const closeComments = (raw.match(/\*\//g) || []).length;
    if (openComments !== closeComments) {
      throw new Error(`unclosed comment in ${path.relative(root, file)}`);
    }
    const cleaned = raw.replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0;
    for (let i = 0; i < cleaned.length; i += 1) {
      const ch = cleaned[i];
      if (ch === '{') depth += 1;
      if (ch === '}') {
        depth -= 1;
        if (depth < 0) {
          throw new Error(`unexpected "}" in ${path.relative(root, file)}`);
        }
      }
    }
    if (depth !== 0) {
      throw new Error(`unclosed "{" in ${path.relative(root, file)}`);
    }
  }
  return wxssFiles.length;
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
  const pages = checkProjectFiles();
  const jsCount = checkJsSyntaxAndRuntimePurity();
  const { tagCount, handlerCount } = checkWxmlAndHandlers(pages);
  const wxssCount = checkWxssFiles();
  const assetCount = checkStaticAssetReferences();
  const requireCount = checkCommonJsReferences();
  const navCount = checkPageNavigationTargets();

  console.log(`validated ${pages.length} pages (all 4 files + JSON valid)`);
  console.log(`validated ${jsCount} miniprogram JS files (syntax + zero Node/DOM global leaks)`);
  console.log(`validated ${tagCount} WXML tags and ${handlerCount} event handler bindings`);
  console.log(`validated ${wxssCount} WXSS stylesheets`);
  console.log(`validated ${assetCount} asset references`);
  console.log(`validated ${requireCount} CommonJS references`);
  console.log(`validated ${navCount} navigation targets`);
}

main();
