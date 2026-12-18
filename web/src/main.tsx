import "@fontsource/mukta/400.css";
import "@fontsource/mukta/600.css";
import "@fontsource/mukta/700.css";
import "./tokens.css";
import "./app.css";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { Crew } from "./Crew.tsx";

/** `#/crew` is the crew screen; anything else is the rider map. */
function Root() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash === "#/crew" ? <Crew /> : <App />;
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<Root />);
