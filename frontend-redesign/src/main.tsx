import React from "react";
import ReactDOM from "react-dom/client";
import "pretendard/dist/web/static/Pretendard-Medium.css";
import "pretendard/dist/web/static/Pretendard-Bold.css";

import App from "./App";
import "./styles.css";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
