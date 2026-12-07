import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";

// Puts the React app on the page.
createRoot(document.getElementById("root")!).render(<App />);
