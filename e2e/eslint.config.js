import tseslint from "typescript-eslint";

export default [
  {
    ignores: ["artifacts/**", "playwright/**", "node_modules/**"]
  },
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname }
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      // A missing await lets a test finish before the step it describes, and it then passes or fails
      // at random. Playwright's own advice is to catch this with the linter.
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-unused-vars": "error",
      "no-restricted-properties": [
        "error",
        { property: "waitForTimeout", message: "Wait for a state with expect(...) instead of a fixed time." }
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "Property[key.name='force'][value.value=true]", message: "force: true hides the reason an element cannot be used." }
      ]
    }
  }
];
