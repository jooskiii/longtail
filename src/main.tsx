import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import ScanPage from "./ScanPage";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {location.pathname.startsWith("/scan/") ? <ScanPage wallet={location.pathname.split("/")[2] ?? ""} /> : <App />}
  </StrictMode>,
);
