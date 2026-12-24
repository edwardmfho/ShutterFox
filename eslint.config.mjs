import tseslint from "typescript-eslint"

export default tseslint.config(
  { ignores: ["dist/**", "dist-offline/**", "node_modules/**", ".pydantic-ai-harness/**"] },
  ...tseslint.configs.recommended.map(config => ({ ...config, files: ["src/**/*.{ts,tsx}", "tests/*.ts"] })),
  {
    files: ["src/db/**", "src/main/**", "src/workers/**", "tests/**"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": "off",
    },
  },
)
