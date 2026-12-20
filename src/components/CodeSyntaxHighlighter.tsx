import React from "react";
import PrismLight from "react-syntax-highlighter/dist/esm/prism-light";
import createElementDefault from "react-syntax-highlighter/dist/esm/create-element";
import vscDarkPlus from "react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus";
import vs from "react-syntax-highlighter/dist/esm/styles/prism/vs";
import type { SyntaxHighlighterProps } from "react-syntax-highlighter";

import javascript from "react-syntax-highlighter/dist/esm/languages/prism/javascript";
import typescript from "react-syntax-highlighter/dist/esm/languages/prism/typescript";
import python from "react-syntax-highlighter/dist/esm/languages/prism/python";
import json from "react-syntax-highlighter/dist/esm/languages/prism/json";
import bash from "react-syntax-highlighter/dist/esm/languages/prism/bash";
import jsx from "react-syntax-highlighter/dist/esm/languages/prism/jsx";
import tsx from "react-syntax-highlighter/dist/esm/languages/prism/tsx";
import css from "react-syntax-highlighter/dist/esm/languages/prism/css";
import markup from "react-syntax-highlighter/dist/esm/languages/prism/markup";
import markdown from "react-syntax-highlighter/dist/esm/languages/prism/markdown";
import scss from "react-syntax-highlighter/dist/esm/languages/prism/scss";
import sql from "react-syntax-highlighter/dist/esm/languages/prism/sql";
import yaml from "react-syntax-highlighter/dist/esm/languages/prism/yaml";
import csv from "react-syntax-highlighter/dist/esm/languages/prism/csv";
import c from "react-syntax-highlighter/dist/esm/languages/prism/c";
import cpp from "react-syntax-highlighter/dist/esm/languages/prism/cpp";
import java from "react-syntax-highlighter/dist/esm/languages/prism/java";
import go from "react-syntax-highlighter/dist/esm/languages/prism/go";
import rust from "react-syntax-highlighter/dist/esm/languages/prism/rust";
import diff from "react-syntax-highlighter/dist/esm/languages/prism/diff";

const REGISTERED_LANGUAGES: Record<string, any> = {
  javascript,
  typescript,
  python,
  json,
  bash,
  jsx,
  tsx,
  css,
  markup,
  markdown,
  scss,
  sql,
  yaml,
  csv,
  c,
  cpp,
  java,
  go,
  rust,
  diff,
};

const LANGUAGE_ALIASES: Record<string, string> = {
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  py: "python",
  python3: "python",
  md: "markdown",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  html: "markup",
  htm: "markup",
  xml: "markup",
  svg: "markup",
  yml: "yaml",
  "c++": "cpp",
  h: "c",
  hpp: "cpp",
  golang: "go",
  rs: "rust",
};

for (const [name, grammar] of Object.entries(REGISTERED_LANGUAGES)) {
  PrismLight.registerLanguage(name, grammar);
}

for (const [alias, canonical] of Object.entries(LANGUAGE_ALIASES)) {
  const grammar = REGISTERED_LANGUAGES[canonical];
  if (grammar) {
    PrismLight.registerLanguage(alias, grammar);
  }
}

export function resolvePrismLanguage(language?: string): string {
  const normalized = (language || "").trim().toLowerCase();
  if (!normalized || normalized === "text" || normalized === "plaintext" || normalized === "plain") {
    return "text";
  }
  if (REGISTERED_LANGUAGES[normalized]) {
    return normalized;
  }
  if (LANGUAGE_ALIASES[normalized]) {
    return LANGUAGE_ALIASES[normalized];
  }
  return "text";
}

export const createElement = (createElementDefault as any).default || createElementDefault;
export { vscDarkPlus, vs };

export const SyntaxHighlighter: React.FC<SyntaxHighlighterProps> = ({
  language,
  children,
  ...rest
}) => {
  const resolvedLanguage = resolvePrismLanguage(language);
  return (
    <PrismLight language={resolvedLanguage} {...rest}>
      {children}
    </PrismLight>
  );
};
