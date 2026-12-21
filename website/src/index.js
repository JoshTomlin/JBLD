import React from 'react';
import ReactDOM from 'react-dom';
import 'bootstrap/dist/css/bootstrap.css';
import "./App.css"
import "./theme.css"
import App from './App'
import "./solve.css"
import * as serviceWorkerRegistration from "./serviceWorkerRegistration";
import { startHistoryOwner } from "./utils/historyOwner";

const root = document.getElementById("root");
const message = (text) => ReactDOM.render(<main className="history_startup" role="status">{text}</main>, root);
startHistoryOwner({
  locks: navigator.locks,
  start: () => ReactDOM.render(<App />, root),
  waiting: () => message("JBLD is open in another window. Close that window to continue here."),
  failed: (error) => {
    console.warn("Unable to open the JBLD workspace", error);
    message("JBLD couldn't start. Check that this browser allows site storage and reopen the app.");
  },
});
serviceWorkerRegistration.register();
