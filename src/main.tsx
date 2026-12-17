import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./components/error-boundary";
import { installGlobalErrorHandlers } from "./lib/global-errors";
import "./index.css";

// S12: error tak tertangkap dicatat ke log diagnostik lokal + toast;
// render crash ditangkap ErrorBoundary (layar pemulihan, bukan putih).
installGlobalErrorHandlers();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
