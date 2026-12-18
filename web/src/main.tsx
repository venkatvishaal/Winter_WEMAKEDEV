import "@fontsource/mukta/400.css";
import "@fontsource/mukta/600.css";
import "./app.css";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
