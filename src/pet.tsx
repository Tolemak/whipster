import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { THEME_KEY } from "./keys.ts";
import { readStored } from "./storage.ts";
import { initialTheme } from "./theme.ts";
import { Pet } from "./ui/Pet.tsx";
import "./index.css";
import "./controls.css";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("missing #root element");
}

document.documentElement.dataset.theme = initialTheme(
  readStored(THEME_KEY),
  matchMedia("(prefers-color-scheme: dark)").matches,
);

createRoot(root).render(
  <StrictMode>
    <Pet />
  </StrictMode>,
);
