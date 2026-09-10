const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const path = require('node:path');

exports.loadSource = (filename, globals = {}, imports = {}) => {
  const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', filename), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX }
  }).outputText;
  const context = { exports: {}, URL, URLSearchParams, ...globals, require: name => imports[name] ?? {} };
  vm.runInNewContext(code, context, { filename });
  return context.exports;
};
