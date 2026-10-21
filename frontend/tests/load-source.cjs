const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');

// Tests pass only the imports their path needs. Using anything else from an unmocked import fails.
const unmocked = (filename, name) => {
  const fail = (use) => { throw new Error(`${filename}: ${use} from unmocked import "${name}"`); };
  return new Proxy({}, {
    get: (_, key) => (key === '__esModule' || typeof key === 'symbol' ? undefined : fail(`"${key}"`)),
    has: (_, key) => fail(`"${String(key)}" check`),
    getOwnPropertyDescriptor: (_, key) => fail(`"${String(key)}" descriptor`),
    ownKeys: () => fail('key listing'),
  });
};

// Icons are inert data, so tests get named placeholders unless they pass their own.
const icons = new Proxy({}, { get: (_, key) => (typeof key === 'string' && key !== '__esModule' ? { iconName: key } : undefined) });
const defaultImports = { '@fortawesome/free-solid-svg-icons': icons };
// CSS Modules are class-name maps too; a test reads each class as its own name.
const cssModule = { default: new Proxy({}, { get: (_, key) => (typeof key === 'string' ? key : undefined) }) };
// Joining class names has no behaviour to replace, so every source gets the real one.
let classNames;

exports.loadSource = (filename, globals = {}, imports = {}) => {
  const source = fs.readFileSync(path.join(__dirname, '..', filename), 'utf8');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  // `import "./x"` runs only for its side effects, so nothing would ever read the placeholder.
  const sideEffects = new Set(ts.createSourceFile(filename, source, ts.ScriptTarget.ES2020).statements
    .filter((statement) => ts.isImportDeclaration(statement) && !statement.importClause)
    .map((statement) => statement.moduleSpecifier.text));
  const context = { exports: {}, URL, URLSearchParams, ...globals, require: (name) => {
    if (Object.hasOwn(imports, name)) return imports[name];
    if (Object.hasOwn(defaultImports, name)) return defaultImports[name];
    if (name.endsWith('.module.css')) return cssModule;
    if (name.endsWith('/lib/cx')) return (classNames ??= exports.loadSource('src/lib/cx.ts'));
    if (sideEffects.has(name)) throw new Error(`${filename}: unmocked side-effect import "${name}"`);
    return unmocked(filename, name);
  } };
  vm.runInNewContext(code, context, { filename });
  return context.exports;
};
