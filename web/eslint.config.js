import { readdirSync } from "node:fs";
import tseslint from "typescript-eslint";

const modules = readdirSync(new URL("./src/modules", import.meta.url), { withFileTypes: true })
  .filter((d) => d.isDirectory()).map((d) => d.name);

export default tseslint.config(
  ...tseslint.configs.recommended,
  // A module never imports another module.
  ...modules.map((name) => ({
    files: [`src/modules/${name}/**/*.{ts,tsx}`],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [
          { regex: `/modules/(?!${name}(/|$))`, message: "A module does not depend on another one: go through core." },
          ...modules.filter((m) => m !== name).map((m) => ({
            regex: `^(\\.\\./)+${m}(/|$)`, message: "A module does not depend on another one: go through core." })),
          { regex: "/shell(/|$)", message: "A module does not depend on the shell." },
        ],
      }],
    },
  })),
  // The shared core knows no module.
  { files: ["src/core/**/*.{ts,tsx}", "src/ui/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: [{ regex: "/(modules|shell)(/|$)" }] }] } },
);
