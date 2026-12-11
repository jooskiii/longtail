import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import ScanPage from "./ScanPage";
import BatchScan from "./BatchScan";
import "./styles.css";

/** /scan and /scan/ scan several wallets; /scan/<wallet> scans one; everything else is the app. */
function page() {
  const path = location.pathname.replace(/\/+$/, "");
  if (path === "/scan") return <BatchScan />;
  if (path.startsWith("/scan/")) return <ScanPage wallet={path.split("/")[2] ?? ""} />;
  return <App />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {page()}
  </StrictMode>,
);
