import "@fontsource-variable/archivo/wdth.css";
import "@fontsource/league-gothic/latin-400.css";
import "./styles.css";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { Crash } from "./Crash";

const convex = new ConvexReactClient(import.meta.env.VITE_CONVEX_URL as string);
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConvexProvider client={convex}>
      <Crash>
        <App />
      </Crash>
    </ConvexProvider>
  </StrictMode>,
);
