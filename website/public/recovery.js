import { createRecoveryArchive } from "./recoveryArchive.js";

const button = document.querySelector("button");
const download = document.querySelector("a");
const show = message => { document.querySelector("output").textContent = message; };

if (window.top === window) {
  show("");
  button.disabled = false;
  button.onclick = async () => {
    button.disabled = true;
    show("Reading JBLD data…");
    try {
      const { blob, name, fileCount, warnings } = await createRecoveryArchive(show);
      download.href = URL.createObjectURL(blob);
      download.download = name;
      button.hidden = true;
      download.hidden = false;
      show([...warnings, fileCount + " database files · " + (blob.size / 1048576).toFixed(1) + " MB"].join(" "));
    } catch (error) {
      show(error.message);
      button.disabled = false;
    }
  };
}
